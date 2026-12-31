package clientsvc

import (
	"encoding/json"
	"errors"
	"testing"
)

func f64(v float64) *float64 { return &v }

func TestPatchPerformanceDeliveryAddsIONStop(t *testing.T) {
	b := billingInfo{
		Name: " Reza ", Phone: "+6281234567890",
		StreetAddress: "Jl. Sudirman No. 52", AddressLocality: "Jakarta Selatan",
		AddressRegion: "DKI Jakarta", PostalCode: "12190",
		ProvinsiCode: "31", KabupatenCode: "3174", Kecamatan: "Kebayoran Baru",
		Kelurahan: "Senayan", RT: "02", RW: "03", AddressType: "home",
		ReceiverInstructions: "Call first",
		Latitude:             f64(-6.2183), Longitude: f64(106.8027), GPSAccuracyMeters: f64(10),
	}
	b.normalize()
	if err := b.validate(); err != nil {
		t.Fatalf("validate: %v", err)
	}

	var contract map[string]interface{}
	_ = json.Unmarshal([]byte(`{"performance":[{"id":"f1","performanceAttributes":{
		"deliveryDetails":{"address":{"streetAddress":"TBD"}},
		"stops":[{"id":"s0","type":"START"},{"id":"old","type":"END"}]}}]}`), &contract)
	patchPerformanceDelivery(contract, b)

	attrs := contract["performance"].([]interface{})[0].(map[string]interface{})["performanceAttributes"].(map[string]interface{})
	if _, ok := attrs["deliveryDetails"]; ok {
		t.Errorf("deliveryDetails still sent: %v", attrs["deliveryDetails"])
	}
	if attrs["performanceMode"] != "DELIVERY" {
		t.Errorf("performanceMode = %v, want DELIVERY", attrs["performanceMode"])
	}

	stops := attrs["stops"].([]interface{})
	if len(stops) != 2 || stops[0].(map[string]interface{})["id"] != "s0" {
		t.Fatalf("stops = %v, want START kept and old END replaced", stops)
	}
	end := stops[1].(map[string]interface{})
	if end["type"] != "END" || end["instructions"] != "Call first" {
		t.Errorf("END stop = %v", end)
	}
	if c := end["contact"].(map[string]interface{}); c["name"] != "Reza" {
		t.Errorf("contact = %v", c)
	}
	loc := end["location"].(map[string]interface{})
	addr := loc["address"].(map[string]interface{})
	if addr["addressCountry"] != "ID" || addr["postalCode"] != "12190" {
		t.Errorf("END stop address = %v", addr)
	}
	for _, k := range []string{"provinsiCode", "kecamatan"} {
		if _, ok := addr[k]; ok {
			t.Errorf("Beckn address is closed but carries %s", k)
		}
	}
	geo := loc["geo"].(map[string]interface{})
	if coords := geo["coordinates"].([]float64); coords[0] != 106.8027 || coords[1] != -6.2183 {
		t.Errorf("geo coordinates = %v, want [lon, lat]", coords)
	}
	ion := loc["ionAddressAttributes"].(map[string]interface{})
	if ion["provinsiCode"] != "31" || ion["addressType"] != "HOME" || ion["@type"] != ionAddressType || ion["gpsAccuracyMeters"] != 10.0 {
		t.Errorf("ionAddressAttributes = %v", ion)
	}
	// Release 2 IONAddress (0.7.0) names, and none of release 1's.
	if ion["administrativeCodeSystem"] != "BPS" || ion["kabupatenKotaCode"] != "3174" || ion["desaKelurahan"] != "Senayan" {
		t.Errorf("release 2 fields missing: %v", ion)
	}
	for _, old := range []string{"kabupatenCode", "kelurahan"} {
		if _, ok := ion[old]; ok {
			t.Errorf("release 1 field %s still sent: %v", old, ion)
		}
	}
}

// The province is accepted as release 1's "BPS-31" or the bare "31", and
// sent as "31" (IONAddress.provinsiCode pattern ^[0-9]{2}$).
func TestProvinsiCodeAcceptsBothForms(t *testing.T) {
	for _, in := range []string{"31", "BPS-31", "bps-31", " 31 "} {
		b := billingInfo{ProvinsiCode: in, KabupatenCode: "3174"}
		b.normalize()
		if err := b.validate(); err != nil || b.ProvinsiCode != "31" {
			t.Errorf("provinsiCode %q: got %q, err %v; want 31, nil", in, b.ProvinsiCode, err)
		}
	}
}

func TestPatchPerformanceDeliveryWithoutIONDetails(t *testing.T) {
	b := billingInfo{Name: "A", Phone: "1", StreetAddress: "Jl. X"}
	b.normalize()
	contract := map[string]interface{}{"performance": []interface{}{map[string]interface{}{"id": "f1"}}}
	patchPerformanceDelivery(contract, b)
	attrs := contract["performance"].([]interface{})[0].(map[string]interface{})["performanceAttributes"].(map[string]interface{})
	loc := attrs["stops"].([]interface{})[0].(map[string]interface{})["location"].(map[string]interface{})
	if _, ok := loc["ionAddressAttributes"]; ok {
		t.Error("ionAddressAttributes sent with no Indonesian details")
	}
	if _, ok := loc["geo"]; ok {
		t.Error("geo sent with no coordinates")
	}
}

func TestBillingValidate(t *testing.T) {
	bad := []billingInfo{
		{PostalCode: "000000"},
		{ProvinsiCode: "BPS-99"},
		{ProvinsiCode: "BPS-31", KabupatenCode: "3273"},
		{KabupatenCode: "31"},
		{RT: "abc"},
		{AddressType: "CASTLE"},
		{Latitude: f64(-6)},
		{Latitude: f64(-100), Longitude: f64(106)},
	}
	for i, b := range bad {
		b.normalize()
		if err := b.validate(); !errors.Is(err, ErrInvalidBilling) {
			t.Errorf("case %d (%+v): err = %v, want ErrInvalidBilling", i, b, err)
		}
	}
	ok := billingInfo{AddressCountry: "IN", PostalCode: "560001"}
	ok.normalize()
	if err := ok.validate(); err != nil {
		t.Errorf("a non-Indonesian 6-digit postal code should pass: %v", err)
	}
}

func TestInitPerformanceMode(t *testing.T) {
	for _, tc := range []struct {
		attrs string
		want  string
	}{
		{`{}`, "DELIVERY"},
		{`{"supportedPerformanceModes":["DELIVERY"]}`, "DELIVERY"},
		{`{"supportedPerformanceModes":["SELF_PICKUP"]}`, "SELF_PICKUP"},
		{`{"supportedPerformanceModes":["DELIVERY","SELF_PICKUP"]}`, "DELIVERY"},
		{`{"performanceMode":"SELF_PICKUP","supportedPerformanceModes":["DELIVERY","SELF_PICKUP"]}`, "SELF_PICKUP"},
	} {
		var attrs map[string]interface{}
		_ = json.Unmarshal([]byte(tc.attrs), &attrs)
		if got := initPerformanceMode(attrs); got != tc.want {
			t.Errorf("%s: mode = %s, want %s", tc.attrs, got, tc.want)
		}
	}
}

func TestPatchPerformanceDeliveryPickupHasNoAddress(t *testing.T) {
	b := billingInfo{Name: "A", Phone: "1", StreetAddress: "Jl. X", PostalCode: "40135"}
	b.normalize()
	var contract map[string]interface{}
	_ = json.Unmarshal([]byte(`{"performance":[{"id":"f1","performanceAttributes":{
		"performanceMode":"SELF_PICKUP","deliveryDetails":{"address":{"postalCode":"00000"}}}}]}`), &contract)
	if contractDelivers(contract) {
		t.Error("a pickup contract counted as a delivery")
	}
	patchPerformanceDelivery(contract, b)
	attrs := contract["performance"].([]interface{})[0].(map[string]interface{})["performanceAttributes"].(map[string]interface{})
	if attrs["performanceMode"] != "SELF_PICKUP" {
		t.Errorf("performanceMode = %v", attrs["performanceMode"])
	}
	for _, k := range []string{"stops", "deliveryDetails"} {
		if _, ok := attrs[k]; ok {
			t.Errorf("a pickup carries %s: %v", k, attrs[k])
		}
	}
}

func TestValidateDeliveryRequiresPostalCodeProvinceAndPin(t *testing.T) {
	full := billingInfo{PostalCode: "40135", ProvinsiCode: "32", Latitude: f64(-6.89), Longitude: f64(107.61)}
	if err := full.validateDelivery(); err != nil {
		t.Fatalf("complete delivery refused: %v", err)
	}
	for name, b := range map[string]billingInfo{
		"no postal code": {ProvinsiCode: "32", Latitude: f64(-6.89), Longitude: f64(107.61)},
		"no province":    {PostalCode: "40135", Latitude: f64(-6.89), Longitude: f64(107.61)},
		"no pin":         {PostalCode: "40135", ProvinsiCode: "32"},
	} {
		if err := b.validateDelivery(); !errors.Is(err, ErrInvalidBilling) {
			t.Errorf("%s: err = %v, want ErrInvalidBilling", name, err)
		}
	}
}

func TestDropDeliveryDetails(t *testing.T) {
	var contract map[string]interface{}
	_ = json.Unmarshal([]byte(`{"performance":[{"performanceAttributes":{"performanceMode":"DELIVERY",
		"deliveryDetails":{"address":{"postalCode":"40135"}},"stops":[{"type":"END"}]}}]}`), &contract)
	dropDeliveryDetails(contract)
	attrs := contract["performance"].([]interface{})[0].(map[string]interface{})["performanceAttributes"].(map[string]interface{})
	if _, ok := attrs["deliveryDetails"]; ok {
		t.Error("deliveryDetails kept")
	}
	if _, ok := attrs["stops"]; !ok {
		t.Error("stops removed")
	}
}

func TestApplySelectPerformanceUsesTheEndStop(t *testing.T) {
	contract := map[string]interface{}{"performance": []map[string]interface{}{
		{"performanceAttributes": map[string]interface{}{"supportedPerformanceModes": []string{"DELIVERY"}}},
	}}
	applySelectPerformance(contract, &SelectPerformance{Mode: "DELIVERY", StreetAddress: "Jl. X", PostalCode: "40135"})
	attrs := contract["performance"].([]map[string]interface{})[0]["performanceAttributes"].(map[string]interface{})
	if _, ok := attrs["deliveryDetails"]; ok {
		t.Error("select carries deliveryDetails")
	}
	end := attrs["stops"].([]interface{})[0].(map[string]interface{})
	addr := end["location"].(map[string]interface{})["address"].(map[string]interface{})
	if end["type"] != "END" || addr["postalCode"] != "40135" || addr["streetAddress"] != "Jl. X" {
		t.Errorf("END stop = %v", end)
	}

	pickup := map[string]interface{}{"performance": []map[string]interface{}{
		{"performanceAttributes": map[string]interface{}{}},
	}}
	applySelectPerformance(pickup, &SelectPerformance{Mode: "SELF_PICKUP", PostalCode: "40135"})
	pa := pickup["performance"].([]map[string]interface{})[0]["performanceAttributes"].(map[string]interface{})
	if _, ok := pa["stops"]; ok || pa["performanceMode"] != "SELF_PICKUP" {
		t.Errorf("pickup select = %v", pa)
	}
}
