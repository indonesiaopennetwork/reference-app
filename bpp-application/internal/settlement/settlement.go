// Package settlement is an order's settlement terms and figures.
//
// The terms are the seller's, published on each offer and carried on the
// order's commitments:
//
//   - the buyer finder fee the seller pays the buyer app: on the offer's
//     consideration, considerationAttributes.buyerFinderFee (ION
//     IONTradeConsideration) -- PERCENT of the offer's item value
//     (ITEM_TOTAL, excluding tax) or of its total (ORDER_TOTAL), or a fixed
//     AMOUNT per unit sold;
//   - the payout terms: offer.offerAttributes.policies.settlement (ION
//     IONTradeOffer) -- settlementBasis and settlementWindow. With several
//     offers, the term giving the latest due date applies.
//
// The contract's price consideration carries the order's total buyer finder
// fee (buyerFinderFee.feeAmount), set by the BPP in on_select / on_init and
// recomputed after cancellations and returns (Refresh). The settlement's
// commission equals it.
//
// The payment is ION Release 2 IONPayment (common/Payment/v1), the
// settlementAttributes of the contract's payment settlement in every order
// message from init on: the payment, both participants' payout accounts, and
// what each receives (allocatedAmount):
//
//	init       BAP   its payout account (allocationFor BAP, the commission),
//	                 the payment method, status PENDING, amount the quoted
//	                 total
//	on_init    BPP   echoes the BAP's account and adds its own
//	                 (allocationFor BPP, the rest), on its final price
//	confirm    BAP   status PAID, paidAt, gatewayRef; amount is what was paid
//	on_cancel, on_update
//	           BPP   each refund is a refundEvents entry; refund.refundAmount
//	                 is the running total of completed refunds, the status
//	                 PARTIALLY_REFUNDED or REFUNDED, and the allocations
//	                 follow (BAP + BPP + refund.refundAmount = amount)
//
// The figures map to ION's reconciliation ones (Settlement/v1 "Transaction
// and reconciliation objects"): amount is orderAmount, the BAP allocation the
// commission, the BPP allocation netPayable, refund.refundAmount refundAmount.
// Withholding is not part of order messages. /reconcile and /on_reconcile
// carry the separate IONSettlementReconciliation object (Context, Type), built
// from these figures by the reconciliation services.
//
// Under COST_PLUS the BAP's customerCharges are its own: they stay out of
// amount, the allocations and the refunds (amount is the network order value,
// the price considerations).
//
// Orders stored before Release 2 carry IONSettlementReconciliation figures
// (orderAmount, commission, netPayable, ...) and their refunds as separate
// settlements (ION TradeSettlement with a refund); they are still read, and
// Normalize turns them into an IONPayment with the same figures. Orders placed
// before the terms moved to the offer carry them on the settlement object
// (finderFee, settlementBasis, settlementWindow) or in contractAttributes;
// those are still read (LegacyTerms).
//
// Each refund's reconciliation state (and who pays it back, Source) is this
// app's own bookkeeping, kept beside the events in the payment's refundStates.
//
// Shared with bap-application/internal/settlement: keep the two copies in step.
package settlement

import (
	"math"
	"strings"
	"time"
)

const (
	// PaymentContext and PaymentType are the payment object of order messages.
	PaymentContext = "https://schema.ion.id/release2/schema/common/Payment/v1/context.jsonld"
	PaymentType    = "ion:IONPayment"

	// Context and Type are the reconciliation object of /reconcile and
	// /on_reconcile (and of orders stored before Release 2).
	Context = "https://schema.ion.id/release2/schema/common/Settlement/v1/context.jsonld"
	Type    = "ion:IONSettlementReconciliation"

	// contextKey is the JSON-LD @context key of the settlement object.
	contextKey = "@context"

	// refundStatesKey holds, on the payment, each refund's Source and
	// reconciliation state by refund id (RefundEvent allows no more fields).
	refundStatesKey = "refundStates"
)

// Who pays a refund back: the payment gateway, from the funds it still holds,
// or the provider itself once the payment was paid out (Refund.Source).
const (
	SourceGateway  = "PAYMENT_GATEWAY"
	SourceProvider = "PROVIDER"
)

// Refund reasons (IONPayment refund.refundReason) this app gives.
const (
	ReasonBuyerCancellation = "BUYER_CANCELLATION"
	ReasonItemReturned      = "ITEM_RETURNED"
)

// refundReasons are the refund.refundReason values IONPayment allows.
var refundReasons = map[string]bool{
	"BUYER_CANCELLATION": true, "SELLER_CANCELLATION": true, "ITEM_RETURNED": true, "ITEM_UNAVAILABLE": true,
	"ITEM_DEFECTIVE": true, "DELIVERY_FAILED": true, "WRONG_ITEM_DELIVERED": true, "PARTIAL_FULFILMENT": true,
	"SLA_BREACH_REBATE": true, "WEIGHT_DISPUTE_RESOLVED": true, "CUSTOMS_REJECTED": true, "OTHER": true,
}

// figureKeys are the IONSettlementReconciliation figures an order stored
// before Release 2 carries on its settlement object.
var figureKeys = []string{"orderAmount", "commission", "withholdingAmount", "refundAmount", "netPayable"}

// CurrentContext makes the contract's payment the current IONPayment
// (Normalize), so an order stored the earlier way -- IONSettlementReconciliation
// figures, refunds as separate settlements, an earlier @context -- is sent
// on in the Release 2 form with the same figures. It returns the contract.
func CurrentContext(contract map[string]any) map[string]any {
	Normalize(contract)
	return contract
}

// paymentFields are the payment details the object carries (the IONPayment
// definitions).
var paymentFields = []string{"method", "paymentRail", "paymentGatewayProvider", "methodDetail", "timing", "status", "paidAt", "gatewayRef"}

// methods are the payment methods the object's method may hold (IONPayment).
var methods = map[string]bool{
	"QRIS": true, "VIRTUAL_ACCOUNT": true, "EWALLET": true, "COD": true, "BANK_TRANSFER": true,
	"BI_FAST": true, "RTGS": true, "SKN": true, "BNPL": true, "CREDIT_CARD": true, "DEBIT_CARD": true,
	"DIRECT_DEBIT": true, "CREDIT_FACILITY": true, "ESCROW": true,
}

// termFields are the settlement terms an order placed before they moved to
// the offer carries on the settlement object.
var termFields = []string{"settlementBasis", "settlementWindow", "finderFee"}

// Term is a payout term: the payout falls due Window (an ISO 8601 duration)
// after the Basis event (ON_CONFIRMATION, AFTER_SHIPMENT, AFTER_DELIVERY,
// AFTER_RETURN_WINDOW).
type Term struct{ Basis, Window string }

// OfferTerm is an offer's payout term, its policies.settlement; ok is false
// when the offer has none.
func OfferTerm(offer map[string]any) (t Term, ok bool) {
	p := asMap(asMap(asMap(offer["offerAttributes"])["policies"])["settlement"])
	t = Term{Basis: str(p["settlementBasis"]), Window: str(p["settlementWindow"])}
	return t, t.Basis != "" || t.Window != ""
}

// OfferCommission is an offer's buyer finder fee terms (feeType, feeValue,
// appliesTo): its consideration's buyerFinderFee. An offer stored the
// earlier ways gives its policies.commission entries (which add up), or the
// commission on its price consideration. Entries are returned in
// CommissionEntry form. nil when the offer states none.
func OfferCommission(offer map[string]any) []map[string]any {
	for _, c := range slice(offer["considerations"]) {
		if m := asMap(asMap(asMap(c)["considerationAttributes"])["buyerFinderFee"]); m != nil && m["feeType"] != nil {
			return []map[string]any{CommissionEntry(m)}
		}
	}
	var entries []map[string]any
	for _, e := range slice(asMap(asMap(asMap(offer["offerAttributes"])["policies"]))["commission"]) {
		if m := asMap(e); m != nil {
			entries = append(entries, CommissionEntry(m))
		}
	}
	if len(entries) > 0 {
		return entries
	}
	for _, c := range slice(offer["considerations"]) {
		if m := asMap(asMap(asMap(c)["considerationAttributes"])["commission"]); m != nil {
			return []map[string]any{CommissionEntry(m)}
		}
	}
	return nil
}

// commissionKeys map the commission fields' earlier names (name, type,
// value, amount) to ION's (feeName, feeType, feeValue, feeAmount).
var commissionKeys = map[string]string{"name": "feeName", "type": "feeType", "value": "feeValue", "amount": "feeAmount"}

// CommissionEntry is a commission object (an offer's policies.commission
// entry or a consideration's commission) under ION's field names; one stored
// under the earlier names (name, type, value, amount) is renamed. The
// result is a new map.
func CommissionEntry(m map[string]any) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		if to, ok := commissionKeys[k]; ok {
			if _, has := m[to]; has {
				continue
			}
			k = to
		}
		out[k] = v
	}
	return out
}

// PayoutTerms are the contract's payout terms: those of the offers still
// ordered (of every offer once all are cancelled), or -- for an order placed
// before the terms moved to the offer -- the one on its settlement object.
// Several terms: the payout falls due at the latest of their due dates.
func PayoutTerms(contract map[string]any) []Term {
	commitments := activeCommitments(contract)
	if len(commitments) == 0 {
		commitments = allCommitments(contract)
	}
	var terms []Term
	seen := map[Term]bool{}
	for _, cm := range commitments {
		if t, ok := OfferTerm(asMap(cm["offer"])); ok && !seen[t] {
			seen[t] = true
			terms = append(terms, t)
		}
	}
	if len(terms) == 0 {
		if basis, window, _ := LegacyTerms(contract); basis != "" || window != "" {
			terms = append(terms, Term{Basis: basis, Window: window})
		}
	}
	return terms
}

// OfferCommissionOf works out the buyer finder fee the contract's offers
// come to, as the contract price consideration's buyerFinderFee: feeAmount,
// the sum of each offer's fee on its own items still ordered -- PERCENT of
// the unit price (ITEM_TOTAL) or of the unit total with tax (ORDER_TOTAL), or
// the AMOUNT, times the quantity still ordered. ok is false when no offer
// states a fee (an order placed before the fee moved to the offer).
func OfferCommissionOf(contract map[string]any) (commission map[string]any, ok bool) {
	for _, cm := range allCommitments(contract) {
		if OfferCommission(asMap(cm["offer"])) != nil {
			ok = true
		}
	}
	if !ok {
		return nil, false
	}
	var total float64
	for _, cm := range activeCommitments(contract) {
		offer := asMap(cm["offer"])
		qty := commitmentQty(cm)
		for _, terms := range OfferCommission(offer) {
			value := num(terms["feeValue"])
			switch {
			case str(terms["feeType"]) == "AMOUNT":
				total += value * qty
			case str(terms["appliesTo"]) == "ORDER_TOTAL":
				total += unitTotal(offer) * qty * value / 100
			default:
				total += unitPrice(cm) * qty * value / 100
			}
		}
	}
	return map[string]any{"feeAmount": round2(total)}, true
}

// StatedCommission is the buyerFinderFee.feeAmount on the contract's price
// consideration in force -- or, for a contract stated the earlier way, its
// commission's feeAmount (amount); ok is false when none states one.
func StatedCommission(contract map[string]any) (amount float64, ok bool) {
	for _, c := range priceConsiderations(contract) {
		ca := asMap(c["considerationAttributes"])
		if v, ok := asMap(ca["buyerFinderFee"])["feeAmount"].(float64); ok {
			return v, true
		}
		if v, ok := CommissionEntry(asMap(ca["commission"]))["feeAmount"].(float64); ok {
			return v, true
		}
	}
	return 0, false
}

func appliesTo(terms map[string]any) string {
	if str(terms["appliesTo"]) == "ORDER_TOTAL" {
		return "ORDER_TOTAL"
	}
	return "ITEM_TOTAL"
}

// unitPrice is a commitment's pre-tax unit price: commitmentAttributes.price,
// or its offer's BASE_PRICE.
func unitPrice(cm map[string]any) float64 {
	if v, ok := asMap(asMap(cm["commitmentAttributes"])["price"])["value"].(float64); ok {
		return v
	}
	for _, c := range slice(asMap(cm["offer"])["considerations"]) {
		for _, line := range slice(asMap(asMap(c)["considerationAttributes"])["breakup"]) {
			if l := asMap(line); str(l["type"]) == "BASE_PRICE" {
				return num(l["amount"])
			}
		}
	}
	return 0
}

// unitTotal is an offer's unit price with tax: its first consideration's
// totalAmount.
func unitTotal(offer map[string]any) float64 {
	for _, c := range slice(offer["considerations"]) {
		if v, ok := asMap(asMap(c)["considerationAttributes"])["totalAmount"].(float64); ok {
			return v
		}
	}
	return 0
}

// commitmentQty is a commitment's quantity: resources[0].quantity, then
// commitmentAttributes.quantity, then 1.
func commitmentQty(cm map[string]any) float64 {
	if rs := slice(cm["resources"]); len(rs) > 0 {
		if q := num(asMap(asMap(rs[0])["quantity"])["unitQuantity"]); q > 0 {
			return q
		}
	}
	if q := num(asMap(asMap(cm["commitmentAttributes"])["quantity"])["unitQuantity"]); q > 0 {
		return q
	}
	return 1
}

func allCommitments(contract map[string]any) []map[string]any {
	var out []map[string]any
	for _, raw := range slice(contract["commitments"]) {
		if m := asMap(raw); m != nil {
			out = append(out, m)
		}
	}
	return out
}

// activeCommitments are the commitments still ordered (not CLOSED by a
// cancellation or return).
func activeCommitments(contract map[string]any) []map[string]any {
	var out []map[string]any
	for _, cm := range allCommitments(contract) {
		s := asMap(cm["status"])
		code := str(asMap(s["descriptor"])["code"])
		if code == "" {
			code = str(s["code"])
		}
		if code != "CLOSED" {
			out = append(out, cm)
		}
	}
	return out
}

// priceConsiderations are the contract's price considerations in force: not
// CANCELLED, and not a cancellation / restocking fee.
func priceConsiderations(contract map[string]any) []map[string]any {
	var out []map[string]any
	for _, raw := range slice(contract["consideration"]) {
		c := asMap(raw)
		if c == nil || isFee(str(c["id"])) || str(asMap(c["status"])["code"]) == "CANCELLED" {
			continue
		}
		out = append(out, c)
	}
	return out
}

// Of returns the contract's payment settlement -- the first settlement that
// is not a separate refund (an order stored before refunds moved into the
// payment) -- and its settlementAttributes; nil when there is none.
func Of(contract map[string]any) (st, attrs map[string]any) {
	for _, raw := range slice(contract["settlements"]) {
		s := asMap(raw)
		if s == nil {
			continue
		}
		a := asMap(s["settlementAttributes"])
		if isRefundSettlement(a) {
			continue
		}
		return s, a
	}
	return nil, nil
}

// isRefundSettlement reports whether a settlement object is a separate
// refund (ION TradeSettlement with a refund), as stored before Release 2. An
// IONPayment's own refund total is not one.
func isRefundSettlement(attrs map[string]any) bool {
	return asMap(attrs["refund"]) != nil && str(attrs["@type"]) != PaymentType
}

// Normalize returns the contract's payment (IONPayment), first converting in
// place one stored the earlier way: IONSettlementReconciliation figures
// (orderAmount, ...) or a payment settlement of an earlier kind, and the
// separate refund settlements, which become refundEvents (their
// reconciliation state and source kept in refundStates). A converted payment
// gets the same figures as before (SetFigures). nil when the contract has no
// settlement.
func Normalize(contract map[string]any) map[string]any {
	st, a := Of(contract)
	if st == nil {
		return nil
	}
	if a == nil {
		a = map[string]any{}
		st["settlementAttributes"] = a
	}
	converted := false
	if str(a["@type"]) != PaymentType {
		converted = true
		a["@type"] = PaymentType
		if _, ok := a["amount"].(float64); !ok {
			if v, ok := asMap(a["orderAmount"])["value"].(float64); ok {
				a["amount"] = v
			} else if v, ok := a["settledAmount"].(float64); ok {
				a["amount"] = v // a payment recorded as a TradeSettlement
			}
		}
		for _, k := range figureKeys {
			delete(a, k)
		}
		delete(a, "settledAmount")
		if m, ok := a["method"].(string); ok && !methods[m] {
			delete(a, "method") // an earlier settlement's method (ONLINE, ...)
		}
	}
	a[contextKey] = PaymentContext
	if moveRefunds(contract, a) {
		converted = true
	}
	if converted {
		SetFigures(a, Compute(contract, false))
	}
	return a
}

// moveRefunds turns the contract's separate refund settlements (stored before
// Release 2) into refundEvents of the payment pa, each COMPLETED, keeping its
// id, source and reconciliation state, and removes them from the contract.
// It reports whether there were any.
func moveRefunds(contract, pa map[string]any) bool {
	var keep []any
	moved := false
	currency := str(pa["currency"])
	if currency == "" {
		currency = "IDR"
	}
	reason := ReasonBuyerCancellation
	if Delivered(contract) {
		reason = ReasonItemReturned
	}
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		ra := asMap(st["settlementAttributes"])
		if !isRefundSettlement(ra) {
			keep = append(keep, raw)
			continue
		}
		moved = true
		id, r := str(st["id"]), asMap(ra["refund"])
		if amount := round2(num(r["amount"])); amount > 0 {
			ref := str(asMap(ra["gateway"])["transactionId"])
			if ref == "" {
				ref = id
			}
			ev := map[string]any{"id": id, "amount": amount, "currency": currency, "reason": reason,
				"status": "COMPLETED", "executionReference": ref}
			if at := str(ra["settledAt"]); at != "" {
				ev["updatedAt"] = at
			}
			pa["refundEvents"] = append(slice(pa["refundEvents"]), ev)
		}
		state := map[string]any{}
		if str(r["source"]) == SourceProvider {
			state["source"] = SourceProvider
		}
		for _, k := range []string{"reconciliationId", "reconciliationStatus"} {
			if v, ok := ra[k]; ok {
				state[k] = v
			}
		}
		if len(state) > 0 {
			refundStates(pa)[id] = state
		}
	}
	if moved {
		contract["settlements"] = keep
	}
	return moved
}

// refundStates is the payment's refundStates, made when it has none.
func refundStates(pa map[string]any) map[string]any {
	m := asMap(pa[refundStatesKey])
	if m == nil {
		m = map[string]any{}
		pa[refundStatesKey] = m
	}
	return m
}

// Refund is a completed refund of the order's payment.
type Refund struct {
	ID     string
	Amount float64
	// Source is who pays it back: SourceGateway before the payment is paid
	// out, SourceProvider after.
	Source string
	// State holds its reconciliationId / reconciliationStatus; nil while it
	// has none (see StateOf).
	State map[string]any
}

// Refunds are the contract's completed refunds: the COMPLETED refundEvents
// of its payment, and the separate refund settlements of an order stored
// before Release 2.
func Refunds(contract map[string]any) []Refund {
	var out []Refund
	_, pa := Of(contract)
	states := asMap(pa[refundStatesKey])
	for _, raw := range slice(pa["refundEvents"]) {
		ev := asMap(raw)
		if str(ev["status"]) != "COMPLETED" {
			continue
		}
		state := asMap(states[str(ev["id"])])
		out = append(out, Refund{ID: str(ev["id"]), Amount: round2(num(ev["amount"])), Source: sourceOf(state["source"]), State: state})
	}
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		a := asMap(st["settlementAttributes"])
		if !isRefundSettlement(a) {
			continue
		}
		r := asMap(a["refund"])
		out = append(out, Refund{ID: str(st["id"]), Amount: round2(num(r["amount"])), Source: sourceOf(r["source"]), State: a})
	}
	return out
}

func sourceOf(v any) string {
	if str(v) == SourceProvider {
		return SourceProvider
	}
	return SourceGateway
}

// StateOf is the map holding the reconciliation state (reconciliationId,
// reconciliationStatus) of the contract's payment settlement or refund id:
// the payment's settlementAttributes, a separate refund settlement's, or the
// refund's entry in the payment's refundStates (made when it has none). nil
// when the contract has neither.
func StateOf(contract map[string]any, id string) map[string]any {
	st, pa := Of(contract)
	if st != nil && str(st["id"]) == id {
		if pa == nil {
			pa = map[string]any{}
			st["settlementAttributes"] = pa
		}
		return pa
	}
	for _, raw := range slice(contract["settlements"]) {
		if s := asMap(raw); str(s["id"]) == id && isRefundSettlement(asMap(s["settlementAttributes"])) {
			return asMap(s["settlementAttributes"])
		}
	}
	for _, raw := range slice(pa["refundEvents"]) {
		if str(asMap(raw)["id"]) == id {
			states := refundStates(pa)
			m := asMap(states[id])
			if m == nil {
				m = map[string]any{}
				states[id] = m
			}
			return m
		}
	}
	return nil
}

// AddRefund records a completed refund of amount on the contract's payment:
// a refundEvents entry (ION RefundEvent) with id, reason (a refundReason),
// the gateway's executionReference and at; source SourceProvider is noted
// for a refund the provider pays itself. Refresh then puts it in the
// payment's refund total, status and allocations. ok is false when the
// contract has no payment.
func AddRefund(contract map[string]any, id string, amount float64, reason, source, executionRef string, at time.Time) bool {
	pa := Normalize(contract)
	if pa == nil || amount <= 0 {
		return false
	}
	currency := str(pa["currency"])
	if currency == "" {
		currency = "IDR"
	}
	ev := map[string]any{"id": id, "amount": round2(amount), "currency": currency, "reason": reason,
		"status": "COMPLETED", "executionReference": executionRef, "updatedAt": at.UTC().Format(time.RFC3339)}
	if ref := str(pa["gatewayRef"]); ref != "" {
		ev["paymentReference"] = ref
	}
	pa["refundEvents"] = append(slice(pa["refundEvents"]), ev)
	if source == SourceProvider {
		refundStates(pa)[id] = map[string]any{"source": SourceProvider}
	}
	return true
}

// LegacyTerms returns the settlement terms of an order placed before they
// moved to the offer: from the settlement object, or from contractAttributes
// (IONTradeContract) on a contract agreed before they moved there.
func LegacyTerms(contract map[string]any) (basis, window string, finderFee map[string]any) {
	_, a := Of(contract)
	ca := asMap(contract["contractAttributes"])
	pick := func(k string) any {
		if v := a[k]; v != nil {
			return v
		}
		return ca[k]
	}
	return str(pick("settlementBasis")), str(pick("settlementWindow")), asMap(pick("finderFee"))
}

// PaymentDetails copies the payment fields of a settlement object, for
// sending them on in /reconcile. A PAID status without paidAt (a payment
// recorded before paidAt was kept) and a method IONPayment doesn't know are
// left out.
func PaymentDetails(attrs map[string]any) map[string]any {
	out := map[string]any{}
	for _, k := range paymentFields {
		if v, ok := attrs[k]; ok && v != nil {
			out[k] = v
		}
	}
	if out["status"] == "PAID" && out["paidAt"] == nil {
		delete(out, "status")
	}
	if m, ok := out["method"].(string); ok && !methods[m] {
		delete(out, "method") // one an earlier settlement carried (ONLINE, ...)
	}
	return out
}

// PaidAmount is what the buyer paid: an IONPayment's amount once it is
// paid (PAID, AUTHORIZED, PARTIALLY_REFUNDED, REFUNDED -- not PENDING or
// FAILED; settledAmount when it was recorded the earlier way), or, for a
// payment stored the earlier way, its amount / settledAmount, or orderAmount
// once PAID. ok is false before payment.
func PaidAmount(attrs map[string]any) (amount float64, ok bool) {
	if str(attrs["@type"]) == PaymentType {
		switch str(attrs["status"]) {
		case "PENDING", "FAILED":
			return 0, false
		}
		if v, ok := attrs["amount"].(float64); ok {
			return v, true
		}
		v, ok := attrs["settledAmount"].(float64) // recorded the earlier way
		return v, ok
	}
	if v, ok := attrs["amount"].(float64); ok {
		return v, true
	}
	if v, ok := attrs["settledAmount"].(float64); ok {
		return v, true
	}
	if str(attrs["@type"]) == Type && str(attrs["status"]) == "PAID" {
		if v, ok := asMap(attrs["orderAmount"])["value"].(float64); ok {
			return v, true
		}
	}
	return 0, false
}

// Amounts are a contract's settlement figures:
// Order = Net + Commission + Withholding + Refund.
type Amounts struct {
	Order, Commission, Withholding, Refund, Net float64
	// RefundIDs are the pre-payout refunds counted in Refund.
	RefundIDs []string
	// RefundedAfterPayout is refunded by the BPP itself after the payout; it
	// is reconciled as an adjustment of the agreed payment, not in Refund.
	RefundedAfterPayout float64
}

// Compute works out the contract's figures as it stands. The commission is
// the one stated on the price consideration (commission.amount), or -- with
// recomputeFee, or when none is stated -- what the offers' commission terms
// come to on the items still ordered. An order placed before the commission
// moved to the offer uses its finderFee the same way. It never exceeds what
// is left to pay out.
func Compute(contract map[string]any, recomputeFee bool) Amounts {
	var a Amounts
	_, attrs := Of(contract)
	a.Order = OrderTotal(contract)
	if w, ok := asMap(attrs["withholdingAmount"])["value"].(float64); ok {
		a.Withholding = w
	}
	for _, r := range Refunds(contract) {
		if r.Source == SourceProvider {
			a.RefundedAfterPayout += r.Amount
			continue
		}
		a.Refund += r.Amount
		a.RefundIDs = append(a.RefundIDs, r.ID)
	}
	if commission, ok := OfferCommissionOf(contract); ok {
		if stated, ok := StatedCommission(contract); ok && !recomputeFee {
			a.Commission = stated
		} else {
			a.Commission = num(commission["feeAmount"])
		}
	} else {
		_, _, fee := LegacyTerms(contract)
		if stated, ok := fee["feeAmount"].(float64); ok && !recomputeFee {
			a.Commission = stated
		} else {
			a.Commission = FeeAmount(fee, ItemTotal(contract), a.Order)
		}
	}
	if payable := a.Order - a.Refund - a.Withholding; a.Commission > payable {
		a.Commission = math.Max(0, payable)
	}
	a.Order, a.Refund, a.Withholding = round2(a.Order), round2(a.Refund), round2(a.Withholding)
	a.Commission, a.RefundedAfterPayout = round2(a.Commission), round2(a.RefundedAfterPayout)
	a.Net = round2(a.Order - a.Commission - a.Withholding - a.Refund)
	return a
}

// Refresh recomputes the contract's commission and figures as it stands and
// returns them: buyerFinderFee.feeAmount on its price considerations in
// force, and amount, the allocations and the refund on its payment
// (SetFigures). An order placed before the commission moved to the offer
// keeps its finderFee, with feeAmount recomputed. A contract without a
// settlement only gets the commission.
func Refresh(contract map[string]any) Amounts {
	attrs := Normalize(contract)
	a := Compute(contract, true)
	if commission, ok := OfferCommissionOf(contract); ok {
		commission["feeAmount"] = a.Commission
		for _, c := range priceConsiderations(contract) {
			ca := asMap(c["considerationAttributes"])
			if ca == nil {
				ca = map[string]any{}
				c["considerationAttributes"] = ca
			}
			ca["buyerFinderFee"] = copyMap(commission)
			delete(ca, "commission") // stated the earlier way
		}
		for _, k := range termFields {
			delete(attrs, k) // the terms are the offers' now
		}
	} else if _, _, fee := LegacyTerms(contract); fee != nil && attrs != nil {
		fee["feeAmount"] = FeeAmount(fee, ItemTotal(contract), a.Order)
		attrs["finderFee"] = fee
	}
	if attrs == nil {
		return a
	}
	SetFigures(attrs, a)
	return a
}

func copyMap(m map[string]any) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// SetFigures writes a's figures onto the payment (IONPayment): amount (what
// is paid, or the order total before payment), each share on the account
// that receives it (allocatedAmount: the commission on the BAP's account, the
// rest on the BPP's), and, once refunded, refund.refundAmount (every completed
// refund so far) with the status PARTIALLY_REFUNDED or REFUNDED. The
// allocations and the refund add up to amount. Withholding is not part of
// order messages; IONSettlementReconciliation figures stored the earlier way
// are dropped.
func SetFigures(attrs map[string]any, a Amounts) {
	for _, k := range figureKeys {
		delete(attrs, k)
	}
	refunded := round2(a.Refund + a.RefundedAfterPayout)
	bap := round2(math.Min(a.Commission, math.Max(0, a.Order-refunded)))
	bpp := round2(math.Max(0, a.Order-bap-refunded))
	attrs["amount"] = a.Order
	for _, raw := range slice(attrs["settlementAccounts"]) {
		acc := asMap(raw)
		switch str(acc["holderRole"]) {
		case "BAP":
			acc["allocationFor"], acc["allocatedAmount"] = "BAP", bap
		case "BPP":
			acc["allocationFor"], acc["allocatedAmount"] = "BPP", bpp
		}
	}
	status := str(attrs["status"])
	paid := status == "PAID" || status == "PARTIALLY_REFUNDED" || status == "REFUNDED"
	if refunded <= 0 {
		delete(attrs, "refund")
		if paid {
			attrs["status"] = "PAID"
		}
		return
	}
	r := asMap(attrs["refund"])
	if r == nil {
		r = map[string]any{}
	}
	r["refundAmount"] = refunded
	if r["refundMethod"] == nil {
		r["refundMethod"] = "REFUND_TO_ORIGINAL"
	}
	if reason := lastReason(attrs); refundReasons[reason] {
		r["refundReason"] = reason
	}
	attrs["refund"] = r
	if paid {
		if refunded >= a.Order {
			attrs["status"] = "REFUNDED"
		} else {
			attrs["status"] = "PARTIALLY_REFUNDED"
		}
	}
}

// lastReason is the reason of the payment's latest completed refund event.
func lastReason(attrs map[string]any) string {
	events := slice(attrs["refundEvents"])
	for i := len(events) - 1; i >= 0; i-- {
		if ev := asMap(events[i]); str(ev["status"]) == "COMPLETED" {
			return str(ev["reason"])
		}
	}
	return ""
}

// SetAccount puts account (holderRole BAP or BPP) in the object's
// settlementAccounts, replacing that role's earlier one.
func SetAccount(attrs, account map[string]any) {
	var accounts []any
	for _, raw := range slice(attrs["settlementAccounts"]) {
		if m := asMap(raw); m != nil && m["holderRole"] != account["holderRole"] {
			accounts = append(accounts, m)
		}
	}
	attrs["settlementAccounts"] = append(accounts, account)
}

// ItemTotal is the value of the items still ordered: the BASE_PRICE lines of
// the price considerations in force (not CANCELLED, and not a cancellation /
// restocking fee).
func ItemTotal(contract map[string]any) float64 {
	var total float64
	for _, c := range priceConsiderations(contract) {
		for _, line := range slice(asMap(c["considerationAttributes"])["breakup"]) {
			if l := asMap(line); str(l["type"]) == "BASE_PRICE" {
				total += num(l["amount"])
			}
		}
	}
	return total
}

// OrderTotal is what the buyer pays for the order: the amount paid once
// paid, otherwise the total of the price considerations in force.
func OrderTotal(contract map[string]any) float64 {
	if _, attrs := Of(contract); attrs != nil {
		if v, ok := PaidAmount(attrs); ok {
			return v
		}
	}
	var total float64
	for _, c := range priceConsiderations(contract) {
		total += num(asMap(c["considerationAttributes"])["totalAmount"])
	}
	return total
}

// FeeAmount applies an earlier order's finderFee terms: a percentage of the item total
// (ITEM_TOTAL, the default) or of the order total (ORDER_TOTAL), or a fixed
// AMOUNT. No finder fee agreed means no fee.
func FeeAmount(fee map[string]any, items, order float64) float64 {
	if fee == nil {
		return 0
	}
	value := num(fee["feeValue"])
	if str(fee["feeType"]) == "AMOUNT" {
		return round2(value)
	}
	base := items
	if str(fee["appliesTo"]) == "ORDER_TOTAL" {
		base = order
	}
	return round2(base * value / 100)
}

func isFee(id string) bool {
	return strings.HasPrefix(id, "cancellation-") || strings.HasPrefix(id, "restocking-")
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }
func slice(v any) []any          { s, _ := v.([]any); return s }
func str(v any) string           { s, _ := v.(string); return s }
func num(v any) float64          { f, _ := v.(float64); return f }
func round2(f float64) float64   { return math.Round(f*100) / 100 }

// jakarta is ION's business timezone: an order's orderDate is its creation
// date there.
var jakarta = func() *time.Location {
	if l, err := time.LoadLocation("Asia/Jakarta"); err == nil {
		return l
	}
	return time.FixedZone("WIB", 7*60*60)
}()

// Date is t's date in Asia/Jakarta time (UTC+07:00), ION's business
// timezone: an order's orderDate is the Date it was created, a settlement's
// dueDate the Date it falls due.
func Date(t time.Time) string {
	return t.In(jakarta).Format("2006-01-02")
}

// OrderDate is the orderDate of an order created at t.
func OrderDate(t time.Time) string { return Date(t) }

// Delivered reports whether the contract records a delivery: a performance
// whose status is DELIVERED.
func Delivered(contract map[string]any) bool {
	for _, raw := range slice(contract["performance"]) {
		st := asMap(asMap(raw)["status"])
		code := str(st["code"])
		if code == "" {
			code = str(asMap(st["descriptor"])["code"])
		}
		if strings.EqualFold(code, "DELIVERED") {
			return true
		}
	}
	return false
}

// Dispute codes that leave a settlement pending (sent again later) rather
// than disputed.
const (
	CodeBeforeWindow        = "SETTLEMENT_WINDOW_NOT_REACHED"
	CodeAwaitingInformation = "AWAITING_INFORMATION"
)

// IsPendingCode reports whether a dispute code makes a settlement pending:
// SETTLEMENT_WINDOW_NOT_REACHED or AWAITING_INFORMATION. Every other code
// makes it disputed.
func IsPendingCode(code string) bool {
	return code == CodeBeforeWindow || code == CodeAwaitingInformation
}

// collectorRoles map the payment's collectedBy (IONPayment) to a
// collections[].collectorRole.
var collectorRoles = map[string]string{"BAP": "BAP", "BPP": "BPP", "LSP": "LOGISTICS"}

// Collections is the settlement object's collections: who collected the
// buyer's money, as the payment fields (method, status, collectedBy,
// gatewayRef) say. Cash on delivery is collected by the collectedBy party
// (the BPP when unstated); any other method is prepaid into the PJP. An
// unpaid (or only AUTHORIZED) payment is NOT_COLLECTED. orderAmount is what
// was paid. nil when the object carries no payment status.
func Collections(attrs map[string]any, orderAmount float64) []any {
	status := str(attrs["status"])
	if status == "" {
		return nil
	}
	c := map[string]any{"method": "PREPAID", "status": "NOT_COLLECTED", "collectorRole": "PJP"}
	if str(attrs["method"]) == "COD" {
		c["method"] = "COD"
		c["collectorRole"] = "BPP"
		if role, ok := collectorRoles[str(attrs["collectedBy"])]; ok {
			c["collectorRole"] = role
		}
	}
	switch status {
	case "PAID", "PARTIALLY_REFUNDED", "REFUNDED":
		// Collected; refunds are reconciled as refundAmount, the same for an
		// order stored before refunds moved into the payment (still PAID).
		c["status"] = "COLLECTED"
		c["reportedCollectedAmount"] = round2(orderAmount)
	}
	if ref := str(attrs["gatewayRef"]); ref != "" {
		c["referenceId"] = ref
	}
	return []any{c}
}

// RefundBreakup itemizes refundAmount: one breakup entry (includedIn
// REFUND) per pre-payout refund counted in it (Refunds) -- RETURN once the
// order was delivered (Delivered), otherwise CANCELLATION -- with the
// refund's id as referenceId. nil when there is none.
func RefundBreakup(contract map[string]any) []any {
	code := "CANCELLATION"
	if Delivered(contract) {
		code = "RETURN"
	}
	var out []any
	for _, r := range Refunds(contract) {
		if r.Source == SourceProvider {
			continue
		}
		out = append(out, map[string]any{
			"code": code, "includedIn": "REFUND", "amount": r.Amount, "referenceId": r.ID,
		})
	}
	return out
}

// Allocate marks the account of role (BAP or BPP) in accounts with the share
// it receives: allocationFor role, and allocatedAmount -- the commission for
// the BAP, netPayable for the BPP, which keeps its whole share as it has no
// seller accounts to split it among. holderId is the participant's
// subscriber ID. Each participant marks only its own account: the BPP's split
// is the BPP's to declare. The accounts are copied.
func Allocate(accounts []any, role, holderID string, amount float64) []any {
	out := make([]any, 0, len(accounts))
	for _, raw := range accounts {
		a := copyMap(asMap(raw))
		if str(a["holderRole"]) == role {
			a["holderId"], a["allocationFor"], a["allocatedAmount"] = holderID, role, round2(amount)
		}
		out = append(out, a)
	}
	return out
}

// ActiveCommitments are the commitments still ordered (not CLOSED by a
// cancellation or return).
func ActiveCommitments(contract map[string]any) []map[string]any { return activeCommitments(contract) }

// PriceAttrs are the considerationAttributes of the contract's first price
// consideration in force (see priceConsiderations), or nil.
func PriceAttrs(contract map[string]any) map[string]any {
	if cs := priceConsiderations(contract); len(cs) > 0 {
		return asMap(cs[0]["considerationAttributes"])
	}
	return nil
}
