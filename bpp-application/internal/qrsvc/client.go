// Package qrsvc lets a seller make ION QR packets for its own products.
//
// A QR packet is a printed QR code that opens a short list of one merchant's
// products in any buyer app. ION's QR service keeps the packets; this BPP
// creates and manages them for its sellers with the QR network API: signed
// qr/* messages sent through this BPP's own ONIX adapter (onix-bpp's
// bppTxnCaller, routed by config/local-simple-routing-BPPCaller.yaml to the
// seller entry of the QR service's adapter, onix-qr /qr/seller). There are no
// API keys: the BPP is its network subscriber ID (context.bppId).
//
// The QR service knows packets per BPP. Within the BPP, each seller sees and
// changes only its own provider's packets (merchant.provider_id).
package qrsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Network actions (the QR service's spec, ion-qr-code/spec/ion-qr.yaml).
const (
	actionCreate  = "qr/create_packet"
	actionUpdate  = "qr/update_packet"
	actionPublish = "qr/publish_packet"
	actionPause   = "qr/pause_packet"
	actionRetire  = "qr/retire_packet"
	actionDelete  = "qr/delete_packet"
	actionGet     = "qr/get_packet"
	actionList    = "qr/list_packets"
	actionImage   = "qr/get_qr_image"
)

// logged: the actions that create or change a packet. Each one is written to
// the seller app's message log (beckn_message_log); reads (get, list, QR
// image) run on every screen and are not.
var logged = map[string]bool{
	actionCreate: true, actionUpdate: true, actionPublish: true,
	actionPause: true, actionRetire: true, actionDelete: true,
}

// sent is one qr/* message and what came back, for the message log.
type sent struct {
	Action        string
	URL           string
	TransactionID uuid.UUID
	MessageID     uuid.UUID
	Request       []byte
	Response      []byte // nil when nothing readable came back
	Err           error  // nil when the QR service accepted it
	Duration      time.Duration
}

// maxAnswer caps the QR service's answer (a QR image is the largest).
const maxAnswer = 8 << 20

// errNotConfigured: the BPP has no adapter to send through.
var errNotConfigured = errors.New("BPP_CALLER_URL is not set")

// client sends qr/* messages through onix-bpp, which signs them with this
// BPP's key and forwards them to the QR service's adapter. The QR service's
// answer comes back in the same HTTP response.
type client struct {
	callerURL string // onix-bpp's bppTxnCaller, e.g. http://onix-bpp:8082/bpp/caller
	bppID     string
	bppURI    string
	http      *http.Client
	// record, when set, is given every logged message (see logged).
	record func(ctx context.Context, m sent)
}

func newClient(callerURL, bppID, bppURI string) *client {
	return &client{
		callerURL: strings.TrimRight(callerURL, "/"),
		bppID:     bppID,
		bppURI:    bppURI,
		// Two adapters and a registry lookup (cached after the first) sit
		// on the path.
		http: &http.Client{Timeout: 30 * time.Second},
	}
}

// answer is the QR service's JSON envelope or, when an adapter stopped the
// message, its Beckn NACK ({"message": {"status": "NACK", "error": {...}}}).
type answer struct {
	Status   string          `json:"status"`
	Data     json.RawMessage `json:"data"`
	Messages []struct {
		ErrCode string   `json:"errcode"`
		Field   string   `json:"field"`
		Vals    []string `json:"vals"`
	} `json:"messages"`
	Message *struct {
		Status string     `json:"status"`
		Error  *becknCode `json:"error"`
	} `json:"message"`
	Error *becknCode `json:"error"`
}

type becknCode struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// callError is a refused or failed call: the HTTP status to answer the
// dashboard with, a code and a readable message.
type callError struct {
	Status  int
	Code    string
	Message string
}

func (e *callError) Error() string { return e.Code + ": " + e.Message }

// call sends one qr/* message and decodes the answer's data into out (when
// out isn't nil). A refusal comes back as *callError.
func (c *client) call(ctx context.Context, action string, message, out any) error {
	if c.callerURL == "" {
		return &callError{Status: http.StatusServiceUnavailable, Code: "QR_NOT_CONFIGURED", Message: errNotConfigured.Error()}
	}
	txID, msgID := uuid.New(), uuid.New()
	body, err := json.Marshal(map[string]any{
		"context": map[string]any{
			"version":       "2.0.0",
			"action":        action,
			"bppId":         c.bppID,
			"bppUri":        c.bppURI,
			"transactionId": txID.String(),
			"messageId":     msgID.String(),
			"timestamp":     time.Now().UTC().Format(time.RFC3339),
		},
		"message": message,
	})
	if err != nil {
		return err
	}
	m := sent{Action: action, URL: c.callerURL + "/" + action, TransactionID: txID, MessageID: msgID, Request: body}
	start := time.Now()
	err = c.send(ctx, &m, out)
	if c.record != nil && logged[action] {
		m.Err, m.Duration = err, time.Since(start)
		c.record(ctx, m)
	}
	return err
}

// send posts m.Request, keeps the answer in m.Response and decodes its data
// into out (when out isn't nil).
func (c *client) send(ctx context.Context, m *sent, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.URL, bytes.NewReader(m.Request))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return &callError{Status: http.StatusBadGateway, Code: "QR_SERVICE_UNREACHABLE", Message: err.Error()}
	}
	defer resp.Body.Close() //nolint:errcheck
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxAnswer))
	if err != nil {
		return &callError{Status: http.StatusBadGateway, Code: "QR_SERVICE_UNREACHABLE", Message: err.Error()}
	}
	var a answer
	if err := json.Unmarshal(raw, &a); err != nil {
		return &callError{Status: http.StatusBadGateway, Code: "QR_SERVICE_UNREACHABLE", Message: fmt.Sprintf("HTTP %d, unreadable answer", resp.StatusCode)}
	}
	m.Response = raw
	if resp.StatusCode >= 200 && resp.StatusCode < 300 && a.Status == "success" {
		if out == nil {
			return nil
		}
		if err := json.Unmarshal(a.Data, out); err != nil {
			return &callError{Status: http.StatusBadGateway, Code: "QR_SERVICE_UNREACHABLE", Message: "unexpected answer: " + err.Error()}
		}
		return nil
	}
	return refusal(resp.StatusCode, a)
}

// refusal explains a QR service error or an adapter NACK.
func refusal(status int, a answer) *callError {
	if status < 400 {
		status = http.StatusBadGateway
	}
	if status >= 500 {
		status = http.StatusBadGateway
	}
	e := &callError{Status: status, Code: "QR_SERVICE_ERROR"}
	switch {
	case len(a.Messages) > 0:
		m := a.Messages[0]
		e.Code = m.ErrCode
		parts := []string{}
		if m.Field != "" {
			parts = append(parts, m.Field)
		}
		parts = append(parts, m.Vals...)
		e.Message = strings.Join(parts, " ")
	case a.Message != nil && a.Message.Error != nil:
		e.Code, e.Message = a.Message.Error.Code, a.Message.Error.Message
	case a.Error != nil:
		e.Code, e.Message = a.Error.Code, a.Error.Message
	}
	if e.Message == "" {
		e.Message = e.Code
	}
	return e
}
