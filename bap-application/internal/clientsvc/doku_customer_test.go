package clientsvc

import (
	"encoding/json"
	"testing"

	"github.com/ion/winroom/bap/internal/dokusvc"
)

const testBapID = "bap.example"

// initPayload builds an init request the way Init does: a quote contract
// with a seller START stop, patched with b by patchBuyerParticipant and
// patchPerformanceDelivery, wrapped as {context, message:{contract}}.
func initPayload(t *testing.T, b billingInfo) json.RawMessage {
	t.Helper()
	contract := map[string]interface{}{
		"participants": []interface{}{
			map[string]interface{}{"id": "seller-1"},
			map[string]interface{}{"id": "buyer-" + testBapID},
		},
		"performance": []interface{}{
			map[string]interface{}{"performanceAttributes": map[string]interface{}{
				"stops": []interface{}{map[string]interface{}{"type": "START"}},
			}},
		},
	}
	b.normalize()
	patchBuyerParticipant(contract, testBapID, b)
	patchPerformanceDelivery(contract, b)
	raw, err := json.Marshal(map[string]interface{}{
		"context": map[string]interface{}{"action": "init"},
		"message": map[string]interface{}{"contract": contract},
	})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestCustomerFromInitReadsBillingBack(t *testing.T) {
	got := customerFromInit(initPayload(t, billingInfo{
		Name: "Budi Santoso", Email: "budi@mail.com", Phone: "081234567890",
		StreetAddress: "Jl. Margonda Raya 100", ExtendedAddress: "Blok A",
		Kelurahan: "Pondok Cina", Kecamatan: "Beji",
		AddressLocality: "Depok", AddressRegion: "Jawa Barat", PostalCode: "16424",
	}), testBapID)
	want := &dokusvc.Customer{
		Name: "Budi Santoso", Email: "budi@mail.com", Phone: "081234567890",
		Address: "Jl. Margonda Raya 100, Blok A, Pondok Cina, Beji",
		City:    "Depok", State: "Jawa Barat", Postcode: "16424", Country: "ID",
	}
	if got == nil || *got != *want {
		t.Fatalf("customer = %+v, want %+v", got, want)
	}
}

func TestCustomerFromInitSkipsEmptyAddressParts(t *testing.T) {
	got := customerFromInit(initPayload(t, billingInfo{Name: "Ani", StreetAddress: "Jl. Mawar 1", Kecamatan: "Beji"}), testBapID)
	if got == nil || got.Address != "Jl. Mawar 1, Beji" {
		t.Fatalf("customer = %+v, want address %q", got, "Jl. Mawar 1, Beji")
	}
}

func TestCustomerFromInitFallsBackToDeliveryContact(t *testing.T) {
	// A contract without a buyer participant: name and phone still come
	// from the delivery contact.
	raw := json.RawMessage(`{"message":{"contract":{"performance":[{"performanceAttributes":{
		"stops":[{"type":"END","location":{"address":{"addressLocality":"Depok"}},"contact":{"name":"Ani","phone":"+62 812-1111-2222"}}]}}]}}}`)
	got := customerFromInit(raw, testBapID)
	if got == nil || got.Name != "Ani" || got.Phone != "+62 812-1111-2222" || got.City != "Depok" {
		t.Fatalf("customer = %+v", got)
	}
}

func TestCustomerFromInitWithoutBuyerDetails(t *testing.T) {
	for name, raw := range map[string]string{
		"empty":       ``,
		"not json":    `nope`,
		"no contract": `{"message":{}}`,
		"no contact":  `{"message":{"contract":{"performance":[{"performanceAttributes":{"stops":[{"type":"END","location":{"address":{"addressLocality":"Depok"}}}]}}]}}}`,
	} {
		if got := customerFromInit(json.RawMessage(raw), testBapID); got != nil {
			t.Errorf("%s: customer = %+v, want nil", name, got)
		}
	}
}

func TestCustomerFromInitIgnoresDeliveryDetails(t *testing.T) {
	// The address comes from the END stop only.
	raw := json.RawMessage(`{"message":{"contract":{"performance":[{"performanceAttributes":{
		"deliveryDetails":{"address":{"addressLocality":"Bogor","postalCode":"16111"},"contact":{"name":"X"}},
		"stops":[{"type":"END","location":{"address":{"streetAddress":"Jl. Ir. H. Juanda No. 88","addressLocality":"Kota Bandung","postalCode":"40135"},
		  "ionAddressAttributes":{"desaKelurahan":"Dago","kecamatan":"Coblong"}},"contact":{"name":"Siti","phone":"+62821"}}]}}]}}}`)
	got := customerFromInit(raw, testBapID)
	if got == nil || got.Name != "Siti" || got.City != "Kota Bandung" || got.Postcode != "40135" ||
		got.Address != "Jl. Ir. H. Juanda No. 88, Dago, Coblong" {
		t.Fatalf("customer = %+v", got)
	}
}
