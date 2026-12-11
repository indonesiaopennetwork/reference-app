package dashboardsvc

import "testing"

func TestDeliveryAddressFromContractPrefersENDStop(t *testing.T) {
	c := []byte(`{"performance":[
		{"performanceAttributes":{"type":"RETURN","stops":[{"type":"END","location":{"address":{"streetAddress":"seller"}}}]}},
		{"performanceAttributes":{
			"deliveryDetails":{"address":{"streetAddress":"old"},"contact":{"name":"Reza","phone":"+62812"}},
			"stops":[{"type":"START","location":{"address":{"streetAddress":"shop"}}},
				{"type":"END","location":{
					"geo":{"type":"Point","coordinates":[106.8027,-6.2183]},
					"address":{"streetAddress":"Jl. Sudirman 52","postalCode":"12190","addressCountry":"ID"},
					"ionAddressAttributes":{"@type":"ion:IONAddress","provinsiCode":"BPS-31","kelurahan":"Senayan","rt":"02","receiverInstructions":"Call first"}}}]}}]}`)
	d := deliveryAddressFromContract(c)
	if d == nil || d.Source != "stops" {
		t.Fatalf("got %+v, want the END stop", d)
	}
	if d.Address.StreetAddress != "Jl. Sudirman 52" || d.ION.ProvinsiCode != "BPS-31" || d.ION.Kelurahan != "Senayan" {
		t.Errorf("address = %+v, ion = %+v", d.Address, d.ION)
	}
	if d.Geo == nil || d.Geo.Latitude != -6.2183 || d.Geo.Longitude != 106.8027 {
		t.Errorf("geo = %+v", d.Geo)
	}
	if d.Contact.Name != "Reza" || d.Instructions != "Call first" {
		t.Errorf("contact = %+v (from deliveryDetails), instructions = %q", d.Contact, d.Instructions)
	}
}

func TestDeliveryAddressFromContractFallsBackToDeliveryDetails(t *testing.T) {
	d := deliveryAddressFromContract([]byte(`{"performance":[{"performanceAttributes":{
		"deliveryDetails":{"address":{"streetAddress":"Jl. X","addressCountry":"ID"},"contact":{"name":"A","phone":"1"}}}}]}`))
	if d == nil || d.Source != "deliveryDetails" || d.Address.StreetAddress != "Jl. X" || d.ION != nil || d.Geo != nil {
		t.Fatalf("got %+v", d)
	}
	if deliveryAddressFromContract([]byte(`{"commitments":[]}`)) != nil {
		t.Error("want nil for a contract with no performance")
	}
	if deliveryAddressFromContract(nil) != nil {
		t.Error("want nil for no contract")
	}
}
