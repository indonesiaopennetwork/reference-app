package qrsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	errPacketNotFound    = errors.New("packet not found")
	errQRServiceDown     = errors.New("qr-service unavailable")
	errQRNotConfigured   = errors.New("QR_SERVICE_URL is not set")
	maxQRServiceResponse = int64(4 << 20)
)

// qrClient calls ion-qr-code's qr-service, in one of two ways:
//
//   - through the network (QR_VIA_ADAPTER=true): each call is a signed qr/*
//     message sent through this BAP's own ONIX adapter (onix-bap's
//     bapTxnCaller, routed by config/local-simple-routing-BAPCaller.yaml to
//     the buyer entry of qr-service's adapter, onix-qr /qr/buyer). This is
//     how every buyer app on the network reaches qr-service: no key, the BAP
//     is its subscriber ID.
//   - directly (the default): GET /api/v1/packets/:id with this BAP's
//     X-Service-Key, and POST /api/v1/scans. Orders aren't reported.
type qrClient struct {
	baseURL    string
	serviceKey string
	http       *http.Client
	// network is set when the calls go through onix-bap.
	network *networkSender
}

// networkSender sends qr/* network messages through onix-bap.
type networkSender struct {
	callerURL string // onix-bap's bapTxnCaller, e.g. http://onix-bap:8081/bap/caller
	bapID     string
	bapURI    string
	http      *http.Client
}

func newQRClient(baseURL, serviceKey string) *qrClient {
	return &qrClient{baseURL: baseURL, serviceKey: serviceKey, http: &http.Client{Timeout: 10 * time.Second}}
}

// viaNetwork routes the client's calls through onix-bap. Two adapters and a
// registry lookup (cached after the first) sit on the path, hence the
// longer timeout.
func (c *qrClient) viaNetwork(callerURL, bapID, bapURI string) *qrClient {
	c.network = &networkSender{
		callerURL: strings.TrimRight(callerURL, "/"),
		bapID:     bapID,
		bapURI:    bapURI,
		http:      &http.Client{Timeout: 30 * time.Second},
	}
	return c
}

func (c *qrClient) configured() bool { return c.baseURL != "" }

// reportsOrders reports whether order reports reach qr-service: only the
// network API takes them.
func (c *qrClient) reportsOrders() bool { return c.configured() && c.network != nil }

// envelope is qr-service's alya response envelope. Through the network a
// rejected message may instead carry the adapter's Beckn NACK
// ({"message": {"status": "NACK", "error": {...}}}).
type envelope struct {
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

func (e envelope) errcode() string {
	if len(e.Messages) > 0 {
		return e.Messages[0].ErrCode
	}
	if e.Message != nil && e.Message.Error != nil {
		return e.Message.Error.Code + ": " + e.Message.Error.Message
	}
	if e.Error != nil {
		return e.Error.Code + ": " + e.Error.Message
	}
	return ""
}

// getPacket reads a packet (any status, any app's).
func (c *qrClient) getPacket(ctx context.Context, id string) (*Packet, error) {
	if !c.configured() {
		return nil, errQRNotConfigured
	}
	var (
		status int
		env    envelope
		err    error
	)
	if c.network != nil {
		status, env, err = c.network.send(ctx, "qr/get_packet", map[string]any{"packet_id": id})
	} else {
		status, env, err = c.getDirect(ctx, "/api/v1/packets/"+url.PathEscape(id))
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errQRServiceDown, err)
	}
	if status == http.StatusNotFound || env.errcode() == "PACKET_NOT_FOUND" {
		return nil, errPacketNotFound
	}
	if status != http.StatusOK || env.Status != "success" {
		return nil, fmt.Errorf("%w: HTTP %d %s", errQRServiceDown, status, env.errcode())
	}
	var p Packet
	if err := json.Unmarshal(env.Data, &p); err != nil {
		return nil, fmt.Errorf("%w: decode packet: %v", errQRServiceDown, err)
	}
	if c.network != nil {
		p.fromNetwork()
	}
	return &p, nil
}

func (c *qrClient) getDirect(ctx context.Context, path string) (int, envelope, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return 0, envelope{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Service-Key", c.serviceKey)
	return do(c.http, req)
}

// recordScan records a DIRECT_RESOLVE scan (idempotent on clientScanKey)
// and returns its id; nil when qr-service ignored it (bot User-Agent).
func (c *qrClient) recordScan(ctx context.Context, packetID, clientScanKey, userAgent, clientIP string) (*string, error) {
	var (
		status int
		env    envelope
		err    error
	)
	if c.network != nil {
		msg := map[string]any{
			"packet_id":       packetID,
			"scan_source":     "DIRECT_RESOLVE",
			"client_scan_key": clientScanKey,
		}
		if userAgent != "" {
			msg["user_agent"] = truncate(userAgent, 1000)
		}
		if clientIP != "" {
			msg["client_ip"] = clientIP
		}
		status, env, err = c.network.send(ctx, "qr/report_scan", msg)
	} else {
		body, _ := json.Marshal(map[string]any{"data": map[string]any{
			"packet_id":       packetID,
			"scan_source":     "DIRECT_RESOLVE",
			"client_scan_key": clientScanKey,
		}})
		var req *http.Request
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/v1/scans", bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		if userAgent != "" {
			req.Header.Set("User-Agent", userAgent)
		}
		if clientIP != "" {
			req.Header.Set("X-Forwarded-For", clientIP)
		}
		status, env, err = do(c.http, req)
	}
	if err != nil {
		return nil, fmt.Errorf("record scan: %w", err)
	}
	if env.Status != "success" {
		return nil, fmt.Errorf("record scan: HTTP %d %s", status, env.errcode())
	}
	var out struct {
		ScanID *string `json:"scan_id"`
	}
	_ = json.Unmarshal(env.Data, &out)
	return out.ScanID, nil
}

// orderReport is qr/report_order's message.
type orderReport struct {
	OrderID      string   `json:"order_id"`
	PacketID     string   `json:"packet_id"`
	ScanID       string   `json:"scan_id,omitempty"`
	BppID        string   `json:"bpp_id,omitempty"`
	ProviderID   string   `json:"provider_id,omitempty"`
	ProviderName string   `json:"provider_name,omitempty"`
	Status       string   `json:"status"`
	Total        *float64 `json:"total,omitempty"`
	Currency     string   `json:"currency,omitempty"`
	OrderedAt    string   `json:"ordered_at,omitempty"`
}

// reportOrder tells qr-service about one of this BAP's QR orders, so the
// ION console can list it (qr/report_order; network only).
func (c *qrClient) reportOrder(ctx context.Context, r orderReport) error {
	if !c.reportsOrders() {
		return nil
	}
	status, env, err := c.network.send(ctx, "qr/report_order", r)
	if err != nil {
		return fmt.Errorf("report order: %w", err)
	}
	if env.Status != "success" {
		return fmt.Errorf("report order: HTTP %d %s", status, env.errcode())
	}
	return nil
}

// send POSTs one qr/* message to onix-bap, which signs it with this BAP's
// key and forwards it to qr-service's adapter; qr-service's answer comes
// back as the response.
func (n *networkSender) send(ctx context.Context, action string, message any) (int, envelope, error) {
	body, err := json.Marshal(map[string]any{
		"context": map[string]any{
			"version":       "2.0.0",
			"action":        action,
			"bapId":         n.bapID,
			"bapUri":        n.bapURI,
			"transactionId": uuid.NewString(),
			"messageId":     uuid.NewString(),
			"timestamp":     time.Now().UTC().Format(time.RFC3339),
		},
		"message": message,
	})
	if err != nil {
		return 0, envelope{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, n.callerURL+"/"+action, bytes.NewReader(body))
	if err != nil {
		return 0, envelope{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	return do(n.http, req)
}

// do sends req and decodes qr-service's (or the adapter's) JSON answer.
func do(client *http.Client, req *http.Request) (int, envelope, error) {
	resp, err := client.Do(req)
	if err != nil {
		return 0, envelope{}, err
	}
	defer resp.Body.Close() //nolint:errcheck
	var env envelope
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxQRServiceResponse)).Decode(&env); err != nil {
		return resp.StatusCode, envelope{}, fmt.Errorf("HTTP %d, unreadable body", resp.StatusCode)
	}
	return resp.StatusCode, env, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
