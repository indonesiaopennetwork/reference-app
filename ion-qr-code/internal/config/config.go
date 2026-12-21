package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds all runtime configuration for qr-service.
// Values are read from environment variables (populated via .env in development).
type Config struct {
	AppPort string
	AppEnv  string

	// NetworkPort, when set, opens a second listener for the network API:
	// the qr/* Beckn messages seller and buyer apps send, which reach qr-service only
	// through its ONIX adapter (onix-qr). The adapter checks each message's
	// signature against the network registry before forwarding it here, so
	// this port must be reachable by the adapter alone -- never publish it.
	// Blank turns the network API off. Env: NETWORK_PORT
	NetworkPort string

	// OnixQRURL, when set, is the address of qr-service's ONIX adapter
	// (onix-qr) as seen from here, e.g. http://localhost:8089 for a sidecar.
	// qr-service then passes /qr/seller/* and /qr/buyer/* on its public port
	// to it unchanged, so apps' adapters reach onix-qr on qr-service's own
	// address (Cloud Run gives a service one public port). Blank: no such
	// paths (locally onix-qr is published on its own port). Env: ONIX_QR_URL
	OnixQRURL string

	DBHost     string
	DBPort     string
	DBName     string
	DBUser     string
	DBPassword string
	DBSSLMode  string

	// LogLevel controls the minimum priority emitted by logharbour.
	// Accepted values: debug2 | debug1 | debug0 | info | warn | err | crit | sec
	LogLevel string

	// Tenant* seed the default app's bap_tenants row at startup: the ION QR
	// console's (qr.ion.id), which admin tokens act as. Buyer apps need no
	// setup here: each is added the first time it sends a signed network
	// message (see NetworkPort). TenantWebBaseURL is the default app's web
	// address: the scan page (GET /p/:id) offers it, under TenantName, next
	// to the buyer apps the console lists, and opens it as
	// {TenantWebBaseURL}?packet_id=..&scan_id=.. The default app is Oleh-oleh,
	// ION QR's own checkout: the ION QR app's /order page.
	// Env: TENANT_ID, TENANT_NAME, TENANT_APP_SCHEME_URL, TENANT_WEB_BASE_URL
	TenantID           string
	TenantName         string
	TenantAppSchemeURL string
	TenantWebBaseURL   string

	// PublicBaseURL is the public origin this service is reachable on; QR
	// images encode {PublicBaseURL}/p/{packet_id}. It must be the domain the
	// iOS/Android apps claim for Universal/App Links. Env: PUBLIC_BASE_URL
	PublicBaseURL string

	// DirectAppID, when set, makes GET /p/:id skip the scan page: every scan
	// of an active packet goes straight to that app's web address (the same
	// redirect as the scan page's button). Empty (the default) shows the scan
	// page. If the app isn't active or has no web address, the scan page is
	// shown. Env: DIRECT_APP_ID
	DirectAppID string

	// ZitadelIssuer / ZitadelInternalURL work exactly as in bpp-application
	// (see internal/auth.NewVerifier): the issuer is the "iss" claim tokens
	// carry, the internal URL is what this container actually dials.
	// Env: ZITADEL_ISSUER, ZITADEL_INTERNAL_URL
	ZitadelIssuer      string
	ZitadelInternalURL string

	// ZitadelProjectID, when set, must appear in an admin token's "aud"
	// claim, so a role granted in some other Zitadel project can't unlock
	// this API. Env: ZITADEL_PROJECT_ID
	ZitadelProjectID string

	// AdminRole is the Zitadel project role required for packet admin APIs.
	// Env: ADMIN_ROLE (default ion_admin)
	AdminRole string

	// AdminDevToken lets local development call admin APIs with
	// "Authorization: Bearer <token>" when no Zitadel is configured. Refused
	// in production (see validate). Env: ADMIN_DEV_TOKEN
	AdminDevToken string

	// ServiceAPIKeys are the X-Service-Key credentials external apps use to
	// read packets (GET /api/v1/packets/:id). Env SERVICE_API_KEYS is a
	// comma-separated list of name:key pairs, e.g.
	// "bap-application:9f..,partner-x:a1..". The name only labels logs.
	ServiceAPIKeys map[string]string

	// CoverageURL is the buyer app's merchant coverage endpoint (e.g.
	// http://bap:8083/api/v1/qr/coverage), asked before a packet goes
	// ACTIVE. The buyer app runs the Beckn discover through its ONIX
	// adapter: qr-service has no Beckn identity of its own. Optional: when
	// empty, packets can still be saved as DRAFT and validation reports a
	// clear reason. Env: COVERAGE_BAP_URL
	CoverageURL string
	// CoverageKey is sent as X-Service-Key to CoverageURL (the buyer app's
	// QR_COVERAGE_KEY). Required with CoverageURL. Env: COVERAGE_BAP_KEY
	CoverageKey string
	// CoverageTimeout bounds a coverage check; a Beckn discover waits for
	// its async on_discover. Env: COVERAGE_BAP_TIMEOUT (Go duration,
	// default 75s)
	CoverageTimeout time.Duration

	// RequireCoverageForActivation, when true (the default), refuses to move
	// a packet to ACTIVE unless the buyer app confirmed merchant coverage.
	// Set REQUIRE_COVERAGE_FOR_ACTIVATION=false in local/dev to activate
	// with a warning when the check is unset or unreachable.
	RequireCoverageForActivation bool

	// IPHashSecret keys the rotating-salt client IP hash stored on
	// packet_scan (salt rotates daily; hashes are purged after 90 days).
	// Required in production. Env: IP_HASH_SECRET
	IPHashSecret string

	// TrustedProxies are the proxy CIDRs/IPs whose X-Forwarded-For gin
	// trusts when resolving the client IP (rate limits, IP hash). Empty means
	// trust none and use the TCP peer address. Env: TRUSTED_PROXIES
	TrustedProxies []string

	// CORSAllowedOrigins may call the public POST /api/v1/scans directly from
	// a browser. Defaults to TenantWebBaseURL's origin. Env: CORS_ALLOWED_ORIGINS
	CORSAllowedOrigins []string

	// Universal/App Link domain verification served from /.well-known/*.
	// AppleAppIDs are "<TeamID>.<BundleID>" values; Android needs the package
	// name and its signing-cert SHA-256 fingerprints. Each file returns 404
	// while its settings are empty. Env: APPLE_APP_IDS, ANDROID_PACKAGE_NAME,
	// ANDROID_SHA256_CERT_FINGERPRINTS
	AppleAppIDs                   []string
	AndroidPackageName            string
	AndroidSHA256CertFingerprints []string
}

// Load reads all config values from the environment and returns a validated Config.
func Load() (*Config, error) {
	cfg := &Config{
		AppPort: getEnv("APP_PORT", "8088"),
		AppEnv:  getEnv("APP_ENV", "development"),

		NetworkPort: os.Getenv("NETWORK_PORT"),
		OnixQRURL:   strings.TrimRight(os.Getenv("ONIX_QR_URL"), "/"),

		DBHost:     getEnv("DB_HOST", "localhost"),
		DBPort:     getEnv("DB_PORT", "5442"),
		DBName:     getEnv("DB_NAME", "qr_db"),
		DBUser:     getEnv("DB_USER", "postgres"),
		DBPassword: os.Getenv("DB_PASSWORD"),
		DBSSLMode:  getEnv("DB_SSLMODE", "disable"),

		LogLevel: getEnv("LOG_LEVEL", "info"),

		TenantID:           getEnv("TENANT_ID", "ion-ref-bap"),
		TenantName:         getEnv("TENANT_NAME", "Oleh-oleh"),
		TenantAppSchemeURL: getEnv("TENANT_APP_SCHEME_URL", "ion://"),
		TenantWebBaseURL:   strings.TrimRight(getEnv("TENANT_WEB_BASE_URL", "http://localhost:3005/order"), "/"),

		PublicBaseURL: strings.TrimRight(getEnv("PUBLIC_BASE_URL", "http://localhost:8088"), "/"),
		DirectAppID:   strings.TrimSpace(os.Getenv("DIRECT_APP_ID")),

		ZitadelIssuer:      os.Getenv("ZITADEL_ISSUER"),
		ZitadelInternalURL: os.Getenv("ZITADEL_INTERNAL_URL"),
		ZitadelProjectID:   os.Getenv("ZITADEL_PROJECT_ID"),
		AdminRole:          getEnv("ADMIN_ROLE", "ion_admin"),
		AdminDevToken:      os.Getenv("ADMIN_DEV_TOKEN"),

		CoverageURL:                  strings.TrimRight(os.Getenv("COVERAGE_BAP_URL"), "/"),
		CoverageKey:                  os.Getenv("COVERAGE_BAP_KEY"),
		RequireCoverageForActivation: !strings.EqualFold(os.Getenv("REQUIRE_COVERAGE_FOR_ACTIVATION"), "false"),

		IPHashSecret: os.Getenv("IP_HASH_SECRET"),

		TrustedProxies:     splitList(os.Getenv("TRUSTED_PROXIES")),
		CORSAllowedOrigins: splitList(os.Getenv("CORS_ALLOWED_ORIGINS")),

		AppleAppIDs:                   splitList(os.Getenv("APPLE_APP_IDS")),
		AndroidPackageName:            os.Getenv("ANDROID_PACKAGE_NAME"),
		AndroidSHA256CertFingerprints: splitList(os.Getenv("ANDROID_SHA256_CERT_FINGERPRINTS")),
	}
	if cfg.ZitadelInternalURL == "" {
		cfg.ZitadelInternalURL = cfg.ZitadelIssuer
	}

	timeout, err := time.ParseDuration(getEnv("COVERAGE_BAP_TIMEOUT", "75s"))
	if err != nil || timeout <= 0 {
		return nil, fmt.Errorf("COVERAGE_BAP_TIMEOUT must be a positive Go duration (e.g. 75s), got %q", os.Getenv("COVERAGE_BAP_TIMEOUT"))
	}
	cfg.CoverageTimeout = timeout
	if cfg.CoverageURL != "" && cfg.CoverageKey == "" {
		return nil, fmt.Errorf("COVERAGE_BAP_KEY is required when COVERAGE_BAP_URL is set")
	}

	keys, err := parseServiceKeys(os.Getenv("SERVICE_API_KEYS"))
	if err != nil {
		return nil, err
	}
	cfg.ServiceAPIKeys = keys

	if len(cfg.CORSAllowedOrigins) == 0 {
		if origin, err := originOf(cfg.TenantWebBaseURL); err == nil {
			cfg.CORSAllowedOrigins = []string{origin}
		}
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

// IsProduction reports whether the application is running in production mode.
func (c *Config) IsProduction() bool {
	return c.AppEnv == "production"
}

// DeepLinkURL is the URL a packet's QR code encodes.
func (c *Config) DeepLinkURL(packetID string) string {
	return c.PublicBaseURL + "/p/" + packetID
}

func (c *Config) validate() error {
	if c.DBName == "" {
		return fmt.Errorf("DB_NAME is required")
	}
	if c.DBUser == "" {
		return fmt.Errorf("DB_USER is required")
	}
	if c.TenantID == "" {
		return fmt.Errorf("TENANT_ID is required")
	}
	if c.NetworkPort != "" {
		if port, err := strconv.Atoi(c.NetworkPort); err != nil || port < 1 || port > 65535 || c.NetworkPort == c.AppPort {
			return fmt.Errorf("NETWORK_PORT must be a port number other than APP_PORT, got %q", c.NetworkPort)
		}
	}
	if c.OnixQRURL != "" {
		if _, err := originOf(c.OnixQRURL); err != nil {
			return fmt.Errorf("ONIX_QR_URL must be an absolute http(s) URL, got %q", c.OnixQRURL)
		}
	}
	for name, raw := range map[string]string{
		"TENANT_WEB_BASE_URL": c.TenantWebBaseURL,
		"PUBLIC_BASE_URL":     c.PublicBaseURL,
	} {
		if _, err := originOf(raw); err != nil {
			return fmt.Errorf("%s must be an absolute http(s) URL, got %q", name, raw)
		}
	}
	if c.CoverageURL != "" {
		if _, err := originOf(c.CoverageURL); err != nil {
			return fmt.Errorf("COVERAGE_BAP_URL must be an absolute http(s) URL, got %q", c.CoverageURL)
		}
	}
	if c.ZitadelIssuer == "" && c.AdminDevToken == "" {
		return fmt.Errorf("set ZITADEL_ISSUER (or, outside production only, ADMIN_DEV_TOKEN) to protect the admin API")
	}
	if c.IsProduction() {
		if c.ZitadelIssuer == "" {
			return fmt.Errorf("ZITADEL_ISSUER is required in production")
		}
		if c.AdminDevToken != "" {
			return fmt.Errorf("ADMIN_DEV_TOKEN must not be set in production")
		}
		if len(c.IPHashSecret) < 32 {
			return fmt.Errorf("IP_HASH_SECRET of at least 32 characters is required in production")
		}
		for name, key := range c.ServiceAPIKeys {
			if len(key) < 32 {
				return fmt.Errorf("SERVICE_API_KEYS: key for %q must be at least 32 characters in production", name)
			}
		}
	}
	return nil
}

// parseServiceKeys parses "name:key,name2:key2". A bare "key" entry is
// accepted and labelled key-<n>.
func parseServiceKeys(raw string) (map[string]string, error) {
	keys := map[string]string{}
	for i, entry := range splitList(raw) {
		name, key, found := strings.Cut(entry, ":")
		if !found {
			name, key = fmt.Sprintf("key-%d", i+1), entry
		}
		name, key = strings.TrimSpace(name), strings.TrimSpace(key)
		if name == "" || key == "" {
			return nil, fmt.Errorf("SERVICE_API_KEYS entry %d must be name:key", i+1)
		}
		if _, dup := keys[name]; dup {
			return nil, fmt.Errorf("SERVICE_API_KEYS has duplicate name %q", name)
		}
		keys[name] = key
	}
	return keys, nil
}

func originOf(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("not an absolute http(s) URL: %q", raw)
	}
	return u.Scheme + "://" + u.Host, nil
}

func splitList(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
