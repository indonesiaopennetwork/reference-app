// Package botfilter recognises crawler and link-preview User-Agents, whose
// fetches of a QR deep link must not count as scans (spec §4.1: "bot/preview
// User-Agents ignored"). Chat apps fetch /p/:id the moment a link is pasted,
// which would otherwise inflate scan telemetry.
package botfilter

import "strings"

// markers are lower-case substrings of known bot/preview User-Agents.
var markers = []string{
	"bot", "crawler", "spider", "slurp", "preview",
	"facebookexternalhit", "facebookcatalog", "whatsapp", "telegram",
	"slack", "discord", "skypeuripreview", "linkedin", "embedly",
	"vkshare", "pinterest", "redditbot", "headlesschrome", "lighthouse",
	"bingpreview", "google-inspectiontool", "outbrain", "quora link preview",
}

// IsBot reports whether userAgent looks like a crawler or preview fetcher.
// An empty User-Agent counts as a bot: real browsers and the ION apps always
// send one.
func IsBot(userAgent string) bool {
	ua := strings.ToLower(strings.TrimSpace(userAgent))
	if ua == "" {
		return true
	}
	for _, m := range markers {
		if strings.Contains(ua, m) {
			return true
		}
	}
	return false
}
