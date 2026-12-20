package reconsvc

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// recon builds a reconciliation message from a sender role, the way the
// ion-specs Release 2 examples are laid out.
func recon(t *testing.T, sender, phase, initiatedBy, inReplyTo, status string, settlements ...map[string]any) *Message {
	t.Helper()
	ctx := map[string]any{"action": actionOf(sender), "messageId": "m-" + phase, "transactionId": "txn-1",
		"bapId": "bap.example", "bppId": "bpp.example"}
	if sender == RoleBAP {
		ctx["senderId"], ctx["receiverId"] = "bap.example", "bpp.example"
	} else {
		ctx["senderId"], ctx["receiverId"] = "bpp.example", "bap.example"
	}
	var list []any
	for _, s := range settlements {
		list = append(list, s)
	}
	msg := map[string]any{"settlementDate": "2026-09-20", "orderDate": "2026-09-19", "phase": phase,
		"initiatedBy": initiatedBy, "reconciliationStatus": status,
		"contracts": []any{map[string]any{"id": "C1", "settlements": list}}}
	if inReplyTo != "" {
		msg["inReplyToMessageId"] = inReplyTo
	}
	raw, _ := json.Marshal(map[string]any{"context": ctx, "message": msg})
	m, err := parseMessage(raw)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// fig is one settlement with matching figures; extra fields are merged in.
func fig(id string, extra map[string]any) map[string]any {
	bag := map[string]any{"currency": "IDR", "collectedBy": "BAP", "orderDate": "2026-09-19",
		"orderAmount": map[string]any{"value": 98790.0}, "commission": map[string]any{"value": 2670.0},
		"withholdingAmount": map[string]any{"value": 0.0}, "refundAmount": map[string]any{"value": 0.0},
		"netPayable": map[string]any{"value": 96120.0}}
	for k, v := range extra {
		bag[k] = v
	}
	return map[string]any{"id": id, "settlementAttributes": bag}
}

func TestInboundRolesAndPhases(t *testing.T) {
	agreed := map[string]any{"accord": true, "dueDate": "2026-09-20"}
	ok := []*Message{
		recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusPending, fig("S1", nil)),
		recon(t, RoleBAP, PhaseRespond, RoleBPP, "m-PROPOSE", statusPending, fig("S1", agreed)),
		recon(t, RoleBAP, PhaseFinal, RoleBAP, "m-RESPOND", statusAgreed, fig("S1", agreed)),
	}
	for _, m := range ok {
		if err := checkInbound(m, RoleBPP, "bpp.example"); err != nil {
			t.Errorf("%s: %v", m.Message.Phase, err)
		}
	}
	bad := map[string]*Message{
		"BAP proposing as BPP":        recon(t, RoleBAP, PhasePropose, RoleBPP, "", statusPending, fig("S1", nil)),
		"PROPOSE with accord":         recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusPending, fig("S1", agreed)),
		"PROPOSE not PENDING":         recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusAgreed, fig("S1", nil)),
		"RESPOND to its own proposal": recon(t, RoleBAP, PhaseRespond, RoleBAP, "m-PROPOSE", statusPending, fig("S1", agreed)),
		"RESPOND without reference":   recon(t, RoleBAP, PhaseRespond, RoleBPP, "", statusPending, fig("S1", agreed)),
		"RESPOND without accord":      recon(t, RoleBAP, PhaseRespond, RoleBPP, "m-PROPOSE", statusPending, fig("S1", nil)),
		"RESPOND AGREED":              recon(t, RoleBAP, PhaseRespond, RoleBPP, "m-PROPOSE", statusAgreed, fig("S1", agreed)),
		"FINAL by the responder":      recon(t, RoleBAP, PhaseFinal, RoleBPP, "m-RESPOND", statusAgreed, fig("S1", agreed)),
		"FINAL with accord false":     recon(t, RoleBAP, PhaseFinal, RoleBAP, "m-RESPOND", statusAgreed, fig("S1", map[string]any{"accord": false})),
		"mixed order dates":           recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusPending, fig("S1", nil), fig("S2", map[string]any{"orderDate": "2026-09-18"})),
		"a settlement twice":          recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusPending, fig("S1", nil), fig("S1", nil)),
		"the BPP's own action":        recon(t, RoleBPP, PhasePropose, RoleBPP, "", statusPending, fig("S1", nil)),
	}
	for name, m := range bad {
		if err := checkInbound(m, RoleBPP, "bpp.example"); err == nil {
			t.Errorf("%s: accepted, want rejected", name)
		}
	}
	other := recon(t, RoleBAP, PhasePropose, RoleBAP, "", statusPending, fig("S1", nil))
	if err := checkInbound(other, RoleBPP, "another-bpp.example"); err == nil {
		t.Error("a message addressed to another BPP must be rejected")
	}
	// The BAP receives the BPP's messages.
	if err := checkInbound(recon(t, RoleBPP, PhasePropose, RoleBPP, "", statusPending, fig("S1", nil)), RoleBAP, "bap.example"); err != nil {
		t.Errorf("BPP PROPOSE at the BAP: %v", err)
	}
}

func TestResponseMustAnswerExactlyTheProposal(t *testing.T) {
	proposal := entries(recon(t, RoleBPP, PhasePropose, RoleBPP, "", statusPending, fig("S1", nil), fig("S2", nil)).Message.Contracts)
	full := entries(recon(t, RoleBAP, PhaseRespond, RoleBPP, "x", statusPending,
		fig("S1", map[string]any{"accord": true}), fig("S2", map[string]any{"accord": true})).Message.Contracts)
	if err := checkReply(full, proposal); err != nil {
		t.Errorf("a full answer: %v", err)
	}
	if err := checkReply(full[:1], proposal); err == nil {
		t.Error("an answer leaving a settlement out must be rejected")
	}
	extra := entries(recon(t, RoleBAP, PhaseRespond, RoleBPP, "x", statusPending,
		fig("S1", map[string]any{"accord": true}), fig("S3", map[string]any{"accord": true})).Message.Contracts)
	if err := checkReply(extra, proposal); err == nil {
		t.Error("an answer to a settlement not proposed must be rejected")
	}
}

func TestFinalMustRepeatTheAgreedSettlementsUnchanged(t *testing.T) {
	respond := entries(recon(t, RoleBPP, PhaseRespond, RoleBAP, "p", statusDisputed,
		fig("S1", map[string]any{"accord": true, "dueDate": "2026-09-20"}),
		fig("S2", map[string]any{"accord": false, "dispute": map[string]any{"code": "COMMISSION_MISMATCH"}})).Message.Contracts)
	good := entries(recon(t, RoleBAP, PhaseFinal, RoleBAP, "r", statusAgreed, fig("S1", map[string]any{"accord": true})).Message.Contracts)
	if err := checkFinal(good, respond); err != nil {
		t.Errorf("FINAL of the agreed settlement: %v", err)
	}
	withDisputed := entries(recon(t, RoleBAP, PhaseFinal, RoleBAP, "r", statusAgreed,
		fig("S1", map[string]any{"accord": true}), fig("S2", map[string]any{"accord": true})).Message.Contracts)
	if err := checkFinal(withDisputed, respond); err == nil {
		t.Error("FINAL including a disputed settlement must be rejected")
	}
	changed := entries(recon(t, RoleBAP, PhaseFinal, RoleBAP, "r", statusAgreed,
		fig("S1", map[string]any{"accord": true, "commission": map[string]any{"value": 2000.0}})).Message.Contracts)
	if err := checkFinal(changed, respond); err == nil || !strings.Contains(err.Error(), "commission") {
		t.Errorf("FINAL with changed figures: err = %v, want a commission difference", err)
	}
}

func TestRespondIsNeverAgreed(t *testing.T) {
	all := entries(recon(t, RoleBPP, PhaseRespond, RoleBAP, "p", statusPending,
		fig("S1", map[string]any{"accord": true}), fig("S2", map[string]any{"accord": true})).Message.Contracts)
	if got := respondStatus(all); got != statusPending {
		t.Errorf("all matching: %s, want PENDING (only FINAL agrees)", got)
	}
	pending := fig("S2", map[string]any{"accord": false, "dispute": map[string]any{"code": "SETTLEMENT_WINDOW_NOT_REACHED"}})
	if got := respondStatus(entries(recon(t, RoleBPP, PhaseRespond, RoleBAP, "p", statusPending,
		fig("S1", map[string]any{"accord": true}), pending).Message.Contracts)); got != statusPending {
		t.Errorf("one pending: %s, want PENDING", got)
	}
	disputed := fig("S2", map[string]any{"accord": false, "dispute": map[string]any{"code": "ORDER_AMOUNT_MISMATCH"}})
	if got := respondStatus(entries(recon(t, RoleBPP, PhaseRespond, RoleBAP, "p", statusDisputed,
		fig("S1", map[string]any{"accord": true}), disputed).Message.Contracts)); got != statusDisputed {
		t.Errorf("one disputed: %s, want DISPUTED", got)
	}
	if outcomeOf(asMap(fig("S", map[string]any{"accord": true})["settlementAttributes"])) != stateMatched {
		t.Error("accord true in a RESPOND is MATCHED, waiting for FINAL")
	}
}

func TestFinalCarriesTheProposedFiguresWithAccord(t *testing.T) {
	proposal := recon(t, RoleBPP, PhasePropose, RoleBPP, "", statusPending, fig("S1", nil), fig("S2", nil))
	answered := entries(recon(t, RoleBAP, PhaseRespond, RoleBPP, "p", statusPending,
		fig("S1", map[string]any{"accord": true, "dueDate": "2026-09-21"}),
		fig("S2", map[string]any{"accord": false, "dispute": map[string]any{"code": "OTHER"}})).Message.Contracts)
	agreed, _ := split(answered)
	by := byKey(answered)
	final := contractsOf(proposal.Message.Contracts, agreed, func(e Entry) map[string]any {
		return finalBag(e.Bag, by[e.Key()].Bag)
	})
	list := entries(final)
	if len(list) != 1 || list[0].SettlementID != "S1" {
		t.Fatalf("final = %+v, want only S1", list)
	}
	if !accepted(list[0].Bag) || str(list[0].Bag["dueDate"]) != "2026-09-21" {
		t.Errorf("final bag = %v, want accord true and the stated due date", list[0].Bag)
	}
	if _, ok := entries(proposal.Message.Contracts)[0].Bag["accord"]; ok {
		t.Error("building FINAL must not change the stored proposal")
	}
	if err := checkFinal(list, answered); err != nil {
		t.Errorf("our own FINAL fails our own check: %v", err)
	}
}

func TestAnswerComparesCurrencyCollectorAndBreakup(t *testing.T) {
	mine := asMap(fig("S1", nil)["settlementAttributes"])
	if _, accord, _ := answer(copyBag(mine), mine); !accord {
		t.Fatal("identical figures must agree")
	}
	cases := map[string]struct {
		change   map[string]any
		code     string
		field    string
		hasDiffs bool
	}{
		"currency":     {map[string]any{"currency": "USD"}, "OTHER", "currency", false},
		"collected by": {map[string]any{"collectedBy": "BPP"}, "OTHER", "collectedBy", false},
		"breakup": {map[string]any{"breakup": []any{map[string]any{"code": "RETURN", "includedIn": "REFUND", "amount": 10.0}}},
			"REFUND_MISMATCH", "RETURN", false},
		"tax breakup": {map[string]any{"breakup": []any{map[string]any{"code": "PPN", "includedIn": "ADDITIONAL", "amount": 5.0}}},
			"TAX_MISMATCH", "PPN", false},
		"recovery": {map[string]any{"recoveryAmount": map[string]any{"value": 100.0}}, "ADJUSTMENT_MISMATCH", "recoveryAmount", true},
	}
	for name, tc := range cases {
		theirs := copyBag(mine)
		for k, v := range tc.change {
			theirs[k] = v
		}
		reply, accord, dispute := answer(theirs, mine)
		if accord || str(dispute["code"]) != tc.code || str(dispute["field"]) != tc.field {
			t.Errorf("%s: accord=%v dispute=%v, want %s on %s", name, accord, dispute, tc.code, tc.field)
		}
		if tc.hasDiffs && asMap(reply["recoveryAmount"])["diffValue"] == nil {
			t.Errorf("%s: no diffValue on the differing amount: %v", name, reply)
		}
	}
}

func TestDigestIgnoresOnlyTheTimestamp(t *testing.T) {
	a := []byte(`{"context":{"messageId":"m1","timestamp":"2026-09-20T10:00:00Z"},"message":{"phase":"FINAL"}}`)
	b := []byte(`{"context":{"messageId":"m1","timestamp":"2026-09-20T10:05:00Z"},"message":{"phase":"FINAL"}}`)
	c := []byte(`{"context":{"messageId":"m1","timestamp":"2026-09-20T10:00:00Z"},"message":{"phase":"PROPOSE"}}`)
	if digest(a) != digest(b) {
		t.Error("a retransmission with a new timestamp is the same message")
	}
	if digest(a) == digest(c) {
		t.Error("changed content must give a different digest")
	}
}

// The sample messages in docs/specs/examples (a BPP-started exchange) follow
// the rules this BPP applies to what it receives and sends.
func TestTheDocumentedExamplesFollowTheRules(t *testing.T) {
	read := func(name string) *Message {
		raw, err := os.ReadFile(filepath.Join("..", "..", "..", "docs", "specs", "examples", name))
		if err != nil {
			t.Fatal(err)
		}
		m, err := parseMessage(raw)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	propose, respond, final := read("on_reconcile.json"), read("reconcile.json"), read("on_reconcile-final.json")
	if err := checkInbound(respond, RoleBPP, respond.Context.BppID); err != nil {
		t.Errorf("reconcile.json: %v", err)
	}
	for name, m := range map[string]*Message{"on_reconcile.json": propose, "on_reconcile-final.json": final} {
		if err := checkShape(m.Message.Phase, m.Message.InitiatedBy, RoleBPP, m.Message.InReplyToMessageID,
			m.Message.ReconciliationStatus, m.Message.OrderDate); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if err := checkEntries(m.Message.Phase, m.Message.OrderDate, entries(m.Message.Contracts)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	if respond.Message.InReplyToMessageID != propose.Context.MessageID || final.Message.InReplyToMessageID != respond.Context.MessageID {
		t.Error("the examples must reference each other")
	}
	if err := checkReply(entries(respond.Message.Contracts), entries(propose.Message.Contracts)); err != nil {
		t.Errorf("reconcile.json does not answer on_reconcile.json: %v", err)
	}
	if err := checkFinal(entries(final.Message.Contracts), entries(respond.Message.Contracts)); err != nil {
		t.Errorf("on_reconcile-final.json does not finalise reconcile.json: %v", err)
	}
}
