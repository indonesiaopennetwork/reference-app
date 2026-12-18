package dokusvc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestCreateCheckoutSendsCustomerInDokuFormat(t *testing.T) {
	body := checkoutBodyFor(t, CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1", HoldSettlement: true, Customer: &Customer{
		Name: " Budi Santoso ", Email: "budi@mail.com", Phone: "0812-3456-7890",
		Address: "Jl. Margonda Raya 100, Pondok Cina, Beji", City: "Depok", State: "Jawa Barat",
		Postcode: "16424", Country: "id",
	}})
	c, ok := body["customer"].(map[string]any)
	if !ok {
		t.Fatalf("customer missing from request body: %v", body)
	}
	want := map[string]any{
		"name": "Budi Santoso", "email": "budi@mail.com", "phone": "6281234567890",
		"address": "Jl. Margonda Raya 100, Pondok Cina, Beji", "city": "Depok", "state": "Jawa Barat",
		"postcode": "16424", "country": "ID",
	}
	for k, v := range want {
		if c[k] != v {
			t.Errorf("customer.%s = %v, want %v", k, c[k], v)
		}
	}
	if info, _ := body["additional_info"].(map[string]any); info["hold_settlement"] != true {
		t.Errorf("additional_info.hold_settlement missing next to customer: %v", body["additional_info"])
	}
}

func TestCreateCheckoutOmitsEmptyCustomer(t *testing.T) {
	for _, c := range []*Customer{nil, {}, {Name: "  "}} {
		body := checkoutBodyFor(t, CheckoutRequest{Amount: 10739, InvoiceNumber: "inv-1", Customer: c})
		if _, ok := body["customer"]; ok {
			t.Errorf("customer %+v: body has customer %v, want none", c, body["customer"])
		}
	}
}

func TestDokuPhone(t *testing.T) {
	for in, want := range map[string]string{
		"081234567890":      "6281234567890",
		"+62 812-3456-7890": "6281234567890",
		"6281234567890":     "6281234567890",
		"81234567890":       "6281234567890",
		"":                  "",
		"abc":               "",
	} {
		if got := dokuPhone(in); got != want {
			t.Errorf("dokuPhone(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCustomerCutsToDokuLimits(t *testing.T) {
	long := strings.Repeat("a", 500)
	b := (&Customer{Name: long, Address: long, Country: "Indonesia", Phone: "08" + strings.Repeat("1", 20)}).body()
	if len(b.Name) != maxName || len(b.Address) != maxAddress || len(b.Phone) != maxPhone || b.Country != "ID" {
		t.Fatalf("lengths name=%d address=%d phone=%d country=%q", len(b.Name), len(b.Address), len(b.Phone), b.Country)
	}
}

func TestMaskedHidesBuyerContact(t *testing.T) {
	var body checkoutRequestBody
	body.Customer = (&Customer{Name: "Budi", Email: "budi@mail.com", Phone: "081234567890", Address: "Jl. Mawar 1"}).body()
	m := body.masked()
	if m.Customer.Email != "b***@mail.com" || m.Customer.Phone != "***890" || m.Customer.Address != "***" || m.Customer.Name != "Budi" {
		t.Fatalf("masked customer = %+v", *m.Customer)
	}
	if body.Customer.Email != "budi@mail.com" {
		t.Fatalf("masking changed the request itself: %+v", *body.Customer)
	}
}

func TestMaskResponseCustomer(t *testing.T) {
	var v interface{}
	_ = json.Unmarshal([]byte(`{"response":{"customer":{"name":"Ayu","email":"ayu@example.com","phone":"6281234567890","address":"Jl. X"}}}`), &v)
	maskResponseCustomer(v)
	c := v.(map[string]interface{})["response"].(map[string]interface{})["customer"].(map[string]interface{})
	if c["email"] != "a***@example.com" || c["phone"] != "***890" || c["address"] != "***" || c["name"] != "Ayu" {
		t.Fatalf("masked response customer = %v", c)
	}
	maskResponseCustomer("not json") // no panic on other shapes
	maskResponseCustomer(nil)
}
