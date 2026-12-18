package scansvc

import "github.com/google/uuid"

// packet_scan.scan_source values.
const (
	SourceRedirect      = "REDIRECT"
	SourceUniversalLink = "UNIVERSAL_LINK"
	SourceDirectResolve = "DIRECT_RESOLVE"
)

// packet_scan.redirect_target values.
const (
	TargetUniversalLink = "UNIVERSAL_LINK"
	TargetWebFallback   = "WEB_FALLBACK"
	TargetAppStore      = "APP_STORE"
	TargetInactivePage  = "INACTIVE_PAGE"
	TargetNone          = "NONE"
	// The scan page (GET /p/:id) listing the buyer apps to order in.
	TargetScanPage = "SCAN_PAGE"
)

// maxUserAgentLen truncates stored User-Agents.
const maxUserAgentLen = 512

// CreateScanRequest is POST /api/v1/scans (the "data" of the alya envelope).
// REDIRECT scans are only ever recorded server-side by GET /p/:id.
type CreateScanRequest struct {
	PacketID   string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	ScanSource string `json:"scan_source" validate:"required,oneof=UNIVERSAL_LINK DIRECT_RESOLVE"`
	// Client-generated idempotency key (e.g. a UUID), unique per physical scan.
	ClientScanKey string `json:"client_scan_key" validate:"required,min=8,max=128,printascii"`
}

// ScanResponse answers POST /api/v1/scans.
type ScanResponse struct {
	// Null when the scan was ignored (bot/preview User-Agent).
	ScanID *uuid.UUID `json:"scan_id"`
	// False when ignored as a bot/preview fetch.
	Recorded bool `json:"recorded"`
	// True when client_scan_key was already recorded; scan_id is the original.
	Duplicate bool `json:"duplicate"`
}

// PacketInfo is what scan recording needs to know about a packet.
type PacketInfo struct {
	ID           string
	Status       string
	TenantActive bool
}

// Scannable reports whether scans of this packet should reach checkout.
func (p PacketInfo) Scannable() bool {
	return p.Status == "ACTIVE" && p.TenantActive
}

// Record is one scan to store.
type Record struct {
	PacketID       string
	ClientScanKey  string
	ScanSource     string
	RedirectTarget string
	UserAgent      string
	ClientIP       string
}
