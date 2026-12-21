package reconsvc

// End-to-end tests of the ION Release 2 exchange on a real database (see
// testDB; skipped without TEST_DATABASE_URL). The BAP is played by a fake
// onix caller that records what this BPP sends and ACKs it (or fails).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bpp/internal/config"
	"github.com/ion/winroom/bpp/internal/settlement"
)

const testBap = "bap-1"

// fakeCaller stands in for the onix BPP caller: it records every message
// and ACKs it, or answers HTTP 500 while fail says so.
type fakeCaller struct {
	mu   sync.Mutex
	sent []*Message
	raw  [][]byte
	fail func(m *Message) bool
	srv  *httptest.Server
}

func newFakeCaller(t *testing.T) *fakeCaller {
	f := &fakeCaller{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		m, _ := parseMessage(body)
		f.mu.Lock()
		f.sent = append(f.sent, m)
		f.raw = append(f.raw, body)
		if dir := os.Getenv("RECON_DUMP_DIR"); dir != "" && m != nil { // for checking against the ION schemas
			name := fmt.Sprintf("%s-%s-%d-%s-%s.json", "bpp", t.Name(), len(f.raw), m.Context.Action, m.Message.Phase)
			_ = os.WriteFile(filepath.Join(dir, name), body, 0o644)
		}
		fail := f.fail != nil && f.fail(m)
		f.mu.Unlock()
		if fail {
			http.Error(w, "unavailable", http.StatusInternalServerError)
			return
		}
		_, _ = w.Write([]byte(`{"message":{"ack":{"status":"ACK"}}}`))
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeCaller) last(t *testing.T) *Message {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.sent) == 0 {
		t.Fatal("nothing was sent")
	}
	return f.sent[len(f.sent)-1]
}

func (f *fakeCaller) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.sent)
}

type flow struct {
	t    *testing.T
	ctx  context.Context
	s    *Service
	pool *pgxpool.Pool
	bap  *fakeCaller
	// ionPayment stores the orders as Release 2 sends them: an IONPayment
	// with the refunds inside it (see eachFormat).
	ionPayment bool
}

// ionPaymentFlows marks the subtests eachFormat runs on IONPayment orders.
var ionPaymentFlows sync.Map

// eachFormat runs a flow test on an order stored before Release 2
// (IONSettlementReconciliation figures, the refund a separate settlement)
// and on one stored as Release 2 sends it (IONPayment, the refund inside
// it): both reconcile the same.
func eachFormat(t *testing.T, run func(t *testing.T)) {
	t.Run("stored-before-release2", run)
	t.Run("ionpayment", func(t *testing.T) {
		ionPaymentFlows.Store(t, true)
		defer ionPaymentFlows.Delete(t)
		run(t)
	})
}

// lateRefund records a 10,000 refund the seller pays after the payout
// (source PROVIDER) on c: a separate settlement, or on an IONPayment order
// a refund event.
func (f *flow) lateRefund(c map[string]any) {
	if f.ionPayment {
		settlement.AddRefund(c, "refund-late", 10000, settlement.ReasonItemReturned, settlement.SourceProvider, "GW-late", time.Now())
		settlement.Refresh(c)
		return
	}
	c["settlements"] = append(slice(c["settlements"]), map[string]any{"id": "refund-late", "status": "COMMITTED",
		"settlementAttributes": map[string]any{"currency": "IDR", "refund": map[string]any{"amount": 10000.0, "source": "PROVIDER"}}})
}

func newFlow(t *testing.T) *flow {
	pool := testDB(t)
	bap := newFakeCaller(t)
	cfg := &config.Config{BppID: "bpp-1", BppURI: "http://bpp/receiver", BppCallerURL: bap.srv.URL, NetworkID: "ion.id",
		SettlementBasis: "AFTER_DELIVERY", SettlementWindow: "PT2M"}
	lh := logharbour.NewLogger(logharbour.NewLoggerContext(logharbour.Info), "test", io.Discard)
	if _, err := pool.Exec(context.Background(), `INSERT INTO bpp_identities (bpp_id, bpp_uri) VALUES ('bpp-1', 'http://bpp/receiver')`); err != nil {
		t.Fatal(err)
	}
	s := NewService(pool, cfg, lh)
	s.retryDelays = []time.Duration{0}
	_, ionPayment := ionPaymentFlows.Load(t)
	return &flow{t: t, ctx: context.Background(), s: s, pool: pool, bap: bap, ionPayment: ionPayment}
}

// contract stores testContract, delivered an hour ago (so due), created at
// createdAt.
func (f *flow) contract(createdAt time.Time) uuid.UUID {
	f.t.Helper()
	c := testContract(f.t)
	id := uuid.New()
	c["id"] = id.String()
	if f.ionPayment {
		settlement.CurrentContext(c)
	}
	attrs, _ := json.Marshal(c)
	delivered := time.Now().Add(-time.Hour)
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO contracts (id, bpp_id, bap_id, bap_uri, transaction_id, provider_id, status, contract_attributes, delivered_at, created_at)
		VALUES ($1, 'bpp-1', $2, 'http://bap/receiver', $3, 'prov-1', 'COMPLETE', $4, $5, $6)`,
		id, testBap, uuid.New(), attrs, delivered, createdAt); err != nil {
		f.t.Fatal(err)
	}
	return id
}

// settlementState is one settlement's state in this BPP's copy.
func (f *flow) settlementState(id uuid.UUID, settlementID string) string {
	f.t.Helper()
	c, err := f.s.storedContract(f.ctx, f.pool, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return str(settlement.StateOf(c, settlementID)["reconciliationStatus"])
}

// state is a contract's payment state: its reconciliationStatus.
func (f *flow) state(id uuid.UUID) string {
	f.t.Helper()
	c, err := f.s.storedContract(f.ctx, f.pool, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return str(asMap(asMap(paymentOf(c))["settlementAttributes"])["reconciliationStatus"])
}

// bapMessage is a /reconcile from the BAP.
func (f *flow) bapMessage(txnID, msgID, phase, initiatedBy, inReplyTo, status, orderDate string, contracts []any) []byte {
	msg := map[string]any{"settlementDate": settlement.Date(time.Now()), "orderDate": orderDate, "phase": phase,
		"initiatedBy": initiatedBy, "reconciliationStatus": status, "contracts": contracts,
		"settlementSummary": summaryOf(testBap, "bpp-1", settlement.Date(time.Now()), contracts)}
	if inReplyTo != "" {
		msg["inReplyToMessageId"] = inReplyTo
	}
	raw, _ := json.Marshal(map[string]any{"context": map[string]any{
		"version": "2.0.0", "action": "reconcile", "messageId": msgID, "transactionId": txnID,
		"bapId": testBap, "bapUri": "http://bap/receiver", "bppId": "bpp-1", "bppUri": "http://bpp/receiver",
		"senderId": testBap, "receiverId": "bpp-1", "networkId": "ion.id", "timestamp": time.Now().UTC().Format(time.RFC3339),
	}, "message": msg})
	return raw
}

// receive applies a BAP message and runs what it triggers.
func (f *flow) receive(raw []byte) error {
	next, err := f.s.Receive(f.ctx, raw, "Signature keyId=\"bap-1|k1|ed25519\"")
	if err == nil && next != nil {
		next(f.ctx)
	}
	return err
}

// answer is the BAP's RESPOND to a proposal this BPP sent: accord per
// settlement as decide says (true, or a dispute code).
func (f *flow) answer(p *Message, decide func(e Entry) string) []byte {
	list := entries(p.Message.Contracts)
	by := byKey(list)
	contracts := contractsOf(p.Message.Contracts, list, func(e Entry) map[string]any {
		b := copyBag(by[e.Key()].Bag)
		if code := decide(e); code == "" {
			b["accord"], b["dueDate"] = true, settlement.Date(time.Now())
		} else {
			b["accord"], b["dispute"] = false, map[string]any{"code": code}
		}
		return b
	})
	status := respondStatus(entries(contracts))
	return f.bapMessage(p.Context.TransactionID, uuid.NewString(), PhaseRespond, RoleBPP, p.Context.MessageID, status,
		p.Message.OrderDate, contracts)
}

func agreeAll(Entry) string { return "" }

func TestBapStartsAndEveryFigureMatches(t *testing.T) {
	eachFormat(t, testBapStartsAndEveryFigureMatches)
}

func testBapStartsAndEveryFigureMatches(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	due, err := f.s.Contracts(f.ctx, "prov-1", time.Now())
	if err != nil || len(due) != 1 {
		t.Fatalf("due = %v, %v", due, err)
	}
	// The BAP proposes figures that match this BPP's own.
	propose := f.bapMessage("txn-a", "bap-propose-1", PhasePropose, RoleBAP, "", statusPending, due[0].OrderDate,
		[]any{due[0].proposal()})
	if err := f.receive(propose); err != nil {
		t.Fatal(err)
	}
	respond := f.bap.last(t)
	if respond.Context.Action != "on_reconcile" || respond.Message.Phase != PhaseRespond || respond.Message.InitiatedBy != RoleBAP ||
		respond.Message.InReplyToMessageID != "bap-propose-1" || respond.Message.ReconciliationStatus != statusPending ||
		respond.Context.MessageID == "bap-propose-1" || respond.Context.TransactionID != "txn-a" {
		t.Fatalf("respond = %+v / %+v", respond.Context, respond.Message)
	}
	answered := entries(respond.Message.Contracts)
	if len(answered) != 1 || !accepted(answered[0].Bag) || str(answered[0].Bag["dueDate"]) == "" {
		t.Fatalf("answer = %+v", answered)
	}
	if got := f.state(id); got != stateMatched {
		t.Fatalf("after RESPOND the payment is %q, want MATCHED (waiting for FINAL)", got)
	}

	// An exact retransmission is acknowledged without being applied again;
	// the same messageId with other content is rejected.
	if err := f.receive(propose); err != nil {
		t.Errorf("retransmission: %v", err)
	}
	if f.bap.count() != 1 {
		t.Errorf("a retransmission must not be answered twice: %d messages sent", f.bap.count())
	}
	changed := f.bapMessage("txn-a", "bap-propose-1", PhasePropose, RoleBAP, "", statusPending, "2026-01-01", []any{due[0].proposal()})
	if err := f.receive(changed); !errors.Is(err, ErrRejected) {
		t.Errorf("same messageId, changed content: err = %v, want rejected", err)
	}

	// A FINAL that changes the agreed figures is rejected and changes nothing.
	finalOf := func(msgID string, tweak func(map[string]any)) []byte {
		contracts := contractsOf(respond.Message.Contracts, answered, func(e Entry) map[string]any {
			b := finalBag(e.Bag, e.Bag)
			if tweak != nil {
				tweak(b)
			}
			return b
		})
		return f.bapMessage("txn-a", msgID, PhaseFinal, RoleBAP, respond.Context.MessageID, statusAgreed, due[0].OrderDate, contracts)
	}
	bad := finalOf("bap-final-bad", func(b map[string]any) { b["commission"] = map[string]any{"value": 1.0} })
	if err := f.receive(bad); !errors.Is(err, ErrRejected) {
		t.Fatalf("FINAL with changed figures: err = %v, want rejected", err)
	}
	if got := f.state(id); got != stateMatched {
		t.Fatalf("a rejected FINAL changed the state to %q", got)
	}

	if err := f.receive(finalOf("bap-final-1", nil)); err != nil {
		t.Fatal(err)
	}
	if got := f.state(id); got != statusAgreed {
		t.Fatalf("after FINAL the payment is %q, want AGREED", got)
	}
	if got := f.settlementState(id, "refund-a-c1"); got != statusAgreed {
		t.Errorf("after FINAL the refund counted in the payment is %q, want AGREED", got)
	}
	var status, phase string
	_ = f.pool.QueryRow(f.ctx, `SELECT status, phase FROM reconciliations WHERE transaction_id = 'txn-a'`).Scan(&status, &phase)
	if status != statusAgreed || phase != PhaseFinal {
		t.Errorf("exchange status=%s phase=%s, want AGREED / FINAL", status, phase)
	}
	var stored, withSignature int
	_ = f.pool.QueryRow(f.ctx, `SELECT count(*), count(signature) FROM reconciliation_messages WHERE transaction_id = 'txn-a'`).Scan(&stored, &withSignature)
	if stored != 3 || withSignature != 2 {
		t.Errorf("stored %d messages (%d with a signature), want PROPOSE, RESPOND, FINAL with the two received signed", stored, withSignature)
	}

	// An agreed settlement is never changed: a new proposal with other
	// figures is disputed, and the settlement stays AGREED.
	again := due[0].proposal()
	bag := asMap(asMap(slice(again["settlements"])[0])["settlementAttributes"])
	bag["commission"] = map[string]any{"value": 5.0}
	if err := f.receive(f.bapMessage("txn-b", "bap-propose-2", PhasePropose, RoleBAP, "", statusPending, due[0].OrderDate, []any{again})); err != nil {
		t.Fatal(err)
	}
	if a := entries(f.bap.last(t).Message.Contracts)[0].Bag; accepted(a) {
		t.Errorf("changed figures on an agreed settlement must be disputed: %v", a)
	}
	if got := f.state(id); got != statusAgreed {
		t.Errorf("an agreed settlement changed to %q", got)
	}
}

func TestBppStartsAndALostFinalIsResent(t *testing.T) {
	eachFormat(t, testBppStartsAndALostFinalIsResent)
}

func testBppStartsAndALostFinalIsResent(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	batches, err := f.s.Send(f.ctx, "prov-1", testBap, nil)
	if err != nil || len(batches) != 1 {
		t.Fatalf("send: %v, %v", batches, err)
	}
	propose := f.bap.last(t)
	if propose.Context.Action != "on_reconcile" || propose.Message.Phase != PhasePropose || propose.Message.InitiatedBy != RoleBPP ||
		propose.Message.ReconciliationStatus != statusPending || propose.Message.InReplyToMessageID != "" {
		t.Fatalf("propose = %+v", propose.Message)
	}
	if _, ok := entries(propose.Message.Contracts)[0].Bag["accord"]; ok {
		t.Fatal("a PROPOSE carries no accord")
	}
	if got := f.state(id); got != statusPending {
		t.Fatalf("after PROPOSE the payment is %q, want PENDING", got)
	}

	// The BAP agrees; the FINAL cannot be delivered.
	f.bap.fail = func(m *Message) bool { return m.Message.Phase == PhaseFinal }
	if err := f.receive(f.answer(propose, agreeAll)); err != nil {
		t.Fatal(err)
	}
	final := f.bap.last(t)
	if final.Message.Phase != PhaseFinal || final.Message.ReconciliationStatus != statusAgreed ||
		!accepted(entries(final.Message.Contracts)[0].Bag) {
		t.Fatalf("final = %+v", final.Message)
	}
	var delivery string
	_ = f.pool.QueryRow(f.ctx, `SELECT delivery_status FROM reconciliation_messages WHERE message_id = $1`, final.Context.MessageID).Scan(&delivery)
	if delivery != deliveryFailed {
		t.Fatalf("undelivered FINAL is %s, want FAILED", delivery)
	}
	if got := f.state(id); got != statusAgreed {
		t.Fatalf("after FINAL the payment is %q, want AGREED", got)
	}

	// The next send delivers the same FINAL, unchanged.
	f.bap.fail = nil
	before := f.bap.count()
	if _, err := f.s.Send(f.ctx, "prov-1", testBap, nil); !errors.Is(err, ErrNothingDue) {
		t.Fatalf("send after agreement: %v, want nothing due", err)
	}
	if f.bap.count() != before+1 {
		t.Fatalf("the lost FINAL was not resent")
	}
	resent := f.bap.last(t)
	f.bap.mu.Lock()
	first, again := f.bap.raw[before-1], f.bap.raw[before]
	f.bap.mu.Unlock()
	if resent.Context.MessageID != final.Context.MessageID || digest(first) != digest(again) {
		t.Errorf("the resent FINAL must keep its identity and content")
	}
	_ = f.pool.QueryRow(f.ctx, `SELECT delivery_status FROM reconciliation_messages WHERE message_id = $1`, final.Context.MessageID).Scan(&delivery)
	var attempts int
	_ = f.pool.QueryRow(f.ctx, `SELECT attempts FROM reconciliation_messages WHERE message_id = $1`, final.Context.MessageID).Scan(&attempts)
	if attempts != deliveryAttempts+1 {
		t.Errorf("FINAL took %d attempts, want %d failed and 1 delivered", attempts, deliveryAttempts)
	}
	if delivery != deliverySent {
		t.Errorf("resent FINAL is %s, want SENT", delivery)
	}
}

func TestMixedAnswerProposesTheMatchingOnesAgain(t *testing.T) {
	f := newFlow(t)
	created := time.Now().Add(-2 * time.Hour)
	good, bad := f.contract(created), f.contract(created)
	if _, err := f.s.Send(f.ctx, "prov-1", testBap, nil); err != nil {
		t.Fatal(err)
	}
	propose := f.bap.last(t)
	if n := len(entries(propose.Message.Contracts)); n != 2 {
		t.Fatalf("proposal has %d settlements, want 2", n)
	}
	disputeBad := func(e Entry) string {
		if e.ContractID == bad.String() {
			return "COMMISSION_MISMATCH"
		}
		return ""
	}
	respond := f.answer(propose, disputeBad)
	if err := f.receive(respond); err != nil {
		t.Fatal(err)
	}
	again := f.bap.last(t)
	var respondMsg Message
	_ = json.Unmarshal(respond, &respondMsg)
	list := entries(again.Message.Contracts)
	if again.Message.Phase != PhasePropose || again.Context.TransactionID != propose.Context.TransactionID ||
		again.Message.InReplyToMessageID != respondMsg.Context.MessageID || len(list) != 1 || list[0].ContractID != good.String() {
		t.Fatalf("after a mixed answer: %+v with %d settlements, want a new PROPOSE of the matching one", again.Message, len(list))
	}
	if f.state(good) != statusPending || f.state(bad) != statusDisputed {
		t.Fatalf("states good=%s bad=%s, want PENDING / DISPUTED", f.state(good), f.state(bad))
	}
	if err := f.receive(f.answer(again, agreeAll)); err != nil {
		t.Fatal(err)
	}
	final := f.bap.last(t)
	if final.Message.Phase != PhaseFinal || len(entries(final.Message.Contracts)) != 1 {
		t.Fatalf("final = %+v", final.Message)
	}
	if f.state(good) != statusAgreed || f.state(bad) != statusDisputed {
		t.Errorf("states good=%s bad=%s, want AGREED / DISPUTED", f.state(good), f.state(bad))
	}
}

func TestOneProposalPerOrderDate(t *testing.T) {
	f := newFlow(t)
	f.contract(time.Now().Add(-26 * time.Hour))
	f.contract(time.Now().Add(-2 * time.Hour))
	batches, err := f.s.Send(f.ctx, "prov-1", testBap, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(batches) != 2 || batches[0].OrderDate == batches[1].OrderDate || batches[0].TransactionID == batches[1].TransactionID {
		t.Fatalf("batches = %+v, want two exchanges with different order dates", batches)
	}
	f.bap.mu.Lock()
	defer f.bap.mu.Unlock()
	for _, m := range f.bap.sent {
		for _, e := range entries(m.Message.Contracts) {
			if str(e.Bag["orderDate"]) != m.Message.OrderDate {
				t.Errorf("settlement orderDate %v in a batch for %s", e.Bag["orderDate"], m.Message.OrderDate)
			}
		}
	}
}

func TestARefundAfterAgreementIsProposedAsAnAdjustment(t *testing.T) {
	eachFormat(t, testARefundAfterAgreementIsProposedAsAnAdjustment)
}

func testARefundAfterAgreementIsProposedAsAnAdjustment(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	if _, err := f.s.Send(f.ctx, "prov-1", testBap, nil); err != nil {
		t.Fatal(err)
	}
	if err := f.receive(f.answer(f.bap.last(t), agreeAll)); err != nil {
		t.Fatal(err)
	}
	if f.state(id) != statusAgreed {
		t.Fatal("not agreed")
	}
	// The seller refunds 10,000 after the payout.
	c, _ := f.s.storedContract(f.ctx, f.pool, id)
	f.lateRefund(c)
	attrs, _ := json.Marshal(c)
	if _, err := f.pool.Exec(f.ctx, `UPDATE contracts SET contract_attributes = $2 WHERE id = $1`, id, attrs); err != nil {
		t.Fatal(err)
	}
	if _, err := f.s.Send(f.ctx, "prov-1", testBap, nil); err != nil {
		t.Fatal(err)
	}
	list := entries(f.bap.last(t).Message.Contracts)
	if len(list) != 1 || list[0].SettlementID != "refund-late" || str(list[0].Bag["relatedSettlementId"]) != "settlement-a" ||
		num(asMap(list[0].Bag["recoveryAmount"])["value"]) != 10000 {
		t.Fatalf("adjustment proposal = %+v", list)
	}
	if f.state(id) != statusAgreed {
		t.Errorf("proposing the adjustment changed the agreed payment to %s", f.state(id))
	}
	// Agreed: the late refund is reconciled, the payment stays agreed.
	if err := f.receive(f.answer(f.bap.last(t), agreeAll)); err != nil {
		t.Fatal(err)
	}
	if got := f.settlementState(id, "refund-late"); got != statusAgreed {
		t.Errorf("the agreed adjustment is %q, want AGREED", got)
	}
	if f.state(id) != statusAgreed {
		t.Errorf("agreeing the adjustment changed the payment to %s", f.state(id))
	}
}

func TestTheBppDoesNotAcceptAResponseToSomethingItDidNotPropose(t *testing.T) {
	f := newFlow(t)
	f.contract(time.Now().Add(-2 * time.Hour))
	due, _ := f.s.Contracts(f.ctx, "prov-1", time.Now())
	respond := f.bapMessage("txn-x", "r-1", PhaseRespond, RoleBPP, "no-such-proposal", statusPending, due[0].OrderDate,
		[]any{withAccordTrue(due[0].proposal())})
	if err := f.receive(respond); !errors.Is(err, ErrRejected) {
		t.Errorf("err = %v, want rejected", err)
	}
	final := f.bapMessage("txn-x", "f-1", PhaseFinal, RoleBAP, "no-such-response", statusAgreed, due[0].OrderDate,
		[]any{withAccordTrue(due[0].proposal())})
	if err := f.receive(final); !errors.Is(err, ErrRejected) {
		t.Errorf("err = %v, want rejected", err)
	}
}

func withAccordTrue(c map[string]any) map[string]any {
	for _, st := range slice(c["settlements"]) {
		b := asMap(asMap(st)["settlementAttributes"])
		b["accord"], b["dueDate"] = true, settlement.Date(time.Now())
	}
	return c
}
