package config

import (
	"strings"
	"testing"
)

func setEnv(t *testing.T, kv map[string]string) {
	for k, v := range kv {
		t.Setenv(k, v)
	}
}

func TestLoad_DevDefaults(t *testing.T) {
	setEnv(t, map[string]string{
		"ADMIN_DEV_TOKEN":     "dev",
		"SERVICE_API_KEYS":    "bap-application:abc, bare-key",
		"TENANT_WEB_BASE_URL": "https://app.ion.example/",
	})
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ServiceAPIKeys["bap-application"] != "abc" || cfg.ServiceAPIKeys["key-2"] != "bare-key" {
		t.Fatalf("service keys = %v", cfg.ServiceAPIKeys)
	}
	if len(cfg.CORSAllowedOrigins) != 1 || cfg.CORSAllowedOrigins[0] != "https://app.ion.example" {
		t.Fatalf("CORS default = %v, want web base origin", cfg.CORSAllowedOrigins)
	}
	if !cfg.RequireCoverageForActivation || cfg.CoverageTimeout.Seconds() != 75 {
		t.Fatalf("coverage defaults wrong: %+v", cfg)
	}
	if got := cfg.DeepLinkURL("k8x2m9pq7r4w"); got != "http://localhost:8088/p/k8x2m9pq7r4w" {
		t.Fatalf("deep link = %s", got)
	}
}

func TestLoad_ProductionGuards(t *testing.T) {
	base := map[string]string{
		"APP_ENV":          "production",
		"ZITADEL_ISSUER":   "https://auth.ion.example",
		"IP_HASH_SECRET":   strings.Repeat("s", 32),
		"SERVICE_API_KEYS": "bap:" + strings.Repeat("k", 32),
	}
	cases := map[string]map[string]string{
		"dev token in prod":   {"ADMIN_DEV_TOKEN": "x"},
		"short ip secret":     {"IP_HASH_SECRET": "short"},
		"short service key":   {"SERVICE_API_KEYS": "bap:short"},
		"no zitadel in prod":  {"ZITADEL_ISSUER": ""},
		"bad coverage url":    {"COVERAGE_BAP_URL": "bap:8083", "COVERAGE_BAP_KEY": "k"},
		"coverage url no key": {"COVERAGE_BAP_URL": "http://bap:8083/api/v1/qr/coverage"},
	}
	for name, override := range cases {
		t.Run(name, func(t *testing.T) {
			setEnv(t, base)
			setEnv(t, override)
			if _, err := Load(); err == nil {
				t.Fatal("expected a config error")
			}
		})
	}
	t.Run("valid production", func(t *testing.T) {
		setEnv(t, base)
		if _, err := Load(); err != nil {
			t.Fatal(err)
		}
	})
}

func TestLoad_RequiresSomeAdminAuth(t *testing.T) {
	t.Setenv("ZITADEL_ISSUER", "")
	t.Setenv("ADMIN_DEV_TOKEN", "")
	if _, err := Load(); err == nil {
		t.Fatal("expected an error when neither ZITADEL_ISSUER nor ADMIN_DEV_TOKEN is set")
	}
}
