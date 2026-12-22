// Package becknerr is the asynchronous error a seller's callback can carry
// instead of (or, until ONIX accepts error-only callbacks, next to) its
// message: the ION spec's AsyncError, {code, message, details{path, cause}}.
// When on_select, on_init or on_confirm carries one, the transaction moves
// to the step's *_FAILED status and keeps the error for the buyer app.
package becknerr

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/google/uuid"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
)

// AsyncError is the callback's top-level error object.
type AsyncError struct {
	// Error code from the network's list, e.g. BIZ_FULFILLMENT_UNAVAILABLE.
	Code string `json:"code"`
	// Human-readable description, shown to the buyer.
	Message string   `json:"message"`
	Details *Details `json:"details,omitempty"`
}

// Details says which field of the request was at fault, and why.
type Details struct {
	// JSONPath of the field, e.g. $.message.contract.performance[0].performanceAttributes.stops[0].location.address.postalCode
	Path string `json:"path,omitempty"`
	// The underlying error: in the spec an Error itself ({code, message}),
	// whose code may be the seller's own.
	Cause *Cause `json:"cause,omitempty"`
}

// Cause is details.cause. The spec makes it an Error object; a plain
// string, which some sellers send, is read as its message.
type Cause struct {
	Code    string `json:"code,omitempty"`
	Message string `json:"message,omitempty"`
}

func (c *Cause) UnmarshalJSON(b []byte) error {
	if b = bytes.TrimSpace(b); len(b) > 0 && b[0] == '"' {
		return json.Unmarshal(b, &c.Message)
	}
	type plain Cause
	return json.Unmarshal(b, (*plain)(c))
}

// Text is the cause in one line: "message (code)".
func (c *Cause) Text() string {
	if c == nil {
		return ""
	}
	m, code := strings.TrimSpace(c.Message), strings.TrimSpace(c.Code)
	switch {
	case m != "" && code != "":
		return m + " (" + code + ")"
	default:
		return m + code
	}
}

// Present reports whether a callback carried an error at all: a body with
// "error": {} or "error": null is treated as no error.
func (e *AsyncError) Present() bool {
	return e != nil && (strings.TrimSpace(e.Code) != "" || strings.TrimSpace(e.Message) != "")
}

// FailedStatus is the transaction status a callback's error moves it to.
func FailedStatus(action string) dbsqlc.TransactionStatus {
	switch action {
	case "on_select":
		return dbsqlc.TransactionStatusQUOTEFAILED
	case "on_confirm":
		return dbsqlc.TransactionStatusCONFIRMFAILED
	default:
		return dbsqlc.TransactionStatusINITFAILED
	}
}

// Summary is a one-line form for logs and beckn_message_log.error_message.
func (e *AsyncError) Summary() string {
	s := strings.TrimSpace(e.Code)
	if m := strings.TrimSpace(e.Message); m != "" {
		if s != "" {
			s += ": "
		}
		s += m
	}
	if e.Details != nil && e.Details.Path != "" {
		s += " (at " + e.Details.Path + ")"
	}
	return s
}

// Callback identifies the transaction and seller a failed callback is for.
type Callback struct {
	Action        string // on_select | on_init | on_confirm
	TransactionID uuid.UUID
	BapID         string
	NetworkID     string
	BppID         string
	BppURI        string
}

// MarkFailed moves the transaction to the action's *_FAILED status and
// stores the error.
func MarkFailed(ctx context.Context, q *dbsqlc.Queries, cb Callback, e *AsyncError) error {
	var path, cause *string
	if e.Details != nil {
		path, cause = nonEmpty(e.Details.Path), nonEmpty(e.Details.Cause.Text())
	}
	return q.MarkTransactionFailed(ctx, dbsqlc.MarkTransactionFailedParams{
		TransactionID: cb.TransactionID,
		BapID:         cb.BapID,
		NetworkID:     nonEmpty(cb.NetworkID),
		BppID:         nonEmpty(cb.BppID),
		BppUri:        nonEmpty(cb.BppURI),
		Status:        FailedStatus(cb.Action),
		ErrorAction:   nonEmpty(cb.Action),
		ErrorCode:     nonEmpty(e.Code),
		ErrorMessage:  nonEmpty(e.Message),
		ErrorPath:     path,
		ErrorCause:    cause,
	})
}

func nonEmpty(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return &s
}
