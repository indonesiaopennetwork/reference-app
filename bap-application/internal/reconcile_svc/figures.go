package reconcilesvc

import (
	"fmt"
	"sort"
	"strings"

	"github.com/ion/winroom/bap/internal/settlement"
)

// ION common/Settlement/v1 (IONSettlementReconciliation): the settlement
// object (package settlement), which /reconcile and /on_reconcile carry with
// each participant's figures.
const (
	reconcileContext = settlement.Context
	reconcileType    = settlement.Type
)

// Terms are the seller's default payout terms, used for a contract none of
// whose offers states its own (policies.settlement) and that carries none
// from before the terms moved to the offer.
type Terms struct {
	Basis, Window string
	// Account is this participant's own payout account (holderRole BAP or
	// BPP). It is added to a contract whose settlement doesn't carry one --
	// an order placed before payout accounts were declared -- so the
	// reconcile figures always name it.
	Account map[string]any
	// SelfID is this participant's subscriber ID: its account is marked with
	// the share it receives (settlement.Allocate).
	SelfID string
}

// Figures are one contract's reconciliation figures. The buyer's payment is
// held at the PJP; on agreement the PJP pays NetPayable to the BPP and
// Commission to the BAP, and returns Refund to the buyer:
// OrderAmount = NetPayable + Commission + Withholding + Refund.
type Figures struct {
	SettlementID    string `json:"settlement_id"`
	ConsiderationID string `json:"consideration_id"`
	CollectedBy     string `json:"collected_by,omitempty"`
	Currency        string `json:"currency"`
	// Basis / Window are the payout term the contract falls due by: of its
	// Terms, the one giving the latest due date (see assess).
	Basis  string `json:"settlement_basis,omitempty"`
	Window string `json:"settlement_window,omitempty"`
	// Terms are the payout terms of the contract's offers.
	Terms []settlement.Term `json:"-"`

	OrderAmount float64 `json:"order_amount"`
	Commission  float64 `json:"commission"`
	Withholding float64 `json:"withholding"`
	Refund      float64 `json:"refund"`
	NetPayable  float64 `json:"net_payable"`

	Accounts []any `json:"settlement_accounts,omitempty"`
	// Payment is the settlement object's payment details (status, paidAt,
	// gatewayRef, ...), sent on with the figures.
	Payment map[string]any `json:"-"`

	// OrderDate is the order's creation date in Asia/Jakarta time; DueDate
	// the date the payout falls due, once known. Set by the caller.
	OrderDate string `json:"order_date,omitempty"`
	DueDate   string `json:"due_date,omitempty"`
	// Breakup itemizes the refund (settlement.RefundBreakup); Collections
	// says who collected the buyer's money (settlement.Collections).
	Breakup     []any `json:"breakup,omitempty"`
	Collections []any `json:"collections,omitempty"`

	// RefundSettlementIDs are the pre-payout refunds counted in Refund.
	RefundSettlementIDs []string `json:"refund_settlement_ids"`
	// RefundedAfterPayout is refunded by the BPP itself after the payout;
	// it is only reported here. A refund made after the payment is agreed is
	// reconciled as an adjustment of its own (see adjustments).
	RefundedAfterPayout float64 `json:"refunded_after_payout"`
}

// withAccount returns accounts with account added when none of them has its
// holderRole; unchanged when account is nil or has no number.
func withAccount(accounts []any, account map[string]any) []any {
	if account == nil || str(account["accountNumber"]) == "" {
		return accounts
	}
	for _, raw := range accounts {
		if asMap(raw)["holderRole"] == account["holderRole"] {
			return accounts
		}
	}
	out := append([]any{}, accounts...)
	return append(out, account)
}

// contractFigures computes a contract's figures from its full state. Both the
// BPP and the BAP apply this same rule to their own copy of the contract, so
// matching copies give matching figures.
func contractFigures(contract map[string]any, defaults Terms) (*Figures, error) {
	payment, pa := settlement.Of(contract)
	if payment == nil {
		return nil, fmt.Errorf("contract %s has no payment settlement", str(contract["id"]))
	}
	a := settlement.Compute(contract, false)
	f := &Figures{
		SettlementID:        str(payment["id"]),
		ConsiderationID:     str(payment["considerationId"]),
		CollectedBy:         str(pa["collectedBy"]),
		Currency:            str(pa["currency"]),
		Accounts:            withAccount(slice(pa["settlementAccounts"]), defaults.Account),
		Payment:             settlement.PaymentDetails(pa),
		OrderAmount:         a.Order,
		Commission:          a.Commission,
		Withholding:         a.Withholding,
		Refund:              a.Refund,
		NetPayable:          a.Net,
		RefundSettlementIDs: a.RefundIDs,
		RefundedAfterPayout: a.RefundedAfterPayout,
		Breakup:             settlement.RefundBreakup(contract),
		Collections:         settlement.Collections(pa, a.Order),
	}
	if role := str(defaults.Account["holderRole"]); role != "" && defaults.SelfID != "" {
		share := f.NetPayable
		if role == "BAP" {
			share = f.Commission
		}
		f.Accounts = settlement.Allocate(f.Accounts, role, defaults.SelfID, share)
	}
	if f.Currency == "" {
		f.Currency = "IDR"
	}
	if f.CollectedBy == "" {
		f.CollectedBy = "BAP"
	}
	for _, t := range settlement.PayoutTerms(contract) {
		if t.Basis == "" {
			t.Basis = defaults.Basis
		}
		if t.Window == "" {
			t.Window = defaults.Window
		}
		f.Terms = append(f.Terms, settlement.Term{Basis: normalizeBasis(t.Basis), Window: t.Window})
	}
	if len(f.Terms) == 0 {
		f.Terms = []settlement.Term{{Basis: normalizeBasis(defaults.Basis), Window: defaults.Window}}
	}
	f.Basis, f.Window = f.Terms[0].Basis, f.Terms[0].Window
	return f, nil
}

// paymentOf is the contract's payment settlement: the first one that is not
// a refund.
func paymentOf(contract map[string]any) map[string]any {
	st, _ := settlement.Of(contract)
	return st
}

// bag renders f as the IONSettlementReconciliation settlementAttributes.
func (f *Figures) bag() map[string]any {
	b := map[string]any{}
	for k, v := range f.Payment {
		b[k] = v
	}
	for k, v := range map[string]any{
		"@context":          reconcileContext,
		"@type":             reconcileType,
		"collectedBy":       f.CollectedBy,
		"currency":          f.Currency,
		"orderAmount":       map[string]any{"value": f.OrderAmount},
		"commission":        map[string]any{"value": f.Commission},
		"withholdingAmount": map[string]any{"value": f.Withholding},
		"refundAmount":      map[string]any{"value": f.Refund},
		"netPayable":        map[string]any{"value": f.NetPayable},
		"settlementAccounts": func() []any {
			if f.Accounts == nil {
				return []any{}
			}
			return f.Accounts
		}(),
	} {
		b[k] = v
	}
	for k, v := range map[string]string{"orderDate": f.OrderDate, "dueDate": f.DueDate} {
		if v != "" {
			b[k] = v
		}
	}
	if len(f.Breakup) > 0 {
		b["breakup"] = f.Breakup
	}
	if len(f.Collections) > 0 {
		b["collections"] = f.Collections
	}
	return b
}

// snapshot is the contract as /reconcile and /on_reconcile carry it: its id,
// the minimal commitments Beckn requires, and its payment settlement with
// the figures. It is not a contract update.
func snapshot(contract map[string]any, f *Figures, bag map[string]any) map[string]any {
	return snapshotOf(contract, []Entry{{SettlementID: f.SettlementID, ConsiderationID: nonEmpty(f.ConsiderationID), Bag: bag}})
}

// snapshotOf is the contract as /reconcile and /on_reconcile carry it, with
// the given settlements: the payment, and any adjustments after it was
// agreed.
func snapshotOf(contract map[string]any, list []Entry) map[string]any {
	settlements := make([]any, 0, len(list))
	for _, e := range list {
		st := map[string]any{"id": e.SettlementID, "settlementAttributes": e.Bag}
		if e.ConsiderationID != nil {
			st["considerationId"] = e.ConsiderationID
		}
		settlements = append(settlements, st)
	}
	return map[string]any{
		"id":          str(contract["id"]),
		"commitments": minimalCommitments(contract),
		"settlements": settlements,
	}
}

// nonEmpty is s as a JSON value, or nil when it is empty.
func nonEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// Adjustment is a refund made after the contract's payment was agreed (ION
// Release 2 "Corrections"): its own settlement, with relatedSettlementId
// naming the agreed payment and adjustmentType REFUND. The agreed payment is
// not sent or paid again; the refunded amount is owed back (recoveryAmount).
type Adjustment struct {
	SettlementID        string  `json:"settlement_id"`
	RelatedSettlementID string  `json:"related_settlement_id"`
	Amount              float64 `json:"amount"`
}

// adjustments are the contract's refunds not yet reconciled while its
// payment is agreed: each becomes an adjustment settlement.
func adjustments(contract map[string]any) []Adjustment {
	payment, pa := settlement.Of(contract)
	if payment == nil {
		return nil
	}
	switch str(pa["reconciliationStatus"]) {
	case statusAgreed, "ADJUSTED":
	default:
		return nil
	}
	var out []Adjustment
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		a := asMap(st["settlementAttributes"])
		refund := asMap(a["refund"])
		if refund == nil || refund["refundAmount"] != nil {
			continue // not a refund settlement (an IONPayment's own refund record)
		}
		switch str(a["reconciliationStatus"]) {
		case statusAgreed, "ADJUSTED", statusPending, stateMatched:
			continue // agreed with the payment, or already in an exchange
		}
		if amt := round2(num(refund["amount"])); amt > 0 {
			out = append(out, Adjustment{SettlementID: str(st["id"]), RelatedSettlementID: str(payment["id"]), Amount: amt})
		}
	}
	return out
}

// adjustmentBag renders an adjustment as IONSettlementReconciliation: no new
// order, commission or payout, the refund, and the same amount owed back.
// f supplies the contract's currency, collector, accounts and order date.
func adjustmentBag(adj Adjustment, f *Figures) map[string]any {
	b := map[string]any{
		"@context":            reconcileContext,
		"@type":               reconcileType,
		"collectedBy":         f.CollectedBy,
		"currency":            f.Currency,
		"orderAmount":         map[string]any{"value": 0.0},
		"commission":          map[string]any{"value": 0.0},
		"withholdingAmount":   map[string]any{"value": 0.0},
		"refundAmount":        map[string]any{"value": adj.Amount},
		"netPayable":          map[string]any{"value": 0.0},
		"recoveryAmount":      map[string]any{"value": adj.Amount},
		"relatedSettlementId": adj.RelatedSettlementID,
		"adjustmentType":      "REFUND",
		"breakup": []any{map[string]any{
			"code": "RETURN", "includedIn": "REFUND", "amount": adj.Amount, "referenceId": adj.SettlementID,
		}},
		"settlementAccounts": func() []any {
			if f.Accounts == nil {
				return []any{}
			}
			return f.Accounts
		}(),
	}
	if f.OrderDate != "" {
		b["orderDate"] = f.OrderDate
	}
	return b
}

// minimalCommitments keeps what Beckn requires of each commitment: id,
// status, resources (id, quantity) and offer (id, resourceIds).
func minimalCommitments(contract map[string]any) []any {
	out := []any{}
	for _, raw := range slice(contract["commitments"]) {
		c := asMap(raw)
		var resources, ids []any
		for _, r := range slice(c["resources"]) {
			rm := asMap(r)
			qty := asMap(rm["quantity"])
			if qty == nil {
				qty = asMap(asMap(rm["resourceAttributes"])["quantity"])
			}
			if qty == nil {
				qty = map[string]any{"count": 1}
			}
			resources = append(resources, map[string]any{"id": str(rm["id"]), "quantity": qty})
			ids = append(ids, str(rm["id"]))
		}
		status := asMap(c["status"])
		if status == nil {
			status = map[string]any{"descriptor": map[string]any{"code": "ACTIVE"}}
		}
		out = append(out, map[string]any{
			"id":        str(c["id"]),
			"status":    status,
			"resources": resources,
			"offer":     map[string]any{"id": str(asMap(c["offer"])["id"]), "resourceIds": ids},
		})
	}
	return out
}

// reconcileComponents are the amounts compared between the two copies.
var reconcileComponents = []struct{ key, code string }{
	{"orderAmount", "ORDER_AMOUNT_MISMATCH"},
	{"commission", "COMMISSION_MISMATCH"},
	{"withholdingAmount", "WITHHOLDING_MISMATCH"},
	{"refundAmount", "REFUND_MISMATCH"},
	{"netPayable", "OTHER"}, // differs alone only when the arithmetic does
	{"recoveryAmount", "ADJUSTMENT_MISMATCH"},
}

// compare answers a received bag with this participant's own figures: the
// reply bag (own figures, with diffValue on each component that differs),
// accord, and the dispute when they disagree.
func compare(received map[string]any, own *Figures) (reply map[string]any, accord bool, dispute map[string]any) {
	return answer(received, own.bag())
}

// answer compares a received settlement's figures with this participant's
// own (mine, which it copies): the reply (own figures, with diffValue on
// each amount that differs), accord, and the dispute when they disagree. It
// compares every amount, the currency, who collected the payment -- and so
// which way the payout obligation runs -- and the breakup.
func answer(received, mine map[string]any) (reply map[string]any, accord bool, dispute map[string]any) {
	reply = copyBag(mine)
	accord = true
	var reasons []string
	disagreeOn := func(code, field, reason string) {
		if accord {
			dispute = map[string]any{"code": code, "field": field}
		}
		accord = false
		reasons = append(reasons, reason)
	}
	for _, c := range reconcileComponents {
		theirs := num(asMap(received[c.key])["value"])
		own := num(asMap(reply[c.key])["value"])
		if diff := round2(own - theirs); diff != 0 {
			if m := asMap(reply[c.key]); m != nil {
				m["diffValue"] = diff
			} else {
				reply[c.key] = map[string]any{"value": 0.0, "diffValue": diff}
			}
			disagreeOn(c.code, c.key, fmt.Sprintf("%s %v here, %v received", c.key, own, theirs))
		}
	}
	for _, k := range []string{"currency", "collectedBy"} {
		if a, b := str(reply[k]), str(received[k]); a != b {
			disagreeOn("OTHER", k, fmt.Sprintf("%s %q here, %q received", k, a, b))
		}
	}
	for _, k := range []string{"relatedSettlementId", "adjustmentType"} {
		if a, b := str(reply[k]), str(received[k]); a != b {
			disagreeOn("ADJUSTMENT_MISMATCH", k, fmt.Sprintf("%s %q here, %q received", k, a, b))
		}
	}
	if code, field, ok := breakupMismatch(reply["breakup"], received["breakup"]); ok {
		disagreeOn(code, field, fmt.Sprintf("breakup entry %s differs", field))
	}
	if !accord {
		dispute["description"] = strings.Join(reasons, "; ")
	}
	return reply, accord, dispute
}

// breakupMismatch finds the first breakup code on which two breakups differ
// (its amount, effect or what it is included in), and the dispute code for
// it: by what it explains -- the refund, withholding or commission -- or, for
// an entry that changes netPayable on its own, ADJUSTMENT_MISMATCH. Tax
// entries (PPN, PPH) give TAX_MISMATCH.
func breakupMismatch(mine, theirs any) (code, field string, ok bool) {
	type line struct {
		code, includedIn string
		amount, effect   float64
	}
	sum := func(v any) map[string]line {
		out := map[string]line{}
		for _, raw := range slice(v) {
			b := asMap(raw)
			k := str(b["code"]) + "/" + str(b["includedIn"])
			l := out[k]
			l.code, l.includedIn = str(b["code"]), str(b["includedIn"])
			l.amount += num(b["amount"])
			l.effect += num(b["effectOnNetPayable"])
			out[k] = l
		}
		return out
	}
	a, b := sum(mine), sum(theirs)
	keys := map[string]bool{}
	for k := range a {
		keys[k] = true
	}
	for k := range b {
		keys[k] = true
	}
	sorted := make([]string, 0, len(keys))
	for k := range keys {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)
	for _, k := range sorted {
		x, y := a[k], b[k]
		if round2(x.amount-y.amount) == 0 && round2(x.effect-y.effect) == 0 {
			continue
		}
		l := x
		if l.code == "" {
			l = y
		}
		switch {
		case l.code == "PPN" || l.code == "PPH":
			return "TAX_MISMATCH", l.code, true
		case l.includedIn == "REFUND":
			return "REFUND_MISMATCH", l.code, true
		case l.includedIn == "WITHHOLDING":
			return "WITHHOLDING_MISMATCH", l.code, true
		case l.includedIn == "COMMISSION":
			return "COMMISSION_MISMATCH", l.code, true
		}
		return "ADJUSTMENT_MISMATCH", l.code, true
	}
	return "", "", false
}

// Dispute codes for a contract or settlement this participant cannot match.
const (
	codeMissingContract   = "MISSING_CONTRACT"
	codeMissingSettlement = "MISSING_SETTLEMENT"
)

// disagree is the reply for a contract or settlement this participant cannot
// match: the received figures, accord false, and why.
func disagree(received map[string]any, code, description string) map[string]any {
	reply := map[string]any{}
	for k, v := range received {
		reply[k] = v
	}
	reply["accord"] = false
	reply["dispute"] = map[string]any{"code": code, "description": description}
	delete(reply, "dueDate")
	return reply
}

// normalizeBasis returns ION's name for a settlement basis stored under a
// pre-ION name.
func normalizeBasis(basis string) string {
	switch basis {
	case "DELIVERY":
		return "AFTER_DELIVERY"
	case "SHIPMENT":
		return "AFTER_SHIPMENT"
	case "RETURN_WINDOW_EXPIRY":
		return "AFTER_RETURN_WINDOW"
	}
	return basis
}

// adjustmentOf is the refund settlement id of a contract as an adjustment of
// its agreed payment, and the refund settlement's own state. ok is false when
// the contract has no refund settlement with that id. RelatedSettlementID is
// empty while the payment is not agreed.
func adjustmentOf(contract map[string]any, id string) (Adjustment, string, bool) {
	payment, pa := settlement.Of(contract)
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		if str(st["id"]) != id {
			continue
		}
		a := asMap(st["settlementAttributes"])
		refund := asMap(a["refund"])
		if refund == nil {
			return Adjustment{}, "", false
		}
		adj := Adjustment{SettlementID: id, Amount: round2(num(refund["amount"]))}
		if payment != nil {
			switch str(pa["reconciliationStatus"]) {
			case statusAgreed, "ADJUSTED":
				adj.RelatedSettlementID = str(payment["id"])
			}
		}
		return adj, str(a["reconciliationStatus"]), true
	}
	return Adjustment{}, "", false
}

// CheckCommission compares the commission a BPP states on the contract's
// price (commission.amount, in on_init, on_cancel or on_update) with what
// this BAP computes from the same contract's offers and prices -- or, for an
// order placed before the commission moved to the offer, from its
// finderFee. ok is false when the contract states none.
func CheckCommission(contract map[string]any) (stated, computed float64, ok bool) {
	if stated, ok = settlement.StatedCommission(contract); ok {
		return stated, settlement.Compute(contract, true).Commission, true
	}
	_, _, fee := settlement.LegacyTerms(contract)
	if stated, ok = fee["feeAmount"].(float64); !ok {
		return 0, 0, false
	}
	return stated, settlement.FeeAmount(fee, settlement.ItemTotal(contract), settlement.OrderTotal(contract)), true
}
