package config

import "testing"

func validConfig(mode string) *Config {
	return &Config{
		DBName: "bap", DBUser: "u", BapID: "bap", BapURI: "http://bap", NetworkID: "n",
		BppID: "bpp", BppURI: "http://bpp", BapCallerURL: "http://caller",
		DiscoverMethod: DiscoverMethodPost, QRDiscoverMethod: DiscoverMethodPost, PaymentMode: mode,
	}
}

func TestPaymentModeValidation(t *testing.T) {
	for _, tc := range []struct {
		mode    string
		wantErr bool
		doku    bool
	}{
		{PaymentModeDirect, false, false},
		{PaymentModeDoku, false, true},
		{"", true, false},
		{"stripe", true, false},
	} {
		c := validConfig(tc.mode)
		if err := c.validate(); (err != nil) != tc.wantErr {
			t.Errorf("PaymentMode %q: validate() error = %v, wantErr %v", tc.mode, err, tc.wantErr)
		}
		if c.UsesDoku() != tc.doku {
			t.Errorf("PaymentMode %q: UsesDoku() = %v, want %v", tc.mode, c.UsesDoku(), tc.doku)
		}
	}
}

func TestPaymentModeDefaultsToDirectAndIgnoresCase(t *testing.T) {
	for env, want := range map[string]string{"": PaymentModeDirect, "DOKU": PaymentModeDoku, " Direct ": PaymentModeDirect} {
		t.Setenv("PAYMENT_MODE", env)
		t.Setenv("DB_NAME", "bap")
		t.Setenv("DB_USER", "u")
		t.Setenv("BAP_ID", "bap")
		t.Setenv("BAP_URI", "http://bap")
		t.Setenv("NETWORK_ID", "n")
		t.Setenv("BPP_ID", "bpp")
		t.Setenv("BPP_URI", "http://bpp")
		t.Setenv("BAP_CALLER_URL", "http://caller")
		cfg, err := Load()
		if err != nil {
			t.Fatalf("PAYMENT_MODE=%q: Load: %v", env, err)
		}
		if cfg.PaymentMode != want {
			t.Errorf("PAYMENT_MODE=%q: got %q, want %q", env, cfg.PaymentMode, want)
		}
	}
}
