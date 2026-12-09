package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/remiges-tushar/discovery-service/internal/dispatch"
	"github.com/remiges-tushar/discovery-service/internal/service"
	"github.com/remiges-tushar/discovery-service/internal/worker"
)

// A fake BAP adapter that rejects the first catalog of the first
// on_discover, like onix-bap's schema validator does, then accepts.
func TestServeStatus_ReportsTheCatalogTheBAPRejected(t *testing.T) {
	calls := 0
	bap := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"message":{"error":{"code":"SCH_INVALID_ENUM","details":{"path":"message.catalogs[0].resources[0].resourceAttributes.fashion/productionTechnique"},"message":"value is not one of the allowed values"},"status":"NACK"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"message":{"ack":{"status":"ACK"}}}`))
	}))
	defer bap.Close()

	pool := worker.NewPool(2, 4, testLogger())
	t.Cleanup(func() { _ = pool.Shutdown(context.Background()) })
	svc := service.NewDiscoverService(dispatch.NewHTTPDispatcher(bap.Client(), "/on_discover", nil), pool, 2*time.Second, testLogger(), "own", "https://own", service.EmbeddedCatalogStore{})
	h := NewDiscoverHandler(svc, testMaxBodyBytes, testLogger(), nil)

	mux := http.NewServeMux()
	mux.Handle("POST /discover", h)
	mux.HandleFunc("GET /discover/status/{messageId}", h.ServeStatus)

	post := httptest.NewRecorder()
	mux.ServeHTTP(post, httptest.NewRequest(http.MethodPost, "/discover", strings.NewReader(validRequestBody(bap.URL))))
	if post.Code != http.StatusOK {
		t.Fatalf("POST /discover = %d", post.Code)
	}

	get := httptest.NewRecorder()
	mux.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/discover/status/msg-1", nil))
	if get.Code != http.StatusOK {
		t.Fatalf("GET status = %d %s", get.Code, get.Body)
	}
	var o service.DeliveryOutcome
	if err := json.Unmarshal(get.Body.Bytes(), &o); err != nil {
		t.Fatal(err)
	}
	first := service.EmbeddedCatalogStore{}.Catalogs()[0]
	if !o.Done || !o.Delivered || len(o.Dropped) != 1 || o.Dropped[0].CatalogID != first.ID || o.Dropped[0].Field != "fashion/productionTechnique" {
		t.Fatalf("outcome = %s", fmt.Sprint(o))
	}

	missing := httptest.NewRecorder()
	mux.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/discover/status/unknown", nil))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("unknown messageId = %d, want 404", missing.Code)
	}
}
