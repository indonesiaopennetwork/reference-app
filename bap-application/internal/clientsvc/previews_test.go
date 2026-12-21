package clientsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bap/internal/config"
	oncancelsvc "github.com/ion/winroom/bap/internal/on_cancel_svc"
	onupdatesvc "github.com/ion/winroom/bap/internal/on_update_svc"
	"github.com/ion/winroom/bap/internal/preview"
)

// previewTestDB creates a throwaway database with every migration applied
// and drops it when the test ends. Without TEST_DATABASE_URL the test is skipped.
func previewTestDB(t *testing.T) *pgxpool.Pool {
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
	name := fmt.Sprintf("clientsvc_test_%d", rand.Int63())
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

const previewOrder = `{
  "id": "contract-1", "status": {"code": "ACTIVE"},
  "commitments": [{
    "id": "commitment-cake", "status": {"descriptor": {"code": "ACTIVE"}},
    "resources": [{"id": "item-cake", "quantity": {"unitCode": "EA", "unitQuantity": 2}}],
    "offer": {"id": "offer-cake", "offerAttributes": {"policies": {"cancellation": {"allowed": true}}}},
    "commitmentAttributes": {"quantity": {"unitCode": "EA", "unitQuantity": 2}}
  }],
  "performance": [{"id": "f1", "commitmentIds": ["commitment-cake"], "status": {"code": "PENDING"}}]
}`

// sent is one request the BAP sent through the fake onix caller.
type sent struct {
	Context BecknContext `json:"context"`
	Message struct {
		Contract json.RawMessage `json:"contract"`
	} `json:"message"`
}

type previewFlow struct {
	t      *testing.T
	ctx    context.Context
	pool   *pgxpool.Pool
	svc    *ClientService
	router *gin.Engine
	txID   uuid.UUID

	mu   sync.Mutex
	out  []sent
	nack string // when set, the caller NACKs with this message
}

func newPreviewFlow(t *testing.T) *previewFlow {
	t.Helper()
	gin.SetMode(gin.TestMode)
	f := &previewFlow{t: t, ctx: context.Background(), pool: previewTestDB(t), txID: uuid.New()}
	caller := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var s sent
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &s)
		f.mu.Lock()
		f.out = append(f.out, s)
		nack := f.nack
		f.mu.Unlock()
		if nack != "" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = fmt.Fprintf(w, `{"message":{"ack":{"status":"NACK"},"error":{"code":"BIZ_QUOTE_EXPIRED_OR_CHANGED","message":%q}}}`, nack)
			return
		}
		_, _ = w.Write([]byte(`{"message":{"ack":{"status":"ACK"}}}`))
	}))
	t.Cleanup(caller.Close)
	cfg := &config.Config{BapID: "bap-1", BapURI: "http://bap/receiver", BapCallerURL: caller.URL, NetworkID: "ion.id",
		BppID: "bpp-1", BppURI: "http://bpp/receiver"}
	lh := logharbour.NewLogger(logharbour.NewLoggerContext(logharbour.Info), "test", io.Discard)
	f.svc = NewClientService(f.pool, cfg, lh, nil)
	f.router = gin.New()
	f.router.POST("/on_cancel", oncancelsvc.NewHandler(f.pool, cfg, lh).Handle)
	f.router.POST("/on_update", onupdatesvc.NewHandler(f.pool, cfg, lh).Handle)

	if _, err := f.pool.Exec(f.ctx, `INSERT INTO bap_identities (bap_id, bap_uri) VALUES ('bap-1', 'http://bap/receiver')`); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO transactions (transaction_id, bap_id, bpp_id, bpp_uri, status)
		VALUES ($1, 'bap-1', 'bpp-1', 'http://bpp/receiver', 'CONFIRMED')`, f.txID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO contract_snapshots (transaction_id, action, contract_id, contract)
		VALUES ($1, 'on_confirm', 'contract-1', $2)`, f.txID, []byte(previewOrder)); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *previewFlow) last() sent {
	f.t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.out) == 0 {
		f.t.Fatal("nothing sent")
	}
	return f.out[len(f.out)-1]
}

// callback posts a BPP callback body, exactly these bytes, to the webhook.
func (f *previewFlow) callback(action string, raw []byte) {
	f.t.Helper()
	w := httptest.NewRecorder()
	f.router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/"+action, bytes.NewReader(raw)))
	if w.Code != http.StatusOK {
		f.t.Fatalf("%s: HTTP %d %s", action, w.Code, w.Body)
	}
}

// previewBody is a BPP preview callback, deliberately indented: the digest
// must be over the bytes as received, not a re-encoding.
func (f *previewFlow) previewBody(action, msgID string, contract map[string]any) []byte {
	body := map[string]any{
		"context": map[string]any{"version": "2.0.0", "action": action, "messageId": msgID, "transactionId": f.txID.String(),
			"bapId": "bap-1", "bapUri": "http://bap/receiver", "bppId": "bpp-1", "bppUri": "http://bpp/receiver",
			"networkId": "ion.id", "timestamp": time.Now().UTC().Format(time.RFC3339), "try": true},
		"message": map[string]any{"contract": contract},
	}
	raw, _ := json.MarshalIndent(body, "", "    ")
	return raw
}

func (f *previewFlow) waitState(id uuid.UUID, state string) preview.Preview {
	f.t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		p, err := preview.Get(f.ctx, f.pool, id)
		if err == nil && p.State == state {
			return p
		}
		if time.Now().After(deadline) {
			f.t.Fatalf("preview %s: state %q (err %v), want %s", id, p.State, err, state)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (f *previewFlow) txnStatus() string {
	f.t.Helper()
	var s string
	if err := f.pool.QueryRow(f.ctx, `SELECT status::text FROM transactions WHERE transaction_id = $1`, f.txID).Scan(&s); err != nil {
		f.t.Fatal(err)
	}
	return s
}

func (f *previewFlow) snapshots() int {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(f.ctx, `SELECT count(*) FROM contract_snapshots WHERE transaction_id = $1`, f.txID).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

func cancelledContract() map[string]any {
	var c map[string]any
	_ = json.Unmarshal([]byte(previewOrder), &c)
	c["status"] = map[string]any{"code": "CANCELLED"}
	return c
}

func TestTheBuyerSeesThePreviewAndTheCommitCarriesItsDigest(t *testing.T) {
	f := newPreviewFlow(t)
	action, id, err := f.svc.CancelItems(f.ctx, &ClientCancelItemsRequest{TransactionID: f.txID.String(), ReasonCode: "CHANGE_OF_MIND",
		Items: []CancelItem{{CommitmentID: "commitment-cake", Quantity: 2}}})
	if err != nil {
		t.Fatal(err)
	}
	req := f.last()
	if action != "cancel" || req.Context.Action != "cancel" || req.Context.Try == nil || !*req.Context.Try || req.Context.RequestDigest != nil {
		t.Fatalf("first request: action %s, try %v, digest %v; want a cancel preview (try true, no digest)", req.Context.Action, req.Context.Try, req.Context.RequestDigest)
	}
	if req.Context.MessageID != id.String() {
		t.Errorf("preview id %s, want the request's messageId %s", id, req.Context.MessageID)
	}
	if s := f.txnStatus(); s != "CONFIRMED" {
		t.Errorf("asking for a preview moved the order to %s", s)
	}

	// The BPP's preview: recorded for the buyer, and the order unchanged.
	raw := f.previewBody("on_cancel", id.String(), cancelledContract())
	f.callback("on_cancel", raw)
	p := f.waitState(id, preview.StateReceived)
	if s, n := f.txnStatus(), f.snapshots(); s != "CONFIRMED" || n != 1 {
		t.Errorf("a preview changed the order: status %s, %d snapshots; want CONFIRMED, 1", s, n)
	}
	if !strings.Contains(string(p.PreviewContract), "CANCELLED") {
		t.Errorf("preview contract not kept: %s", p.PreviewContract)
	}

	// Accepting commits: try false, the digest of the exact bytes received,
	// and the same contract the preview asked about.
	status, err := f.svc.AcceptPreview(f.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	commit := f.last()
	if commit.Context.Try == nil || *commit.Context.Try {
		t.Errorf("commit try %v, want false", commit.Context.Try)
	}
	if commit.Context.RequestDigest == nil || commit.Context.RequestDigest.Digest != preview.Digest(raw) {
		t.Errorf("commit requestDigest %v, want %s", commit.Context.RequestDigest, preview.Digest(raw))
	}
	if commit.Context.MessageID == id.String() {
		t.Error("the commit reuses the preview's messageId")
	}
	if !sameJSON(commit.Message.Contract, req.Message.Contract) {
		t.Errorf("commit contract differs from the previewed one:\n%s\n%s", commit.Message.Contract, req.Message.Contract)
	}
	if status != "CANCEL_SENT" || f.txnStatus() != "CANCEL_SENT" {
		t.Errorf("after accepting: %s / %s, want CANCEL_SENT", status, f.txnStatus())
	}
	if _, err := f.svc.AcceptPreview(f.ctx, id); !errors.Is(err, ErrPreviewNotReady) {
		t.Errorf("accepting twice: %v, want ErrPreviewNotReady", err)
	}
}

func TestARefusedCommitLeavesTheOrderAsItWas(t *testing.T) {
	f := newPreviewFlow(t)
	_, id, err := f.svc.CancelItems(f.ctx, &ClientCancelItemsRequest{TransactionID: f.txID.String(), ReasonCode: "CHANGE_OF_MIND",
		Items: []CancelItem{{CommitmentID: "commitment-cake", Quantity: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	if req := f.last(); req.Context.Action != "update" {
		t.Fatalf("a partial cancel goes out as %s, want update", req.Context.Action)
	}
	var c map[string]any
	_ = json.Unmarshal([]byte(previewOrder), &c)
	f.callback("on_update", f.previewBody("on_update", id.String(), c))
	f.waitState(id, preview.StateReceived)

	f.mu.Lock()
	f.nack = "the order changed after this preview was sent; ask for a new preview"
	f.mu.Unlock()
	if _, err := f.svc.AcceptPreview(f.ctx, id); err == nil {
		t.Fatal("a NACKed commit was reported as sent")
	}
	p, _ := preview.Get(f.ctx, f.pool, id)
	if p.State != preview.StateFailed || !strings.Contains(p.Error, "order changed") {
		t.Errorf("preview %s %q, want FAILED with the BPP's reason", p.State, p.Error)
	}
	if s := f.txnStatus(); s != "CONFIRMED" {
		t.Errorf("after a refused commit the order is %s, want CONFIRMED", s)
	}
	if err := f.svc.DeclinePreview(f.ctx, id); err != nil {
		t.Errorf("dismissing a failed preview: %v", err)
	}
}

func TestAPreviewTheBppSendsIsCommittedOnlyWhenAccepted(t *testing.T) {
	f := newPreviewFlow(t)
	proposed := cancelledContract()
	proposed["status"] = map[string]any{"code": "ACTIVE"}
	proposed["commitments"].([]any)[0].(map[string]any)["status"] = map[string]any{"descriptor": map[string]any{"code": "ACTIVE", "shortDesc": "Substitute offered"}}
	bppMsg := uuid.New()
	raw := f.previewBody("on_update", bppMsg.String(), proposed)
	f.callback("on_update", raw)
	p := f.waitState(bppMsg, preview.StateReceived)
	if p.StartedBy != preview.StartedByBPP {
		t.Errorf("started_by %s, want BPP", p.StartedBy)
	}
	f.mu.Lock()
	nothingSent := len(f.out) == 0
	f.mu.Unlock()
	if !nothingSent || f.txnStatus() != "CONFIRMED" || f.snapshots() != 1 {
		t.Fatal("a BPP preview was acted on before the buyer accepted it")
	}

	if _, err := f.svc.AcceptPreview(f.ctx, bppMsg); err != nil {
		t.Fatal(err)
	}
	commit := f.last()
	if commit.Context.Action != "update" || commit.Context.Try == nil || *commit.Context.Try ||
		commit.Context.RequestDigest == nil || commit.Context.RequestDigest.Digest != preview.Digest(raw) {
		t.Errorf("commit: action %s try %v digest %v", commit.Context.Action, commit.Context.Try, commit.Context.RequestDigest)
	}
	want, _ := json.Marshal(proposed)
	if !sameJSON(commit.Message.Contract, want) {
		t.Errorf("the commit does not carry the BPP's proposed contract: %s", commit.Message.Contract)
	}

	// An on_cancel preview nobody asked for is not recorded.
	other := uuid.New()
	f.callback("on_cancel", f.previewBody("on_cancel", other.String(), cancelledContract()))
	time.Sleep(200 * time.Millisecond)
	if _, err := preview.Get(f.ctx, f.pool, other); err == nil {
		t.Error("an unrequested on_cancel preview was recorded")
	}
}

func sameJSON(a, b []byte) bool {
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return false
	}
	xa, _ := json.Marshal(x)
	ya, _ := json.Marshal(y)
	return bytes.Equal(xa, ya)
}
