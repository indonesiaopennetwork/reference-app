package oninitsvc

import (
	"encoding/json"
	"testing"
)

// Both callback shapes a seller may send for an error decode with Error set:
// {context, error} (the ION spec) and {context, message, error} (what ONIX
// up to 1.9.x requires).
func TestOnInitRequestCarriesError(t *testing.T) {
	errorOnly := `{"context":{"action":"on_init","transactionId":"t"},
		"error":{"code":"BIZ_FULFILLMENT_UNAVAILABLE","message":"Delivery is not available to the given address.",
		         "details":{"path":"$.message.contract.performance[0].performanceAttributes.stops[0].location.address.postalCode"}}}`
	withMessage := `{"context":{"action":"on_init"},"message":{"contract":{"id":"c-1"}},
		"error":{"code":"BIZ_FULFILLMENT_UNAVAILABLE","message":"x"}}`
	for name, body := range map[string]string{"error only": errorOnly, "message and error": withMessage} {
		var req OnInitRequest
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if !req.Error.Present() || req.Error.Code != "BIZ_FULFILLMENT_UNAVAILABLE" {
			t.Errorf("%s: error not decoded: %+v", name, req.Error)
		}
	}
	var ok OnInitRequest
	_ = json.Unmarshal([]byte(`{"context":{"action":"on_init"},"message":{"contract":{"id":"c-1"}}}`), &ok)
	if ok.Error.Present() {
		t.Error("a normal on_init has no error")
	}
}
