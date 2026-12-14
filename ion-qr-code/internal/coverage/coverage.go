// Package coverage checks, before a packet goes ACTIVE, that some merchant on
// the network stocks all its items. Packets have no location (the buyer app
// searches around the scanning phone), so this checks the products exist at
// all, not that they are near any particular place.
//
// qr-service is not a Beckn network participant, so it asks the buyer app
// (COVERAGE_BAP_URL): the buyer app runs a Beckn discover through its ONIX
// adapter and applies the same matching its checkout uses, so activation and
// scanning agree on which merchants serve a packet.
//
// When no buyer app is configured Check returns ErrNotConfigured, and when it
// is unreachable, slow or refuses the call ErrUnavailable (never a partial
// result), so callers can still save packets as DRAFT with a warning.
package coverage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"
)

// Errors callers branch on.
var (
	ErrNotConfigured = errors.New("coverage check is not configured")
	ErrUnavailable   = errors.New("coverage check is unavailable")
)

// maxResponseBytes caps how much of a coverage response is read.
const maxResponseBytes = 1 << 20

// Item is one packet item to look for.
type Item struct {
	MatchType   string `json:"match_type"`
	MatchValue  string `json:"match_value"`
	DisplayName string `json:"display_name"`
}

// Result is a coverage check's outcome.
type Result struct {
	// EligibleProviders stock every item (anywhere on the network).
	EligibleProviders []Provider `json:"eligible_providers"`
	// MissingItems lists items no single eligible merchant can supply with
	// the rest (display names). Non-empty means the packet can't be
	// activated.
	MissingItems []string `json:"missing_items"`
}

// Provider is one merchant able to supply the packet.
type Provider struct {
	BppID        string `json:"bpp_id"`
	ProviderID   string `json:"provider_id"`
	ProviderName string `json:"provider_name"`
	// -1 when the merchant's catalog states no location.
	DistanceMeters int `json:"distance_meters"`
}

// Covered reports whether at least one merchant can supply every item.
func (r Result) Covered() bool {
	return len(r.EligibleProviders) > 0
}

// Client calls the buyer app's coverage endpoint. A client with no URL is
// valid and always returns ErrNotConfigured.
type Client struct {
	url     string
	key     string
	timeout time.Duration
	http    *http.Client
}

// NewClient returns a client for the buyer app's coverage endpoint (POST
// url, header X-Service-Key: key); url "" disables coverage checks. timeout
// bounds each check.
func NewClient(url, key string, timeout time.Duration) *Client {
	return &Client{
		url:     url,
		key:     key,
		timeout: timeout,
		http: &http.Client{Transport: &http.Transport{
			DialContext:           (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
			ResponseHeaderTimeout: timeout,
			IdleConnTimeout:       90 * time.Second,
		}},
	}
}

// Configured reports whether coverage can be checked at all.
func (c *Client) Configured() bool {
	return c != nil && c.url != ""
}

// Merchant limits a check to one merchant (a merchant-specific packet).
type Merchant struct {
	BppID      string `json:"bpp_id"`
	ProviderID string `json:"provider_id"`
}

// Check asks the buyer app for the merchants that stock every item; with
// merchant set, only whether that merchant does.
func (c *Client) Check(ctx context.Context, merchant *Merchant, items []Item) (Result, error) {
	if !c.Configured() {
		return Result{}, ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	payload := map[string]any{"items": items}
	if merchant != nil {
		payload["merchant"] = merchant
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return Result{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return Result{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Service-Key", c.key)
	resp, err := c.http.Do(req)
	if err != nil {
		return Result{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		var e struct {
			Code  string `json:"code"`
			Error string `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&e)
		return Result{}, fmt.Errorf("%w: buyer app returned HTTP %d %s %s", ErrUnavailable, resp.StatusCode, e.Code, e.Error)
	}
	var out Result
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&out); err != nil {
		return Result{}, fmt.Errorf("%w: decode coverage: %v", ErrUnavailable, err)
	}
	if out.EligibleProviders == nil {
		out.EligibleProviders = []Provider{}
	}
	if out.MissingItems == nil {
		out.MissingItems = []string{}
	}
	return out, nil
}
