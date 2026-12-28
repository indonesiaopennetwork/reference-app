package clientsvc

import "testing"

func TestNackReason(t *testing.T) {
	for body, want := range map[string]string{
		// ONIX
		`{"message":{"ack":{"status":"NACK"}},"error":{"code":"SCH_REQUIRED_FIELD_MISSING","message":"property \"contract\" is missing"}}`: `SCH_REQUIRED_FIELD_MISSING: property "contract" is missing`,
		// ION spec AckNoCallback
		`{"status":"NACK","error":{"code":"BIZ_FULFILLMENT_UNAVAILABLE","message":"Delivery is not available."}}`: "BIZ_FULFILLMENT_UNAVAILABLE: Delivery is not available.",
		// flat, as one seller's adapter answers
		`{"type":"JSON-SCHEMA-ERROR","code":"400","message":"invalid beckn context"}`: "400: invalid beckn context",
		// nothing readable
		`{"message":{"ack":{"status":"NACK"}}}`: "",
		`not json`:                              "",
	} {
		if got := nackReason([]byte(body)); got != want {
			t.Errorf("nackReason(%s) = %q, want %q", body, got, want)
		}
	}
}
