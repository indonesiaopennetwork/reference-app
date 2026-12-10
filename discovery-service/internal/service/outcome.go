package service

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// NackError is what an OnDiscoverDispatcher returns when the BAP's adapter
// answered the on_discover with a NACK body it could parse. ONIX reports
// the first schema error it found, e.g.
//
//	{"message":{"error":{"code":"SCH_INVALID_ENUM",
//	  "details":{"path":"message.catalogs[2].resources[0].resourceAttributes.fashion/textileType"},
//	  "message":"value is not one of the allowed values [...]"},
//	  "messageId":"...","status":"NACK"}}
//
// CatalogIndex is N when Path starts with message.catalogs[N] -- the one
// catalog that broke the BAP's validation, which ProcessAsync can drop and
// resend without -- and -1 otherwise (a context or signature error that no
// catalog drop would fix).
type NackError struct {
	Status       int
	Code         string
	Message      string
	Path         string
	CatalogIndex int
	// ResourceIndex is M from ...catalogs[N].resources[M]..., or -1.
	ResourceIndex int
}

func (e *NackError) Error() string {
	return fmt.Sprintf("on_discover NACKed (HTTP %d): %s at %s: %s", e.Status, e.Code, e.Path, e.Message)
}

var (
	catalogPathRe  = regexp.MustCompile(`^message\.catalogs\[(\d+)\]`)
	resourcePathRe = regexp.MustCompile(`^message\.catalogs\[\d+\]\.resources\[(\d+)\]`)
)

// NewNackError builds a NackError, deriving CatalogIndex/ResourceIndex from
// path.
func NewNackError(status int, code, message, path string) *NackError {
	e := &NackError{Status: status, Code: code, Message: message, Path: path, CatalogIndex: -1, ResourceIndex: -1}
	if m := catalogPathRe.FindStringSubmatch(path); m != nil {
		e.CatalogIndex, _ = strconv.Atoi(m[1])
	}
	if m := resourcePathRe.FindStringSubmatch(path); m != nil {
		e.ResourceIndex, _ = strconv.Atoi(m[1])
	}
	return e
}

// DroppedCatalog is a catalog removed from an on_discover because the BAP
// rejected it -- reported back through GET /discover/status/{messageId} so
// the BAP can tell its buyer why a seller's results are missing.
type DroppedCatalog struct {
	CatalogID    string `json:"catalogId"`
	BppID        string `json:"bppId,omitempty"`
	BppURI       string `json:"bppUri,omitempty"`
	ProviderName string `json:"providerName,omitempty"`
	ResourceID   string `json:"resourceId,omitempty"`
	Code         string `json:"code"`
	Path         string `json:"path"`
	// Field is the attribute that failed, e.g. "fashion/textileType" -- the
	// part of Path after "resourceAttributes.", or Path itself.
	Field   string `json:"field"`
	Message string `json:"message"`
}

// DeliveryError is why an on_discover could not be delivered at all.
type DeliveryError struct {
	Code    string `json:"code,omitempty"`
	Message string `json:"message"`
	Path    string `json:"path,omitempty"`
}

// DeliveryOutcome is what happened to one async discover's on_discover.
type DeliveryOutcome struct {
	MessageID     string `json:"messageId"`
	TransactionID string `json:"transactionId"`
	// Done is false while delivery is still in progress.
	Done      bool             `json:"done"`
	Delivered bool             `json:"delivered"`
	Dropped   []DroppedCatalog `json:"dropped"`
	Error     *DeliveryError   `json:"error"`
}

// fieldOf returns the part of path after "resourceAttributes.", or path.
func fieldOf(path string) string {
	if i := strings.Index(path, "resourceAttributes."); i >= 0 {
		return path[i+len("resourceAttributes."):]
	}
	return path
}

type outcomeEntry struct {
	outcome DeliveryOutcome
	done    chan struct{}
	expires time.Time
}

// OutcomeStore keeps each async discover's DeliveryOutcome in memory for
// ttl, keyed by messageId. Not persisted: a restart forgets them, which
// only costs a BAP the "why" behind a search from before the restart.
type OutcomeStore struct {
	mu      sync.Mutex
	entries map[string]*outcomeEntry
	ttl     time.Duration
	now     func() time.Time
}

func NewOutcomeStore(ttl time.Duration) *OutcomeStore {
	return &OutcomeStore{entries: map[string]*outcomeEntry{}, ttl: ttl, now: time.Now}
}

// begin registers messageID as in progress, sweeping expired entries.
func (s *OutcomeStore) begin(messageID, transactionID string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	for id, e := range s.entries {
		if now.After(e.expires) {
			delete(s.entries, id)
		}
	}
	s.entries[messageID] = &outcomeEntry{
		outcome: DeliveryOutcome{MessageID: messageID, TransactionID: transactionID, Dropped: []DroppedCatalog{}},
		done:    make(chan struct{}),
		expires: now.Add(s.ttl),
	}
}

// finish records messageID's final outcome and releases waiters.
func (s *OutcomeStore) finish(o DeliveryOutcome) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.entries[o.MessageID]
	if !ok {
		e = &outcomeEntry{done: make(chan struct{})}
		s.entries[o.MessageID] = e
	}
	o.Done = true
	if o.Dropped == nil {
		o.Dropped = []DroppedCatalog{}
	}
	e.outcome = o
	e.expires = s.now().Add(s.ttl)
	select {
	case <-e.done:
	default:
		close(e.done)
	}
}

// Get returns messageID's outcome, waiting up to wait for an in-progress
// delivery to finish (the BAP usually asks while discovery-service is
// still waiting for its adapter's ACK of the very callback the BAP just
// received). ok is false for an unknown or expired messageID.
func (s *OutcomeStore) Get(ctx context.Context, messageID string, wait time.Duration) (DeliveryOutcome, bool) {
	s.mu.Lock()
	e, ok := s.entries[messageID]
	s.mu.Unlock()
	if !ok {
		return DeliveryOutcome{}, false
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-e.done:
	case <-timer.C:
	case <-ctx.Done():
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return e.outcome, true
}
