package becknerr

import (
	"encoding/json"
	"testing"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
)

func TestPresent(t *testing.T) {
	var none *AsyncError
	if none.Present() || (&AsyncError{}).Present() {
		t.Error("a nil or empty error object is not an error")
	}
	if !(&AsyncError{Code: "BIZ_FULFILLMENT_UNAVAILABLE"}).Present() || !(&AsyncError{Message: "x"}).Present() {
		t.Error("a code or a message makes an error")
	}
}

func TestFailedStatus(t *testing.T) {
	for action, want := range map[string]dbsqlc.TransactionStatus{
		"on_select":  dbsqlc.TransactionStatusQUOTEFAILED,
		"on_init":    dbsqlc.TransactionStatusINITFAILED,
		"on_confirm": dbsqlc.TransactionStatusCONFIRMFAILED,
	} {
		if got := FailedStatus(action); got != want {
			t.Errorf("FailedStatus(%s) = %s, want %s", action, got, want)
		}
	}
}

func TestSummary(t *testing.T) {
	e := &AsyncError{Code: "BIZ_FULFILLMENT_UNAVAILABLE", Message: "Delivery is not available.",
		Details: &Details{Path: "$.message.contract.performance[0]"}}
	want := "BIZ_FULFILLMENT_UNAVAILABLE: Delivery is not available. (at $.message.contract.performance[0])"
	if got := e.Summary(); got != want {
		t.Errorf("Summary = %q, want %q", got, want)
	}
}

func TestCauseObjectOrString(t *testing.T) {
	var obj, str AsyncError
	if err := json.Unmarshal([]byte(`{"code":"BIZ_FULFILLMENT_UNAVAILABLE","message":"m",
		"details":{"cause":{"code":"OUTSIDE_DELIVERY_AREA","message":"Postal code 80361 is outside the area."}}}`), &obj); err != nil {
		t.Fatal(err)
	}
	if got := obj.Details.Cause.Text(); got != "Postal code 80361 is outside the area. (OUTSIDE_DELIVERY_AREA)" {
		t.Errorf("object cause = %q", got)
	}
	if err := json.Unmarshal([]byte(`{"code":"X","message":"m","details":{"cause":"plain text"}}`), &str); err != nil {
		t.Fatal(err)
	}
	if got := str.Details.Cause.Text(); got != "plain text" {
		t.Errorf("string cause = %q", got)
	}
}
