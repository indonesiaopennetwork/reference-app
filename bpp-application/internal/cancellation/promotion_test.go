package cancellation

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/ion/winroom/bpp/internal/promotion"
)

// The ticket's sample order: 2 mugs at 89,000 and ION's bedding set at
// 100,000 bought with coupon HEMAT20 (20%, cap 25,000, minimum basket
// minBasket), no tax and no delivery charge, as in ION's on_select_coupon.
func couponOrder(t *testing.T, minBasket int) map[string]any {
	t.Helper()
	raw := `{
  "id": "c-promo", "status": {"code": "ACTIVE"},
  "participants": [{"id": "buyer-1", "participantAttributes": {"role": "buyer"}}],
  "commitments": [
    {"id": "LINE-MUG-001", "status": {"descriptor": {"code": "ACTIVE"}},
     "resources": [{"id": "RESOURCE-MUG", "quantity": {"unitCode": "EA", "unitQuantity": 2}}],
     "offer": {"id": "OFFER-MUG", "descriptor": {"name": "Ceramic Mug"},
       "offerAttributes": {"@type": "ion:IONTradeOffer", "price": {"currency": "IDR", "value": 89000}},
       "considerations": [{"id": "OFFER-MUG-price", "considerationAttributes": {"currency": "IDR", "totalAmount": 89000,
         "breakup": [{"type": "BASE_PRICE", "title": "Ceramic Mug", "amount": 89000}]}}]},
     "commitmentAttributes": {"quantity": {"unitCode": "EA", "unitQuantity": 2}}},
    {"id": "LINE-BEDDING-001", "status": {"descriptor": {"code": "ACTIVE"}},
     "resources": [{"id": "RESOURCE-BEDDING-SET", "quantity": {"unitCode": "EA", "unitQuantity": 1}}],
     "offer": {"id": "OFFER-BEDDING-HEMAT20", "descriptor": {"name": "HEMAT20 coupon offer"},
       "offerAttributes": {"@type": "ion:IONTradeOffer", "offerType": "VOUCHER",
         "price": {"currency": "IDR", "value": 100000, "components": [{"type": "UNIT", "currency": "IDR", "value": 100000}]},
         "mechanics": {"voucher": {"code": "HEMAT20", "discount": {"type": "PERCENT", "value": 20, "cap": 25000}, "minBasketAmount": MIN}},
         "validity": {"schema:startDate": "2026-12-10T00:00:00+07:00", "schema:endDate": "2026-12-31T23:59:59+07:00"}},
       "considerations": [{"id": "OFFER-BEDDING-price", "considerationAttributes": {"currency": "IDR", "totalAmount": 100000,
         "breakup": [{"type": "BASE_PRICE", "title": "Cotton Bedding Set", "amount": 100000}]}}]},
     "commitmentAttributes": {"quantity": {"unitCode": "EA", "unitQuantity": 1}}}
  ],
  "performance": [{"id": "f1", "commitmentIds": ["LINE-MUG-001", "LINE-BEDDING-001"]}],
  "consideration": [{"id": "consideration-promo", "status": {"code": "QUOTED"},
    "considerationAttributes": {"@type": "ion:IONTradeConsideration", "currency": "IDR", "totalAmount": 278000,
      "breakup": [{"type": "BASE_PRICE", "title": "Ceramic Mug", "amount": 178000},
                  {"type": "BASE_PRICE", "title": "HEMAT20 coupon offer", "amount": 100000}]}}]
}`
	raw = strings.Replace(raw, "MIN", itoa(minBasket), 1)
	var c map[string]any
	if err := json.Unmarshal([]byte(raw), &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

// quoteAndConfirm does what select/init (Quote) and confirm (Quoted +
// SetAllocations) do to the order, then records the payment of the total.
func quoteAndConfirm(t *testing.T, c map[string]any) map[string]any {
	t.Helper()
	price := asMap(asMap(slice(c["consideration"])[0])["considerationAttributes"])
	cms := activeCommitments(slice(c["commitments"]))
	at := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	promotion.Quote(price, cms, at, nil)
	promotion.Quote(price, cms, at, nil) // a second quote (init) does not discount twice
	promotion.SetAllocations(cms, promotion.Quoted(price, cms))
	c["settlements"] = []any{map[string]any{"id": "settlement-promo", "considerationId": "consideration-promo", "status": "COMPLETE",
		"settlementAttributes": map[string]any{"method": "ONLINE", "settledAmount": num(price["totalAmount"]), "currency": "IDR"}}}
	return c
}

func TestCouponOrderQuotesAndConfirmsAt258000(t *testing.T) {
	c := quoteAndConfirm(t, couponOrder(t, 75000))
	price := asMap(asMap(slice(c["consideration"])[0])["considerationAttributes"])
	if num(price["totalAmount"]) != 258000 {
		t.Fatalf("total %v, want 258000", price["totalAmount"])
	}
	breakup := slice(price["breakup"])
	last := asMap(breakup[len(breakup)-1])
	if len(breakup) != 3 || str(last["type"]) != "DISCOUNT" || str(last["title"]) != "Coupon HEMAT20" || num(last["amount"]) != -20000 {
		t.Fatalf("breakup %v", breakup)
	}
	v := slice(price["appliedVouchers"])
	if len(v) != 1 || str(asMap(v[0])["code"]) != "HEMAT20" || num(asMap(v[0])["discountAmount"]) != 20000 || str(asMap(v[0])["type"]) != "SELLER_VOUCHER" {
		t.Fatalf("appliedVouchers %v", v)
	}
	bedding := byID(t, c["commitments"], "LINE-BEDDING-001")
	allocs := slice(asMap(bedding["commitmentAttributes"])["promotionAllocations"])
	if len(allocs) != 1 || str(asMap(allocs[0])["offerId"]) != "OFFER-BEDDING-HEMAT20" || num(asMap(allocs[0])["amount"]) != 20000 {
		t.Fatalf("bedding promotionAllocations %v", allocs)
	}
	if _, has := asMap(byID(t, c["commitments"], "LINE-MUG-001")["commitmentAttributes"])["promotionAllocations"]; has {
		t.Fatal("the mug line has an allocation; the voucher covers only the bedding line")
	}
}

func TestCancelCouponLineRefunds80000(t *testing.T) {
	c := quoteAndConfirm(t, couponOrder(t, 75000))
	res, err := Apply(c, []Item{{CommitmentID: "LINE-BEDDING-001", Quantity: 1}}, reason, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if res.Refund != 80000 {
		t.Fatalf("refund %v, want 80000 (100,000 less the 20,000 allocated)", res.Refund)
	}
	active := asMap(byID(t, res.Contract["consideration"], "consideration-promo-a1")["considerationAttributes"])
	if num(active["totalAmount"]) != 178000 || active["appliedVouchers"] != nil {
		t.Fatalf("remaining price %v", active)
	}
}

func TestCancelOneMugKeepsCoupon(t *testing.T) {
	c := quoteAndConfirm(t, couponOrder(t, 75000))
	res, err := Apply(c, []Item{{CommitmentID: "LINE-MUG-001", Quantity: 1}}, reason, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	active := asMap(byID(t, res.Contract["consideration"], "consideration-promo-a1")["considerationAttributes"])
	if res.Refund != 89000 || num(active["totalAmount"]) != 169000 {
		t.Fatalf("refund %v total %v, want 89000 / 169000", res.Refund, active["totalAmount"])
	}
}

// A buyer's reduction that takes the basket below the coupon's minimum
// loses the coupon; the seller's short supply does not.
func TestReductionBelowMinimumBasket(t *testing.T) {
	order := func() map[string]any {
		c := couponOrder(t, 150000)
		// one mug only: 89,000 + 100,000 = 189,000, less 20,000 = 169,000
		setCommitmentQty(byID(t, c["commitments"], "LINE-MUG-001"), 1)
		price := asMap(asMap(slice(c["consideration"])[0])["considerationAttributes"])
		price["totalAmount"] = 189000.0
		asMap(slice(price["breakup"])[0])["amount"] = 89000.0
		return quoteAndConfirm(t, c)
	}
	buyer, err := Apply(order(), []Item{{CommitmentID: "LINE-MUG-001", Quantity: 1}}, reason, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if buyer.Refund != 69000 {
		t.Errorf("buyer cancel: refund %v, want 69000 (169,000 paid, 100,000 without the coupon)", buyer.Refund)
	}
	if a := promotion.Allocated(byID(t, buyer.Contract["commitments"], "LINE-BEDDING-001")); a != 0 {
		t.Errorf("buyer cancel: bedding still has %v allocated", a)
	}

	short := reason
	short.BySeller = true
	seller, err := Apply(order(), []Item{{CommitmentID: "LINE-MUG-001", Quantity: 1}}, short, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if seller.Refund != 89000 {
		t.Errorf("seller short supply: refund %v, want 89000 (the coupon stays)", seller.Refund)
	}
}
