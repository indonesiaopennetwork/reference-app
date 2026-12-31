// Package cancellation applies full or partial cancellation to a contract.
//
// Records are never edited in place -- a cancelled record is marked and its
// replacement is issued alongside it:
//
//   - Commitments: the cancelled commitment is CLOSED (name "Cancelled") with
//     its original quantity; if units remain, a replacement "-aN" commitment
//     is ACTIVE with the remaining quantity. (Commitment.status only allows
//     DRAFT | ACTIVE | CLOSED.)
//   - Considerations: the current price consideration becomes CANCELLED; if
//     any commitment is still active, a replacement "-aN" consideration is
//     ACTIVE with the price of what remains. A cancellation fee, when the
//     offer's policies.cancellation.fee charges one, is its own ACTIVE
//     "cancellation-…-cN" consideration with a CANCELLATION_FEE breakup line.
//   - Settlements are append-only (Settlement.status has no CANCELLED): the
//     payment stays COMPLETE and a COMMITTED refund settlement is added.
//   - The contract becomes CANCELLED once no commitment is active.
package cancellation

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/ion/winroom/bpp/internal/promotion"
	"github.com/ion/winroom/bpp/internal/settlement"
)

const (
	considerationContext = "https://schema.ion.id/release2/schema/extension/trade/TradeConsideration/v1/context.jsonld"

	// mockGatewayName matches the BAP's stand-in gateway: there is no real
	// payment gateway, so a refund reference is generated here.
	mockGatewayName = "mock-gateway"
)

// ErrNotAllowed is returned when an offer's cancellation policy forbids it.
var ErrNotAllowed = errors.New("cancellation not allowed by the offer's cancellation policy")

const contractContext = "https://schema.ion.id/release2/schema/extension/trade/TradeContract/v1/context.jsonld"

// Request is the cancellation the CN declared in
// contract.contractAttributes.cancellation (ION TradeContract): a reason
// (required by network policy) and, for a partial cancellation, the affected
// commitment IDs.
type Request struct {
	ReasonCode    string
	Reason        map[string]any // the full reason Descriptor, echoed back
	CommitmentIDs []string
	// FulfillmentStatus is the fulfillment state the BPP has recorded (e.g.
	// contract_performances), checked alongside the contract's own performance.
	FulfillmentStatus string

	// Return switches Apply from cancellation to a return of delivered items:
	// the offer's policies.returns decides (allowed, window from DeliveredAt),
	// restockingFee is charged, returned commitments are CLOSED "Returned",
	// and a fully returned contract becomes COMPLETE instead of CANCELLED.
	Return bool
	// DeliveredAt is when the order was delivered (start of the return window).
	DeliveredAt time.Time
	// ReturnPerformance is the RETURN performance the CN added to request the
	// return; Apply records it on the contract as Return_Approved.
	ReturnPerformance map[string]any

	// BySeller marks the seller's short supply: the lines still ordered keep
	// their promotion allocations (the buyer keeps the discount) instead of
	// the promotions being decided again on what is left.
	BySeller bool
}

// ErrReturnRejected is returned when the offer's return policy refuses a return.
var ErrReturnRejected = errors.New("return not accepted under the offer's return policy")

// RequestFrom reads contractAttributes.cancellation from a CN contract.
func RequestFrom(contract map[string]any) Request {
	c := asMap(asMap(contract["contractAttributes"])["cancellation"])
	reason := asMap(c["reason"])
	req := Request{ReasonCode: str(reason["code"]), Reason: reason}
	for _, id := range slice(c["commitmentIds"]) {
		if s := str(id); s != "" {
			req.CommitmentIDs = append(req.CommitmentIDs, s)
		}
	}
	return req
}

// Item selects units of one commitment to cancel. Quantity <= 0 means all of it.
type Item struct {
	CommitmentID string
	Quantity     float64
}

// Result is the cancelled contract plus the figures callers persist.
type Result struct {
	Contract map[string]any
	// Full is true when no commitment remains active (contract CANCELLED).
	Full   bool
	Fee    float64
	Refund float64
	// SettledAfter is the amount that stays settled once Refund is paid back.
	SettledAfter float64
	Currency     string
	// RefundID is the refund recorded on the contract's payment (a
	// refundEvents entry), empty when nothing is refunded.
	RefundID string
	// RestoredUnits is the cancelled (or returned) quantity per resource ID.
	RestoredUnits map[string]float64
	// Closed maps each cancelled commitment ID to its ACTIVE replacement's ID
	// ("" when nothing of it remains).
	Closed map[string]string
	// ContractUpdatedAt is the stored contract's updated_at the result was
	// worked out from (set by Preview and Execute).
	ContractUpdatedAt time.Time
}

// Apply cancels items (all active commitments when items is empty) for req's
// reason on a copy of contract and returns the result, with the cancellation
// recorded in contractAttributes.cancellation. contract is not modified.
func Apply(contract map[string]any, items []Item, req Request, now time.Time) (*Result, error) {
	if req.ReasonCode == "" && !req.Return {
		return nil, errors.New("cancellation reason is required (contractAttributes.cancellation.reason.code)")
	}
	c, err := deepCopy(contract)
	if err != nil {
		return nil, err
	}
	commitments := slice(c["commitments"])
	active := map[string]map[string]any{}
	for _, cm := range commitments {
		if m := asMap(cm); m != nil && commitmentCode(m) != "CLOSED" {
			active[str(m["id"])] = m
		}
	}
	if len(active) == 0 {
		return nil, errors.New("contract has no active commitments to cancel")
	}

	targets, err := resolveTargets(commitments, active, items)
	if err != nil {
		return nil, err
	}

	stage, stageName := FulfillmentStage(c)
	if r := StageRank(req.FulfillmentStatus); r > stage {
		stage, stageName = r, req.FulfillmentStatus
	}
	res := &Result{RestoredUnits: map[string]float64{}, Closed: map[string]string{}}
	ids := collectIDs(c)
	var fee float64
	for _, t := range targets {
		cm := t.commitment
		if req.Return {
			if err := ReturnBlocked(cm, stage, req.DeliveredAt, now); err != nil {
				return nil, fmt.Errorf("%w: %v (commitment %s)", ErrReturnRejected, err, str(cm["id"]))
			}
			fee += restockingFee(cm, netValue(cm, t.qty))
		} else if cancellationForbidden(cm) {
			return nil, fmt.Errorf("%w (commitment %s)", ErrNotAllowed, str(cm["id"]))
		}
		if !req.Return {
			if stage >= stageDelivered {
				return nil, fmt.Errorf("%w: the order is already %s -- a delivered item is returned, not cancelled (commitment %s)", ErrNotAllowed, stageName, str(cm["id"]))
			}
			if cutoff := str(offerCancellationPolicy(cm)["cutoffEvent"]); CutoffPassed(cutoff, stage) {
				return nil, fmt.Errorf("%w: cutoff %s has passed (order is %s) (commitment %s)", ErrNotAllowed, cutoff, stageName, str(cm["id"]))
			}
			if allowed := allowedReasons(cm); len(allowed) > 0 && !allowed[req.ReasonCode] {
				return nil, fmt.Errorf("%w: reason %s is not in the offer's allowedReasons (commitment %s)", ErrNotAllowed, req.ReasonCode, str(cm["id"]))
			}
			fee += cancellationFee(cm, netValue(cm, t.qty))
		}
		qty := commitmentQty(cm)
		for _, r := range slice(cm["resources"]) {
			if id := str(asMap(r)["id"]); id != "" {
				res.RestoredUnits[id] += t.qty
			}
		}

		closedName := "Cancelled"
		if req.Return {
			closedName = "Returned"
		}
		setCommitmentStatus(cm, "CLOSED", closedName)
		res.Closed[str(cm["id"])] = ""
		if remaining := qty - t.qty; remaining > 0 {
			repl, _ := deepCopyMap(cm)
			replID := nextID(rootID(str(cm["id"])), "a", ids)
			res.Closed[str(cm["id"])] = replID
			repl["id"] = replID
			setCommitmentStatus(repl, "ACTIVE", "")
			setCommitmentQty(repl, remaining)
			promotion.ScaleAllocations(repl, remaining/qty)
			commitments = append(commitments, repl)
			linkPerformance(c, str(cm["id"]), replID)
		}
	}
	c["commitments"] = commitments

	// Considerations: cancel the current price, issue the replacement and fee.
	considerations := slice(c["consideration"])
	price := currentPrice(considerations)
	if price == nil {
		return nil, errors.New("contract has no active price consideration")
	}
	priceAttrs := asMap(price["considerationAttributes"])
	oldTotal := num(priceAttrs["totalAmount"])
	res.Currency = str(priceAttrs["currency"])
	price["status"] = map[string]any{"code": "CANCELLED"}

	remaining := activeCommitments(commitments)
	var newTotal float64
	activePriceID := str(price["id"])
	if len(remaining) > 0 {
		breakup, total := priceBreakup(remaining)
		// The order's delivery charge stays while any item is still ordered.
		for _, l := range deliveryLines(priceAttrs) {
			breakup = append(breakup, l)
			total = round2(total + num(l["amount"]))
		}
		newTotal = total
		attrs := map[string]any{
			"@context": priceAttrs["@context"], "@type": priceAttrs["@type"],
			"currency": res.Currency, "breakup": breakup, "totalAmount": total,
		}
		// Promotions on what is left: a seller's short supply keeps the
		// allocations; otherwise they are decided again (minimum basket,
		// cap, stacking -- validity and usage were settled when ordering) and
		// allocated afresh. The refund below follows from the new total.
		if req.BySeller {
			promotion.Keep(attrs, remaining)
		} else {
			promotion.Quote(attrs, remaining, time.Time{}, nil)
			promotion.SetAllocations(remaining, promotion.Quoted(attrs, remaining))
		}
		newTotal = num(attrs["totalAmount"])
		if pm, ok := priceAttrs["paymentMethods"]; ok {
			attrs["paymentMethods"] = pm
		}
		activePriceID = nextID(rootID(str(price["id"])), "a", ids)
		considerations = append(considerations, map[string]any{
			"id":                      activePriceID,
			"status":                  map[string]any{"code": "ACTIVE"},
			"considerationAttributes": attrs,
		})
	}
	res.Fee = round2(math.Min(fee, math.Max(0, oldTotal-newTotal)))
	res.Refund = round2(oldTotal - newTotal - res.Fee)
	if res.Fee > 0 {
		prefix, feeType, feeTitle := "cancellation-", "CANCELLATION_FEE", "Cancellation fee"
		if req.Return {
			prefix, feeType, feeTitle = "restocking-", "RESTOCKING_FEE", "Restocking fee"
		}
		considerations = append(considerations, map[string]any{
			"id":     nextID(prefix+strings.TrimPrefix(rootID(str(price["id"])), "consideration-"), "c", ids),
			"status": map[string]any{"code": "ACTIVE"},
			"considerationAttributes": map[string]any{
				"@context": considerationContext, "@type": "ion:IONTradeConsideration",
				"currency":    res.Currency,
				"breakup":     []any{map[string]any{"type": feeType, "title": feeTitle, "amount": res.Fee}},
				"totalAmount": res.Fee,
			},
		})
	}
	c["consideration"] = considerations

	// The refund is recorded on the contract's payment (ION IONPayment): a
	// completed refundEvents entry, which Refresh below adds to the running
	// refund total (refund.refundAmount) and the status. SettledAfter is what
	// stays paid afterwards -- what is still owed plus any retained fees.
	if res.Refund > 0 {
		payment, pa := settlement.Of(c)
		paid, ok := settlement.PaidAmount(pa)
		if !ok {
			paid = oldTotal
		}
		var refunded float64
		for _, r := range settlement.Refunds(c) {
			refunded += r.Amount
		}
		res.SettledAfter = round2(math.Max(0, paid-refunded-res.Refund))
		paymentID := "settlement"
		if payment != nil {
			paymentID = str(payment["id"])
		}
		reason := settlement.ReasonBuyerCancellation
		if req.Return {
			reason = settlement.ReasonItemReturned
		}
		id := nextID("refund-"+strings.TrimPrefix(paymentID, "settlement-"), "c", ids)
		// There is no real payment gateway: the refund's execution reference
		// is generated here.
		if settlement.AddRefund(c, id, res.Refund, reason, RefundSource(payment), mockGatewayName+"-refund-"+uuid.New().String(), now) {
			res.RefundID = id
		}
	}

	// The commission and the payment's figures follow the items still
	// ordered and the refund: the commission on the replacement price (from
	// the offers' terms; finderFee.feeAmount on an earlier order), the refund
	// total and status, and each participant's allocation.
	settlement.Refresh(c)

	res.Full = len(remaining) == 0
	if req.Return {
		if res.Full {
			c["status"] = map[string]any{"code": "COMPLETE"}
		}
		recordReturn(c, req.ReturnPerformance, targets)
	} else {
		if res.Full {
			c["status"] = map[string]any{"code": "CANCELLED"}
		}
		recordCancellation(c, req, targets)
	}
	res.Contract = c
	return res, nil
}

// ItemsFromUpdate compares a requested contract with the stored one and returns
// the cancellations it asks for: an active stored commitment that the request
// marks CLOSED (all of it) or lists with a lower quantity (the difference).
// It returns nil when the update requests no cancellation (e.g. a return).
//
// A commitment listed in contractAttributes.cancellation.commitmentIds with
// neither change is cancelled in full.
func ItemsFromUpdate(stored, requested map[string]any) []Item {
	storedActive := map[string]map[string]any{}
	for _, cm := range slice(stored["commitments"]) {
		if m := asMap(cm); m != nil && commitmentCode(m) != "CLOSED" {
			storedActive[str(m["id"])] = m
		}
	}
	var items []Item
	for _, cm := range slice(requested["commitments"]) {
		req := asMap(cm)
		st, ok := storedActive[str(req["id"])]
		if req == nil || !ok {
			continue
		}
		have, want := commitmentQty(st), commitmentQty(req)
		switch {
		case commitmentCode(req) == "CLOSED":
			items = append(items, Item{CommitmentID: str(req["id"]), Quantity: have})
		case want < have:
			items = append(items, Item{CommitmentID: str(req["id"]), Quantity: have - want})
		}
	}
	listed := map[string]bool{}
	for _, it := range items {
		listed[it.CommitmentID] = true
	}
	for _, id := range RequestFrom(requested).CommitmentIDs {
		if st, ok := storedActive[id]; ok && !listed[id] {
			items = append(items, Item{CommitmentID: id, Quantity: commitmentQty(st)})
			listed[id] = true
		}
	}
	return items
}

// IsReturn reports whether a performance is a return leg: Release 2 marks it
// performanceAttributes.performancePurpose RETURN; older BAPs (ours before
// Release 2) mark it performanceAttributes.type RETURN.
func IsReturn(perf map[string]any) bool {
	a := asMap(perf["performanceAttributes"])
	return str(a["performancePurpose"]) == "RETURN" || str(a["type"]) == "RETURN"
}

// ReturnRequest finds the CN's return request in an update: a return
// performance (see IsReturn) that the stored contract doesn't have yet. perf
// is nil for other updates.
//
// The items to return are, in order of preference:
//   - performanceAttributes.commitmentAllocations (Release 2), per commitment;
//   - commitments whose quantity the update lowers or marks CLOSED (our BAP
//     before Release 2);
//   - every commitment the performance lists in commitmentIds, in full.
//
// err (wrapping ErrReturnRejected) explains why the request can't be a valid
// return: relatedPerformanceId must name a delivered forward performance of
// the stored contract (required with performancePurpose RETURN; checked when
// present on an old-style return), and every allocation must name an active
// commitment with a positive quantity no larger than what is active. perf is
// still returned with err, so the refusal can be answered.
func ReturnRequest(stored, requested map[string]any) (perf map[string]any, items []Item, err error) {
	known := collectPerformanceIDs(stored)
	for _, p := range slice(requested["performance"]) {
		if pm := asMap(p); pm != nil && IsReturn(pm) && !known[str(pm["id"])] {
			perf = pm
			break
		}
	}
	if perf == nil {
		return nil, nil, nil
	}
	attrs := asMap(perf["performanceAttributes"])
	related := str(attrs["relatedPerformanceId"])
	if related == "" && str(attrs["performancePurpose"]) == "RETURN" {
		return perf, nil, fmt.Errorf("%w: relatedPerformanceId is missing -- it must name the delivered performance being returned", ErrReturnRejected)
	}
	if related != "" {
		if err := checkRelatedPerformance(stored, related); err != nil {
			return perf, nil, err
		}
	}

	storedActive := map[string]map[string]any{}
	for _, cm := range slice(stored["commitments"]) {
		if m := asMap(cm); m != nil && commitmentCode(m) != "CLOSED" {
			storedActive[str(m["id"])] = m
		}
	}
	if allocs := slice(attrs["commitmentAllocations"]); len(allocs) > 0 {
		qty := map[string]float64{}
		var order []string
		for _, a := range allocs {
			am := asMap(a)
			id := str(am["commitmentId"])
			if _, ok := storedActive[id]; !ok {
				return perf, nil, fmt.Errorf("%w: commitmentAllocations names %q, which is not an active commitment of this contract", ErrReturnRejected, id)
			}
			q := allocationQty(am["quantity"])
			if q <= 0 {
				return perf, nil, fmt.Errorf("%w: commitmentAllocations for %q has no positive quantity", ErrReturnRejected, id)
			}
			if _, seen := qty[id]; !seen {
				order = append(order, id)
			}
			qty[id] += q
		}
		for _, id := range order {
			if have := commitmentQty(storedActive[id]); qty[id] > have {
				return perf, nil, fmt.Errorf("%w: cannot return %v of commitment %q: only %v active", ErrReturnRejected, qty[id], id, have)
			}
			items = append(items, Item{CommitmentID: id, Quantity: qty[id]})
		}
		return perf, items, nil
	}
	if items = ItemsFromUpdate(stored, requested); len(items) > 0 {
		return perf, items, nil
	}
	for _, id := range slice(perf["commitmentIds"]) {
		if st, ok := storedActive[str(id)]; ok {
			items = append(items, Item{CommitmentID: str(id), Quantity: commitmentQty(st)})
		}
	}
	return perf, items, nil
}

// checkRelatedPerformance checks that id is a forward (not return, replacement
// or RTO) performance of the stored contract that has been delivered.
func checkRelatedPerformance(stored map[string]any, id string) error {
	for _, p := range slice(stored["performance"]) {
		pm := asMap(p)
		if str(pm["id"]) != id {
			continue
		}
		if purpose := str(asMap(pm["performanceAttributes"])["performancePurpose"]); IsReturn(pm) || (purpose != "" && purpose != "FORWARD") {
			return fmt.Errorf("%w: relatedPerformanceId %q is not a forward delivery", ErrReturnRejected, id)
		}
		if code := str(asMap(pm["status"])["code"]); !strings.EqualFold(code, "DELIVERED") {
			return fmt.Errorf("%w: performance %q is not delivered (status %q)", ErrReturnRejected, id, code)
		}
		return nil
	}
	return fmt.Errorf("%w: relatedPerformanceId %q is not a performance of this contract", ErrReturnRejected, id)
}

// allocationQty reads a commitmentAllocations quantity: a Quantity object
// ({"unitQuantity": n, ...}, as in Release 2) or a plain number.
func allocationQty(v any) float64 {
	if m := asMap(v); m != nil {
		return num(m["unitQuantity"])
	}
	return num(v)
}

// RejectReturn records a refused return on a copy of stored: the CN's RETURN
// performance is added as Return_Rejected with the reason; nothing else changes.
func RejectReturn(stored, perf map[string]any, reason string) map[string]any {
	c, _ := deepCopy(stored)
	p, _ := deepCopyMap(perf)
	p["status"] = map[string]any{"code": "Return_Rejected", "name": "Return rejected", "shortDesc": reason}
	upsertPerformance(c, p)
	return c
}

// ---------------------------------------------------------------------------

type target struct {
	commitment map[string]any
	qty        float64
}

func resolveTargets(commitments []any, active map[string]map[string]any, items []Item) ([]target, error) {
	if len(items) == 0 {
		var out []target
		for _, cm := range commitments {
			if m := asMap(cm); m != nil && active[str(m["id"])] != nil {
				out = append(out, target{m, commitmentQty(m)})
			}
		}
		return out, nil
	}
	var out []target
	for _, it := range items {
		cm, ok := active[it.CommitmentID]
		if !ok {
			return nil, fmt.Errorf("commitment %q is not an active commitment of this contract", it.CommitmentID)
		}
		have, q := commitmentQty(cm), it.Quantity
		if q <= 0 {
			q = have
		}
		if q > have {
			return nil, fmt.Errorf("cannot cancel %v of commitment %q: only %v active", q, it.CommitmentID, have)
		}
		out = append(out, target{cm, q})
	}
	return out, nil
}

func commitmentCode(cm map[string]any) string {
	return str(asMap(asMap(cm["status"])["descriptor"])["code"])
}

func setCommitmentStatus(cm map[string]any, code, name string) {
	d := map[string]any{"code": code}
	if name != "" {
		d["name"] = name
	}
	cm["status"] = map[string]any{"descriptor": d}
}

// commitmentQty reads resources[0].quantity.unitQuantity, falling back to
// commitmentAttributes.quantity.unitQuantity, then 1.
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

func setCommitmentQty(cm map[string]any, q float64) {
	for _, r := range slice(cm["resources"]) {
		if qm := asMap(asMap(r)["quantity"]); qm != nil {
			qm["unitQuantity"] = q
		}
	}
	if qm := asMap(asMap(cm["commitmentAttributes"])["quantity"]); qm != nil {
		qm["unitQuantity"] = q
	}
}

func activeCommitments(commitments []any) []map[string]any {
	var out []map[string]any
	for _, cm := range commitments {
		if m := asMap(cm); m != nil && commitmentCode(m) != "CLOSED" {
			out = append(out, m)
		}
	}
	return out
}

// netValue is what qty units of a commitment come to after its promotion
// allocations (its share of them for part of the quantity).
func netValue(cm map[string]any, qty float64) float64 {
	v := unitTotal(cm) * qty
	if all := commitmentQty(cm); all > 0 {
		v -= promotion.Allocated(cm) * qty / all
	}
	return round2(math.Max(v, 0))
}

// unitLines is a commitment's per-unit price: its offer consideration's
// BASE_PRICE and TAX lines and any item DISCOUNT, or a single BASE_PRICE from
// the commitment price.
func unitLines(cm map[string]any) []map[string]any {
	offer := asMap(cm["offer"])
	name := str(asMap(offer["descriptor"])["name"])
	var lines []map[string]any
	if cons := slice(offer["considerations"]); len(cons) > 0 {
		attrs := asMap(asMap(cons[0])["considerationAttributes"])
		for _, b := range slice(attrs["breakup"]) {
			bm := asMap(b)
			if t := str(bm["type"]); t == "BASE_PRICE" || t == "TAX" || t == "DISCOUNT" {
				line, _ := deepCopyMap(bm)
				if t == "BASE_PRICE" && name != "" {
					line["title"] = name
				}
				if t == "DISCOUNT" {
					line["amount"] = -math.Abs(num(bm["amount"]))
				}
				lines = append(lines, line)
			}
		}
		if len(lines) == 0 && num(attrs["totalAmount"]) > 0 {
			lines = append(lines, map[string]any{"type": "BASE_PRICE", "title": name, "amount": num(attrs["totalAmount"])})
		}
	}
	if len(lines) == 0 {
		price := num(asMap(asMap(cm["commitmentAttributes"])["price"])["value"])
		lines = append(lines, map[string]any{"type": "BASE_PRICE", "title": name, "amount": price})
	}
	return lines
}

// deliveryLines are a price consideration's DELIVERY_CHARGE lines: the
// order's delivery fee (IONDeliveryFee), charged once per order.
func deliveryLines(priceAttrs map[string]any) []map[string]any {
	var out []map[string]any
	for _, b := range slice(priceAttrs["breakup"]) {
		if bm := asMap(b); str(bm["type"]) == "DELIVERY_CHARGE" {
			line, _ := deepCopyMap(bm)
			out = append(out, line)
		}
	}
	return out
}

func unitTotal(cm map[string]any) float64 {
	var t float64
	for _, l := range unitLines(cm) {
		t += num(l["amount"])
	}
	return t
}

// priceBreakup is the breakup and total for the given commitments' quantities.
func priceBreakup(cms []map[string]any) ([]any, float64) {
	var out []any
	var total float64
	for _, cm := range cms {
		qty := commitmentQty(cm)
		for _, l := range unitLines(cm) {
			l["amount"] = round2(num(l["amount"]) * qty)
			if td := asMap(l["taxDetail"]); td != nil {
				if base, ok := td["taxableBase"].(float64); ok {
					td["taxableBase"] = round2(base * qty)
				}
			}
			total += num(l["amount"])
			out = append(out, l)
		}
	}
	return out, round2(total)
}

func offerCancellationPolicy(cm map[string]any) map[string]any {
	return asMap(asMap(asMap(asMap(cm["offer"])["offerAttributes"])["policies"])["cancellation"])
}

// Fulfillment stages, in order. Performance status codes set by the seller
// (PENDING → Packed → Shipped → Delivered; returns only follow delivery).
const (
	stagePending = iota
	stagePacked
	stageShipped
	stageDelivered
)

// StageRank maps a performance status code to its fulfillment stage.
func StageRank(code string) int {
	switch c := strings.ToUpper(code); {
	case c == "PACKED":
		return stagePacked
	case c == "DISPATCHED" || c == "SHIPPED" || c == "IN_TRANSIT" || c == "OUT_FOR_DELIVERY":
		return stageShipped
	case c == "DELIVERED" || strings.HasPrefix(c, "RETURN"):
		return stageDelivered
	}
	return stagePending
}

// FulfillmentStage is the furthest stage any of the contract's performances
// has reached, with that status code.
func FulfillmentStage(contract map[string]any) (int, string) {
	best, name := stagePending, ""
	for _, p := range slice(contract["performance"]) {
		code := str(asMap(asMap(p)["status"])["code"])
		if r := StageRank(code); r > best || name == "" {
			best, name = max(best, r), code
		}
	}
	return best, name
}

// CutoffPassed reports whether an offer's policies.cancellation.cutoffEvent
// has passed for a confirmed order at the given fulfillment stage.
func CutoffPassed(cutoffEvent string, stage int) bool {
	switch cutoffEvent {
	case "BEFORE_CONFIRMATION":
		return true // the order is already confirmed
	case "BEFORE_PACKING":
		return stage >= stagePacked
	case "BEFORE_DISPATCH", "BEFORE_SHIPMENT":
		return stage >= stageShipped
	}
	return false
}

// ReturnBlocked explains why a commitment can't be returned under its offer's
// policies.returns, or returns nil: the offer must allow returns, the order
// must be delivered, and the return window (ISO 8601, from delivery) open.
func ReturnBlocked(cm map[string]any, stage int, deliveredAt, now time.Time) error {
	pol := asMap(asMap(asMap(asMap(cm["offer"])["offerAttributes"])["policies"])["returns"])
	if allowed, _ := pol["allowed"].(bool); !allowed {
		return errors.New("the offer does not accept returns")
	}
	if stage < stageDelivered {
		return errors.New("the order has not been delivered yet")
	}
	if w := str(pol["window"]); w != "" && !deliveredAt.IsZero() {
		d, err := ParseISODuration(w)
		if err != nil {
			return fmt.Errorf("invalid return window %q: %v", w, err)
		}
		if closes := deliveredAt.Add(d); now.After(closes) {
			return fmt.Errorf("the %s return window closed at %s", w, closes.UTC().Format(time.RFC3339))
		}
	}
	return nil
}

// restockingFee applies the offer's policies.returns.restockingFee to the
// amount paid for the returned units: PERCENTAGE of that amount, or FIXED.
func restockingFee(cm map[string]any, returnedAmount float64) float64 {
	fee := asMap(asMap(asMap(asMap(asMap(cm["offer"])["offerAttributes"])["policies"])["returns"])["restockingFee"])
	switch str(fee["type"]) {
	case "PERCENTAGE":
		return round2(returnedAmount * num(fee["value"]) / 100)
	case "FIXED":
		return num(fee["value"])
	}
	return 0
}

// recordReturn adds the CN's RETURN performance to the contract as
// Return_Approved, listing the commitments it returned.
func recordReturn(c map[string]any, perf map[string]any, targets []target) {
	if perf == nil {
		perf = map[string]any{"id": nextID("return", "", collectPerformanceIDs(c))}
	} else {
		perf, _ = deepCopyMap(perf)
	}
	ids := make([]any, 0, len(targets))
	for _, t := range targets {
		ids = append(ids, str(t.commitment["id"]))
	}
	perf["commitmentIds"] = ids
	perf["status"] = map[string]any{"code": "Return_Approved", "name": "Return approved"}
	upsertPerformance(c, perf)
}

// upsertPerformance replaces the contract performance with perf's id, or appends it.
func upsertPerformance(c map[string]any, perf map[string]any) {
	perfs := slice(c["performance"])
	for i, p := range perfs {
		if str(asMap(p)["id"]) == str(perf["id"]) {
			perfs[i] = perf
			c["performance"] = perfs
			return
		}
	}
	c["performance"] = append(perfs, perf)
}

func collectPerformanceIDs(c map[string]any) map[string]bool {
	ids := map[string]bool{}
	for _, p := range slice(c["performance"]) {
		ids[str(asMap(p)["id"])] = true
	}
	return ids
}

// ParseISODuration parses an ISO 8601 duration such as P7D, PT2H or P1W2DT3H.
// Years count as 365 days and months as 30.
// LongestReturnWindow is the widest policies.returns.window among the
// contract's offers (0 when none allows returns).
func LongestReturnWindow(contract map[string]any) time.Duration {
	var longest time.Duration
	for _, c := range slice(contract["commitments"]) {
		pol := asMap(asMap(asMap(asMap(asMap(c)["offer"])["offerAttributes"])["policies"])["returns"])
		if allowed, _ := pol["allowed"].(bool); !allowed {
			continue
		}
		if d, err := ParseISODuration(str(pol["window"])); err == nil && d > longest {
			longest = d
		}
	}
	return longest
}

func ParseISODuration(s string) (time.Duration, error) {
	if !strings.HasPrefix(s, "P") || len(s) < 3 {
		return 0, fmt.Errorf("not an ISO 8601 duration")
	}
	var total time.Duration
	inTime, num := false, ""
	units := map[bool]map[byte]time.Duration{
		false: {'Y': 365 * 24 * time.Hour, 'M': 30 * 24 * time.Hour, 'W': 7 * 24 * time.Hour, 'D': 24 * time.Hour},
		true:  {'H': time.Hour, 'M': time.Minute, 'S': time.Second},
	}
	for i := 1; i < len(s); i++ {
		ch := s[i]
		switch {
		case ch == 'T':
			inTime = true
		case (ch >= '0' && ch <= '9') || ch == '.':
			num += string(ch)
		default:
			unit, ok := units[inTime][ch]
			if !ok || num == "" {
				return 0, fmt.Errorf("bad component %q", string(ch))
			}
			var v float64
			if _, err := fmt.Sscanf(num, "%g", &v); err != nil {
				return 0, err
			}
			total += time.Duration(v * float64(unit))
			num = ""
		}
	}
	if num != "" {
		return 0, fmt.Errorf("trailing number without unit")
	}
	return total, nil
}

// allowedReasons is the offer's policies.cancellation.allowedReasons as a set.
func allowedReasons(cm map[string]any) map[string]bool {
	out := map[string]bool{}
	for _, r := range slice(offerCancellationPolicy(cm)["allowedReasons"]) {
		out[str(r)] = true
	}
	return out
}

// recordCancellation writes contractAttributes.cancellation (ION TradeContract):
// the reason and the commitments this cancellation affected.
func recordCancellation(c map[string]any, req Request, targets []target) {
	attrs := asMap(c["contractAttributes"])
	if attrs == nil {
		attrs = map[string]any{"@context": contractContext, "@type": "ion:IONTradeContract"}
		c["contractAttributes"] = attrs
	}
	ids := make([]any, 0, len(targets))
	for _, t := range targets {
		ids = append(ids, str(t.commitment["id"]))
	}
	reason := req.Reason
	if reason == nil {
		reason = map[string]any{}
	}
	reason["code"] = req.ReasonCode
	attrs["cancellation"] = map[string]any{"reason": reason, "commitmentIds": ids}
}

func cancellationForbidden(cm map[string]any) bool {
	allowed, ok := offerCancellationPolicy(cm)["allowed"].(bool)
	return ok && !allowed
}

// cancellationFee applies the offer's policies.cancellation.fee to the amount
// paid for the cancelled units: PERCENTAGE of that amount, or FIXED.
func cancellationFee(cm map[string]any, cancelledAmount float64) float64 {
	fee := asMap(offerCancellationPolicy(cm)["fee"])
	switch str(fee["type"]) {
	case "PERCENTAGE":
		return round2(cancelledAmount * num(fee["value"]) / 100)
	case "FIXED":
		return num(fee["value"])
	}
	return 0
}

// isFeeConsideration reports whether a consideration is a cancellation or
// restocking fee rather than the contract's price.
func isFeeConsideration(id string) bool {
	return strings.HasPrefix(id, "cancellation-") || strings.HasPrefix(id, "restocking-")
}

func currentPrice(considerations []any) map[string]any {
	for _, c := range considerations {
		m := asMap(c)
		if m == nil || isFeeConsideration(str(m["id"])) {
			continue
		}
		if str(asMap(m["status"])["code"]) != "CANCELLED" {
			return m
		}
	}
	return nil
}

// RefundSource is who pays a refund against payment: the payment gateway,
// from the funds it still holds, until that payment has been released to the
// provider by an agreed reconciliation (reconciliationStatus AGREED or
// ADJUSTED); after that the provider pays it from its own account.
func RefundSource(payment map[string]any) string {
	switch str(asMap(payment["settlementAttributes"])["reconciliationStatus"]) {
	case "AGREED", "ADJUSTED":
		return settlement.SourceProvider
	}
	return settlement.SourceGateway
}

// linkPerformance adds the replacement commitment wherever the old one is referenced.
func linkPerformance(c map[string]any, oldID, newID string) {
	for _, p := range slice(c["performance"]) {
		pm := asMap(p)
		ids := slice(pm["commitmentIds"])
		for _, id := range ids {
			if str(id) == oldID {
				pm["commitmentIds"] = append(ids, newID)
				break
			}
		}
	}
}

// rootID strips a trailing "-aN" / "-cN" replacement suffix.
func rootID(id string) string {
	if i := strings.LastIndex(id, "-"); i > 0 && len(id) > i+2 {
		suffix := id[i+1:]
		if (suffix[0] == 'a' || suffix[0] == 'c') && strings.Trim(suffix[1:], "0123456789") == "" {
			return id[:i]
		}
	}
	return id
}

// nextID returns base-<letter>N for the smallest N >= 1 not already used, and
// reserves it.
func nextID(base, letter string, used map[string]bool) string {
	for n := 1; ; n++ {
		id := fmt.Sprintf("%s-%s%d", base, letter, n)
		if !used[id] {
			used[id] = true
			return id
		}
	}
}

func collectIDs(c map[string]any) map[string]bool {
	ids := map[string]bool{}
	for _, key := range []string{"commitments", "consideration", "settlements"} {
		for _, v := range slice(c[key]) {
			ids[str(asMap(v)["id"])] = true
		}
	}
	for _, r := range settlement.Refunds(c) {
		ids[r.ID] = true
	}
	return ids
}

// ---------------------------------------------------------------------------

func deepCopy(v map[string]any) (map[string]any, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	return out, json.Unmarshal(b, &out)
}

func deepCopyMap(v map[string]any) (map[string]any, error) { return deepCopy(v) }

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }
func slice(v any) []any          { s, _ := v.([]any); return s }
func str(v any) string           { s, _ := v.(string); return s }

func num(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case json.Number:
		f, _ := n.Float64()
		return f
	}
	return 0
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }
