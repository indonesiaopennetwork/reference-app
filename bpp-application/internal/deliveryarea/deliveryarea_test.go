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
	if d, ok := FindDestination(raw(`{"deliveryDetails":{"address":{"postalCode":"16424"}}}`)); ok {
		t.Errorf("deliveryDetails is no longer read: got %+v", d)
	}
}

// fullStop is a complete END stop: address, postal code, province and geo.
const fullStop = `{"type":"END","location":{
	"geo":{"type":"Point","coordinates":[107.6107,-6.8915]},
	"address":{"streetAddress":"Jl. Ir. H. Juanda No. 88","postalCode":"40135","addressCountry":"ID"},
	"ionAddressAttributes":{"@type":"ion:IONAddress","provinsiCode":"32"}}}`

func TestCheckDestination(t *testing.T) {
	const base = "$.message.contract.performance[0].performanceAttributes"
	const loc = base + ".stops[0].location"
	for _, tc := range []struct {
		name, attrs, code, path string
	}{
		{"complete END stop, no deliveryDetails", `{"performanceMode":"DELIVERY","stops":[` + fullStop + `]}`, "", ""},
		{"deliveryDetails alongside is ignored",
			`{"performanceMode":"DELIVERY","stops":[` + fullStop + `],"deliveryDetails":{"address":{"postalCode":"99999"}}}`, "", ""},
		{"END stop after a START stop",
			`{"performanceMode":"DELIVERY","stops":[{"type":"START"},` + fullStop + `]}`, "", ""},
		{"pickup needs no address", `{"performanceMode":"SELF_PICKUP"}`, "", ""},
		{"no performanceMode", `{"stops":[` + fullStop + `]}`, "SCH_REQUIRED_FIELD_MISSING", base + ".performanceMode"},
		{"deliveryDetails only",
			`{"performanceMode":"DELIVERY","deliveryDetails":{"address":{"postalCode":"40135"}}}`,
			"SCH_REQUIRED_FIELD_MISSING", base + ".stops"},
		{"neither", `{"performanceMode":"DELIVERY"}`, "SCH_REQUIRED_FIELD_MISSING", base + ".stops"},
		{"END stop without location", `{"performanceMode":"DELIVERY","stops":[{"type":"END"}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc},
		{"no address",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"geo":{"type":"Point","coordinates":[1,1]}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".address"},
		{"no postalCode",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"address":{"streetAddress":"x"}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".address.postalCode"},
		{"placeholder postalCode",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"address":{"postalCode":"00000"}}}]}`,
			"SCH_INVALID_FORMAT", loc + ".address.postalCode"},
		{"no provinsiCode",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"address":{"postalCode":"40135"},"geo":{"type":"Point","coordinates":[107.6,-6.9]}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".ionAddressAttributes.provinsiCode"},
		{"no geo (the ticket's example)",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"address":{"postalCode":"40135"},"ionAddressAttributes":{"provinsiCode":"32"}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".geo"},
		{"geo without coordinates",
			`{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{"address":{"postalCode":"40135"},"ionAddressAttributes":{"provinsiCode":"32"},"geo":{"type":"Point"}}}]}`,
			"SCH_INVALID_FORMAT", loc + ".geo.coordinates"},
	} {
		p := CheckDestination([]json.RawMessage{json.RawMessage(tc.attrs)})
		switch {
		case tc.code == "" && p != nil:
			t.Errorf("%s: refused: %+v", tc.name, p)
		case tc.code != "" && p == nil:
			t.Errorf("%s: accepted, want %s at %s", tc.name, tc.code, tc.path)
		case tc.code != "" && (p.Code != tc.code || p.Path != tc.path || p.Message == ""):
			t.Errorf("%s: got %+v, want %s at %s", tc.name, p, tc.code, tc.path)
		}
	}

	// The second performance's fault names index 1.
	two := []json.RawMessage{
		json.RawMessage(`{"performanceMode":"DELIVERY","stops":[` + fullStop + `]}`),
		json.RawMessage(`{"supportedPerformanceModes":["DELIVERY"]}`),
	}
	if p := CheckDestination(two); p == nil || p.Path != "$.message.contract.performance[1].performanceAttributes.performanceMode" {
		t.Errorf("second performance: got %+v", p)
	}
}
