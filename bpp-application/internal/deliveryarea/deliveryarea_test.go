package deliveryarea

import (
	"encoding/json"
	"testing"
)

func TestDeliverableByCoverage(t *testing.T) {
	// 16424 (Depok) shares 5/3/2/1/0 leading digits with these.
	for _, tc := range []struct {
		dest string
		c    Coverage
		want bool
	}{
		{"16424", CoverageArea, true},
		{"16425", CoverageArea, false},
		{"16499", CoverageCity, true},
		{"16511", CoverageCity, false},
		{"16511", CoverageProvince, true},
		{"17111", CoverageProvince, false},
		{"17111", CoverageRegion, true},
		{"80361", CoverageRegion, false},
		{"80361", CoverageNational, true},
		{"00000", CoverageArea, true}, // placeholder: nothing to judge by
		{"", CoverageArea, true},
	} {
		if got := Deliverable("16424", tc.dest, tc.c); got != tc.want {
			t.Errorf("Deliverable(16424 → %q, %s) = %v, want %v", tc.dest, tc.c, got, tc.want)
		}
	}
	if !Deliverable("", "80361", CoverageArea) {
		t.Error("an unknown origin must count as deliverable")
	}
}

func TestParseCoverage(t *testing.T) {
	if c, ok := ParseCoverage(" city "); !ok || c != CoverageCity {
		t.Errorf("ParseCoverage(city) = %q, %v", c, ok)
	}
	if _, ok := ParseCoverage("COUNTRY"); ok {
		t.Error("ParseCoverage accepted an unknown value")
	}
}

func TestFindDestinationPath(t *testing.T) {
	raw := func(s string) []json.RawMessage { return []json.RawMessage{json.RawMessage(s)} }
	for _, tc := range []struct {
		name, attrs, wantPC, wantPath string
	}{
		{
			"END stop after the seller's START",
			`{"stops":[{"type":"START","location":{"address":{"postalCode":"40111"}}},
			           {"type":"END","location":{"address":{"postalCode":"80361"}}}],
			  "deliveryDetails":{"address":{"postalCode":"16424"}}}`,
			"80361", "$.message.contract.performance[0].performanceAttributes.stops[1].location.address.postalCode",
		},
		{
			"END stop only",
			`{"stops":[{"type":"END","location":{"address":{"postalCode":"80361"}}}]}`,
			"80361", "$.message.contract.performance[0].performanceAttributes.stops[0].location.address.postalCode",
		},
		{
			"deliveryDetails only",
			`{"deliveryDetails":{"address":{"postalCode":"16424"}}}`,
			"16424", "$.message.contract.performance[0].performanceAttributes.deliveryDetails.address.postalCode",
		},
	} {
		d, ok := FindDestination(raw(tc.attrs))
		if !ok || d.PostalCode != tc.wantPC || d.Path != tc.wantPath {
			t.Errorf("%s: got %+v, %v; want %s at %s", tc.name, d, ok, tc.wantPC, tc.wantPath)
		}
	}
	if d, ok := FindDestination(raw(`{"performanceMode":"SELF_PICKUP","stops":[{"type":"END","location":{"address":{"postalCode":"80361"}}}]}`)); ok || !d.Pickup {
		t.Errorf("a pickup has no destination: got %+v, %v", d, ok)
	}
	if _, ok := FindDestination(raw(`{"stops":[{"type":"END","location":{"address":{"postalCode":"00000"}}}]}`)); ok {
		t.Error("the 00000 placeholder is not a destination")
	}
}
