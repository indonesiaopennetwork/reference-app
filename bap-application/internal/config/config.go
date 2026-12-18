package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

const (
	// DiscoverMethodGet selects ClientService.DiscoverSync — direct to
	// discovery-service, bypassing onix-bap.
	DiscoverMethodGet = "GET"
	// DiscoverMethodPost selects ClientService.Discover — the real async
	// Beckn contract, routed through onix-bap like every other action.
	DiscoverMethodPost = "POST"

	// PaymentModeDirect is the stand-in payment: placing an order confirms
	// it at once with a mock gateway reference, no real payment taken.
	PaymentModeDirect = "direct"
	// PaymentModeDoku sends the buyer to DOKU Checkout; confirm fires only
	// once DOKU's notification reports the payment paid.
	PaymentModeDoku = "doku"
)

// Config holds all runtime configuration for the BAP application.
type Config struct {
	AppPort string
	AppEnv  string

	DBHost     string
	DBPort     string
	DBName     string
	DBUser     string
	DBPassword string
	DBSSLMode  string

	LogLevel string

	// Beckn network identity for this BAP.
	BapID     string // Subscriber ID registered on the Beckn network
	BapURI    string // Callback URL the BAP exposes (where BPP sends on_* callbacks)
	NetworkID string // Beckn network identifier

	// BPP identity — used inside the Beckn context fields (bppId / bppUri).
	BppID  string // BPP subscriber ID  (context.bppId)
	BppURI string // BPP receiver URL   (context.bppUri, e.g. https://bpptest.remiges.tech/bpp/receiver)

	// BapCallerURL is the ONIX BAP caller base URL the BAP actually POSTs to.
	// The action is appended: <BapCallerURL>/select, <BapCallerURL>/init,
	// <BapCallerURL>/discover, etc. — clientsvc.ClientService.Discover (the
	// async path, POST /api/v1/discover) goes through this same
	// adapter-mediated path (sendToBPP) as every other action; onix-bap
	// signs the outbound request and its bapTxnReceiver verifies the
	// on_discover callback against the network registry, same as any
	// other on_* callback. This is intentionally different from BppURI,
	// which stays in the Beckn context.
	BapCallerURL string

	// CDSDiscoverURL is the full URL of discovery-service's own /discover
	// endpoint, called DIRECTLY — bypassing onix-bap entirely. Used only
	// by clientsvc.ClientService.DiscoverSync (selected when
	// DiscoverMethod is "GET"), kept alongside the async, onix-routed
	// Discover ("POST") as a fast, reliable fallback: it doesn't depend
	// on discovery-service's identity being resolvable through onix-bap's
	// network registry (see discovery-service/CONTEXT.md D20/D21), at the
	// cost of not being the spec's real adapter-mediated topology.
	// Example: http://discovery-service:8087/discover. Leave blank in
	// environments without a live discovery service (returns an empty
	// catalog list, only relevant when DiscoverMethod is "GET").
	CDSDiscoverURL string

	// DiscoverMethod selects which of the two discover implementations
	// GET /api/v1/discover actually calls — exactly one is active at a
	// time. "GET" (DiscoverMethodGet, the default) → DiscoverSync, direct
	// to discovery-service. "POST" (DiscoverMethodPost) → Discover, the
	// real async contract via onix-bap. Named after the HTTP method each
	// implementation used before this switch existed, not the method the
	// browser sends — the browser-facing route is always a plain GET
	// either way. Env: DISCOVER_METHOD.
	DiscoverMethod string

	// BapPrivateKey is the base64-encoded Ed25519 private key (64 bytes) or seed (32 bytes)
	// used to sign outbound Beckn requests. Required when CDSDiscoverURL is set
	// (DiscoverSync signs for itself, since it bypasses onix-bap's own signing).
	// Env: BAP_PRIVATE_KEY
	BapPrivateKey string

	// BapKeyID is the Beckn signing key identifier in the format
	// "<subscriberID>|<uniqueKeyID>|ed25519". Env: BAP_KEY_ID
	BapKeyID string

	// ZitadelIssuer/ZitadelInternalURL configure the optional buyer-token
	// verifier (see internal/auth) -- the same Zitadel app that gates the
	// seller flow in bpp-application. Unlike bpp, a missing/unreachable
	// Zitadel here is not fatal: buyer auth is a non-blocking, best-effort
	// identity resolution, not a hard requirement to serve traffic.
	ZitadelIssuer      string
	ZitadelInternalURL string

	// ReconcileBeforeWindow lets every open paid contract be sent to
	// /reconcile right away, without waiting for its settlement window to
	// pass (for testing). Set by RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW=false;
	// the default (true) waits. It only affects sending: a BAP answering a
	// /reconcile still rejects contracts whose window hasn't passed.
	ReconcileBeforeWindow bool

	// SettlementAccount* is this BAP's bank account for PJP payouts (the
	// commission the seller pays it), declared in init as a settlementAccounts entry on the
	// settlement object with holderRole BAP. Env: SETTLEMENT_BANK_CODE,
	// SETTLEMENT_ACCOUNT_NUMBER, SETTLEMENT_ACCOUNT_NAME.
	SettlementBankCode      string
	SettlementAccountNumber string
	SettlementAccountName   string

	// QR packet checkout (internal/qrsvc). A buyer scans a packet QR printed
	// by ion-qr-code's qr-service and lands on bap-frontend with
	// ?packet_id=&scan_id=; this BAP reads the packet from qr-service,
	// finds a nearby merchant through discover, and runs the normal
	// select → init → confirm flow (payment is not part of it yet).
	//
	// QRServiceURL is qr-service's base URL (e.g. http://qr-service:8088).
	// Blank disables every /api/v1/qr route (503 QR_NOT_CONFIGURED).
	// Env: QR_SERVICE_URL.
	QRServiceURL string
	// QRServiceKey is this BAP's X-Service-Key for qr-service's
	// GET /api/v1/packets/:id (one of qr-service's SERVICE_API_KEYS).
	// Env: QR_SERVICE_KEY.
	QRServiceKey string
	// QRViaAdapter sends this BAP's own qr-service calls -- packet reads,
	// scan reports and order reports -- as signed qr/* network messages
	// through onix-bap (BapCallerURL), which signs them with the BAP's
	// network key; qr-service's ONIX adapter (onix-qr) verifies them against
	// the registry. That is how every buyer app on the network reaches
	// qr-service. False keeps the direct calls (QRServiceURL +
	// QRServiceKey) and sends no order reports. The packet console's admin
	// calls (QRAdminToken) are unaffected. Env: QR_VIA_ADAPTER.
	QRViaAdapter bool
	// QRAdminToken, when set, is the bearer token this BAP sends to
	// qr-service's admin APIs on behalf of the packet console
	// (oleh-oleh-frontend). Blank forwards the caller's own bearer token instead,
	// which then needs qr-service's ion_admin role. Env: QR_ADMIN_TOKEN.
	QRAdminToken string
	// QRConsoleKey, when set, is a shared access key that opens the packet
	// console without a Zitadel login: /api/v1/qr/admin/* and
	// /api/v1/qr/packet-orders/* accept a matching X-QR-Console-Key header
	// in place of a logged-in user. It needs QRAdminToken, since there is
	// then no user token to forward to qr-service. Blank = login only.
	// Env: QR_CONSOLE_KEY.
	QRConsoleKey string
	// QRAllowUnlocatedMerchants lets merchants whose catalog states no
	// provider location (availableAt geo) serve a packet, ranked after the
	// located ones with an unknown distance. Default true, since
	// bpp-frontend's publish doesn't send a location yet. Env:
	// QR_ALLOW_UNLOCATED_MERCHANTS=false to require one.
	QRAllowUnlocatedMerchants bool
	// QRDemoEnabled lets a QR scan ask for a demo scenario (the scan
	// simulator's "Demo" options): this BAP then plays the merchants itself,
	// with no discover / select / init / confirm, so the buyer flow can be
	// tried without a working Beckn network. Off unless QR_DEMO_ENABLED=true.
	QRDemoEnabled bool
	// QRDiscoverMethod is how QR resolve (and the coverage check it answers
	// for qr-service) runs discover. "POST" (the default) is the Beckn
	// discover -> on_discover exchange through onix-bap, like every other
	// action. "GET" is the direct, adapter-less shortcut the shop can use
	// (see DiscoverMethod); for local testing only. Env: QR_DISCOVER_METHOD.
	QRDiscoverMethod string
	// QRCoverageKey authenticates qr-service's merchant coverage check
	// (POST /api/v1/qr/coverage, header X-Service-Key): qr-service is not a
	// network participant, so it asks this BAP, which runs the Beckn discover.
	// Blank turns the endpoint off. Env: QR_COVERAGE_KEY.
	QRCoverageKey string
	// DokuClientID/DokuSecretKey authenticate this app to DOKU Checkout
	// (https://developers.doku.com/accept-payments/doku-checkout) -- from
	// the DOKU Back Office. Env: DOKU_CLIENT_ID, DOKU_SECRET_KEY. Left
	// empty, InitiatePayment fails with a clear error rather than this app
	// refusing to start -- an environment that hasn't set up DOKU yet
	// should still serve every other route.
	DokuClientID  string
	DokuSecretKey string

	// DokuBaseURL is DOKU's API host: sandbox by default
	// (https://api-sandbox.doku.com), or https://api.doku.com in
	// production. Env: DOKU_BASE_URL.
	DokuBaseURL string

	// DokuNotificationPath is the path DOKU is configured (in the Back
	// Office) to POST its payment notification to -- used as the
	// Request-Target signature component when verifying that notification
	// (see internal/dokusvc.Client.VerifyNotification), not as the actual
	// route registration (that's server.go's own
	// "/api/webhook/doku-notification"). Env: DOKU_NOTIFICATION_PATH.
	DokuNotificationPath string

	// DokuCallbackBaseURL is this BAP's own public frontend origin, used to
	// build DOKU's order.callback_url/callback_url_result (where DOKU sends
	// the buyer's browser back to -- see internal/dokusvc.CheckoutRequest).
	// Env: DOKU_CALLBACK_BASE_URL.
	DokuCallbackBaseURL string

	// DokuHoldSettlement sends additional_info.hold_settlement=true on every
	// DOKU Checkout request, so DOKU holds the funds until they're released.
	// On unless set to "false". Env: DOKU_HOLD_SETTLEMENT.
	DokuHoldSettlement bool

	// PaymentMode picks how an order is paid: PaymentModeDirect (default)
	// or PaymentModeDoku. Env: PAYMENT_MODE.
	PaymentMode string
}

// Load reads all config values from the environment and returns a validated Config.
func Load() (*Config, error) {
	cfg := &Config{
		AppPort: getEnv("APP_PORT", "8083"),
		AppEnv:  getEnv("APP_ENV", "development"),

		DBHost:     getEnv("DB_HOST", "localhost"),
		DBPort:     getEnv("DB_PORT", "5432"),
		DBName:     getEnv("DB_NAME", "bap"),
		DBUser:     getEnv("DB_USER", "postgres"),
		DBPassword: os.Getenv("DB_PASSWORD"),
		DBSSLMode:  getEnv("DB_SSLMODE", "disable"),

		LogLevel: getEnv("LOG_LEVEL", "info"),

		BapID:     os.Getenv("BAP_ID"),
		BapURI:    os.Getenv("BAP_URI"),
		NetworkID: os.Getenv("NETWORK_ID"),

		BppID:        os.Getenv("BPP_ID"),
		BppURI:       os.Getenv("BPP_URI"),
		BapCallerURL: getEnv("BAP_CALLER_URL", os.Getenv("ADAPTER_URL")),

		CDSDiscoverURL: os.Getenv("CDS_DISCOVER_URL"),
		DiscoverMethod: strings.ToUpper(getEnv("DISCOVER_METHOD", DiscoverMethodGet)),

		BapPrivateKey: os.Getenv("BAP_PRIVATE_KEY"),
		BapKeyID:      os.Getenv("BAP_KEY_ID"),

		ZitadelIssuer:      getEnv("ZITADEL_ISSUER", "http://localhost:8090"),
		ZitadelInternalURL: os.Getenv("ZITADEL_INTERNAL_URL"),

		ReconcileBeforeWindow:   strings.EqualFold(os.Getenv("RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW"), "false"),
		SettlementBankCode:      getEnv("SETTLEMENT_BANK_CODE", "MANDIRI"),
		SettlementAccountNumber: getEnv("SETTLEMENT_ACCOUNT_NUMBER", "1370000000001"),
		SettlementAccountName:   os.Getenv("SETTLEMENT_ACCOUNT_NAME"),

		QRServiceURL:              strings.TrimRight(os.Getenv("QR_SERVICE_URL"), "/"),
		QRServiceKey:              os.Getenv("QR_SERVICE_KEY"),
		QRViaAdapter:              strings.EqualFold(os.Getenv("QR_VIA_ADAPTER"), "true"),
		QRAdminToken:              os.Getenv("QR_ADMIN_TOKEN"),
		QRConsoleKey:              os.Getenv("QR_CONSOLE_KEY"),
		QRAllowUnlocatedMerchants: !strings.EqualFold(os.Getenv("QR_ALLOW_UNLOCATED_MERCHANTS"), "false"),
		QRDemoEnabled:             strings.EqualFold(os.Getenv("QR_DEMO_ENABLED"), "true"),
		QRDiscoverMethod:          strings.ToUpper(getEnv("QR_DISCOVER_METHOD", DiscoverMethodPost)),
		QRCoverageKey:             os.Getenv("QR_COVERAGE_KEY"),
		DokuClientID:              os.Getenv("DOKU_CLIENT_ID"),
		DokuSecretKey:             os.Getenv("DOKU_SECRET_KEY"),
		DokuBaseURL:               getEnv("DOKU_BASE_URL", "https://api-sandbox.doku.com"),
		DokuNotificationPath:      getEnv("DOKU_NOTIFICATION_PATH", "/api/webhook/doku-notification"),
		DokuCallbackBaseURL:       os.Getenv("DOKU_CALLBACK_BASE_URL"),
		DokuHoldSettlement:        !strings.EqualFold(os.Getenv("DOKU_HOLD_SETTLEMENT"), "false"),
		PaymentMode:               strings.ToLower(strings.TrimSpace(getEnv("PAYMENT_MODE", PaymentModeDirect))),
	}

	if cfg.SettlementAccountName == "" {
		cfg.SettlementAccountName = cfg.BapID
	}

	if cfg.ZitadelInternalURL == "" {
		cfg.ZitadelInternalURL = cfg.ZitadelIssuer
	}

	if err := cfg.validate(); err != nil {
		return nil, err
	}

	return cfg, nil
}

// DatabaseURL builds a pgx-compatible DSN from the config fields.
func (c *Config) DatabaseURL() string {
	return fmt.Sprintf(
		"host=%s port=%s dbname=%s user=%s password=%s sslmode=%s",
		c.DBHost, c.DBPort, c.DBName, c.DBUser, c.DBPassword, c.DBSSLMode,
	)
}

// DBPortInt returns the DB port as an integer.
func (c *Config) DBPortInt() int {
	p, _ := strconv.Atoi(c.DBPort)
	return p
}

// IsProduction reports whether the application is running in production mode.
func (c *Config) IsProduction() bool {
	return c.AppEnv == "production"
}

func (c *Config) validate() error {
	if c.DBName == "" {
		return fmt.Errorf("DB_NAME is required")
	}
	if c.DBUser == "" {
		return fmt.Errorf("DB_USER is required")
	}
	if c.BapID == "" {
		return fmt.Errorf("BAP_ID is required")
	}
	if c.BapURI == "" {
		return fmt.Errorf("BAP_URI is required")
	}
	if c.NetworkID == "" {
		return fmt.Errorf("NETWORK_ID is required")
	}
	if c.BppID == "" {
		return fmt.Errorf("BPP_ID is required")
	}
	if c.BppURI == "" {
		return fmt.Errorf("BPP_URI is required")
	}
	if c.BapCallerURL == "" {
		return fmt.Errorf("BAP_CALLER_URL is required")
	}
	if c.DiscoverMethod != DiscoverMethodGet && c.DiscoverMethod != DiscoverMethodPost {
		return fmt.Errorf("DISCOVER_METHOD must be %q or %q, got %q", DiscoverMethodGet, DiscoverMethodPost, c.DiscoverMethod)
	}
	if c.QRDiscoverMethod != DiscoverMethodGet && c.QRDiscoverMethod != DiscoverMethodPost {
		return fmt.Errorf("QR_DISCOVER_METHOD must be %q or %q, got %q", DiscoverMethodGet, DiscoverMethodPost, c.QRDiscoverMethod)
	}
	if c.PaymentMode != PaymentModeDirect && c.PaymentMode != PaymentModeDoku {
		return fmt.Errorf("PAYMENT_MODE must be %q or %q, got %q", PaymentModeDirect, PaymentModeDoku, c.PaymentMode)
	}
	return nil
}

// UsesDoku reports whether orders are paid through DOKU Checkout rather
// than the direct (mock) payment.
func (c *Config) UsesDoku() bool {
	return c.PaymentMode == PaymentModeDoku
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
