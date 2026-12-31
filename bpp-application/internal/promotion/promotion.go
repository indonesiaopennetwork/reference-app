// Package promotion applies the seller's published promotions (ION Release 2
// IONTradeOffer offerType + mechanics) to an order, and splits each applied
// discount across the order's lines (commitmentAttributes.promotionAllocations).
//
// An order line uses a promotion by being priced with the promotion's offer:
// in ION's coupon example (on_select_coupon.json) the bedding line's offer is
// the VOUCHER offer OFFER-BEDDING-HEMAT20. The BPP decides whether it applies
// (validity, minimum basket, cap, stacking, usage limit) and states the
// result: a DISCOUNT breakup line per applied promotion on the price
// consideration, appliedVouchers for vouchers, and at confirmation the
// allocation of each discount to the lines it covers.
//
// Item discounts (mechanics.discount with appliesTo ITEM, or a DISCOUNT
// component in offerAttributes.price) are already in the offer's price and
// are not applied again here.
package promotion

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// DiscountValue is IONTradeOffer DiscountValue: PERCENT (at most 100, with an
// optional cap) or AMOUNT.
type DiscountValue struct {
	Type  string   `json:"type"`
	Value float64  `json:"value"`
	Cap   *float64 `json:"cap,omitempty"`
}

// Of is the discount on base (whole currency units, never more than base).
func (d DiscountValue) Of(base float64) float64 {
	if base <= 0 || d.Value <= 0 {
		return 0
	}
	var amount float64
	switch d.Type {
	case "PERCENT":
		amount = base * math.Min(d.Value, 100) / 100
		if d.Cap != nil && *d.Cap > 0 {
			amount = math.Min(amount, *d.Cap)
		}
	case "AMOUNT":
		amount = d.Value
	default:
		return 0
	}
	return math.Min(whole(amount), whole(base))
}

// Mechanics is IONTradeOffer PromotionMechanics: exactly one group.
type Mechanics struct {
	Discount *struct {
		Discount        DiscountValue `json:"discount"`
		AppliesTo       string        `json:"appliesTo"`
		MinBasketAmount float64       `json:"minBasketAmount"`
	} `json:"discount,omitempty"`
	BuyXGetY *struct {
		BuyQuantity             int           `json:"buyQuantity"`
		GetQuantity             int           `json:"getQuantity"`
		RewardScope             string        `json:"rewardScope"`
		RewardResourceIDs       []string      `json:"rewardResourceIds"`
		RewardDiscount          DiscountValue `json:"rewardDiscount"`
		MaxApplicationsPerOrder int           `json:"maxApplicationsPerOrder"`
	} `json:"buyXGetY,omitempty"`
	Bundle *struct {
		Components []struct {
			ResourceID string `json:"resourceId"`
			Quantity   int    `json:"quantity"`
		} `json:"components"`
	} `json:"bundle,omitempty"`
	Cashback     json.RawMessage `json:"cashback,omitempty"`
	Voucher      *Voucher        `json:"voucher,omitempty"`
	FreeDelivery *struct {
		MinBasketAmount   float64 `json:"minBasketAmount"`
		MaxDiscountAmount float64 `json:"maxDiscountAmount"`
	} `json:"freeDelivery,omitempty"`
}

// Voucher is VoucherMechanics.
type Voucher struct {
	Code            string        `json:"code"`
	Discount        DiscountValue `json:"discount"`
	MinBasketAmount float64       `json:"minBasketAmount"`
}

// Offer is what this package reads from an offer: its offerAttributes'
// promotion fields and validity.
type Offer struct {
	ID            string
	Name          string
	OfferType     string     `json:"offerType"`
	Mechanics     *Mechanics `json:"mechanics"`
	StackingGroup string     `json:"stackingGroup"`
	StackingRules *struct {
		MustCombineWith        []string `json:"mustCombineWith"`
		CannotCombineWith      []string `json:"cannotCombineWith"`
		MaxDiscountWhenStacked float64  `json:"maxDiscountWhenStacked"`
	} `json:"stackingRules"`
	UsageLimitPerUser int `json:"usageLimitPerUser"`
	// From offerAttributes.validity (ION's coupon example) or the offer's
	// own validity.
	ValidFrom, ValidTo time.Time
}

// ParseOffer reads an offer's promotion terms from its offerAttributes and
// validity (either may be nil). ok is false when the offer is no promotion
// this package prices (no offerType, or LIST_PRICE / AUCTION).
func ParseOffer(id, name string, offerAttributes json.RawMessage, offerValidity json.RawMessage) (Offer, bool) {
	o := Offer{ID: id, Name: name}
	if len(offerAttributes) == 0 || json.Unmarshal(offerAttributes, &o) != nil {
		return o, false
	}
	var attrs struct {
		Validity json.RawMessage `json:"validity"`
	}
	_ = json.Unmarshal(offerAttributes, &attrs)
	for _, v := range []json.RawMessage{attrs.Validity, offerValidity} {
		if from, to := period(v); !from.IsZero() || !to.IsZero() {
			o.ValidFrom, o.ValidTo = from, to
			break
		}
	}
	switch o.OfferType {
	case "", "LIST_PRICE", "AUCTION":
		return o, false
	}
	return o, o.Mechanics != nil
}

// period reads a TimePeriod: startDate/endDate, with or without the
// schema: prefix.
func period(raw json.RawMessage) (from, to time.Time) {
	var p map[string]any
	if len(raw) == 0 || json.Unmarshal(raw, &p) != nil {
		return
	}
	get := func(keys ...string) time.Time {
		for _, k := range keys {
			if s, ok := p[k].(string); ok && s != "" {
				if t, err := time.Parse(time.RFC3339, s); err == nil {
					return t
				}
			}
		}
		return time.Time{}
	}
	return get("schema:startDate", "startDate"), get("schema:endDate", "endDate")
}

// Code is the voucher code (VOUCHER offers), else "".
func (o Offer) Code() string {
	if o.Mechanics != nil && o.Mechanics.Voucher != nil {
		return o.Mechanics.Voucher.Code
	}
	return ""
}

// Line is one order line (commitment).
type Line struct {
	CommitmentID string
	ResourceID   string
	OfferID      string
	Qty          float64
	// Value is the line's price before promotions: the offer's unit price
	// (BASE_PRICE + TAX + any item DISCOUNT) times Qty.
	Value float64
	// Promo is the line's offer when it is a promotion offer, else nil.
	Promo *Offer
}

// Allocation is one line's share of an applied promotion
// (promotionAllocations entry).
type Allocation struct {
	CommitmentID string  `json:"commitmentId"`
	Amount       float64 `json:"amount"`
}

// Applied is a promotion that applies to the order.
type Applied struct {
	OfferID     string
	Code        string // voucher code, "" otherwise
	OfferType   string
	Title       string
	Amount      float64 // positive; the DISCOUNT line is -Amount
	Allocations []Allocation
}

// Skipped is a promotion an order line asked for that does not apply.
type Skipped struct {
	OfferID string `json:"offerId"`
	Code    string `json:"code,omitempty"`
	Reason  string `json:"reason"`
}

// Result is the promotions applied to an order and the ones that are not.
type Result struct {
	Applied []Applied
	Skipped []Skipped
}

// Discount is the total of the applied promotions.
func (r Result) Discount() float64 {
	var t float64
	for _, a := range r.Applied {
		t += a.Amount
	}
	return t
}

// UsedFunc reports how often the buyer already used a promotion offer
// (confirmed orders); nil when unknown, which skips usage limits.
type UsedFunc func(offerID string) int

// Evaluate decides which promotions the order's lines asked for apply, and
// how much each one takes off. delivery is the order's delivery charge (for
// FREE_DELIVERY). A zero now skips the validity check (a recheck of an order
// already placed: validity was decided when it was placed); a nil used skips
// usage limits.
func Evaluate(lines []Line, delivery float64, now time.Time, used UsedFunc) Result {
	var basket float64
	for _, l := range lines {
		basket += l.Value
	}

	// Each promotion offer once, in the order its first line comes.
	var order []string
	offers := map[string]*Offer{}
	covered := map[string][]Line{}
	for _, l := range lines {
		if l.Promo == nil {
			continue
		}
		if _, seen := offers[l.OfferID]; !seen {
			order = append(order, l.OfferID)
			offers[l.OfferID] = l.Promo
		}
		covered[l.OfferID] = append(covered[l.OfferID], l)
	}

	var res Result
	skip := func(o *Offer, reason string) {
		res.Skipped = append(res.Skipped, Skipped{OfferID: o.ID, Code: o.Code(), Reason: reason})
	}
	var candidates []Applied
	for _, id := range order {
		o := offers[id]
		if !now.IsZero() && !o.ValidFrom.IsZero() && now.Before(o.ValidFrom) {
			skip(o, fmt.Sprintf("not valid until %s", o.ValidFrom.Format(time.RFC3339)))
			continue
		}
		if !now.IsZero() && !o.ValidTo.IsZero() && now.After(o.ValidTo) {
			skip(o, fmt.Sprintf("expired on %s", o.ValidTo.Format(time.RFC3339)))
			continue
		}
		if o.UsageLimitPerUser > 0 && used != nil && used(o.ID) >= o.UsageLimitPerUser {
			skip(o, fmt.Sprintf("already used the maximum %d time(s)", o.UsageLimitPerUser))
			continue
		}
		a, reason := price(o, covered[id], lines, basket, delivery)
		if reason != "" {
			skip(o, reason)
			continue
		}
		if a.Amount > 0 {
			candidates = append(candidates, a)
		}
	}

	res.Applied = stack(candidates, offers, &res)
	// Never more than the order is worth.
	limit := whole(basket + math.Max(delivery, 0))
	for i := range res.Applied {
		if limit <= 0 {
			res.Applied[i].Amount = 0
		} else if res.Applied[i].Amount > limit {
			res.Applied[i].Amount = limit
		}
		limit -= res.Applied[i].Amount
	}
	kept := res.Applied[:0]
	for _, a := range res.Applied {
		if a.Amount > 0 {
			a.Allocations = allocate(a.Amount, a.Allocations)
			kept = append(kept, a)
		}
	}
	res.Applied = kept
	return res
}

// price works out one promotion: what it takes off and the lines it covers
// (Allocations carries the covered lines with their values as weights until
// the final split), or why it does not apply.
func price(o *Offer, own, all []Line, basket, delivery float64) (Applied, string) {
	m := o.Mechanics
	a := Applied{OfferID: o.ID, Code: o.Code(), OfferType: o.OfferType, Title: title(o)}
	weights := func(ls []Line) []Allocation {
		out := make([]Allocation, 0, len(ls))
		for _, l := range ls {
			out = append(out, Allocation{CommitmentID: l.CommitmentID, Amount: l.Value})
		}
		return out
	}
	sum := func(ls []Line) float64 {
		var t float64
		for _, l := range ls {
			t += l.Value
		}
		return t
	}
	belowMinimum := func(min float64) string {
		if min > 0 && basket < min {
			return fmt.Sprintf("basket %s is below the minimum %s", money(basket), money(min))
		}
		return ""
	}
	switch {
	case m.Voucher != nil:
		if r := belowMinimum(m.Voucher.MinBasketAmount); r != "" {
			return a, r
		}
		a.Amount = m.Voucher.Discount.Of(sum(own))
		a.Allocations = weights(own)
	case m.Discount != nil:
		if m.Discount.AppliesTo != "BASKET" {
			return a, "" // ITEM: already in the offer's price
		}
		if r := belowMinimum(m.Discount.MinBasketAmount); r != "" {
			return a, r
		}
		a.Amount = m.Discount.Discount.Of(basket)
		a.Allocations = weights(all)
	case m.FreeDelivery != nil:
		if delivery <= 0 {
			return a, "the order has no delivery charge"
		}
		if r := belowMinimum(m.FreeDelivery.MinBasketAmount); r != "" {
			return a, r
		}
		a.Amount = whole(delivery)
		if max := m.FreeDelivery.MaxDiscountAmount; max > 0 && a.Amount > max {
			a.Amount = whole(max)
		}
		a.Allocations = weights(all)
	case m.BuyXGetY != nil:
		b := m.BuyXGetY
		if b.RewardScope != "SAME_RESOURCE" {
			return a, fmt.Sprintf("buy X get Y with rewardScope %s is not supported yet", b.RewardScope)
		}
		if b.BuyQuantity < 1 || b.GetQuantity < 1 {
			return a, "buy X get Y needs buyQuantity and getQuantity"
		}
		var applications float64
		for _, l := range own {
			n := math.Floor(l.Qty / float64(b.BuyQuantity+b.GetQuantity))
			if b.MaxApplicationsPerOrder > 0 {
				n = math.Min(n, float64(b.MaxApplicationsPerOrder)-applications)
			}
			if n <= 0 || l.Qty <= 0 {
				continue
			}
			applications += n
			reward := b.RewardDiscount.Of(l.Value / l.Qty * n * float64(b.GetQuantity))
			if reward > 0 {
				a.Amount += reward
				a.Allocations = append(a.Allocations, Allocation{CommitmentID: l.CommitmentID, Amount: reward})
			}
		}
		if a.Amount == 0 {
			return a, fmt.Sprintf("buy %d get %d needs at least %d units", b.BuyQuantity, b.GetQuantity, b.BuyQuantity+b.GetQuantity)
		}
	default:
		// BUNDLE: the offer's price is the bundle price. CASHBACK: credited
		// later, not taken off this quote.
		return a, ""
	}
	return a, ""
}

// stack keeps the candidates that may be combined: cannotCombineWith and
// mustCombineWith, one promotion per stackingGroup (the larger one), and
// maxDiscountWhenStacked. Dropped ones go to res.Skipped.
func stack(candidates []Applied, offers map[string]*Offer, res *Result) []Applied {
	drop := map[string]string{}
	byAmount := append([]Applied(nil), candidates...)
	sort.SliceStable(byAmount, func(i, j int) bool { return byAmount[i].Amount > byAmount[j].Amount })
	group := map[string]string{} // stackingGroup -> offer kept
	for _, a := range byAmount {
		o := offers[a.OfferID]
		if g := o.StackingGroup; g != "" {
			if keep, ok := group[g]; ok {
				drop[a.OfferID] = fmt.Sprintf("only one %s promotion applies per order (%s gives more)", g, keep)
				continue
			}
			group[g] = a.OfferID
		}
	}
	for _, a := range byAmount {
		if drop[a.OfferID] != "" || offers[a.OfferID].StackingRules == nil {
			continue
		}
		for _, other := range offers[a.OfferID].StackingRules.CannotCombineWith {
			if _, there := offers[other]; there && drop[other] == "" {
				// The larger one stays (byAmount order): drop the other.
				drop[other] = fmt.Sprintf("cannot be combined with %s", a.OfferID)
			}
		}
	}
	for _, a := range candidates {
		if r := offers[a.OfferID].StackingRules; r != nil && drop[a.OfferID] == "" {
			for _, need := range r.MustCombineWith {
				if _, there := offers[need]; !there || drop[need] != "" {
					drop[a.OfferID] = fmt.Sprintf("applies only together with %s", need)
					break
				}
			}
		}
	}
	var out []Applied
	for _, a := range candidates {
		if r := drop[a.OfferID]; r != "" {
			res.Skipped = append(res.Skipped, Skipped{OfferID: a.OfferID, Code: a.Code, Reason: r})
			continue
		}
		out = append(out, a)
	}
	if len(out) > 1 {
		limit := math.Inf(1)
		for _, a := range out {
			if r := offers[a.OfferID].StackingRules; r != nil && r.MaxDiscountWhenStacked > 0 {
				limit = math.Min(limit, r.MaxDiscountWhenStacked)
			}
		}
		for i := range out {
			if out[i].Amount > limit {
				out[i].Amount = whole(math.Max(limit, 0))
			}
			limit -= out[i].Amount
		}
	}
	return out
}

// allocate splits amount across the weighted lines in proportion to their
// weight (pre-discount value), in whole currency units, by largest
// remainder; equal remainders go to the lower commitment ID.
func allocate(amount float64, weighted []Allocation) []Allocation {
	var total float64
	for _, w := range weighted {
		total += math.Max(w.Amount, 0)
	}
	out := make([]Allocation, len(weighted))
	if total <= 0 || len(weighted) == 0 {
		return nil
	}
	type rem struct {
		i int
		r float64
	}
	var given float64
	rems := make([]rem, len(weighted))
	for i, w := range weighted {
		exact := amount * math.Max(w.Amount, 0) / total
		out[i] = Allocation{CommitmentID: w.CommitmentID, Amount: math.Floor(exact)}
		given += out[i].Amount
		rems[i] = rem{i, exact - math.Floor(exact)}
	}
	sort.SliceStable(rems, func(a, b int) bool {
		if rems[a].r != rems[b].r {
			return rems[a].r > rems[b].r
		}
		return weighted[rems[a].i].CommitmentID < weighted[rems[b].i].CommitmentID
	})
	for k := 0; given < amount && k < len(rems); k++ {
		out[rems[k].i].Amount++
		given++
	}
	return out
}

// title is the DISCOUNT line's title.
func title(o *Offer) string {
	if c := o.Code(); c != "" {
		return "Coupon " + c
	}
	if o.Name != "" {
		return "Promotion: " + o.Name
	}
	return "Promotion: " + o.ID
}

func whole(f float64) float64 { return math.Round(f) }

func money(f float64) string {
	s := fmt.Sprintf("%.0f", f)
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	return b.String()
}
