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
	addr := attrs["deliveryDetails"].(map[string]interface{})["address"].(map[string]interface{})
	if addr["addressCountry"] != "ID" || addr["postalCode"] != "12190" {
		t.Errorf("deliveryDetails.address = %v", addr)
	}
	for _, k := range []string{"provinsiCode", "kecamatan"} {
		if _, ok := addr[k]; ok {
			t.Errorf("Beckn address is closed but carries %s", k)
		}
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
	geo := loc["geo"].(map[string]interface{})
	if coords := geo["coordinates"].([]float64); coords[0] != 106.8027 || coords[1] != -6.2183 {
		t.Errorf("geo coordinates = %v, want [lon, lat]", coords)
	}
	ion := loc["ionAddressAttributes"].(map[string]interface{})
	if ion["provinsiCode"] != "BPS-31" || ion["addressType"] != "HOME" || ion["@type"] != ionAddressType || ion["gpsAccuracyMeters"] != 10.0 {
		t.Errorf("ionAddressAttributes = %v", ion)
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
