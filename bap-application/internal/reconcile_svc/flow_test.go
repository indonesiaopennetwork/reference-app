package reconcilesvc

// End-to-end tests of the ION Release 2 exchange on a real database (see
// testDB; skipped without TEST_DATABASE_URL). The BPP is played by a fake
// onix caller that records what this BAP sends and ACKs it (or fails).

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

	"github.com/ion/winroom/bap/internal/config"
	"github.com/ion/winroom/bap/internal/settlement"
)

const testBpp = "bpp-1"

// fakeCaller stands in for the onix BAP caller: it records every message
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
			name := fmt.Sprintf("%s-%s-%d-%s-%s.json", "bap", t.Name(), len(f.raw), m.Context.Action, m.Message.Phase)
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
	bpp  *fakeCaller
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
	bpp := newFakeCaller(t)
	cfg := &config.Config{BapID: "bap-1", BapURI: "http://bap/receiver", BapCallerURL: bpp.srv.URL, NetworkID: "ion.id",
		SettlementBankCode: "MANDIRI", SettlementAccountNumber: "1", SettlementAccountName: "bap-1"}
	lh := logharbour.NewLogger(logharbour.NewLoggerContext(logharbour.Info), "test", io.Discard)
	if _, err := pool.Exec(context.Background(), `INSERT INTO bap_identities (bap_id, bap_uri) VALUES ('bap-1', 'http://bap/receiver')`); err != nil {
		t.Fatal(err)
	}
	s := NewService(pool, cfg, lh)
	s.retryDelays = []time.Duration{0}
	_, ionPayment := ionPaymentFlows.Load(t)
	return &flow{t: t, ctx: context.Background(), s: s, pool: pool, bpp: bpp, ionPayment: ionPayment}
}

// contract stores testContract as a delivered order created at createdAt
// (so due: its window is two minutes).
func (f *flow) contract(createdAt time.Time) string {
	f.t.Helper()
	c := testContract(f.t)
	id := uuid.NewString()
	c["id"] = id
	c["performance"] = []any{map[string]any{"status": map[string]any{"code": "DELIVERED"}}}
	if f.ionPayment {
		settlement.CurrentContext(c)
	}
	raw, _ := json.Marshal(c)
	txn := uuid.New()
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO transactions (transaction_id, bap_id, bpp_id, bpp_uri, status, created_at)
		VALUES ($1, 'bap-1', $2, 'http://bpp/receiver', 'COMPLETE', $3)`, txn, testBpp, createdAt); err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO contract_snapshots (transaction_id, contract_id, action, contract, created_at)
		VALUES ($1, $2, 'on_status', $3, $4)`, txn, id, raw, createdAt); err != nil {
		f.t.Fatal(err)
	}
	return id
}

// settlementState is one settlement's state in this BAP's latest copy.
func (f *flow) settlementState(id, settlementID string) string {
	f.t.Helper()
	own, err := f.s.latest(f.ctx, f.pool, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return str(settlement.StateOf(own.contract, settlementID)["reconciliationStatus"])
}

// state is a contract's payment state in this BAP's latest copy.
func (f *flow) state(id string) string {
	f.t.Helper()
	own, err := f.s.latest(f.ctx, f.pool, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return str(asMap(paymentOf(own.contract)["settlementAttributes"])["reconciliationStatus"])
}

func (f *flow) due() []DueContract {
	f.t.Helper()
	list, err := f.s.Contracts(f.ctx, testBpp, time.Now())
	if err != nil {
		f.t.Fatal(err)
	}
	return list
}

// bppMessage is an /on_reconcile from the BPP.
func (f *flow) bppMessage(txnID, msgID, phase, initiatedBy, inReplyTo, status, orderDate string, contracts []any) []byte {
	date := settlement.Date(time.Now())
	msg := map[string]any{"settlementDate": date, "orderDate": orderDate, "phase": phase,
		"initiatedBy": initiatedBy, "reconciliationStatus": status, "contracts": contracts,
		"settlementSummary": summaryOf("bap-1", testBpp, date, contracts)}
	if inReplyTo != "" {
		msg["inReplyToMessageId"] = inReplyTo
	}
	return f.envelope(txnID, msgID, map[string]any{"message": msg})
}

func (f *flow) envelope(txnID, msgID string, body map[string]any) []byte {
	body["context"] = map[string]any{
		"version": "2.0.0", "action": "on_reconcile", "messageId": msgID, "transactionId": txnID,
		"bapId": "bap-1", "bapUri": "http://bap/receiver", "bppId": testBpp, "bppUri": "http://bpp/receiver",
		"senderId": testBpp, "receiverId": "bap-1", "networkId": "ion.id", "timestamp": time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.Marshal(body)
	return raw
}

// receive applies a BPP message and runs what it triggers.
func (f *flow) receive(raw []byte) error {
	next, err := f.s.Receive(f.ctx, raw, "Signature keyId=\"bpp-1|k1|ed25519\"")
	if err == nil && next != nil {
		next(f.ctx)
	}
	return err
}

// answer is the BPP's RESPOND to a proposal this BAP sent: accord per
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
	return f.bppMessage(p.Context.TransactionID, uuid.NewString(), PhaseRespond, RoleBAP, p.Context.MessageID,
		respondStatus(entries(contracts)), p.Message.OrderDate, contracts)
}

func agreeAll(Entry) string { return "" }

func TestBppStartsAndEveryFigureMatches(t *testing.T) {
	eachFormat(t, testBppStartsAndEveryFigureMatches)
}

func testBppStartsAndEveryFigureMatches(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	due := f.due()
	if len(due) != 1 || !due[0].Due {
		t.Fatalf("due = %+v", due)
	}
	propose := f.bppMessage("txn-a", "bpp-propose-1", PhasePropose, RoleBPP, "", statusPending, due[0].OrderDate,
		[]any{due[0].proposal()})
	if err := f.receive(propose); err != nil {
		t.Fatal(err)
	}
	respond := f.bpp.last(t)
	if respond.Context.Action != "reconcile" || respond.Message.Phase != PhaseRespond || respond.Message.InitiatedBy != RoleBPP ||
		respond.Message.InReplyToMessageID != "bpp-propose-1" || respond.Context.TransactionID != "txn-a" {
		t.Fatalf("respond = %+v / %+v", respond.Context, respond.Message)
	}
	answered := entries(respond.Message.Contracts)
	if len(answered) != 1 || !accepted(answered[0].Bag) {
		t.Fatalf("answer = %+v", answered)
	}
	if got := f.state(id); got != stateMatched {
		t.Fatalf("after RESPOND the payment is %q, want MATCHED", got)
	}

	// Duplicates: the same message is acknowledged and not answered again;
	// the same messageId with other content is rejected.
	if err := f.receive(propose); err != nil {
		t.Errorf("retransmission: %v", err)
	}
	if f.bpp.count() != 1 {
		t.Errorf("a retransmission was answered again: %d messages sent", f.bpp.count())
	}
	if err := f.receive(f.bppMessage("txn-a", "bpp-propose-1", PhasePropose, RoleBPP, "", statusPending, "2026-01-01",
		[]any{due[0].proposal()})); !errors.Is(err, ErrRejected) {
		t.Errorf("changed retransmission: err = %v, want rejected", err)
	}

	finalOf := func(msgID string, tweak func(map[string]any)) []byte {
		contracts := contractsOf(respond.Message.Contracts, answered, func(e Entry) map[string]any {
			b := finalBag(e.Bag, e.Bag)
			if tweak != nil {
				tweak(b)
			}
			return b
		})
		return f.bppMessage("txn-a", msgID, PhaseFinal, RoleBPP, respond.Context.MessageID, statusAgreed, due[0].OrderDate, contracts)
	}
	if err := f.receive(finalOf("bpp-final-bad", func(b map[string]any) {
		b["netPayable"] = map[string]any{"value": 1.0}
	})); !errors.Is(err, ErrRejected) {
		t.Fatalf("FINAL with changed figures: err = %v, want rejected", err)
	}
	if got := f.state(id); got != stateMatched {
		t.Fatalf("a rejected FINAL changed the state to %q", got)
	}
	if err := f.receive(finalOf("bpp-final-1", nil)); err != nil {
		t.Fatal(err)
	}
	if got := f.state(id); got != statusAgreed {
		t.Fatalf("after FINAL the payment is %q, want AGREED", got)
	}
	if got := f.settlementState(id, "refund-a-c1"); got != statusAgreed {
		t.Errorf("after FINAL the refund counted in the payment is %q, want AGREED", got)
	}
	if len(f.due()) != 0 {
		t.Errorf("an agreed contract is still listed as open")
	}
	var stored, signed int
	_ = f.pool.QueryRow(f.ctx, `SELECT count(*), count(signature) FROM reconciliation_messages WHERE transaction_id = 'txn-a'`).Scan(&stored, &signed)
	if stored != 3 || signed != 2 {
		t.Errorf("stored %d messages (%d signed), want PROPOSE, RESPOND, FINAL with the two received signed", stored, signed)
	}
}

func TestBapStartsAndALostFinalIsResent(t *testing.T) {
	eachFormat(t, testBapStartsAndALostFinalIsResent)
}

func testBapStartsAndALostFinalIsResent(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	batches, err := f.s.Send(f.ctx, testBpp, nil)
	if err != nil || len(batches) != 1 {
		t.Fatalf("send: %v, %v", batches, err)
	}
	propose := f.bpp.last(t)
	if propose.Context.Action != "reconcile" || propose.Message.Phase != PhasePropose || propose.Message.InitiatedBy != RoleBAP {
		t.Fatalf("propose = %+v", propose.Message)
	}
	if f.state(id) != statusPending {
		t.Fatalf("after PROPOSE the payment is %q, want PENDING", f.state(id))
	}
	f.bpp.fail = func(m *Message) bool { return m.Message.Phase == PhaseFinal }
	respond := f.answer(propose, agreeAll)
	if err := f.receive(respond); err != nil {
		t.Fatal(err)
	}
	final := f.bpp.last(t)
	if final.Message.Phase != PhaseFinal || final.Message.ReconciliationStatus != statusAgreed {
		t.Fatalf("final = %+v", final.Message)
	}
	if f.state(id) != statusAgreed {
		t.Fatalf("after FINAL the payment is %q, want AGREED", f.state(id))
	}

	// The BPP repeats its RESPOND (it never got the FINAL): acknowledged, and
	// the same FINAL is sent again.
	f.bpp.fail = nil
	before := f.bpp.count()
	if err := f.receive(respond); err != nil {
		t.Fatal(err)
	}
	if f.bpp.count() != before+1 {
		t.Fatal("a repeated RESPOND did not resend the undelivered FINAL")
	}
	f.bpp.mu.Lock()
	first, again := f.bpp.raw[before-1], f.bpp.raw[before]
	f.bpp.mu.Unlock()
	if f.bpp.last(t).Context.MessageID != final.Context.MessageID || digest(first) != digest(again) {
		t.Error("the resent FINAL must keep its identity and content")
	}
	var delivery string
	_ = f.pool.QueryRow(f.ctx, `SELECT delivery_status FROM reconciliation_messages WHERE message_id = $1`, final.Context.MessageID).Scan(&delivery)
	var attempts int
	_ = f.pool.QueryRow(f.ctx, `SELECT attempts FROM reconciliation_messages WHERE message_id = $1`, final.Context.MessageID).Scan(&attempts)
	if attempts != deliveryAttempts+1 {
		t.Errorf("FINAL took %d attempts, want %d failed and 1 delivered", attempts, deliveryAttempts)
	}
	if delivery != deliverySent {
		t.Errorf("FINAL is %s, want SENT", delivery)
	}
	if _, err := f.s.Send(f.ctx, testBpp, nil); !errors.Is(err, ErrNothingDue) {
		t.Errorf("send after agreement: %v, want nothing due", err)
	}
}

func TestMixedAnswerProposesTheMatchingOnesAgain(t *testing.T) {
	f := newFlow(t)
	created := time.Now().Add(-2 * time.Hour)
	good, bad := f.contract(created), f.contract(created)
	if _, err := f.s.Send(f.ctx, testBpp, nil); err != nil {
		t.Fatal(err)
	}
	propose := f.bpp.last(t)
	respond := f.answer(propose, func(e Entry) string {
		if e.ContractID == bad {
			return "AMOUNT_MISMATCH"
		}
		return ""
	})
	if err := f.receive(respond); err != nil {
		t.Fatal(err)
	}
	var r Message
	_ = json.Unmarshal(respond, &r)
	again := f.bpp.last(t)
	list := entries(again.Message.Contracts)
	if again.Message.Phase != PhasePropose || again.Message.InReplyToMessageID != r.Context.MessageID ||
		again.Context.TransactionID != propose.Context.TransactionID || len(list) != 1 || list[0].ContractID != good {
		t.Fatalf("after a mixed answer: %+v (%d settlements), want a new PROPOSE of the matching one", again.Message, len(list))
	}
	if f.state(good) != statusPending || f.state(bad) != statusDisputed {
		t.Fatalf("good=%s bad=%s, want PENDING / DISPUTED", f.state(good), f.state(bad))
	}
	if err := f.receive(f.answer(again, agreeAll)); err != nil {
		t.Fatal(err)
	}
	if final := f.bpp.last(t); final.Message.Phase != PhaseFinal || len(entries(final.Message.Contracts)) != 1 {
		t.Fatalf("final = %+v", final.Message)
	}
	if f.state(good) != statusAgreed || f.state(bad) != statusDisputed {
		t.Errorf("good=%s bad=%s, want AGREED / DISPUTED", f.state(good), f.state(bad))
	}
}

func TestAnErrorOnReconcileIsNotAnAnswer(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	if _, err := f.s.Send(f.ctx, testBpp, nil); err != nil {
		t.Fatal(err)
	}
	propose := f.bpp.last(t)
	errMsg := f.envelope(propose.Context.TransactionID, propose.Context.MessageID, map[string]any{
		"error": map[string]any{"code": "ION-RECON-400", "message": "bad batch"}})
	if err := f.receive(errMsg); err != nil {
		t.Fatal(err)
	}
	var status, errText string
	_ = f.pool.QueryRow(f.ctx, `SELECT status, COALESCE(error_message, '') FROM reconciliations WHERE transaction_id = $1`,
		propose.Context.TransactionID).Scan(&status, &errText)
	if status != "FAILED" || errText == "" {
		t.Errorf("exchange status=%s error=%q, want FAILED with the error", status, errText)
	}
	if got := f.state(id); got != "" {
		t.Errorf("after an error the payment is %q, want it open again", got)
	}
	if due := f.due(); len(due) != 1 || !due[0].Due {
		t.Errorf("the contract must be due again after an error: %+v", due)
	}
	// An error that names nothing this BAP sent is rejected.
	stray := f.envelope("txn-unknown", uuid.NewString(), map[string]any{"error": map[string]any{"code": "X"}})
	if err := f.receive(stray); !errors.Is(err, ErrRejected) {
		t.Errorf("stray error: %v, want rejected", err)
	}
}

func TestARefundAfterAgreementIsProposedAsAnAdjustment(t *testing.T) {
	eachFormat(t, testARefundAfterAgreementIsProposedAsAnAdjustment)
}

func testARefundAfterAgreementIsProposedAsAnAdjustment(t *testing.T) {
	f := newFlow(t)
	id := f.contract(time.Now().Add(-2 * time.Hour))
	if _, err := f.s.Send(f.ctx, testBpp, nil); err != nil {
		t.Fatal(err)
	}
	if err := f.receive(f.answer(f.bpp.last(t), agreeAll)); err != nil {
		t.Fatal(err)
	}
	if f.state(id) != statusAgreed {
		t.Fatal("not agreed")
	}
	own, _ := f.s.latest(f.ctx, f.pool, id)
	f.lateRefund(own.contract)
	raw, _ := json.Marshal(own.contract)
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO contract_snapshots (transaction_id, contract_id, action, contract) VALUES ($1, $2, 'on_update', $3)`,
		own.txnID, id, raw); err != nil {
		t.Fatal(err)
	}
	if _, err := f.s.Send(f.ctx, testBpp, nil); err != nil {
		t.Fatal(err)
	}
	list := entries(f.bpp.last(t).Message.Contracts)
	if len(list) != 1 || list[0].SettlementID != "refund-late" || str(list[0].Bag["relatedSettlementId"]) != "settlement-a" ||
		num(asMap(list[0].Bag["recoveryAmount"])["value"]) != 10000 {
		t.Fatalf("adjustment proposal = %+v", list)
	}
	if f.state(id) != statusAgreed {
		t.Errorf("proposing the adjustment changed the agreed payment to %s", f.state(id))
	}
	// Agreed: the late refund is reconciled, the payment stays agreed.
	if err := f.receive(f.answer(f.bpp.last(t), agreeAll)); err != nil {
		t.Fatal(err)
	}
	if got := f.settlementState(id, "refund-late"); got != statusAgreed {
		t.Errorf("the agreed adjustment is %q, want AGREED", got)
	}
	if f.state(id) != statusAgreed {
		t.Errorf("agreeing the adjustment changed the payment to %s", f.state(id))
	}
}
