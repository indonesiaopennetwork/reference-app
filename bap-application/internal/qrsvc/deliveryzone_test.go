package qrsvc

import "testing"

func TestDemoDeliveryFeeByFulfilment(t *testing.T) {
	base := 3000.0
	if fee := demoDeliveryFee(&base, FulfillSelfPickup, ""); fee != nil {
		t.Errorf("pickup fee = %v, want none", *fee)
	}
	for _, tc := range []struct {
		postal string
		want   float64
	}{
		{"16424", 3000},  // same area as the demo merchant
		{"16411", 8000},  // same city
		{"16912", 18000}, // same province area
		{"12940", 33000}, // same region
		{"80361", 53000}, // elsewhere (Bali)
	} {
		fee := demoDeliveryFee(&base, FulfillDeliveryToNode, tc.postal)
		if fee == nil || *fee != tc.want {
			t.Errorf("delivery to %s = %v, want %v", tc.postal, fee, tc.want)
		}
	}
}

func TestQuotePerformanceChecksTheFulfilment(t *testing.T) {
	nd := node{AllowNodeAsDelivery: true}
	if perf, key, err := quotePerformance(nil, nd); perf != nil || key != "" || err != nil {
		t.Errorf("no fulfilment: %v %q %v", perf, key, err)
	}
	perf, key, err := quotePerformance(&QuoteFulfillment{Mode: FulfillSelfPickup, PickupPointID: "BALI_DPS"}, nd)
	if err != nil || perf.Mode != "SELF_PICKUP" || perf.PostalCode != "80361" || key != "SELF_PICKUP|BALI_DPS" {
		t.Errorf("pickup: %+v %q %v", perf, key, err)
	}
	perf, key, err = quotePerformance(&QuoteFulfillment{Mode: FulfillDeliveryToNode, PostalCode: "16424"}, nd)
	if err != nil || perf.Mode != "DELIVERY" || perf.PostalCode != "16424" || key != "DELIVERY_TO_QR_NODE|16424" {
		t.Errorf("delivery: %+v %q %v", perf, key, err)
	}
	if _, _, err := quotePerformance(&QuoteFulfillment{Mode: FulfillDeliveryToNode, PostalCode: "164"}, nd); err == nil {
		t.Error("a 3-digit postal code was accepted")
	}
	if _, _, err := quotePerformance(&QuoteFulfillment{Mode: FulfillSelfPickup, PickupPointID: "NOWHERE"}, nd); err == nil {
		t.Error("an unknown pickup point was accepted")
	}
	if _, _, err := quotePerformance(&QuoteFulfillment{Mode: FulfillDeliveryToNode, PostalCode: "16424"}, node{}); err == nil {
		t.Error("delivery was accepted on a pickup-only packet")
	}
}
