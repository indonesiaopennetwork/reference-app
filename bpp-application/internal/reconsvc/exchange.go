package reconsvc

// ION Release 2 reconciliation (ion-specs releases/release2/schema/core,
// "Settlement reconciliation"): three logical messages per agreement.
//
//	BAP starts:  BAP -- reconcile    PROPOSE --> BPP
//	             BAP <-- on_reconcile RESPOND -- BPP
//	             BAP -- reconcile    FINAL   --> BPP   AGREED
//
//	BPP starts:  BPP -- on_reconcile PROPOSE --> BAP
//	             BPP <-- reconcile    RESPOND -- BAP
//	             BPP -- on_reconcile FINAL   --> BAP   AGREED
//
// Endpoint ownership never changes: the BAP only sends /reconcile, the BPP
// only /on_reconcile. Each logical message has a fresh messageId; RESPOND and
// FINAL name the message they answer in inReplyToMessageId. A batch is one
// BAP/BPP pair and one orderDate. Only FINAL makes a settlement AGREED. When a
// RESPOND agrees with some settlements but not all, the initiator proposes
// the agreed ones again (same transactionId, a new PROPOSE that references
// the RESPOND), and finalises them after the counterparty confirms.
//
// This file holds the rules only, with no database access. Shared with
// bap-application/internal/reconcile_svc/exchange.go: keep the two copies in
// step.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/ion/winroom/bpp/internal/settlement"
)

// Phases and initiators of a reconciliation message.
const (
	PhasePropose = "PROPOSE"
	PhaseRespond = "RESPOND"
	PhaseFinal   = "FINAL"

	RoleBAP = "BAP"
	RoleBPP = "BPP"

	statusPending  = "PENDING"
	statusDisputed = "DISPUTED"
	statusAgreed   = "AGREED"

	// stateMatched marks a settlement this participant answered accord true
	// in a RESPOND: matched, waiting for the initiator's FINAL. It is not
	// agreed yet and is not proposed again by this participant.
	stateMatched = "MATCHED"
)

// actionOf is the action a role sends: the BAP /reconcile, the BPP
// /on_reconcile.
func actionOf(role string) string {
	if role == RoleBAP {
		return "reconcile"
	}
	return "on_reconcile"
}

// otherRole is the counterparty's role.
func otherRole(role string) string {
	if role == RoleBAP {
		return RoleBPP
	}
	return RoleBAP
}

// Message is a /reconcile or /on_reconcile as read off the wire.
type Message struct {
	Context struct {
		Action        string `json:"action"`
		Version       string `json:"version"`
		MessageID     string `json:"messageId"`
		TransactionID string `json:"transactionId"`
		BapID         string `json:"bapId"`
		BapURI        string `json:"bapUri"`
		BppID         string `json:"bppId"`
		BppURI        string `json:"bppUri"`
		SenderID      string `json:"senderId"`
		ReceiverID    string `json:"receiverId"`
		NetworkID     string `json:"networkId"`
		TTL           string `json:"ttl"`
	} `json:"context"`
	Message struct {
		SettlementDate       string         `json:"settlementDate"`
		OrderDate            string         `json:"orderDate"`
		Phase                string         `json:"phase"`
		InitiatedBy          string         `json:"initiatedBy"`
		InReplyToMessageID   string         `json:"inReplyToMessageId"`
		ReconciliationStatus string         `json:"reconciliationStatus"`
		Contracts            []any          `json:"contracts"`
		SettlementSummary    map[string]any `json:"settlementSummary"`
	} `json:"message"`
	// Error is set on an /on_reconcile that reports a failure instead of an
	// answer (an AsyncError). It is neither a response nor an agreement.
	Error map[string]any `json:"error"`
}

// parseMessage reads a reconciliation message.
func parseMessage(raw []byte) (*Message, error) {
	var m Message
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("not a reconciliation message: %w", err)
	}
	return &m, nil
}

// digest is the SHA-256 of a message body, to tell an exact retransmission
// (same messageId, same body) from a reused messageId with changed content.
// The context's timestamp is left out: a retransmission may carry a new one.
func digest(raw []byte) string {
	var v map[string]any
	if json.Unmarshal(raw, &v) == nil {
		if c := asMap(v["context"]); c != nil {
			delete(c, "timestamp")
		}
		if b, err := json.Marshal(v); err == nil {
			raw = b
		}
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

// Entry is one settlement in a message: its contract, its id and its
// figures (settlementAttributes).
type Entry struct {
	ContractID      string
	SettlementID    string
	ConsiderationID any
	Bag             map[string]any
}

// Key identifies a settlement across messages: contract and settlement id.
func (e Entry) Key() string { return e.ContractID + "/" + e.SettlementID }

// entries lists every settlement of a message's contracts, in order.
func entries(contracts []any) []Entry {
	var out []Entry
	for _, raw := range contracts {
		c := asMap(raw)
		for _, st := range slice(c["settlements"]) {
			s := asMap(st)
			out = append(out, Entry{ContractID: str(c["id"]), SettlementID: str(s["id"]),
				ConsiderationID: s["considerationId"], Bag: asMap(s["settlementAttributes"])})
		}
	}
	return out
}

// byKey indexes entries by Key.
func byKey(list []Entry) map[string]Entry {
	out := make(map[string]Entry, len(list))
	for _, e := range list {
		out[e.Key()] = e
	}
	return out
}

// accepted is whether an answered settlement has accord true.
func accepted(bag map[string]any) bool {
	a, _ := bag["accord"].(bool)
	return a
}

// checkInbound applies the role and phase rules to a message this
// participant (selfRole, selfID) received. It does not look at earlier
// messages; see checkReply and checkFinal for that.
func checkInbound(m *Message, selfRole, selfID string) error {
	peer := otherRole(selfRole)
	c, msg := m.Context, m.Message
	if want := actionOf(peer); c.Action != "" && c.Action != want {
		return fmt.Errorf("a %s may only receive /%s, not /%s", selfRole, want, c.Action)
	}
	peerID, ownID := c.BapID, c.BppID
	if peer == RoleBPP {
		peerID, ownID = c.BppID, c.BapID
	}
	if ownID != selfID {
		return fmt.Errorf("context names %s as the %s, not this participant (%s)", ownID, selfRole, selfID)
	}
	if c.SenderID != "" && c.SenderID != peerID {
		return fmt.Errorf("senderId %s is not the %s of the context (%s)", c.SenderID, peer, peerID)
	}
	if c.ReceiverID != "" && c.ReceiverID != selfID {
		return fmt.Errorf("receiverId %s is not this participant (%s)", c.ReceiverID, selfID)
	}
	if c.MessageID == "" || c.TransactionID == "" {
		return fmt.Errorf("context.messageId and context.transactionId are required")
	}
	if m.Error != nil {
		return nil // an error report carries no reconciliation message
	}
	if err := checkShape(msg.Phase, msg.InitiatedBy, peer, msg.InReplyToMessageID, msg.ReconciliationStatus, msg.OrderDate); err != nil {
		return err
	}
	return checkEntries(msg.Phase, msg.OrderDate, entries(msg.Contracts))
}

// checkShape applies the phase rules to a message sent by role sender.
func checkShape(phase, initiatedBy, sender, inReplyTo, status, orderDate string) error {
	if initiatedBy != RoleBAP && initiatedBy != RoleBPP {
		return fmt.Errorf("initiatedBy must be BAP or BPP, got %q", initiatedBy)
	}
	if orderDate == "" {
		return fmt.Errorf("orderDate is required")
	}
	switch phase {
	case PhasePropose:
		if initiatedBy != sender {
			return fmt.Errorf("a PROPOSE from the %s must have initiatedBy %s", sender, sender)
		}
		if status != statusPending {
			return fmt.Errorf("a PROPOSE must have reconciliationStatus PENDING, got %q", status)
		}
	case PhaseRespond:
		if initiatedBy == sender {
			return fmt.Errorf("the %s cannot RESPOND to its own proposal", sender)
		}
		if status != statusPending && status != statusDisputed {
			return fmt.Errorf("a RESPOND must have reconciliationStatus PENDING or DISPUTED, got %q", status)
		}
		if inReplyTo == "" {
			return fmt.Errorf("a RESPOND must name the proposal in inReplyToMessageId")
		}
	case PhaseFinal:
		if initiatedBy != sender {
			return fmt.Errorf("only the initiator (%s) may send FINAL", initiatedBy)
		}
		if status != statusAgreed {
			return fmt.Errorf("a FINAL must have reconciliationStatus AGREED, got %q", status)
		}
		if inReplyTo == "" {
			return fmt.Errorf("a FINAL must name the response in inReplyToMessageId")
		}
	default:
		return fmt.Errorf("phase must be PROPOSE, RESPOND or FINAL, got %q", phase)
	}
	return nil
}

// checkEntries checks a message's settlements: at least one, each once, each
// of the batch's orderDate, and accord as the phase requires.
func checkEntries(phase, orderDate string, list []Entry) error {
	if len(list) == 0 {
		return fmt.Errorf("the message has no settlements")
	}
	seen := map[string]bool{}
	for _, e := range list {
		if e.ContractID == "" || e.SettlementID == "" {
			return fmt.Errorf("every contract and settlement needs an id")
		}
		if seen[e.Key()] {
			return fmt.Errorf("settlement %s appears twice", e.Key())
		}
		seen[e.Key()] = true
		if d := str(e.Bag["orderDate"]); d != orderDate {
			return fmt.Errorf("settlement %s has orderDate %q, the batch %q", e.Key(), d, orderDate)
		}
		_, has := e.Bag["accord"].(bool)
		switch phase {
		case PhasePropose:
			if _, present := e.Bag["accord"]; present {
				return fmt.Errorf("a PROPOSE carries no accord (settlement %s)", e.Key())
			}
		case PhaseRespond:
			if !has {
				return fmt.Errorf("a RESPOND needs accord on every settlement (settlement %s)", e.Key())
			}
		case PhaseFinal:
			if !accepted(e.Bag) {
				return fmt.Errorf("a FINAL needs accord true on every settlement (settlement %s)", e.Key())
			}
		}
	}
	return nil
}

// checkReply checks that a RESPOND answers exactly the settlements of the
// proposal it names.
func checkReply(respond, proposal []Entry) error {
	want := byKey(proposal)
	if len(respond) != len(want) {
		return fmt.Errorf("the response answers %d settlements, the proposal had %d", len(respond), len(want))
	}
	for _, e := range respond {
		if _, ok := want[e.Key()]; !ok {
			return fmt.Errorf("the response answers settlement %s, which was not proposed", e.Key())
		}
	}
	return nil
}

// checkFinal checks a FINAL against the RESPOND it names (this
// participant's): exactly the settlements answered accord true, with the
// same figures.
func checkFinal(final, respond []Entry) error {
	agreed := map[string]Entry{}
	for _, e := range respond {
		if accepted(e.Bag) {
			agreed[e.Key()] = e
		}
	}
	if len(final) != len(agreed) {
		return fmt.Errorf("FINAL has %d settlements, the response agreed %d", len(final), len(agreed))
	}
	for _, e := range final {
		mine, ok := agreed[e.Key()]
		if !ok {
			return fmt.Errorf("FINAL includes settlement %s, which the response did not agree", e.Key())
		}
		if diffs := differences(e.Bag, mine.Bag); len(diffs) > 0 {
			return fmt.Errorf("FINAL changes the agreed figures of settlement %s: %s", e.Key(), strings.Join(diffs, "; "))
		}
	}
	return nil
}

// respondStatus is a RESPOND's reconciliationStatus: DISPUTED when any
// settlement is disputed, otherwise PENDING -- even when every accord is
// true, as only FINAL agrees.
func respondStatus(list []Entry) string {
	for _, e := range list {
		if !accepted(e.Bag) && !settlement.IsPendingCode(str(asMap(e.Bag["dispute"])["code"])) {
			return statusDisputed
		}
	}
	return statusPending
}

// split sorts a RESPOND's settlements into the accepted ones and the rest.
func split(list []Entry) (agreed, other []Entry) {
	for _, e := range list {
		if accepted(e.Bag) {
			agreed = append(agreed, e)
		} else {
			other = append(other, e)
		}
	}
	return agreed, other
}

// outcomeOf is what a settlement answered in a RESPOND becomes: matched
// (accord true, waiting for FINAL), disputed, or "" when it is pending (sent
// again once due).
func outcomeOf(bag map[string]any) string {
	switch {
	case accepted(bag):
		return stateMatched
	case settlement.IsPendingCode(str(asMap(bag["dispute"])["code"])):
		return ""
	}
	return statusDisputed
}

// contractsOf rebuilds a message's contracts from entries, keeping each
// contract's fields from the original contracts (by id) and only the given
// settlements, each with bag(e) as its figures.
func contractsOf(original []any, list []Entry, bag func(Entry) map[string]any) []any {
	keep := byKey(list)
	var out []any
	for _, raw := range original {
		c := asMap(raw)
		var settlements []any
		for _, e := range entries([]any{c}) {
			if _, ok := keep[e.Key()]; !ok {
				continue
			}
			st := map[string]any{"id": e.SettlementID, "settlementAttributes": bag(e)}
			if e.ConsiderationID != nil {
				st["considerationId"] = e.ConsiderationID
			}
			settlements = append(settlements, st)
		}
		if len(settlements) == 0 {
			continue
		}
		cp := map[string]any{}
		for k, v := range c {
			cp[k] = v
		}
		cp["settlements"] = settlements
		out = append(out, cp)
	}
	return out
}

// finalBag is a settlement's figures in this participant's FINAL: the figures
// it proposed, accord true, and the due date (its own, or else the one the
// counterparty stated).
func finalBag(proposed, answered map[string]any) map[string]any {
	out := copyBag(proposed)
	delete(out, "dispute")
	out["accord"] = true
	for _, k := range figureKeys {
		if a := asMap(out[k]); a != nil {
			delete(a, "diffValue")
		}
	}
	if out["dueDate"] == nil {
		if d := str(answered["dueDate"]); d != "" {
			out["dueDate"] = d
		}
	}
	return out
}

// copyBag copies a settlement's figures, the amounts one level deep, so a
// change to the copy leaves the original alone.
func copyBag(b map[string]any) map[string]any {
	out := make(map[string]any, len(b))
	for k, v := range b {
		if m, ok := v.(map[string]any); ok {
			cp := make(map[string]any, len(m))
			for k2, v2 := range m {
				cp[k2] = v2
			}
			v = cp
		}
		out[k] = v
	}
	return out
}

// figureKeys are the amounts of a settlement (ReconAmount).
var figureKeys = []string{"orderAmount", "commission", "withholdingAmount", "refundAmount", "netPayable", "recoveryAmount"}

// differences lists how two copies of a settlement's figures differ: the
// amounts, currency, who collected the payment (and so who owes whom), and
// the breakup. Empty when they match.
func differences(a, b map[string]any) []string {
	var out []string
	for _, k := range figureKeys {
		x, y := num(asMap(a[k])["value"]), num(asMap(b[k])["value"])
		if round2(x-y) != 0 {
			out = append(out, fmt.Sprintf("%s %v and %v", k, x, y))
		}
	}
	for _, k := range []string{"currency", "collectedBy", "relatedSettlementId", "adjustmentType"} {
		if str(a[k]) != str(b[k]) {
			out = append(out, fmt.Sprintf("%s %q and %q", k, str(a[k]), str(b[k])))
		}
	}
	if x, y := breakupKey(a["breakup"]), breakupKey(b["breakup"]); x != y {
		out = append(out, "breakup differs")
	}
	return out
}

// breakupKey is a canonical form of a breakup list, for comparing two.
func breakupKey(v any) string {
	var parts []string
	for _, raw := range slice(v) {
		b := asMap(raw)
		parts = append(parts, fmt.Sprintf("%s|%s|%.2f|%.2f", str(b["code"]), str(b["includedIn"]),
			num(b["amount"]), num(b["effectOnNetPayable"])))
	}
	sort.Strings(parts)
	return strings.Join(parts, ",")
}

// setIn records a settlement's new state, by contract.
func setIn(m map[string]map[string]string, contractID, settlementID, state string) {
	if m[contractID] == nil {
		m[contractID] = map[string]string{}
	}
	m[contractID][settlementID] = state
}

// withAccord sets a reply's accord; a disagreement carries no due date.
func withAccord(bag map[string]any, accord bool) map[string]any {
	if !accord {
		delete(bag, "dueDate")
	}
	bag["accord"] = accord
	return bag
}

// matchedIn are the settlements of contract that exchange reconID left
// MATCHED: with a payment, the pre-payout refunds counted in its figures,
// which become AGREED with it at the FINAL. (Recomputing the refunds then
// would also take in a refund made since, which is an adjustment.)
func matchedIn(contract map[string]any, reconID string) []string {
	var ids []string
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		a := asMap(st["settlementAttributes"])
		if str(a["reconciliationStatus"]) == stateMatched && str(a["reconciliationId"]) == reconID {
			ids = append(ids, str(st["id"]))
		}
	}
	return ids
}
