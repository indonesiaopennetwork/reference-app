package dokusvc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

// checkoutBodyFor runs CreateCheckout against a stub DOKU server and returns
// the JSON body the client sent.
func checkoutBodyFor(t *testing.T, req CheckoutRequest) map[string]any {
	t.Helper()
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Errorf("request body is not JSON: %v", err)
		}
		_, _ = w.Write([]byte(`{"response":{"payment":{"url":"https://example.test/pay","token_id":"t"}}}`))
	}))
	defer srv.Close()

	if _, err := NewClient(srv.URL, "client", "secret").CreateCheckout(context.Background(), req); err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}
	return got
}

func TestCreateCheckoutSendsHoldSettlement(t *testing.T) {
	body := checkoutBodyFor(t, CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1", HoldSettlement: true})
	info, ok := body["additional_info"].(map[string]any)
	if !ok {
		t.Fatalf("additional_info missing from request body: %v", body)
	}
	if info["hold_settlement"] != true {
		t.Fatalf("additional_info.hold_settlement = %v, want true", info["hold_settlement"])
	}
}

func TestCreateCheckoutReturnsTheRequestIDItSent(t *testing.T) {
	var sent string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent = r.Header.Get("Request-Id")
		_, _ = w.Write([]byte(`{"response":{"payment":{"url":"https://example.test/pay","token_id":"t"}}}`))
	}))
	defer srv.Close()

	resp, err := NewClient(srv.URL, "client", "secret").CreateCheckout(context.Background(), CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1"})
	if err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}
	if sent == "" || resp.RequestID != sent {
		t.Fatalf("RequestID = %q, want the Request-Id header sent (%q)", resp.RequestID, sent)
	}
}

func TestCreateCheckoutReportsInvoiceAlreadyUsed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"message":["INVOICE ALREADY USED"]}`))
	}))
	defer srv.Close()

	_, err := NewClient(srv.URL, "client", "secret").CreateCheckout(context.Background(), CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1"})
	if !errors.Is(err, ErrInvoiceAlreadyUsed) {
		t.Fatalf("err = %v, want ErrInvoiceAlreadyUsed", err)
	}
}

func TestCreateCheckoutOmitsAdditionalInfoWhenNotHolding(t *testing.T) {
	body := checkoutBodyFor(t, CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1"})
	if _, ok := body["additional_info"]; ok {
		t.Fatalf("additional_info should be omitted, got %v", body["additional_info"])
	}
}
