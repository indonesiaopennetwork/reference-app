package initsvc

import (
	"encoding/json"
	"strings"
	"testing"
)

// initWith is an init with one performance carrying attrs.
func initWith(attrs string) *InitRequest {
	req := &InitRequest{Context: BecknContext{Action: "init", TransactionID: "t-1", BapID: "bap", BppID: "bpp"}}
	req.Message.Contract.Performance = []Performance{{ID: "perf-1", PerformanceAttributes: json.RawMessage(attrs)}}
	return req
}

const completeStop = `{"type":"END","location":{
	"geo":{"type":"Point","coordinates":[107.6107,-6.8915]},
	"address":{"streetAddress":"Jl. Ir. H. Juanda No. 88","postalCode":"40135","addressCountry":"ID"},
	"ionAddressAttributes":{"@type":"ion:IONAddress","provinsiCode":"32"}}}`

func TestCheckDestinationRefusesIncompleteDelivery(t *testing.T) {
	const loc = "$.message.contract.performance[0].performanceAttributes.stops[0].location"
	for _, tc := range []struct {
		name, attrs, code, path string
	}{
		{"complete END stop, no deliveryDetails",
			`{"performanceMode":"DELIVERY","stops":[` + completeStop + `]}`, "", ""},
		{"SELF_PICKUP", `{"performanceMode":"SELF_PICKUP","fulfillingLocationId":"loc-1"}`, "", ""},
		{"deliveryDetails but no END stop",
			`{"performanceMode":"DELIVERY","deliveryDetails":{"address":{"postalCode":"40135"}}}`,
			"SCH_REQUIRED_FIELD_MISSING", "$.message.contract.performance[0].performanceAttributes.stops"},
		{"neither", `{"performanceMode":"DELIVERY","supportedPerformanceModes":["DELIVERY"]}`,
			"SCH_REQUIRED_FIELD_MISSING", "$.message.contract.performance[0].performanceAttributes.stops"},
		{"no performanceMode (the ticket's example)", `{"supportedPerformanceModes":["DELIVERY"],"stops":[{"type":"END","location":{
			"address":{"postalCode":"40135"},"ionAddressAttributes":{"provinsiCode":"32"}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", "$.message.contract.performance[0].performanceAttributes.performanceMode"},
		{"END stop without geo", `{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{
			"address":{"postalCode":"40135"},"ionAddressAttributes":{"provinsiCode":"32"}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".geo"},
		{"END stop without provinsiCode", `{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{
			"address":{"postalCode":"40135"},"geo":{"type":"Point","coordinates":[107.6,-6.9]}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".ionAddressAttributes.provinsiCode"},
		{"END stop without postalCode", `{"performanceMode":"DELIVERY","stops":[{"type":"END","location":{
			"address":{"streetAddress":"x"},"ionAddressAttributes":{"provinsiCode":"32"},"geo":{"type":"Point","coordinates":[107.6,-6.9]}}}]}`,
			"SCH_REQUIRED_FIELD_MISSING", loc + ".address.postalCode"},
	} {
		e := checkDestination(initWith(tc.attrs))
		if tc.code == "" {
			if e != nil {
				t.Errorf("%s: refused: %+v", tc.name, e)
			}
			continue
		}
		if e == nil {
			t.Errorf("%s: accepted, want %s", tc.name, tc.code)
			continue
		}
		if e.Code != tc.code || e.Message == "" || e.Details == nil || e.Details.Path != tc.path ||
			e.Details.Cause == nil || e.Details.Cause.Message == "" {
			t.Errorf("%s: got %+v %+v, want %s at %s", tc.name, e, e.Details, tc.code, tc.path)
		}
		if !strings.Contains(refusalText(e), tc.path) {
			t.Errorf("%s: log text %q lacks the path", tc.name, refusalText(e))
		}
	}
}
