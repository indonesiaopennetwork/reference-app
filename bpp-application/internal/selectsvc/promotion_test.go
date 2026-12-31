package selectsvc

import "testing"

// An item discount in the offer's price is charged once: select keeps the
// offer's DISCOUNT line (negative) next to BASE_PRICE.
func TestUnitBreakupKeepsItemDiscount(t *testing.T) {
	lines := unitBreakup(dbConsiderationAttrs{TotalAmount: 90000, Breakup: []breakupItem{
		{Type: "BASE_PRICE", Title: "Mug", Amount: 100000},
		{Type: "DISCOUNT", Title: "Diskon", Amount: 10000},
	}})
	var sum float64
	for _, l := range lines {
		sum += l.Amount
	}
	if len(lines) != 2 || sum != 90000 {
		t.Fatalf("lines %+v sum %v, want BASE_PRICE + DISCOUNT = 90000", lines, sum)
	}
}
