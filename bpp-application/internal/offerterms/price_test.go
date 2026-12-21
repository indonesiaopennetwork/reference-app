package offerterms

import (
	"encoding/json"
	"math"
	"testing"
)

func TestPriceWithoutADiscountIsOneUnitComponent(t *testing.T) {
	// Rp 45,000 + PPN 4,950: the tax-inclusive selling price is 49,950.
	p, ok := Price(map[string]any{"currency": "IDR", "totalAmount": 49950.0, "breakup": []any{
		map[string]any{"type": "BASE_PRICE", "amount": 45000.0},
		map[string]any{"type": "TAX", "amount": 4950.0},
	}})
	want := `{"components":[{"currency":"IDR","type":"UNIT","value":49950}],"currency":"IDR","value":49950}`
	if got, _ := json.Marshal(p); !ok || string(got) != want {
		t.Errorf("price %s (ok %v), want %s", got, ok, want)
	}
}

func TestPriceWithADiscountHasAListPriceAndANegativeDiscount(t *testing.T) {
	// The ticket's example: list Rp 99,000, discount Rp 10,000, selling Rp 89,000.
	// The discount line may be stated either way round.
	for _, amount := range []float64{-10000, 10000} {
		p, ok := Price(map[string]any{"currency": "IDR", "totalAmount": 89000.0, "breakup": []any{
			map[string]any{"type": "BASE_PRICE", "amount": 99000.0},
			map[string]any{"type": "DISCOUNT", "amount": amount},
		}})
		want := `{"components":[{"currency":"IDR","type":"UNIT","value":99000},{"currency":"IDR","type":"DISCOUNT","value":-10000}],"currency":"IDR","value":89000}`
		if got, _ := json.Marshal(p); !ok || string(got) != want {
			t.Errorf("discount line %v: price %s (ok %v), want %s", amount, got, ok, want)
		}
	}
}

func TestPriceComponentsSumExactlyToTheValue(t *testing.T) {
	p, _ := Price(map[string]any{"currency": "IDR", "totalAmount": 1000.1, "breakup": []any{
		map[string]any{"type": "DISCOUNT", "amount": 0.2},
	}})
	// In cents, as OPA adds the JSON decimals exactly (1000.3 + -0.2 = 1000.1).
	cents := func(v any) int64 { return int64(math.Round(v.(float64) * 100)) }
	var sum int64
	for _, c := range p["components"].([]any) {
		sum += cents(c.(map[string]any)["value"])
	}
	if sum != cents(p["value"]) {
		t.Errorf("components sum to %v, value %v", sum, p["value"])
	}
}

func TestPriceNeedsACurrencyAndATotal(t *testing.T) {
	for _, c := range []map[string]any{{"totalAmount": 100.0}, {"currency": "IDR"}, nil} {
		if _, ok := Price(c); ok {
			t.Errorf("Price(%v) ok, want not ok", c)
		}
	}
}

func TestFillPriceReplacesAStalePriceAndKeepsTheRest(t *testing.T) {
	attrs := json.RawMessage(`{"@type":"ion:IONTradeOffer","policies":{"returns":{"allowed":false}},"price":{"currency":"IDR","value":1}}`)
	out := decode(t, FillPrice(attrs, json.RawMessage(`{"currency":"IDR","totalAmount":12000}`)))
	if out["price"].(map[string]any)["value"] != 12000.0 || out["policies"] == nil || out["@type"] != "ion:IONTradeOffer" {
		t.Errorf("filled attributes %v", out)
	}
	if got := FillPrice(nil, json.RawMessage(`{"currency":"IDR","totalAmount":12000}`)); got != nil {
		t.Errorf("no attributes: %s, want unchanged", got)
	}
	if got := FillPrice(attrs, json.RawMessage(`{"totalAmount":12000}`)); string(got) != string(attrs) {
		t.Errorf("no currency: %s, want unchanged", got)
	}
}
