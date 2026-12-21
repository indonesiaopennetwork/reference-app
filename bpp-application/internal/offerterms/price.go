package offerterms

import (
	"encoding/json"
	"math"
)

// Price is an offer's catalogue price (offerAttributes.price) as Release 2
// rule ION-R2-TRD-0004 requires it in catalog/publish and on_discover: value
// is the tax-inclusive selling price for one unit, with exactly one UNIT
// component (the list price) and at most one negative DISCOUNT component,
// all in value's currency and summing exactly to value.
//
// It is worked out from the offer's consideration attributes -- the per-unit
// price on_select charges -- so the catalogue and the quote always agree:
// value is totalAmount (BASE_PRICE plus TAX), the DISCOUNT is the sum of any
// DISCOUNT breakup lines (made negative), and UNIT is value less that
// discount. ok is false when the consideration has no currency or totalAmount.
func Price(considerationAttrs map[string]any) (price map[string]any, ok bool) {
	currency, _ := considerationAttrs["currency"].(string)
	total, isNum := considerationAttrs["totalAmount"].(float64)
	if currency == "" || !isNum {
		return nil, false
	}
	var discount float64
	for _, b := range slice(considerationAttrs["breakup"]) {
		if line := asMap(b); line != nil && line["type"] == "DISCOUNT" {
			amount, _ := line["amount"].(float64)
			discount -= math.Abs(amount)
		}
	}
	value, discount := round2(total), round2(discount)
	components := []any{map[string]any{"type": "UNIT", "currency": currency, "value": round2(value - discount)}}
	if discount != 0 {
		components = append(components, map[string]any{"type": "DISCOUNT", "currency": currency, "value": discount})
	}
	return map[string]any{"currency": currency, "value": value, "components": components}, true
}

// FillPrice gives offer attributes the price worked out from the offer's
// (first) consideration attributes -- see Price. A price already there is
// replaced, so it never drifts from the consideration. raw is returned
// unchanged when it is empty or unreadable (an offer without attributes is
// not an IONTradeOffer, and the rule doesn't apply to it), or when the
// consideration has no price.
func FillPrice(raw, considerationAttrs json.RawMessage) json.RawMessage {
	var attrs, cons map[string]any
	if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil || attrs == nil {
		return raw
	}
	if json.Unmarshal(considerationAttrs, &cons) != nil {
		return raw
	}
	price, ok := Price(cons)
	if !ok {
		return raw
	}
	attrs["price"] = price
	out, err := json.Marshal(attrs)
	if err != nil {
		return raw
	}
	return out
}

func round2(v float64) float64 { return math.Round(v*100) / 100 }
