package preview_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bpp/internal/cancelsvc"
	"github.com/ion/winroom/bpp/internal/config"
	"github.com/ion/winroom/bpp/internal/preview"
	"github.com/ion/winroom/bpp/internal/updatesvc"
)

// order is a confirmed order: 2 × Tax Test Cake, paid Rp 99,900, Rp 5,000
// cancellation fee, returns allowed for 7 days with a 10% restocking fee.
const order = `{
  "status": {"code": "ACTIVE"},
  "commitments": [{
    "id": "commitment-cake", "status": {"descriptor": {"code": "ACTIVE"}},
    "resources": [{"id": "item-cake", "quantity": {"unitCode": "EA", "unitQuantity": 2}}],
    "offer": {"id": "offer-cake", "descriptor": {"name": "Tax Test Cake"},
      "offerAttributes": {"policies": {
        "cancellation": {"allowed": true, "fee": {"type": "FIXED", "value": 5000}},
        "returns": {"allowed": true, "window": "P7D", "restockingFee": {"type": "PERCENTAGE", "value": 10}}}},
      "considerations": [{"id": "offer-cake-price", "considerationAttributes": {"currency": "IDR", "totalAmount": 49950,
        "breakup": [{"type": "BASE_PRICE", "title": "Tax Test Cake", "amount": 45000},
                    {"type": "TAX", "title": "PPN 12%", "amount": 4950}]}}]},
    "commitmentAttributes": {"quantity": {"unitCode": "EA", "unitQuantity": 2}}
  }],
  "performance": [{"id": "f1", "commitmentIds": ["commitment-cake"], "status": {"code": "PENDING"}}],
  "consideration": [{"id": "consideration-1", "status": {"code": "QUOTED"},
    "considerationAttributes": {"@type": "ion:IONTradeConsideration", "currency": "IDR", "totalAmount": 99900,
      "breakup": [{"type": "BASE_PRICE", "title": "Tax Test Cake", "amount": 90000},
                  {"type": "TAX", "title": "PPN 12%", "amount": 9900}]}}],
  "settlements": [{"id": "settlement-1", "considerationId": "consideration-1", "status": "COMPLETE",
    "settlementAttributes": {"method": "ONLINE", "settledAmount": 99900, "currency": "IDR"}}]
}`

// testDB creates a throwaway database with every migration applied (see
// reconsvc's testDB). Without TEST_DATABASE_URL the test is skipped.
func testDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	admin := os.Getenv("TEST_DATABASE_URL")
	if admin == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	root, err := pgxpool.New(ctx, admin)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("preview_test_%d", rand.Int63())
	if _, err := root.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		root.Close()
		t.Fatal(err)
	}
	u, _ := url.Parse(admin)
	u.Path = "/" + name
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = root.Exec(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		root.Close()
	})
	files, _ := filepath.Glob("../../db/migrations/*.sql")
	sort.Strings(files)
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		up := strings.SplitN(string(b), "---- create above", 2)[0]
		if _, err := pool.Exec(ctx, up); err != nil {
			t.Fatalf("migration %s: %v", filepath.Base(f), err)
		}
	}
	return pool
}

// bpp is a BPP with one order, its cancel and update webhooks, and a fake
// onix caller that keeps every callback body exactly as sent.
type bpp struct {
	t         *testing.T
	pool      *pgxpool.Pool
	router    *gin.Engine
	callbacks chan []byte
	txID      uuid.UUID
	contract  map[string]any
}

func newBPP(t *testing.T, delivered bool) *bpp {
	t.Helper()
	gin.SetMode(gin.TestMode)
	pool := testDB(t)
	ctx := context.Background()
	b := &bpp{t: t, pool: pool, callbacks: make(chan []byte, 10), txID: uuid.New()}
	caller := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		b.callbacks <- body
		_, _ = w.Write([]byte(`{"message":{"ack":{"status":"ACK"}}}`))
	}))
	t.Cleanup(caller.Close)
	cfg := &config.Config{BppID: "bpp-1", BppURI: "http://bpp/receiver", BppCallerURL: caller.URL, NetworkID: "ion.id"}
	lh := logharbour.NewLogger(logharbour.NewLoggerContext(logharbour.Info), "test", io.Discard)

	if _, err := pool.Exec(ctx, `INSERT INTO bpp_identities (bpp_id, bpp_uri) VALUES ('bpp-1', 'http://bpp/receiver')`); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(order), &b.contract); err != nil {
		t.Fatal(err)
	}
	id := uuid.New()
	b.contract["id"] = id.String()
	var deliveredAt *time.Time
	if delivered {
		at := time.Now().Add(-time.Hour)
		deliveredAt = &at
		b.contract["performance"].([]any)[0].(map[string]any)["status"] = map[string]any{"code": "Delivered"}
	}
	attrs, _ := json.Marshal(b.contract)
	if _, err := pool.Exec(ctx, `
		INSERT INTO contracts (id, bpp_id, bap_id, bap_uri, transaction_id, provider_id, status, contract_attributes, delivered_at)
		VALUES ($1, 'bpp-1', 'bap-1', 'http://bap/receiver', $2, 'prov-1', 'ACTIVE', $3, $4)`,
		id, b.txID, attrs, deliveredAt); err != nil {
		t.Fatal(err)
	}

	b.router = gin.New()
	b.router.POST("/cancel", cancelsvc.NewHandler(pool, cfg, lh).Handle)
	b.router.POST("/update", updatesvc.NewHandler(pool, cfg, lh).Handle)
	return b
}

// send posts a cancel or update with try (nil: absent) and digest ("" for
// none); it returns the messageId, the HTTP status and the response body.
func (b *bpp) send(action string, try *bool, digest string, contract map[string]any) (string, int, map[string]any) {
	b.t.Helper()
	msgID := uuid.NewString()
	ctx := map[string]any{
		"version": "2.0.0", "action": action, "timestamp": time.Now().UTC().Format(time.RFC3339),
		"messageId": msgID, "transactionId": b.txID.String(),
		"bapId": "bap-1", "bapUri": "http://bap/receiver", "bppId": "bpp-1", "bppUri": "http://bpp/receiver",
		"networkId": "ion.id",
	}
	if try != nil {
		ctx["try"] = *try
	}
	if digest != "" {
		ctx["requestDigest"] = map[string]any{"digest": digest}
	}
	body, _ := json.Marshal(map[string]any{"context": ctx, "message": map[string]any{"contract": contract}})
	w := httptest.NewRecorder()
	b.router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/"+action, bytes.NewReader(body)))
	var resp map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	return msgID, w.Code, resp
}

// callback waits for the next on_cancel / on_update body, as sent.
func (b *bpp) callback() []byte {
	b.t.Helper()
	select {
	case body := <-b.callbacks:
		return body
	case <-time.After(10 * time.Second):
		b.t.Fatal("no callback")
		return nil
	}
}

// noCallback checks that nothing was sent.
func (b *bpp) noCallback() {
	b.t.Helper()
	select {
	case body := <-b.callbacks:
		b.t.Fatalf("unexpected callback: %s", body)
	case <-time.After(300 * time.Millisecond):
	}
}

// state is everything a change could touch: the contract row, its payment
// settlement, its commitments and the previews used up.
func (b *bpp) state() string {
	b.t.Helper()
	var s string
	if err := b.pool.QueryRow(context.Background(), `
		SELECT c.status::text || '|' || c.contract_attributes::text || '|' || c.updated_at::text || '|' ||
		       (SELECT count(*) FROM settlements WHERE contract_id = c.id)::text || '|' ||
		       (SELECT count(*) FROM commitments WHERE contract_id = c.id)::text
		  FROM contracts c WHERE c.transaction_id = $1`, b.txID).Scan(&s); err != nil {
		b.t.Fatal(err)
	}
	return s
}

func (b *bpp) status() string {
	b.t.Helper()
	var s string
	if err := b.pool.QueryRow(context.Background(), `SELECT status::text FROM contracts WHERE transaction_id = $1`, b.txID).Scan(&s); err != nil {
		b.t.Fatal(err)
	}
	return s
}

type callback struct {
	Context struct {
		Action    string `json:"action"`
		MessageID string `json:"messageId"`
		Try       *bool  `json:"try"`
	} `json:"context"`
	Message struct {
		Contract map[string]any `json:"contract"`
	} `json:"message"`
}

func parse(t *testing.T, raw []byte) callback {
	t.Helper()
	var c callback
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func nackCode(resp map[string]any) string {
	m, _ := resp["message"].(map[string]any)
	e, _ := m["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

// paymentRefund is the refund recorded on the contract's IONPayment.
func paymentRefund(c map[string]any) float64 {
	for _, s := range c["settlements"].([]any) {
		attrs, _ := s.(map[string]any)["settlementAttributes"].(map[string]any)
		if r, ok := attrs["refund"].(map[string]any); ok {
			v, _ := r["refundAmount"].(float64)
			return v
		}
	}
	return 0
}

var (
	yes = true
	no  = false
)

func cancelRequest(b *bpp) map[string]any {
	c, _ := deepCopy(b.contract)
	c["contractAttributes"] = map[string]any{"cancellation": map[string]any{"reason": map[string]any{"code": "CHANGE_OF_MIND"}}}
	return c
}

// setQty sets a commitment's quantity (resources and commitmentAttributes).
func setQty(cm map[string]any, q float64) {
	cm["resources"].([]any)[0].(map[string]any)["quantity"] = map[string]any{"unitCode": "EA", "unitQuantity": q}
	cm["commitmentAttributes"] = map[string]any{"quantity": map[string]any{"unitCode": "EA", "unitQuantity": q}}
}

func deepCopy(m map[string]any) (map[string]any, error) {
	raw, _ := json.Marshal(m)
	var out map[string]any
	return out, json.Unmarshal(raw, &out)
}

func TestCancelPreviewChangesNothingAndTheCommitApplies(t *testing.T) {
	b := newBPP(t, false)
	before := b.state()
	req := cancelRequest(b)

	msgID, code, _ := b.send("cancel", &yes, "", req)
	if code != http.StatusOK {
		t.Fatalf("preview: HTTP %d", code)
	}
	raw := b.callback()
	cb := parse(t, raw)
	if cb.Context.Action != "on_cancel" || cb.Context.Try == nil || !*cb.Context.Try {
		t.Fatalf("preview callback: action %s try %v, want on_cancel with try true", cb.Context.Action, cb.Context.Try)
	}
	if cb.Context.MessageID != msgID {
		t.Errorf("preview callback messageId %s, want the request's %s", cb.Context.MessageID, msgID)
	}
	if st := cb.Message.Contract["status"].(map[string]any)["code"]; st != "CANCELLED" {
		t.Errorf("preview contract status %v, want CANCELLED (the result if committed)", st)
	}
	if r := paymentRefund(cb.Message.Contract); r != 94900 {
		t.Errorf("preview refund %v, want 94900 (99,900 paid less the 5,000 fee)", r)
	}
	if after := b.state(); after != before {
		t.Fatalf("a preview changed the order:\nbefore %s\nafter  %s", before, after)
	}

	// A commit without the digest, with a digest of something else, or
	// asking for another change than the preview is refused; nothing changes.
	if _, code, resp := b.send("cancel", nil, "", req); code != http.StatusBadRequest || nackCode(resp) != "CTX_MISSING_FIELD" {
		t.Errorf("commit without requestDigest: HTTP %d %v, want 400 CTX_MISSING_FIELD", code, resp)
	}
	if _, code, resp := b.send("cancel", &no, preview.Digest([]byte("something else")), req); code != http.StatusBadRequest || nackCode(resp) != "CTX_INVALID_FIELD" {
		t.Errorf("commit with a wrong requestDigest: HTTP %d %v, want 400 CTX_INVALID_FIELD", code, resp)
	}
	other := cancelRequest(b)
	other["contractAttributes"] = map[string]any{"cancellation": map[string]any{"reason": map[string]any{"code": "OTHER"}}}
	if _, code, _ := b.send("cancel", &no, preview.Digest(raw), other); code != http.StatusBadRequest {
		t.Errorf("commit of another change than the preview: HTTP %d, want 400", code)
	}
	b.noCallback()
	if after := b.state(); after != before {
		t.Fatalf("a refused commit changed the order:\nbefore %s\nafter  %s", before, after)
	}

	// The commit with the digest of the preview body applies.
	commitID, code, _ := b.send("cancel", &no, preview.Digest(raw), req)
	if code != http.StatusOK {
		t.Fatalf("commit: HTTP %d", code)
	}
	cb = parse(t, b.callback())
	if cb.Context.Try == nil || *cb.Context.Try || cb.Context.MessageID != commitID {
		t.Errorf("commit callback: try %v messageId %s, want try false and %s", cb.Context.Try, cb.Context.MessageID, commitID)
	}
	if s := b.status(); s != "CANCELLED" {
		t.Errorf("after the commit the contract is %s, want CANCELLED", s)
	}
	if r := paymentRefund(cb.Message.Contract); r != 94900 {
		t.Errorf("committed refund %v, want 94900", r)
	}

	// The preview is used up.
	if _, code, _ := b.send("cancel", &no, preview.Digest(raw), req); code != http.StatusBadRequest {
		t.Errorf("second commit with the same digest: HTTP %d, want 400", code)
	}
}

func TestPartialCancelThroughUpdate(t *testing.T) {
	b := newBPP(t, false)
	before := b.state()
	req := cancelRequest(b)
	cm := req["commitments"].([]any)[0].(map[string]any)
	setQty(cm, 1)

	_, _, _ = b.send("update", &yes, "", req)
	raw := b.callback()
	cb := parse(t, raw)
	if cb.Context.Try == nil || !*cb.Context.Try {
		t.Fatalf("preview on_update try %v, want true", cb.Context.Try)
	}
	if r := paymentRefund(cb.Message.Contract); r != 44950 {
		t.Errorf("preview refund %v, want 44950 (one unit, 49,950, less the 5,000 fee)", r)
	}
	if after := b.state(); after != before {
		t.Fatalf("a preview changed the order:\nbefore %s\nafter  %s", before, after)
	}
	if _, code, _ := b.send("update", nil, "", req); code != http.StatusBadRequest {
		t.Errorf("commit without requestDigest: HTTP %d, want 400", code)
	}
	if _, code, _ := b.send("update", &no, preview.Digest(raw), req); code != http.StatusOK {
		t.Fatalf("commit: HTTP %d", code)
	}
	cb = parse(t, b.callback())
	if cb.Context.Try == nil || *cb.Context.Try {
		t.Errorf("commit on_update try %v, want false", cb.Context.Try)
	}
	if after := b.state(); after == before {
		t.Error("the commit changed nothing")
	}
	if s := b.status(); s != "ACTIVE" {
		t.Errorf("after a partial cancel the contract is %s, want ACTIVE", s)
	}
}

func TestAPreviewOfAnOrderThatChangedSinceIsStale(t *testing.T) {
	b := newBPP(t, false)
	req := cancelRequest(b)
	_, _, _ = b.send("cancel", &yes, "", req)
	raw := b.callback()

	// The seller moves the order on (any change to the contract).
	if _, err := b.pool.Exec(context.Background(), `UPDATE contracts SET updated_at = NOW() + interval '1 second' WHERE transaction_id = $1`, b.txID); err != nil {
		t.Fatal(err)
	}
	if _, code, resp := b.send("cancel", &no, preview.Digest(raw), req); code != http.StatusBadRequest || nackCode(resp) != "BIZ_QUOTE_EXPIRED_OR_CHANGED" {
		t.Errorf("commit of a stale preview: HTTP %d %v, want 400 BIZ_QUOTE_EXPIRED_OR_CHANGED", code, resp)
	}
	if s := b.status(); s != "ACTIVE" {
		t.Errorf("contract %s, want ACTIVE", s)
	}
}

func TestReturnPreviewAndCommit(t *testing.T) {
	b := newBPP(t, true)
	before := b.state()
	req, _ := deepCopy(b.contract)
	cm := req["commitments"].([]any)[0].(map[string]any)
	setQty(cm, 1)
	req["performance"] = append(req["performance"].([]any), map[string]any{
		"id": "return-1", "commitmentIds": []any{"commitment-cake"},
		"status":                map[string]any{"code": "Return_Initiated"},
		"performanceAttributes": map[string]any{"type": "RETURN"},
	})

	_, _, _ = b.send("update", &yes, "", req)
	raw := b.callback()
	cb := parse(t, raw)
	if cb.Context.Try == nil || !*cb.Context.Try {
		t.Fatalf("return preview try %v, want true", cb.Context.Try)
	}
	if !strings.Contains(string(raw), "Return_Approved") {
		t.Errorf("return preview does not approve the return: %s", raw)
	}
	if after := b.state(); after != before {
		t.Fatalf("a return preview changed the order:\nbefore %s\nafter  %s", before, after)
	}
	if _, code, _ := b.send("update", &no, preview.Digest([]byte("x")), req); code != http.StatusBadRequest {
		t.Errorf("return commit with a wrong digest: HTTP %d, want 400", code)
	}
	if _, code, _ := b.send("update", &no, preview.Digest(raw), req); code != http.StatusOK {
		t.Fatalf("return commit: HTTP %d", code)
	}
	cb = parse(t, b.callback())
	if cb.Context.Try == nil || *cb.Context.Try || !strings.Contains(fmt.Sprint(cb.Message.Contract["performance"]), "Return_Approved") {
		t.Errorf("return commit callback: try %v, performance %v", cb.Context.Try, cb.Message.Contract["performance"])
	}
	if after := b.state(); after == before {
		t.Error("the return commit changed nothing")
	}
}
