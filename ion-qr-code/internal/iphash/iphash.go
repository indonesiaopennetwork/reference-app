// Package iphash produces packet_scan.client_ip_hash: a keyed SHA-256 of the
// client IP whose salt rotates every UTC day (spec §3.1 "rotating-salt
// SHA-256"). Same-day scans from one IP share a hash (enough to spot abuse
// and dedupe), but hashes can't be linked across days or reversed without
// the secret. Stored hashes are purged after 90 days (internal/janitor).
package iphash

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"time"
)

// Hasher hashes client IPs with a daily-rotating salt derived from a secret.
type Hasher struct {
	secret []byte
	now    func() time.Time
}

// New returns a Hasher keyed by secret. An empty secret (development only;
// config refuses it in production) gets a random per-process key, so hashes
// stay unlinkable but don't survive restarts.
func New(secret string) *Hasher {
	key := []byte(secret)
	if len(key) == 0 {
		key = make([]byte, 32)
		_, _ = rand.Read(key)
	}
	return &Hasher{secret: key, now: time.Now}
}

// Hash returns the hex HMAC-SHA256 of ip under today's salt, or nil for an
// empty ip.
func (h *Hasher) Hash(ip string) *string {
	if ip == "" {
		return nil
	}
	day := h.now().UTC().Format(time.DateOnly)
	salt := hmac.New(sha256.New, h.secret)
	salt.Write([]byte(day))
	mac := hmac.New(sha256.New, salt.Sum(nil))
	mac.Write([]byte(ip))
	out := hex.EncodeToString(mac.Sum(nil))
	return &out
}
