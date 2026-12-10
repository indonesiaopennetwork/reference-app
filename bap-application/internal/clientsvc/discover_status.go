package clientsvc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// A seller's catalog can break the ION schema (e.g. an attribute value
// outside its enum). onix-bap's schema validator then NACKs the whole
// on_discover that carries it, and -- since onix-bap never forwards a
// callback it rejected -- this BAP would only see silence. discovery-service
// handles it instead: it drops the rejected catalog, resends the rest, and
// remembers what it dropped (GET /discover/status/{messageId}). Discover
// asks for that once a search ends, so the buyer can be told which
// seller's results are missing and why.

// DiscoverWarning is one seller catalog left out of a search's results
// because its data was rejected, as shown to the buyer.
type DiscoverWarning struct {
	Seller     string `json:"seller"`
	CatalogID  string `json:"catalogId"`
	BppID      string `json:"bppId,omitempty"`
	ResourceID string `json:"resourceId,omitempty"`
	Field      string `json:"field,omitempty"`
	Code       string `json:"code,omitempty"`
	Reason     string `json:"reason"`
}

// ErrDiscoverRejected: the on_discover never arrived because onix-bap
// rejected it and discovery-service couldn't recover (see Warnings and
// Reason).
type ErrDiscoverRejected struct {
	Warnings []DiscoverWarning
	Reason   string
}

func (e *ErrDiscoverRejected) Error() string {
	return "search results were rejected by this BAP's adapter: " + e.Reason
}

// ErrDiscoverNoResponse: no on_discover arrived in time, and
// discovery-service had nothing to say about why.
var ErrDiscoverNoResponse = errors.New("no search results arrived in time")

// discoverOutcome mirrors discovery-service's service.DeliveryOutcome.
type discoverOutcome struct {
	Done      bool `json:"done"`
	Delivered bool `json:"delivered"`
	Dropped   []struct {
		CatalogID    string `json:"catalogId"`
		BppID        string `json:"bppId"`
		ProviderName string `json:"providerName"`
		ResourceID   string `json:"resourceId"`
		Code         string `json:"code"`
		Field        string `json:"field"`
		Message      string `json:"message"`
	} `json:"dropped"`
	Error *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
		Path    string `json:"path"`
	} `json:"error"`
}

func (o *discoverOutcome) warnings() []DiscoverWarning {
	out := make([]DiscoverWarning, 0, len(o.Dropped))
	for _, d := range o.Dropped {
		seller := d.ProviderName
		if seller == "" {
			seller = d.BppID
		}
		out = append(out, DiscoverWarning{
			Seller: seller, CatalogID: d.CatalogID, BppID: d.BppID, ResourceID: d.ResourceID,
			Field: d.Field, Code: d.Code, Reason: readableReason(d.Field, d.Message),
		})
	}
	return out
}

// readableReason turns a validator message into something a buyer can
// read, e.g. `productionTechnique: value is not one of the allowed values`.
func readableReason(field, message string) string {
	name := field
	if i := strings.LastIndexAny(name, "/."); i >= 0 {
		name = name[i+1:]
	}
	if name == "" {
		return message
	}
	return name + ": " + message
}

// discoverStatusTimeout bounds the status lookup -- discovery-service
// itself waits up to 3s for a delivery still in progress.
const discoverStatusTimeout = 6 * time.Second

// discoverStatus asks discovery-service what happened to messageID's
// on_discover. nil (no error) when no discovery URL is configured or the
// outcome is unknown there; errors are for the caller to log and ignore --
// this lookup only ever adds detail, never fails a search.
func (s *ClientService) discoverStatus(ctx context.Context, messageID string) (*discoverOutcome, error) {
	if s.cfg.CDSDiscoverURL == "" {
		return nil, nil
	}
	url := strings.TrimSuffix(strings.TrimRight(s.cfg.CDSDiscoverURL, "/"), "/discover") + "/discover/status/" + messageID

	ctx, cancel := context.WithTimeout(ctx, discoverStatusTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	// discovery-service checks the same signature on this as on discover
	// (over an empty body here).
	if auth, err := becknAuthHeader([]byte{}, s.cfg.BapKeyID, s.cfg.BapPrivateKey); err != nil {
		return nil, fmt.Errorf("sign discover status request: %w", err)
	} else if auth != "" {
		req.Header.Set("Authorization", auth)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("discover status call: %w", err)
	}
	defer resp.Body.Close() //nolint:errcheck
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return nil, nil
	default:
		return nil, fmt.Errorf("discover status returned %d: %s", resp.StatusCode, string(body[:min(len(body), 200)]))
	}
	var o discoverOutcome
	if err := json.Unmarshal(body, &o); err != nil {
		return nil, fmt.Errorf("decode discover status: %w", err)
	}
	return &o, nil
}

// withDiscoverWarnings adds "warnings" to an on_discover body for the
// frontend (outside the Beckn message, so nothing Beckn-shaped changes).
func withDiscoverWarnings(result json.RawMessage, warnings []DiscoverWarning) json.RawMessage {
	if len(warnings) == 0 {
		return result
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(result, &body); err != nil {
		return result
	}
	w, _ := json.Marshal(warnings)
	body["warnings"] = w
	out, err := json.Marshal(body)
	if err != nil {
		return result
	}
	return out
}
