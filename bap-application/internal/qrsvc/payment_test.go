package qrsvc

import (
	"net/url"
	"testing"

	"github.com/google/uuid"
)

func TestQRPaymentReturnURL(t *testing.T) {
	txn := uuid.MustParse("6f1c2a5e-8f4b-4c1e-9a77-2b3d4e5f6a7b")
	got := qrPaymentReturnURL("https://demo.ion.id/shop/", "pkt 1&x", txn)
	u, err := url.Parse(got)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != "https://demo.ion.id/shop/" {
		t.Errorf("return URL must be the frontend root, got %q", got)
	}
	if u.Query().Get("packet_id") != "pkt 1&x" || u.Query().Get("qr_payment") != txn.String() {
		t.Errorf("query not kept: %q", got)
	}
}

func TestPaymentSettled(t *testing.T) {
	for status, want := range map[string]bool{
		"": false, "INIT_RECEIVED": false, "AWAITING_PAYMENT": false,
		"CONFIRM_SENT": true, "CONFIRMED": true, "CANCELLED": true, "COMPLETE": true,
	} {
		if got := paymentSettled(status); got != want {
			t.Errorf("paymentSettled(%q) = %v, want %v", status, got, want)
		}
	}
}
