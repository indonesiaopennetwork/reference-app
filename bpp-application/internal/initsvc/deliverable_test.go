package initsvc

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/ion/winroom/bpp/internal/config"
)

// initTo is an init whose END stop delivers to postalCode. Its offer has no
// provider, so checkDeliverable reads coverage and origin from config only
// (no database).
func initTo(postalCode string) *InitRequest {
	req := &InitRequest{Context: BecknContext{Action: "init", TransactionID: "t-1", BapID: "bap", BppID: "bpp"}}
	req.Message.Contract.Performance = []Performance{{
		ID: "perf-1",
		PerformanceAttributes: json.RawMessage(`{"stops":[
			{"type":"START","location":{"address":{"postalCode":"16424"}}},
			{"type":"END","location":{"address":{"postalCode":"` + postalCode + `"}}}]}`),
	}}
	return req
}

func TestCheckDeliverable(t *testing.T) {
	s := &InitService{cfg: &config.Config{DeliveryCoverage: "CITY", DeliveryOriginPostalCode: "16424"}}

	if e := s.checkDeliverable(context.Background(), initTo("16499")); e != nil {
		t.Fatalf("same city refused: %+v", e)
	}
	e := s.checkDeliverable(context.Background(), initTo("80361"))
	if e == nil {
		t.Fatal("another city was accepted with coverage CITY")
	}
	if e.Code != "BIZ_FULFILLMENT_UNAVAILABLE" || e.Details == nil ||
		e.Details.Path != "$.message.contract.performance[0].performanceAttributes.stops[1].location.address.postalCode" ||
		e.Details.Cause == nil || e.Details.Cause.Code == "" || !strings.Contains(e.Details.Cause.Message, "80361") {
		t.Errorf("unexpected error: %+v %+v", e, e.Details)
	}

	national := &InitService{cfg: &config.Config{DeliveryCoverage: "NATIONAL", DeliveryOriginPostalCode: "16424"}}
	if e := national.checkDeliverable(context.Background(), initTo("80361")); e != nil {
		t.Errorf("NATIONAL refused an address: %+v", e)
	}
}

func TestErrorOnInitShape(t *testing.T) {
	req := initTo("80361")
	e := &AsyncError{Code: "BIZ_FULFILLMENT_UNAVAILABLE", Message: "Delivery is not available to the given address."}

	for _, include := range []bool{true, false} {
		s := &InitService{cfg: &config.Config{AsyncErrorIncludeMessage: include}}
		body, err := json.Marshal(s.errorOnInit(req, uuid.New(), e))
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]json.RawMessage
		_ = json.Unmarshal(body, &got)
		if string(got["context"]) == "" || string(got["error"]) == "" {
			t.Errorf("include=%v: context and error are required: %s", include, body)
		}
		if _, has := got["message"]; has != include {
			t.Errorf("include=%v: message present = %v: %s", include, has, body)
		}
		if !strings.Contains(string(got["context"]), `"action":"on_init"`) {
			t.Errorf("context.action must be on_init: %s", got["context"])
		}
	}
}
