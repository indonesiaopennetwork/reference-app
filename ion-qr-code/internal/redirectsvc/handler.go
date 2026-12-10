// Package redirectsvc serves the public deep-link surface:
//
//   - GET /p/:id -- the URL every QR code encodes. With the ION app
//     installed, iOS Universal Links / Android App Links open the app before
//     this request is ever made; anything that reaches here is a web
//     fallback: log a REDIRECT scan with a server-generated client_scan_key
//     and 302 to {web_base_url}/?packet_id={id}&scan_id={scan_id}.
//   - GET /.well-known/apple-app-site-association and
//     /.well-known/assetlinks.json -- the domain-verification files that
//     let the apps claim /p/* links.
//
// These are raw gin handlers (302/HTML/raw JSON), not alya envelopes.
package redirectsvc

import (
	"encoding/json"
	"errors"
	"html/template"
	"net/http"
	"net/url"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/botfilter"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/scansvc"
)

// Handler serves /p/:id and /.well-known/*.
type Handler struct {
	scans   *scansvc.Service
	lh      *logharbour.Logger
	limiter *ratelimit.Limiter // scan-logging limit per IP

	appleAASA  []byte // nil when not configured
	assetLinks []byte // nil when not configured
}

func NewHandler(cfg *config.Config, scans *scansvc.Service, lh *logharbour.Logger, limiter *ratelimit.Limiter) *Handler {
	h := &Handler{scans: scans, lh: lh, limiter: limiter}
	if len(cfg.AppleAppIDs) > 0 {
		h.appleAASA = mustJSON(appleAppSiteAssociation(cfg.AppleAppIDs))
	}
	if cfg.AndroidPackageName != "" && len(cfg.AndroidSHA256CertFingerprints) > 0 {
		h.assetLinks = mustJSON(androidAssetLinks(cfg.AndroidPackageName, cfg.AndroidSHA256CertFingerprints))
	}
	return h
}

// ---------------------------------------------------------------------------
// GET /p/:id
// ---------------------------------------------------------------------------

// HandleDeepLink resolves a scanned QR code.
//
//	@Summary		QR deep link (web fallback)
//	@ID			qrDeepLink
//	@Description	Public. ACTIVE packet: records a REDIRECT scan (server-generated client_scan_key, redirect_target WEB_FALLBACK) and 302s to {web_base_url}/?packet_id={id}&scan_id={scan_id}. Bot/preview User-Agents and IPs over 60 scans/min still get the redirect, without scan_id and without a stored scan (the frontend registers one via POST /api/v1/scans if needed). DRAFT/PAUSED packets: 200 HTML "temporarily unavailable"; RETIRED: 410 HTML; unknown: 404 HTML (inactive views are logged as INACTIVE_PAGE scans).
//	@Tags			deep links
//	@Produce		html
//	@Param			id	path	string	true	"Packet id"
//	@Success		302	"Redirect to the web app"
//	@Success		200	{string}	string	"Inactive packet page"
//	@Failure		404	{string}	string	"Unknown packet page"
//	@Failure		410	{string}	string	"Retired packet page"
//	@Security
//	@Router			/p/{id} [get]
func (h *Handler) HandleDeepLink(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Robots-Tag", "noindex")

	id := c.Param("id")
	if !packetsvc.ValidPacketID(id) {
		renderPage(c, http.StatusNotFound, pageNotFound)
		return
	}
	ctx := c.Request.Context()
	packet, err := h.scans.LookupPacket(ctx, id)
	if errors.Is(err, scansvc.ErrPacketNotFound) {
		renderPage(c, http.StatusNotFound, pageNotFound)
		return
	}
	if err != nil {
		h.lh.WithModule("redirectsvc").Err().Error(err).Log("packet lookup failed")
		renderPage(c, http.StatusServiceUnavailable, pageError)
		return
	}

	userAgent := c.Request.UserAgent()
	logScan := !botfilter.IsBot(userAgent)
	if logScan {
		logScan, _ = h.limiter.Allow("ip:" + c.ClientIP())
	}

	if !packet.Scannable() {
		if logScan {
			h.record(c, id, scansvc.TargetInactivePage, userAgent)
		}
		if packet.Status == packetsvc.StatusRetired {
			renderPage(c, http.StatusGone, pageRetired)
			return
		}
		renderPage(c, http.StatusOK, pageUnavailable)
		return
	}

	var scanID string
	if logScan {
		scanID = h.record(c, id, scansvc.TargetWebFallback, userAgent)
	}
	c.Redirect(http.StatusFound, webFallbackURL(packet.WebBaseURL, id, scanID))
}

// record stores a REDIRECT scan, returning its id ("" on failure: the
// redirect must never fail because telemetry did).
func (h *Handler) record(c *gin.Context, packetID, target, userAgent string) string {
	scanID, _, err := h.scans.Record(c.Request.Context(), scansvc.Record{
		PacketID:       packetID,
		ClientScanKey:  "srv-" + uuid.NewString(),
		ScanSource:     scansvc.SourceRedirect,
		RedirectTarget: target,
		UserAgent:      userAgent,
		ClientIP:       c.ClientIP(),
	})
	if err != nil {
		h.lh.WithModule("redirectsvc").Err().Error(err).Log("redirect scan insert failed")
		return ""
	}
	return scanID.String()
}

// webFallbackURL is {webBase}/?packet_id={id}[&scan_id={scanID}].
func webFallbackURL(webBase, packetID, scanID string) string {
	q := url.Values{"packet_id": {packetID}}
	if scanID != "" {
		q.Set("scan_id", scanID)
	}
	return webBase + "/?" + q.Encode()
}

// ---------------------------------------------------------------------------
// GET /.well-known/*
// ---------------------------------------------------------------------------

// HandleAppleAppSiteAssociation serves iOS Universal Link verification.
//
//	@Summary		Apple app-site-association
//	@ID			appleAppSiteAssociation
//	@Description	Raw JSON (no envelope) claiming /p/* for APPLE_APP_IDS. 404 when APPLE_APP_IDS is unset.
//	@Tags			deep links
//	@Produce		json
//	@Success		200	{object}	map[string]any
//	@Failure		404	{string}	string	"Not configured"
//	@Security
//	@Router			/.well-known/apple-app-site-association [get]
func (h *Handler) HandleAppleAppSiteAssociation(c *gin.Context) {
	serveStaticJSON(c, h.appleAASA)
}

// HandleAssetLinks serves Android App Link verification.
//
//	@Summary		Android asset links
//	@ID			androidAssetLinks
//	@Description	Raw JSON (no envelope) for ANDROID_PACKAGE_NAME / ANDROID_SHA256_CERT_FINGERPRINTS. 404 when either is unset.
//	@Tags			deep links
//	@Produce		json
//	@Success		200	{array}		map[string]any
//	@Failure		404	{string}	string	"Not configured"
//	@Security
//	@Router			/.well-known/assetlinks.json [get]
func (h *Handler) HandleAssetLinks(c *gin.Context) {
	serveStaticJSON(c, h.assetLinks)
}

func serveStaticJSON(c *gin.Context, body []byte) {
	if body == nil {
		c.Status(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "application/json", body)
}

func appleAppSiteAssociation(appIDs []string) any {
	type component struct {
		Path    string `json:"/"`
		Comment string `json:"comment"`
	}
	type detail struct {
		AppIDs     []string    `json:"appIDs"`
		Components []component `json:"components"`
	}
	return map[string]any{
		"applinks": map[string]any{
			"details": []detail{{
				AppIDs:     appIDs,
				Components: []component{{Path: "/p/*", Comment: "ION QR packet deep links"}},
			}},
		},
	}
}

func androidAssetLinks(pkg string, fingerprints []string) any {
	return []map[string]any{{
		"relation": []string{"delegate_permission/common.handle_all_urls"},
		"target": map[string]any{
			"namespace":                "android_app",
			"package_name":             pkg,
			"sha256_cert_fingerprints": fingerprints,
		},
	}}
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

// ---------------------------------------------------------------------------
// HTML pages
// ---------------------------------------------------------------------------

type page struct {
	Title   string
	Message string
	Detail  string
}

var (
	pageNotFound    = page{"QR code not found", "This QR code isn't recognised.", "Kode QR ini tidak dikenali."}
	pageUnavailable = page{"Temporarily unavailable", "This QR code is temporarily unavailable. Please try again later.", "Kode QR ini sedang tidak tersedia. Silakan coba lagi nanti."}
	pageRetired     = page{"No longer available", "This QR code is no longer in use.", "Kode QR ini sudah tidak digunakan."}
	pageError       = page{"Something went wrong", "We couldn't open this QR code right now. Please try again.", "Kode QR ini tidak dapat dibuka saat ini. Silakan coba lagi."}
)

var pageTemplate = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{{.Title}} · ION</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f6f7f9;color:#1f2933}
main{max-width:360px;margin:16px;padding:32px 24px;background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.08);text-align:center}
h1{font-size:1.25rem;margin:0 0 12px}p{margin:8px 0;line-height:1.5}.id{color:#616e7c}
@media (prefers-color-scheme:dark){body{background:#12161b;color:#e4e7eb}main{background:#1f2933;box-shadow:none}.id{color:#9aa5b1}}
</style></head>
<body><main><h1>{{.Title}}</h1><p>{{.Message}}</p><p class="id" lang="id">{{.Detail}}</p></main></body></html>`))

func renderPage(c *gin.Context, status int, p page) {
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.Status(status)
	_ = pageTemplate.Execute(c.Writer, p)
}
