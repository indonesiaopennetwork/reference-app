package promotion

import (
	"encoding/json"
	"math"
	"time"
)

// These helpers work on a contract decoded as a generic map (as select,
// confirm and cancellation handle it): commitments carry their offer with
// offerAttributes and considerations, and the price consideration carries
// the breakup.

// Lines reads the order lines of the given commitments: id, offer, quantity,
// value before promotions (the offer's per-unit price -- BASE_PRICE, TAX and
// any item DISCOUNT -- times the quantity) and the offer's promotion terms.
func Lines(commitments []map[string]any) []Line {
	var out []Line
	for _, cm := range commitments {
		offer := asMap(cm["offer"])
		l := Line{
			CommitmentID: str(cm["id"]),
			OfferID:      str(offer["id"]),
			Qty:          qty(cm),
		}
		if rs := slice(cm["resources"]); len(rs) > 0 {
			l.ResourceID = str(asMap(rs[0])["id"])
		}
		l.Value = round2(unitValue(cm) * l.Qty)
		attrs, _ := json.Marshal(offer["offerAttributes"])
		validity, _ := json.Marshal(offer["validity"])
		if o, ok := ParseOffer(l.OfferID, str(asMap(offer["descriptor"])["name"]), attrs, validity); ok {
			l.Promo = &o
		}
		out = append(out, l)
	}
	return out
}

// Quote prices the promotions of commitments into the price consideration
// attributes priceAttrs: it drops promotion DISCOUNT lines and
// appliedVouchers a previous quote put there, then adds one DISCOUNT line
// (negative) per applied promotion and an appliedVouchers entry per applied
// voucher, and lowers totalAmount by the discount. Item discounts already in
// the lines are left alone. The delivery charge for FREE_DELIVERY is read
// from priceAttrs' DELIVERY_CHARGE lines.
func Quote(priceAttrs map[string]any, commitments []map[string]any, now time.Time, used UsedFunc) Result {
	lines := Lines(commitments)
	Strip(priceAttrs, lines)

	var delivery float64
	for _, b := range slice(priceAttrs["breakup"]) {
		if bm := asMap(b); str(bm["type"]) == "DELIVERY_CHARGE" {
			delivery += num(bm["amount"])
		}
	}
	res := Evaluate(lines, delivery, now, used)
	if len(res.Applied) == 0 {
		return res
	}
	breakup := slice(priceAttrs["breakup"])
	var vouchers []any
	for _, a := range res.Applied {
		breakup = append(breakup, map[string]any{"type": "DISCOUNT", "title": a.Title, "amount": -a.Amount})
		if a.Code != "" {
			vouchers = append(vouchers, map[string]any{"code": a.Code, "discountAmount": a.Amount, "type": "SELLER_VOUCHER"})
		}
	}
	priceAttrs["breakup"] = breakup
	if len(vouchers) > 0 {
		priceAttrs["appliedVouchers"] = vouchers
	}
	priceAttrs["totalAmount"] = round2(num(priceAttrs["totalAmount"]) - res.Discount())
	return res
}

// Strip takes the promotion DISCOUNT lines of lines' promotion offers and
// the appliedVouchers out of priceAttrs, adding their amount back to
// totalAmount: the price before promotions.
func Strip(priceAttrs map[string]any, lines []Line) {
	titles := map[string]bool{}
	for _, l := range lines {
		if l.Promo != nil {
			titles[title(l.Promo)] = true
		}
	}
	for _, v := range slice(priceAttrs["appliedVouchers"]) {
		if c := str(asMap(v)["code"]); c != "" {
			titles["Coupon "+c] = true
		}
	}
	var kept []any
	total := num(priceAttrs["totalAmount"])
	for _, b := range slice(priceAttrs["breakup"]) {
		bm := asMap(b)
		if str(bm["type"]) == "DISCOUNT" && titles[str(bm["title"])] {
			total -= num(bm["amount"])
			continue
		}
		kept = append(kept, b)
	}
	if _, had := priceAttrs["breakup"]; had {
		priceAttrs["breakup"] = kept
	}
	delete(priceAttrs, "appliedVouchers")
	priceAttrs["totalAmount"] = round2(total)
}

// SetAllocations writes commitmentAttributes.promotionAllocations
// ([{offerId, amount}], TradeCommitment) on each commitment that an applied
// promotion covers, and removes it from the others. The allocations record
// where a discount went; they do not reduce the price a second time.
func SetAllocations(commitments []map[string]any, res Result) {
	by := map[string][]any{}
	for _, a := range res.Applied {
		for _, al := range a.Allocations {
			if al.Amount > 0 {
				by[al.CommitmentID] = append(by[al.CommitmentID], map[string]any{"offerId": a.OfferID, "amount": al.Amount})
			}
		}
	}
	for _, cm := range commitments {
		attrs := asMap(cm["commitmentAttributes"])
		allocs := by[str(cm["id"])]
		if attrs == nil {
			if len(allocs) == 0 {
				continue
			}
			attrs = map[string]any{}
			cm["commitmentAttributes"] = attrs
		}
		if len(allocs) > 0 {
			attrs["promotionAllocations"] = allocs
		} else {
			delete(attrs, "promotionAllocations")
		}
	}
}

// Allocated is the promotion amount allocated to a commitment
// (commitmentAttributes.promotionAllocations).
func Allocated(cm map[string]any) float64 {
	var t float64
	for _, a := range slice(asMap(cm["commitmentAttributes"])["promotionAllocations"]) {
		t += num(asMap(a)["amount"])
	}
	return t
}

// unitValue is the commitment's per-unit price before promotions.
func unitValue(cm map[string]any) float64 {
	offer := asMap(cm["offer"])
	if cons := slice(offer["considerations"]); len(cons) > 0 {
		attrs := asMap(asMap(cons[0])["considerationAttributes"])
		var sum float64
		var any bool
		for _, b := range slice(attrs["breakup"]) {
			bm := asMap(b)
			switch str(bm["type"]) {
			case "BASE_PRICE", "TAX":
				sum += num(bm["amount"])
				any = true
			case "DISCOUNT":
				sum -= math.Abs(num(bm["amount"]))
				any = true
			}
		}
		if any {
			return sum
		}
		if t := num(attrs["totalAmount"]); t > 0 {
			return t
		}
	}
	return num(asMap(asMap(cm["commitmentAttributes"])["price"])["value"])
}

func qty(cm map[string]any) float64 {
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

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }
func slice(v any) []any          { s, _ := v.([]any); return s }
func str(v any) string           { s, _ := v.(string); return s }
func round2(f float64) float64   { return math.Round(f*100) / 100 }

func num(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case json.Number:
		f, _ := n.Float64()
		return f
	case int:
		return float64(n)
	}
	return 0
}

// Quoted is the promotions a price consideration already carries: one
// Applied per promotion DISCOUNT line of commitments' promotion offers, with
// the quoted amount split across the lines the promotion covers. Confirm
// records these as promotionAllocations without deciding eligibility again,
// so the price the buyer agreed (and paid) does not change.
func Quoted(priceAttrs map[string]any, commitments []map[string]any) Result {
	lines := Lines(commitments)
	quoted := map[string]float64{}
	for _, b := range slice(priceAttrs["breakup"]) {
		if bm := asMap(b); str(bm["type"]) == "DISCOUNT" {
			quoted[str(bm["title"])] += math.Abs(num(bm["amount"]))
		}
	}
	var basket, delivery float64
	for _, l := range lines {
		basket += l.Value
	}
	for _, b := range slice(priceAttrs["breakup"]) {
		if bm := asMap(b); str(bm["type"]) == "DELIVERY_CHARGE" {
			delivery += num(bm["amount"])
		}
	}
	var res Result
	seen := map[string]bool{}
	for _, l := range lines {
		if l.Promo == nil || seen[l.OfferID] {
			continue
		}
		seen[l.OfferID] = true
		amount := whole(quoted[title(l.Promo)])
		if amount <= 0 {
			continue
		}
		var own []Line
		for _, x := range lines {
			if x.OfferID == l.OfferID {
				own = append(own, x)
			}
		}
		a, _ := price(l.Promo, own, lines, basket, delivery)
		weights := a.Allocations
		if len(weights) == 0 {
			for _, x := range own {
				weights = append(weights, Allocation{CommitmentID: x.CommitmentID, Amount: x.Value})
			}
		}
		res.Applied = append(res.Applied, Applied{
			OfferID: l.OfferID, Code: l.Promo.Code(), OfferType: l.Promo.OfferType, Title: title(l.Promo),
			Amount: amount, Allocations: allocate(amount, weights),
		})
	}
	return res
}

// Keep puts the promotion discounts still allocated to commitments
// (promotionAllocations) on priceAttrs as DISCOUNT lines, one per offer,
// lowering totalAmount: the price after a seller's short supply, which does
// not take a promotion away from the buyer.
func Keep(priceAttrs map[string]any, commitments []map[string]any) {
	titles := map[string]string{}
	codes := map[string]string{}
	for _, l := range Lines(commitments) {
		if l.Promo != nil {
			titles[l.OfferID], codes[l.OfferID] = title(l.Promo), l.Promo.Code()
		}
	}
	var order []string
	amounts := map[string]float64{}
	for _, cm := range commitments {
		for _, a := range slice(asMap(cm["commitmentAttributes"])["promotionAllocations"]) {
			am := asMap(a)
			id := str(am["offerId"])
			if _, seen := amounts[id]; !seen {
				order = append(order, id)
			}
			amounts[id] += num(am["amount"])
		}
	}
	breakup := slice(priceAttrs["breakup"])
	var vouchers []any
	var total float64
	for _, id := range order {
		if amounts[id] <= 0 {
			continue
		}
		t := titles[id]
		if t == "" {
			t = "Promotion: " + id
		}
		breakup = append(breakup, map[string]any{"type": "DISCOUNT", "title": t, "amount": -amounts[id]})
		if codes[id] != "" {
			vouchers = append(vouchers, map[string]any{"code": codes[id], "discountAmount": amounts[id], "type": "SELLER_VOUCHER"})
		}
		total += amounts[id]
	}
	priceAttrs["breakup"] = breakup
	if len(vouchers) > 0 {
		priceAttrs["appliedVouchers"] = vouchers
	}
	priceAttrs["totalAmount"] = round2(num(priceAttrs["totalAmount"]) - total)
}

// ScaleAllocations scales a commitment's promotionAllocations by f (a
// replacement line for part of the quantity), in whole currency units.
func ScaleAllocations(cm map[string]any, f float64) {
	for _, a := range slice(asMap(cm["commitmentAttributes"])["promotionAllocations"]) {
		am := asMap(a)
		am["amount"] = whole(num(am["amount"]) * f)
	}
}
