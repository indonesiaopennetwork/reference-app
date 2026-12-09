package dispatch

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/remiges-tushar/discovery-service/internal/beckn"
	"github.com/remiges-tushar/discovery-service/internal/service"
)

// onixNack is a real onix-bap NACK of an on_discover (2026-12-08), as its
// bapTxnReceiver returned it after schema validation failed.
const onixNack = `{"message":{"error":{"code":"SCH_INVALID_ENUM","details":{"path":"message.catalogs[2].resources[0].resourceAttributes.fashion/textileType"},"message":"value is not one of the allowed values [\"BATIK\",\"TENUN\",\"SONGKET\",\"IKAT\",\"LURIK\",\"KARAWO\",\"PLAIN\",\"PRINTED\",\"KNIT\",\"OTHER\"]"},"messageId":"52426f64-f086-43e9-91b2-c8b60d7987be","status":"NACK"}}`

func deliverAgainst(t *testing.T, status int, body string) error {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	return NewHTTPDispatcher(srv.Client(), "/on_discover", nil).Deliver(context.Background(), srv.URL, beckn.OnDiscoverRequest{})
}

func TestDeliver_ReturnsTheAdaptersNackDetails(t *testing.T) {
	err := deliverAgainst(t, http.StatusBadRequest, onixNack)
	var nack *service.NackError
	if !errors.As(err, &nack) {
		t.Fatalf("err = %v, want a *service.NackError", err)
	}
	if nack.Status != 400 || nack.Code != "SCH_INVALID_ENUM" || nack.CatalogIndex != 2 || nack.ResourceIndex != 0 {
		t.Fatalf("nack = %+v", nack)
	}
	if nack.Path != "message.catalogs[2].resources[0].resourceAttributes.fashion/textileType" || nack.Message == "" {
		t.Fatalf("nack path/message = %q / %q", nack.Path, nack.Message)
	}
}

func TestDeliver_ReadsATopLevelBecknError(t *testing.T) {
	err := deliverAgainst(t, http.StatusUnauthorized, `{"message":{"ack":{"status":"NACK"}},"error":{"code":"AUT_SIGNATURE_INVALID","message":"bad signature"}}`)
	var nack *service.NackError
	if !errors.As(err, &nack) || nack.Code != "AUT_SIGNATURE_INVALID" || nack.CatalogIndex != -1 {
		t.Fatalf("err = %v (%+v)", err, nack)
	}
}

func TestDeliver_PlainErrorWithoutANackBody(t *testing.T) {
	err := deliverAgainst(t, http.StatusBadGateway, `<html>bad gateway</html>`)
	var nack *service.NackError
	if err == nil || errors.As(err, &nack) {
		t.Fatalf("err = %v, want a plain error", err)
	}
}
