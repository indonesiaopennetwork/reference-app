package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/logharbour/logharbour"

	dbsqlc "github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/auth"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/janitor"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/server"
)

// shutdownTimeout bounds how long in-flight requests get to finish on SIGTERM.
const shutdownTimeout = 15 * time.Second

// janitorInterval is how often housekeeping (IP-hash purge, limiter sweep) runs.
const janitorInterval = time.Hour

// API documentation (swag) -- regenerate docs/api/qr-service.yaml with `task docs:api`.
//
//	@title						ION QR Service API
//	@version					1.0
//	@description				qr-service owns QR packet definitions, QR images and scan telemetry for ION hyperlocal discovery. It never prices orders, holds Beckn state or handles payments. JSON APIs use the alya envelope: requests {"data": {...}}, responses {"status", "data", "messages"}. GET /p/{id}, /.well-known/* and the QR image endpoints return raw bodies.
//	@BasePath					/
//	@securityDefinitions.apikey	BearerAuth
//	@in							header
//	@name						Authorization
//	@description				Zitadel access token, as "Bearer <token>", carrying the admin project role (ADMIN_ROLE, default ion_admin).
//	@securityDefinitions.apikey	ServiceKey
//	@in							header
//	@name						X-Service-Key
//	@description				Service-to-service key from SERVICE_API_KEYS.
func main() {
	// Load .env in non-production environments.
	// In production, variables are injected by the orchestrator (k8s, etc.).
	if err := godotenv.Load(); err != nil {
		// Not fatal — env vars may already be set in the environment.
		fmt.Fprintln(os.Stderr, "no .env file found, using process environment")
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "config error: %v\n", err)
		os.Exit(1)
	}

	// --- Logging ---------------------------------------------------------
	lctx := logharbour.NewLoggerContext(logLevel(cfg.LogLevel))
	lh := logharbour.NewLogger(lctx, "qr-service", os.Stdout)
	lh.WithModule("main").Log("qr-service starting")

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// --- Database --------------------------------------------------------
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL())
	if err != nil {
		lh.WithModule("main").Crit().Error(err).Log("failed to create database pool")
		os.Exit(1)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		lh.WithModule("main").Crit().Error(err).Log("database ping failed")
		os.Exit(1)
	}
	lh.WithModule("main").Log("database connected")

	// --- Tenant seed -------------------------------------------------------
	// The default app (TENANT_ID): the ION QR console's, which admin tokens
	// act as. Buyer apps are added on their first signed network message.
	if err := registerTenant(ctx, pool, cfg); err != nil {
		lh.WithModule("main").Crit().Error(err).Log("failed to register tenant")
		os.Exit(1)
	}
	lh.WithModule("main").Log("tenant registered: " + cfg.TenantID)

	// --- Admin auth --------------------------------------------------------
	var verifier *auth.Verifier
	if cfg.ZitadelIssuer != "" {
		// Zitadel can still be finishing first-boot in local dev; retry.
		verifier, err = newAuthVerifierWithRetry(ctx, cfg.ZitadelIssuer, cfg.ZitadelInternalURL, 10, 3*time.Second)
		if err != nil {
			lh.WithModule("main").Crit().Error(err).Log("failed to reach Zitadel for token verification")
			os.Exit(1)
		}
		lh.WithModule("main").Log("Zitadel token verifier ready")
	} else {
		lh.WithModule("main").Warn().Log("ZITADEL_ISSUER unset: admin API accepts only ADMIN_DEV_TOKEN (development only)")
	}
	if cfg.CoverageURL == "" {
		lh.WithModule("main").Warn().Log("COVERAGE_BAP_URL unset: packets can be saved as DRAFT, but coverage validation is unavailable")
	}
	if len(cfg.ServiceAPIKeys) == 0 {
		lh.WithModule("main").Warn().Log("SERVICE_API_KEYS unset: no external service can read packets")
	}

	// --- HTTP server -----------------------------------------------------
	if cfg.IsProduction() {
		gin.SetMode(gin.ReleaseMode)
	}
	apierr.Init()

	r := gin.New()
	r.Use(gin.Recovery())
	// Only trust X-Forwarded-For from configured proxies; otherwise the
	// client IP (rate limits, IP hash) is the TCP peer.
	if err := r.SetTrustedProxies(cfg.TrustedProxies); err != nil {
		lh.WithModule("main").Crit().Error(err).Log("invalid TRUSTED_PROXIES")
		os.Exit(1)
	}

	svc := service.NewService(r).
		WithLogHarbour(lh).
		WithDatabase(pool)

	limiters := server.RegisterRoutes(svc, cfg, auth.NewAuthenticator(cfg, verifier))

	jctx, stopJanitor := context.WithCancel(context.Background())
	janitorDone := make(chan struct{})
	go func() {
		defer close(janitorDone)
		janitor.Run(jctx, pool, lh, janitorInterval, limiters.All()...)
	}()

	srv := &http.Server{
		Addr:              ":" + cfg.AppPort,
		Handler:           r,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	serverErr := make(chan error, 2)
	go func() {
		lh.WithModule("main").Log("server listening on " + srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErr <- err
		}
	}()

	// The network API: buyer apps' qr/* messages, forwarded by qr-service's
	// ONIX adapter (onix-qr) once it has verified their signatures. Its own
	// port, reachable by the adapter alone.
	var netSrv *http.Server
	if cfg.NetworkPort != "" {
		netSrv = &http.Server{
			Addr:              ":" + cfg.NetworkPort,
			Handler:           server.NetworkRouter(pool, cfg, lh, limiters.ScanPacket),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       15 * time.Second,
			WriteTimeout:      90 * time.Second, // publish waits for the coverage check
			IdleTimeout:       120 * time.Second,
		}
		go func() {
			lh.WithModule("main").Log("network API listening on " + netSrv.Addr)
			if err := netSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serverErr <- err
			}
		}()
	} else {
		lh.WithModule("main").Warn().Log("NETWORK_PORT unset: buyer apps can't reach qr-service over the network")
	}

	// --- Graceful shutdown -----------------------------------------------
	select {
	case err := <-serverErr:
		if err != nil {
			lh.WithModule("main").Crit().Error(err).Log("server stopped")
		}
	case <-ctx.Done():
		lh.WithModule("main").Log("shutdown signal received, draining requests")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		lh.WithModule("main").Err().Error(err).Log("graceful shutdown incomplete")
	}
	if netSrv != nil {
		if err := netSrv.Shutdown(shutdownCtx); err != nil {
			lh.WithModule("main").Err().Error(err).Log("network API shutdown incomplete")
		}
	}
	stopJanitor()
	<-janitorDone
	lh.WithModule("main").Log("qr-service stopped")
}

// registerTenant upserts the default app's row from config.
func registerTenant(ctx context.Context, pool *pgxpool.Pool, cfg *config.Config) error {
	return dbsqlc.New(pool).UpsertTenant(ctx, dbsqlc.UpsertTenantParams{
		ID:           cfg.TenantID,
		Name:         cfg.TenantName,
		AppSchemeUrl: &cfg.TenantAppSchemeURL,
		WebBaseUrl:   &cfg.TenantWebBaseURL,
	})
}

// newAuthVerifierWithRetry retries Zitadel's OIDC discovery fetch, since a
// freshly-started Zitadel can take a while to finish first-instance setup.
func newAuthVerifierWithRetry(ctx context.Context, issuer, internalURL string, attempts int, delay time.Duration) (*auth.Verifier, error) {
	var lastErr error
	for i := 0; i < attempts; i++ {
		v, err := auth.NewVerifier(ctx, issuer, internalURL)
		if err == nil {
			return v, nil
		}
		lastErr = err
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
	}
	return nil, lastErr
}

// logLevel maps the LOG_LEVEL env string to a logharbour priority constant.
func logLevel(level string) logharbour.LogPriority {
	switch level {
	case "debug2":
		return logharbour.Debug2
	case "debug1":
		return logharbour.Debug1
	case "debug0":
		return logharbour.Debug0
	case "warn":
		return logharbour.Warn
	case "err":
		return logharbour.Err
	case "crit":
		return logharbour.Crit
	case "sec":
		return logharbour.Sec
	default:
		return logharbour.Info
	}
}
