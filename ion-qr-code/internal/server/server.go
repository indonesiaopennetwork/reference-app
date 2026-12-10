package server

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/alya/wscutils"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/auth"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/coverage"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/iphash"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/qrimage"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/redirectsvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/scansvc"
)

// Rate limits (spec §4.1). /p/:id never rejects -- over the limit it still
// redirects, it just stops logging scans for that IP.
const (
	scansPerIPPerMinute     = 30
	scansPerPacketPerMinute = 500
	redirectLogsPerIPPerMin = 60
)

// Limiters are the in-memory rate limiters, exposed so main can sweep them
// (internal/janitor).
type Limiters struct {
	ScanIP     *ratelimit.Limiter
	ScanPacket *ratelimit.Limiter
	RedirectIP *ratelimit.Limiter
}

// All returns every limiter.
func (l Limiters) All() []*ratelimit.Limiter {
	return []*ratelimit.Limiter{l.ScanIP, l.ScanPacket, l.RedirectIP}
}

// RegisterRoutes wires every qr-service endpoint to the Alya service.
//
// qr-service owns packet definitions, QR images and scan telemetry only; it
// never prices orders, holds Beckn state or handles payments.
//
// Public:
//
//	GET  /p/:id                                   → scan log + 302 to the web app (raw gin)
//	GET  /.well-known/apple-app-site-association  → iOS Universal Links (raw gin)
//	GET  /.well-known/assetlinks.json             → Android App Links (raw gin)
//	POST /api/v1/scans                            → idempotent, bot-filtered scan log
//
// Service-to-service (X-Service-Key, or an admin token):
//
//	GET  /api/v1/packets/:id
//
// Admin (Zitadel JWT with the ion_admin role):
//
//	POST /api/v1/packets, GET /api/v1/packets, PUT/DELETE /api/v1/packets/:id
//	POST /api/v1/packets/:id/{validate,pause,retire}
//	GET  /api/v1/packets/:id/qr.{png,svg}          (raw gin: binary body)
func RegisterRoutes(svc *service.Service, cfg *config.Config, authn *auth.Authenticator) Limiters {
	pool := svc.Database.(*pgxpool.Pool)
	lh := svc.LogHarbour

	limiters := Limiters{
		ScanIP:     ratelimit.New(scansPerIPPerMinute, time.Minute),
		ScanPacket: ratelimit.New(scansPerPacketPerMinute, time.Minute),
		RedirectIP: ratelimit.New(redirectLogsPerIPPerMin, time.Minute),
	}

	// Merchant coverage is checked by the buyer app (Beckn discover via its
	// ONIX adapter).
	cov := coverage.NewClient(cfg.CoverageURL, cfg.CoverageKey, cfg.CoverageTimeout)
	scans := scansvc.NewService(pool, lh, iphash.New(cfg.IPHashSecret))

	// Service identity at / and an alya-envelope 404 for unknown paths
	// (gin's default is a bare "404 page not found" text body).
	svc.RegisterRoute(http.MethodGet, "/", handleRoot)
	svc.Router.NoRoute(func(c *gin.Context) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrRouteNotFound, c.Request.Method+" "+c.Request.URL.Path)
	})

	// Health checks -- used by load balancers / k8s probes.
	svc.RegisterRoute(http.MethodGet, "/health", handleHealth)
	svc.RegisterRoute(http.MethodGet, "/ready", handleReady)

	registerDeepLinkRoutes(svc.Router, cfg, scans, svc, limiters)

	v1 := svc.Router.Group("/api/v1")
	registerScanRoutes(svc, v1, cfg, scans, limiters)
	registerPacketRoutes(svc, v1, pool, cfg, authn, cov)
	return limiters
}

// ---------------------------------------------------------------------------
// Deep links  (GET /p/:id, /.well-known/*)
// ---------------------------------------------------------------------------

func registerDeepLinkRoutes(r *gin.Engine, cfg *config.Config, scans *scansvc.Service, svc *service.Service, limiters Limiters) {
	h := redirectsvc.NewHandler(cfg, scans, svc.LogHarbour, limiters.RedirectIP)
	r.GET("/p/:id", h.HandleDeepLink)
	r.GET("/.well-known/apple-app-site-association", h.HandleAppleAppSiteAssociation)
	r.GET("/.well-known/assetlinks.json", h.HandleAssetLinks)
}

// ---------------------------------------------------------------------------
// Scans  (POST /api/v1/scans)
// ---------------------------------------------------------------------------

func registerScanRoutes(svc *service.Service, v1 *gin.RouterGroup, cfg *config.Config, scans *scansvc.Service, limiters Limiters) {
	h := scansvc.NewHandler(scans, svc.LogHarbour, limiters.ScanIP, limiters.ScanPacket)
	g := v1.Group("/scans")
	g.Use(scansvc.CORS(cfg.CORSAllowedOrigins))
	g.OPTIONS("", func(c *gin.Context) {
		// Preflight: scansvc.CORS has already replied 204 and aborted.
	})
	svc.RegisterRouteWithGroup(g, http.MethodPost, "", h.HandleCreate)
}

// ---------------------------------------------------------------------------
// Packets  (/api/v1/packets/*)
// ---------------------------------------------------------------------------

func registerPacketRoutes(svc *service.Service, v1 *gin.RouterGroup, pool *pgxpool.Pool, cfg *config.Config, authn *auth.Authenticator, cov *coverage.Client) {
	h := packetsvc.NewHandler(pool, cfg, svc.LogHarbour, cov)

	// Service-to-service read: X-Service-Key (or an admin token).
	read := v1.Group("/packets")
	read.Use(authn.RequireServiceKeyOrAdmin())
	svc.RegisterRouteWithGroup(read, http.MethodGet, "/:id", h.HandleGet)

	// Admin CRUD.
	admin := v1.Group("/packets")
	admin.Use(authn.RequireAdmin())
	svc.RegisterRouteWithGroup(admin, http.MethodPost, "", h.HandleCreate)
	svc.RegisterRouteWithGroup(admin, http.MethodGet, "", h.HandleList)
	svc.RegisterRouteWithGroup(admin, http.MethodPut, "/:id", h.HandleUpdate)
	svc.RegisterRouteWithGroup(admin, http.MethodDelete, "/:id", h.HandleDelete)
	svc.RegisterRouteWithGroup(admin, http.MethodPost, "/:id/validate", h.HandleValidate)
	svc.RegisterRouteWithGroup(admin, http.MethodPost, "/:id/pause", h.HandlePause)
	svc.RegisterRouteWithGroup(admin, http.MethodPost, "/:id/retire", h.HandleRetire)

	// QR images: binary bodies, so plain gin handlers.
	qr := qrimage.NewHandler(pool, cfg, svc.LogHarbour)
	admin.GET("/:id/qr.png", qr.HandlePNG)
	admin.GET("/:id/qr.svg", qr.HandleSVG)
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

// handleRoot identifies the service; qr-service has no web UI.
//
//	@Summary		Service info
//	@ID			getRoot
//	@Description	Identifies the service and points at the health check. qr-service is an API only; buyers reach it through GET /p/{id}.
//	@Tags			health
//	@Produce		json
//	@Success		200	{object}	RootResponse
//	@Security
//	@Router			/ [get]
func handleRoot(c *gin.Context, _ *service.Service) {
	c.JSON(http.StatusOK, wscutils.NewSuccessResponse(gin.H{
		"service": "qr-service",
		"message": "ION QR packet API. There is no web UI here; see /health, or open /p/{packet_id} for a scanned QR link.",
		"health":  "/health",
	}))
}

// handleHealth is the liveness probe.
//
//	@Summary		Health check
//	@ID			getHealth
//	@Description	Liveness probe. Always returns the alya success envelope with data {"status": "ok"}.
//	@Tags			health
//	@Produce		json
//	@Success		200	{object}	HealthResponse	"Service is up"
//	@Security
//	@Router			/health [get]
func handleHealth(c *gin.Context, _ *service.Service) {
	c.JSON(http.StatusOK, wscutils.NewSuccessResponse(gin.H{"status": "ok"}))
}

// handleReady is the readiness probe: the database must answer.
//
//	@Summary		Readiness check
//	@ID			getReady
//	@Description	Readiness probe: 200 when PostgreSQL answers a ping within 2s, else 503.
//	@Tags			health
//	@Produce		json
//	@Success		200	{object}	HealthResponse		"Ready"
//	@Failure		503	{object}	WscErrorResponse	"Database unreachable (database_error)"
//	@Security
//	@Router			/ready [get]
func handleReady(c *gin.Context, svc *service.Service) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()
	if err := svc.Database.(*pgxpool.Pool).Ping(ctx); err != nil {
		apierr.Send(c, http.StatusServiceUnavailable, apierr.MsgInternal, wscutils.ErrcodeDatabaseError)
		return
	}
	c.JSON(http.StatusOK, wscutils.NewSuccessResponse(gin.H{"status": "ok"}))
}
