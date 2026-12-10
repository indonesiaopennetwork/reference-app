package clientsvc

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/ion/winroom/bap/internal/config"
)

func statusServer(t *testing.T, status int, body string) (*ClientService, *string) {
	t.Helper()
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return &ClientService{cfg: &config.Config{CDSDiscoverURL: srv.URL + "/discover"}, client: srv.Client()}, &gotPath
}

// The shape discovery-service's GET /discover/status/{messageId} returns.
const droppedOutcome = `{"messageId":"m1","transactionId":"t1","done":true,"delivered":true,
 "dropped":[{"catalogId":"s-ion.gtechdigital.id.ion.id/catalog-gtech-testing","bppId":"s-ion.gtechdigital.id.ion.id",
  "providerName":"Toko Gtech Testing","resourceId":"0999-SKE0002","code":"SCH_INVALID_ENUM",
  "path":"message.catalogs[1].resources[0].resourceAttributes.fashion/productionTechnique",
  "field":"fashion/productionTechnique","message":"value is not one of the allowed values"}],"error":null}`

func TestDiscoverStatusReadsTheDroppedCatalogs(t *testing.T) {
	svc, path := statusServer(t, http.StatusOK, droppedOutcome)
	o, err := svc.discoverStatus(context.Background(), "m1")
	if err != nil || o == nil {
		t.Fatalf("discoverStatus = %v, %v", o, err)
	}
	if *path != "/discover/status/m1" {
		t.Fatalf("path = %q", *path)
	}
	w := o.warnings()
	if len(w) != 1 || w[0].Seller != "Toko Gtech Testing" || w[0].ResourceID != "0999-SKE0002" ||
		w[0].Reason != "productionTechnique: value is not one of the allowed values" {
		t.Fatalf("warnings = %+v", w)
	}
}

func TestDiscoverStatusUnknownMessageIsNotAnError(t *testing.T) {
	svc, _ := statusServer(t, http.StatusNotFound, `{"error":"no outcome"}`)
	if o, err := svc.discoverStatus(context.Background(), "m1"); o != nil || err != nil {
		t.Fatalf("discoverStatus = %v, %v, want nil, nil", o, err)
	}
}

func TestDiscoverStatusWithoutADiscoveryURL(t *testing.T) {
	svc := &ClientService{cfg: &config.Config{}}
	if o, err := svc.discoverStatus(context.Background(), "m1"); o != nil || err != nil {
		t.Fatalf("discoverStatus = %v, %v, want nil, nil", o, err)
	}
}

func TestWithDiscoverWarningsAddsThemNextToTheBecknBody(t *testing.T) {
	result := json.RawMessage(`{"context":{"action":"on_discover"},"message":{"catalogs":[{"id":"c1"}]}}`)
	out := withDiscoverWarnings(result, []DiscoverWarning{{Seller: "Toko Gtech Testing", Reason: "x"}})
	var body map[string]any
	if err := json.Unmarshal(out, &body); err != nil {
		t.Fatal(err)
	}
	if body["message"] == nil || body["context"] == nil {
		t.Fatalf("beckn body lost: %s", out)
	}
	w, _ := body["warnings"].([]any)
	if len(w) != 1 {
		t.Fatalf("warnings = %v", body["warnings"])
	}
	if string(withDiscoverWarnings(result, nil)) != string(result) {
		t.Fatal("no warnings should leave the body unchanged")
	}
}
