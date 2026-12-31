package selectsvc

import "testing"

func TestUnitBreakupCarriesTaxLine(t *testing.T) {
	attrs := dbConsiderationAttrs{
		TotalAmount: 49950,
		Breakup: []breakupItem{
			{Title: "Bolu Pisang", Amount: 45000, Type: "BASE_PRICE"},
			{Title: "PPN 12%", Amount: 4950, Type: "TAX", TaxDetail: map[string]any{
				"rate": 0.12, "included": false, "taxableBase": 41250.0, "taxRegime": "PPN", "taxCategory": "BKP",
			}},
		},
	}

	lines := unitBreakup(attrs)
	if len(lines) != 2 || lines[0].Type != "BASE_PRICE" || lines[1].Type != "TAX" {
		t.Fatalf("unitBreakup = %+v, want BASE_PRICE + TAX", lines)
	}

	tax := lines[1].scaled(3)
	if tax.Amount != 14850 {
		t.Errorf("scaled tax amount = %v, want 14850", tax.Amount)
	}
	if got := tax.TaxDetail["taxableBase"]; got != 123750.0 {
		t.Errorf("scaled taxableBase = %v, want 123750", got)
	}
	if got := tax.TaxDetail["rate"]; got != 0.12 {
		t.Errorf("scaled rate = %v, want unchanged 0.12", got)
	}
	if got := lines[1].TaxDetail["taxableBase"]; got != 41250.0 {
		t.Errorf("scaling mutated the unit line's taxableBase: %v", got)
	}
}

func TestUnitBreakupFallsBackToTotalAmount(t *testing.T) {
	// Offers priced before breakups carried tax: only totalAmount is reliable.
	lines := unitBreakup(dbConsiderationAttrs{TotalAmount: 25000})
	if len(lines) != 1 || lines[0].Type != "BASE_PRICE" || lines[0].Amount != 25000 {
		t.Fatalf("unitBreakup = %+v, want single BASE_PRICE of 25000", lines)
	}
}

func feeOffer(attrs string) Commitment {
	return Commitment{Offer: &Offer{Considerations: []OfferConsideration{{ConsiderationAttributes: []byte(attrs)}}}}
}

func TestDeliveryLineIsTheHighestFeeOnce(t *testing.T) {
	cms := []Commitment{
		feeOffer(`{"totalAmount":25000,"deliveryFee":{"amount":8000}}`),
		feeOffer(`{"totalAmount":40000,"deliveryFee":{"amount":12000}}`),
		feeOffer(`{"totalAmount":10000}`),
	}
	line, ok := deliveryLine(cms, nil, "", "")
	if !ok || line.Type != "DELIVERY_CHARGE" || line.Amount != 12000 {
		t.Fatalf("deliveryLine = %+v, %v; want one DELIVERY_CHARGE of 12000", line, ok)
	}
}

func TestDeliveryLineNoneWithoutFeeOrForPickup(t *testing.T) {
	if _, ok := deliveryLine([]Commitment{feeOffer(`{"totalAmount":10000}`)}, nil, "", ""); ok {
		t.Error("an order with no deliveryFee got a delivery line")
	}
	pickup := []Performance{{PerformanceAttributes: []byte(`{"performanceMode":"SELF_PICKUP"}`)}}
	if _, ok := deliveryLine([]Commitment{feeOffer(`{"deliveryFee":{"amount":5000}}`)}, pickup, "", ""); ok {
		t.Error("a SELF_PICKUP order got a delivery line")
	}
	free, ok := deliveryLine([]Commitment{feeOffer(`{"deliveryFee":{"amount":0}}`)}, nil, "", "")
	if !ok || free.Amount != 0 {
		t.Errorf("free delivery = %+v, %v; want a 0 line", free, ok)
	}
}

func TestDeliveryLineAddsThePostalZoneSurcharge(t *testing.T) {
	cms := []Commitment{feeOffer(`{"deliveryFee":{"amount":3000}}`)}
	for _, tc := range []struct {
		origin, dest string
		want         float64
	}{
		{"16424", "16424", 3000},  // same area
		{"16424", "16411", 8000},  // same city
		{"16424", "16912", 18000}, // same province area
		{"16424", "12940", 33000}, // same region
		{"16424", "80361", 53000}, // elsewhere
		{"16424", "00000", 3000},  // placeholder: base fee only
		{"", "80361", 3000},       // merchant location unknown
	} {
		line, ok := deliveryLine(cms, nil, tc.origin, tc.dest)
		if !ok || line.Amount != tc.want {
			t.Errorf("%s → %s: fee = %v, %v; want %v", tc.origin, tc.dest, line.Amount, ok, tc.want)
		}
	}
	pickup := []Performance{{PerformanceAttributes: []byte(`{"performanceMode":"SELF_PICKUP"}`)}}
	if _, ok := deliveryLine(cms, pickup, "16424", "80361"); ok {
		t.Error("a SELF_PICKUP order got a delivery line")
	}
}

func TestDeliveryPostalCodeReadsOnlyTheEndStop(t *testing.T) {
	perf := []Performance{{PerformanceAttributes: []byte(`{
		"deliveryDetails":{"address":{"postalCode":"16424"}},
		"stops":[{"type":"END","location":{"address":{"postalCode":"80361"}}}]}`)}}
	if got := deliveryPostalCode(perf); got != "80361" {
		t.Errorf("deliveryPostalCode = %q, want the END stop's 80361", got)
	}
	placeholder := []Performance{{PerformanceAttributes: []byte(`{"stops":[{"type":"END","location":{"address":{"postalCode":"00000"}}}]}`)}}
	if got := deliveryPostalCode(placeholder); got != "" {
		t.Errorf("deliveryPostalCode = %q for the 00000 placeholder, want none", got)
	}
	onlyDetails := []Performance{{PerformanceAttributes: []byte(`{"deliveryDetails":{"address":{"postalCode":"16424"}}}`)}}
	if got := deliveryPostalCode(onlyDetails); got != "" {
		t.Errorf("deliveryPostalCode = %q from deliveryDetails, want it ignored", got)
	}
}
