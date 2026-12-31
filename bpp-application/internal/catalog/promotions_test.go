package catalog

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// ION's coupon example (examples/release2/flows/trade/patterns/storefront/v1)
// passes every publish check: prices (ION-R2-TRD-0004), variants and
// promotions (schema + ION-R2-TRD-0008).
func TestCouponExamplePassesPublishChecks(t *testing.T) {
	raw, err := os.ReadFile("testdata/catalog_publish_coupon.json")
	if err != nil {
		t.Fatal(err)
	}
	var req struct {
		Message struct {
			Catalogs []Catalog `json:"catalogs"`
		} `json:"message"`
	}
	if err := json.Unmarshal(raw, &req); err != nil {
		t.Fatal(err)
	}
	cats := req.Message.Catalogs
	FillConsiderations(cats)
	if err := CheckPrices(cats...); err != nil {
		t.Fatalf("prices: %v", err)
	}
	if err := CheckVariants(cats...); err != nil {
		t.Fatalf("variants: %v", err)
	}
	if err := CheckPromotions(cats...); err != nil {
		t.Fatalf("promotions: %v", err)
	}
}

func promoOffer(id string, resourceIDs []string, attrs string) Catalog {
	return Catalog{ID: "C1", Offers: []Offer{{ID: id, ResourceIDs: resourceIDs, OfferAttributes: json.RawMessage(attrs)}}}
}

func TestCheckPromotionsRefuses(t *testing.T) {
	cases := map[string]struct {
		attrs, want string
		ids         []string
	}{
		"mechanics without offerType": {
			attrs: `{"@type":"ion:IONTradeOffer","mechanics":{"voucher":{"code":"X","discount":{"type":"AMOUNT","value":1}}}}`,
			want:  "mechanics needs offerType"},
		"two groups": {
			attrs: `{"offerType":"VOUCHER","mechanics":{"voucher":{"code":"X","discount":{"type":"AMOUNT","value":1}},"discount":{"discount":{"type":"AMOUNT","value":1},"appliesTo":"ITEM"}}}`,
			want:  "exactly one group"},
		"wrong group": {
			attrs: `{"offerType":"VOUCHER","mechanics":{"discount":{"discount":{"type":"AMOUNT","value":1},"appliesTo":"ITEM"}}}`,
			want:  "needs mechanics.voucher"},
		"offerType without mechanics": {
			attrs: `{"offerType":"VOUCHER"}`,
			want:  "needs offerAttributes.mechanics.voucher"},
		"percent over 100": {
			attrs: `{"offerType":"DISCOUNT","mechanics":{"discount":{"discount":{"type":"PERCENT","value":120},"appliesTo":"ITEM"}}}`,
			want:  "cannot be above 100"},
		"amount with cap": {
			attrs: `{"offerType":"VOUCHER","mechanics":{"voucher":{"code":"X","discount":{"type":"AMOUNT","value":5000,"cap":1000}}}}`,
			want:  "cap is only allowed with type PERCENT"},
		"basket without minimum": {
			attrs: `{"offerType":"DISCOUNT","mechanics":{"discount":{"discount":{"type":"AMOUNT","value":5000},"appliesTo":"BASKET"}}}`,
			want:  "minBasketAmount is required"},
		"legacy field beside mechanics": {
			attrs: `{"offerType":"VOUCHER","voucherCode":"OLD","mechanics":{"voucher":{"code":"X","discount":{"type":"AMOUNT","value":1}}}}`,
			want:  "[ION-R2-TRD-0008] legacy field offerAttributes.voucherCode"},
		"bundle ids differ": {
			attrs: `{"offerType":"BUNDLE","mechanics":{"bundle":{"components":[{"resourceId":"R1","quantity":1},{"resourceId":"R2","quantity":1}]}}}`,
			ids:   []string{"R1", "R3"},
			want:  "[ION-R2-TRD-0008] BUNDLE resourceIds"},
		"bundle component twice": {
			attrs: `{"offerType":"BUNDLE","mechanics":{"bundle":{"components":[{"resourceId":"R1","quantity":1},{"resourceId":"R1","quantity":2}]}}}`,
			ids:   []string{"R1"},
			want:  "listed more than once"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			err := CheckPromotions(promoOffer("O1", tc.ids, tc.attrs))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want it to mention %q", err, tc.want)
			}
		})
	}
}

func TestCheckPromotionsAccepts(t *testing.T) {
	for _, attrs := range []string{
		`{"price":{"value":1000}}`,
		`{"offerType":"LIST_PRICE"}`,
		`{"offerType":"DISCOUNT","mechanics":{"discount":{"discount":{"type":"PERCENT","value":10,"cap":5000},"appliesTo":"BASKET","minBasketAmount":50000}}}`,
		`{"offerType":"BUY_X_GET_Y","mechanics":{"buyXGetY":{"buyQuantity":2,"getQuantity":1,"rewardScope":"SAME_RESOURCE","rewardDiscount":{"type":"PERCENT","value":100}}}}`,
		`{"offerType":"FREE_DELIVERY","mechanics":{"freeDelivery":{"minBasketAmount":100000}}}`,
	} {
		if err := CheckPromotions(promoOffer("O1", nil, attrs)); err != nil {
			t.Errorf("%s: %v", attrs, err)
		}
	}
	bundle := `{"offerType":"BUNDLE","mechanics":{"bundle":{"components":[{"resourceId":"R1","quantity":1},{"resourceId":"R2","quantity":2}]}}}`
	if err := CheckPromotions(promoOffer("O1", []string{"R2", "R1"}, bundle)); err != nil {
		t.Errorf("bundle: %v", err)
	}
}
