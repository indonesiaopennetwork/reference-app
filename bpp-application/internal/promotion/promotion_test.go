package promotion

import (
	"encoding/json"
	"testing"
	"time"
)

// hemat20 is OFFER-BEDDING-HEMAT20 from ION's catalog_publish_coupon.json.
const hemat20 = `{
  "@type": "ion:IONTradeOffer",
  "offerType": "VOUCHER",
  "price": {"currency": "IDR", "value": 100000, "components": [{"type": "UNIT", "value": 100000, "currency": "IDR"}]},
  "mechanics": {"voucher": {"code": "HEMAT20", "discount": {"type": "PERCENT", "value": 20, "cap": 25000}, "minBasketAmount": 75000}},
  "validity": {"startDate": "2026-12-10T00:00:00+07:00", "endDate": "2026-12-31T23:59:59+07:00"}
}`

var inValidity = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

func offer(t *testing.T, id, attrs string) *Offer {
	t.Helper()
	o, ok := ParseOffer(id, "", json.RawMessage(attrs), nil)
	if !ok {
		t.Fatalf("offer %s is not a promotion", id)
	}
	return &o
}

// sampleOrder is the ticket's order: 2 mugs at 89,000 and the bedding set
// at 100,000 with coupon HEMAT20.
func sampleOrder(t *testing.T) []Line {
	return []Line{
		{CommitmentID: "LINE-MUG-001", ResourceID: "RESOURCE-MUG", OfferID: "OFFER-MUG", Qty: 2, Value: 178000},
		{CommitmentID: "LINE-BEDDING-001", ResourceID: "RESOURCE-BEDDING-SET", OfferID: "OFFER-BEDDING-HEMAT20", Qty: 1, Value: 100000,
			Promo: offer(t, "OFFER-BEDDING-HEMAT20", hemat20)},
	}
}

func TestSampleOrderVoucher(t *testing.T) {
	res := Evaluate(sampleOrder(t), 0, inValidity, nil)
	if len(res.Applied) != 1 || len(res.Skipped) != 0 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
	a := res.Applied[0]
	if a.Amount != 20000 || a.Code != "HEMAT20" || a.Title != "Coupon HEMAT20" {
		t.Fatalf("applied %+v", a)
	}
	if 278000-res.Discount() != 258000 {
		t.Fatalf("total %v, want 258000", 278000-res.Discount())
	}
	if len(a.Allocations) != 1 || a.Allocations[0] != (Allocation{"LINE-BEDDING-001", 20000}) {
		t.Fatalf("allocations %+v", a.Allocations)
	}
}

func TestVoucherBelowMinimumBasket(t *testing.T) {
	lines := []Line{{CommitmentID: "L1", OfferID: "OFFER-BEDDING-HEMAT20", Qty: 1, Value: 70000,
		Promo: offer(t, "OFFER-BEDDING-HEMAT20", hemat20)}}
	res := Evaluate(lines, 0, inValidity, nil)
	if len(res.Applied) != 0 || len(res.Skipped) != 1 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
	if s := res.Skipped[0]; s.Code != "HEMAT20" || s.Reason != "basket 70,000 is below the minimum 75,000" {
		t.Fatalf("skipped %+v", s)
	}
}

func TestVoucherCap(t *testing.T) {
	// 20% of 3 × 100,000 is 60,000; the cap is 25,000.
	lines := []Line{{CommitmentID: "L1", OfferID: "OFFER-BEDDING-HEMAT20", Qty: 3, Value: 300000,
		Promo: offer(t, "OFFER-BEDDING-HEMAT20", hemat20)}}
	res := Evaluate(lines, 0, inValidity, nil)
	if len(res.Applied) != 1 || res.Applied[0].Amount != 25000 {
		t.Fatalf("applied %+v", res.Applied)
	}
}

func TestVoucherOutsideValidity(t *testing.T) {
	res := Evaluate(sampleOrder(t), 0, time.Date(2027, 1, 2, 0, 0, 0, 0, time.UTC), nil)
	if len(res.Applied) != 0 || len(res.Skipped) != 1 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
}

func TestUsageLimit(t *testing.T) {
	attrs := `{"offerType":"VOUCHER","usageLimitPerUser":1,"mechanics":{"voucher":{"code":"ONCE","discount":{"type":"AMOUNT","value":5000}}}}`
	lines := []Line{{CommitmentID: "L1", OfferID: "O1", Qty: 1, Value: 50000, Promo: offer(t, "O1", attrs)}}
	if res := Evaluate(lines, 0, inValidity, func(string) int { return 1 }); len(res.Applied) != 0 {
		t.Fatalf("used once already, still applied: %+v", res.Applied)
	}
	if res := Evaluate(lines, 0, inValidity, func(string) int { return 0 }); len(res.Applied) != 1 || res.Applied[0].Amount != 5000 {
		t.Fatalf("applied %+v", res.Applied)
	}
}

func TestBasketDiscountSplitsByLargestRemainder(t *testing.T) {
	// 10,000 off a basket of three equal lines: 3,333 each and the extra
	// unit to the lowest commitment ID.
	attrs := `{"offerType":"DISCOUNT","mechanics":{"discount":{"discount":{"type":"AMOUNT","value":10000},"appliesTo":"BASKET","minBasketAmount":1}}}`
	lines := []Line{
		{CommitmentID: "C", OfferID: "O1", Qty: 1, Value: 30000, Promo: offer(t, "O1", attrs)},
		{CommitmentID: "A", OfferID: "OX", Qty: 1, Value: 30000},
		{CommitmentID: "B", OfferID: "OY", Qty: 1, Value: 30000},
	}
	res := Evaluate(lines, 0, inValidity, nil)
	if len(res.Applied) != 1 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
	got := map[string]float64{}
	for _, a := range res.Applied[0].Allocations {
		got[a.CommitmentID] = a.Amount
	}
	if got["A"] != 3334 || got["B"] != 3333 || got["C"] != 3333 {
		t.Fatalf("allocations %v", got)
	}
}

func TestItemDiscountIsNotAppliedTwice(t *testing.T) {
	attrs := `{"offerType":"DISCOUNT","mechanics":{"discount":{"discount":{"type":"PERCENT","value":10},"appliesTo":"ITEM"}}}`
	lines := []Line{{CommitmentID: "L1", OfferID: "O1", Qty: 1, Value: 90000, Promo: offer(t, "O1", attrs)}}
	if res := Evaluate(lines, 0, inValidity, nil); len(res.Applied) != 0 || len(res.Skipped) != 0 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
}

func TestOneVoucherPerStackingGroup(t *testing.T) {
	small := `{"offerType":"VOUCHER","stackingGroup":"SELLER","mechanics":{"voucher":{"code":"A5","discount":{"type":"AMOUNT","value":5000}}}}`
	big := `{"offerType":"VOUCHER","stackingGroup":"SELLER","mechanics":{"voucher":{"code":"B9","discount":{"type":"AMOUNT","value":9000}}}}`
	lines := []Line{
		{CommitmentID: "L1", OfferID: "OA", Qty: 1, Value: 50000, Promo: offer(t, "OA", small)},
		{CommitmentID: "L2", OfferID: "OB", Qty: 1, Value: 50000, Promo: offer(t, "OB", big)},
	}
	res := Evaluate(lines, 0, inValidity, nil)
	if len(res.Applied) != 1 || res.Applied[0].Code != "B9" || len(res.Skipped) != 1 || res.Skipped[0].Code != "A5" {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
}

func TestBuyTwoGetOneFree(t *testing.T) {
	attrs := `{"offerType":"BUY_X_GET_Y","mechanics":{"buyXGetY":{"buyQuantity":2,"getQuantity":1,"rewardScope":"SAME_RESOURCE","rewardDiscount":{"type":"PERCENT","value":100}}}}`
	lines := []Line{{CommitmentID: "L1", OfferID: "O1", Qty: 3, Value: 30000, Promo: offer(t, "O1", attrs)}}
	res := Evaluate(lines, 0, inValidity, nil)
	if len(res.Applied) != 1 || res.Applied[0].Amount != 10000 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
}

func TestFreeDelivery(t *testing.T) {
	attrs := `{"offerType":"FREE_DELIVERY","mechanics":{"freeDelivery":{"minBasketAmount":50000,"maxDiscountAmount":10000}}}`
	lines := []Line{{CommitmentID: "L1", OfferID: "O1", Qty: 1, Value: 60000, Promo: offer(t, "O1", attrs)}}
	res := Evaluate(lines, 15000, inValidity, nil)
	if len(res.Applied) != 1 || res.Applied[0].Amount != 10000 {
		t.Fatalf("applied %+v skipped %+v", res.Applied, res.Skipped)
	}
}

func TestListPriceOfferIsNoPromotion(t *testing.T) {
	if _, ok := ParseOffer("O", "", json.RawMessage(`{"offerType":"LIST_PRICE"}`), nil); ok {
		t.Fatal("LIST_PRICE parsed as a promotion")
	}
	if _, ok := ParseOffer("O", "", json.RawMessage(`{"price":{"value":1}}`), nil); ok {
		t.Fatal("plain offer parsed as a promotion")
	}
}
