package botfilter

import "testing"

func TestIsBot(t *testing.T) {
	cases := map[string]bool{
		"":                              true,
		"WhatsApp/2.23.20.0 A":          true,
		"facebookexternalhit/1.1":       true,
		"Slackbot-LinkExpanding 1.0":    true,
		"TelegramBot (like TwitterBot)": true,
		"Mozilla/5.0 (compatible; Googlebot/2.1)":                             true,
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148 Safari/604.1": false,
		"Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0 Mobile":        false,
		"ION/1.4.0 (Android 14)":                                              false,
		"curl/8.4.0":                                                          false,
	}
	for ua, want := range cases {
		if got := IsBot(ua); got != want {
			t.Errorf("IsBot(%q) = %v, want %v", ua, got, want)
		}
	}
}
