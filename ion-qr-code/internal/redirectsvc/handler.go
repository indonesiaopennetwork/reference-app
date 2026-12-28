// Package redirectsvc serves the public deep-link surface:
//
//   - GET /p/:id -- the URL every QR code encodes: the scan page. It logs a
//     REDIRECT scan (server-generated client_scan_key, target SCAN_PAGE)
//     and shows the packet's title and merchant and one button per buyer
//     app: every active app with a web address (bap_tenants, managed in
//     the ION console, internal/appsvc), the buyer's last pick first.
//   - GET /p/:id/open?app=..&scan=.. -- the buyer picked an app: note it on
//     the scan, remember it in a cookie, and 302 to the app's QR page,
//     {web_url}?packet_id={id}&scan_id={scan_id}.
//   - GET /.well-known/apple-app-site-association and
//     /.well-known/assetlinks.json -- the domain-verification files that
//     let mobile apps claim /p/* links (which skips the scan page).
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
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/botfilter"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/scansvc"
)

// Handler serves /p/:id and /.well-known/*.
type Handler struct {
	pool    *pgxpool.Pool
	scans   *scansvc.Service
	lh      *logharbour.Logger
	limiter *ratelimit.Limiter // scan-logging limit per IP

	directApp string // DIRECT_APP_ID: skip the scan page, go to this app

	appleAASA  []byte // nil when not configured
	assetLinks []byte // nil when not configured
}

func NewHandler(cfg *config.Config, pool *pgxpool.Pool, scans *scansvc.Service, lh *logharbour.Logger, limiter *ratelimit.Limiter) *Handler {
	h := &Handler{pool: pool, scans: scans, lh: lh, limiter: limiter, directApp: cfg.DirectAppID}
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

// HandleDeepLink shows a scanned QR code's scan page.
//
//	@Summary		QR scan page
//	@ID			qrDeepLink
//	@Description	Public. ACTIVE packet: records a REDIRECT scan (server-generated client_scan_key, redirect_target SCAN_PAGE) and answers an HTML page with the packet's merchant, title and number of products and one button per buyer app (active apps with a web address), the buyer's last pick first; each button links to /p/{id}/open. Bot/preview User-Agents and IPs over 60 scans/min get the page without a stored scan. DRAFT/PAUSED packets: 200 HTML "temporarily unavailable"; RETIRED: 410 HTML; unknown: 404 HTML (inactive views are logged as INACTIVE_PAGE scans).
//	@Tags			deep links
//	@Produce		html
//	@Param			id	path	string	true	"Packet id"
//	@Success		200	{string}	string	"Scan page, or the inactive packet page"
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
		scanID = h.record(c, id, scansvc.TargetScanPage, userAgent)
	}
	if h.directApp != "" && h.openDirect(c, id, scanID) {
		return
	}
	lastApp, _ := c.Cookie(lastAppCookie)
	view, err := h.scanPage(ctx, id, scanID, lastApp)
	if err != nil {
		h.lh.WithModule("redirectsvc").Err().Error(err).Log("scan page failed")
		renderPage(c, http.StatusServiceUnavailable, pageError)
		return
	}
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.Status(http.StatusOK)
	_ = scanTemplate.Execute(c.Writer, view)
}

// ---------------------------------------------------------------------------
// GET /p/:id/open
// ---------------------------------------------------------------------------

// HandleOpen opens the app the buyer picked on the scan page.
//
//	@Summary		Open an app from the scan page
//	@ID			qrOpenApp
//	@Description	Public. Notes app on the scan (the first pick only), remembers it in a cookie for the next scan page, and 302s to the app's QR page, {web_url}?packet_id={id}&scan_id={scan}. When the packet is no longer active or the app is no longer offered, 302s back to the scan page, which shows why.
//	@Tags			deep links
//	@Produce		html
//	@Param			id		path	string	true	"Packet id"
//	@Param			app		query	string	true	"App id, from the scan page"
//	@Param			scan	query	string	false	"Scan id, from the scan page"
//	@Success		302	"To the app's QR page, or back to the scan page"
//	@Failure		404	{string}	string	"Unknown packet page"
//	@Security
//	@Router			/p/{id}/open [get]
func (h *Handler) HandleOpen(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Robots-Tag", "noindex")

	id := c.Param("id")
	if !packetsvc.ValidPacketID(id) {
		renderPage(c, http.StatusNotFound, pageNotFound)
		return
	}
	ctx := c.Request.Context()
	// Relative to /p/{id}/open, wherever the service is mounted.
	back := "../" + id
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
	if !packet.Scannable() {
		c.Redirect(http.StatusFound, back)
		return
	}
	q := sqlc.New(h.pool)
	app, err := q.GetScanPageApp(ctx, c.Query("app"))
	if errors.Is(err, pgx.ErrNoRows) {
		c.Redirect(http.StatusFound, back)
		return
	}
	if err != nil {
		h.lh.WithModule("redirectsvc").Err().Error(err).Log("app lookup failed")
		renderPage(c, http.StatusServiceUnavailable, pageError)
		return
	}
	target, err := openURL(deref(app.WebBaseUrl), id, "")
	if err != nil {
		h.lh.WithModule("redirectsvc").Warn().Error(err).Log("app web address unusable: app " + app.ID)
		c.Redirect(http.StatusFound, back)
		return
	}
	// Remember the pick for this phone's next scan page.
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(lastAppCookie, app.ID, 365*24*60*60, "/", "", secureRequest(c), true)
	if scanID, err := uuid.Parse(c.Query("scan")); err == nil {
		// Telemetry only: the buyer goes on even if it fails.
		if err := q.SetScanApp(ctx, sqlc.SetScanAppParams{AppID: &app.ID, ID: scanID, PacketID: id}); err != nil {
			h.lh.WithModule("redirectsvc").Err().Error(err).Log("scan app update failed")
		}
		target, _ = openURL(deref(app.WebBaseUrl), id, scanID.String())
	}
	c.Redirect(http.StatusFound, target)
}

// openDirect sends the buyer straight to the DIRECT_APP_ID app's QR page,
// noting it on the scan. It reports false (nothing written) when the app is
// not offered or its address is unusable, so the scan page is shown instead.
func (h *Handler) openDirect(c *gin.Context, packetID, scanID string) bool {
	ctx := c.Request.Context()
	q := sqlc.New(h.pool)
	app, err := q.GetScanPageApp(ctx, h.directApp)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			h.lh.WithModule("redirectsvc").Err().Error(err).Log("direct app lookup failed")
		}
		return false
	}
	target, err := openURL(deref(app.WebBaseUrl), packetID, scanID)
	if err != nil {
		h.lh.WithModule("redirectsvc").Warn().Error(err).Log("direct app web address unusable: app " + app.ID)
		return false
	}
	if id, err := uuid.Parse(scanID); err == nil {
		// Telemetry only: the buyer goes on even if it fails.
		if err := q.SetScanApp(ctx, sqlc.SetScanAppParams{AppID: &app.ID, ID: id, PacketID: packetID}); err != nil {
			h.lh.WithModule("redirectsvc").Err().Error(err).Log("scan app update failed")
		}
	}
	c.Redirect(http.StatusFound, target)
	return true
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

// openURL is an app's QR page for one packet: webURL with packet_id and,
// when known, scan_id added to its query ("/" when it has no path).
func openURL(webURL, packetID, scanID string) (string, error) {
	u, err := url.Parse(webURL)
	if err != nil {
		return "", err
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", errors.New("not an http(s) URL: " + webURL)
	}
	q := u.Query()
	q.Set("packet_id", packetID)
	q.Del("scan_id")
	if scanID != "" {
		q.Set("scan_id", scanID)
	}
	if u.Path == "" {
		u.Path = "/"
	}
	u.RawQuery = q.Encode()
	u.Fragment = ""
	return u.String(), nil
}

// secureRequest reports whether the buyer reached qr-service over https
// (directly, or through a proxy that says so).
func secureRequest(c *gin.Context) bool {
	return c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https"
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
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
