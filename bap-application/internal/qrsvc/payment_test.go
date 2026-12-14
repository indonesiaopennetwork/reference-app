package qrsvc

import (
	"testing"
)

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

func TestPaymentMethods(t *testing.T) {
	for _, m := range []string{"QRIS", "VIRTUAL_ACCOUNT_BCA", "VIRTUAL_ACCOUNT_BANK_MANDIRI", "VIRTUAL_ACCOUNT_BNI", "VIRTUAL_ACCOUNT_BRI"} {
		if !paymentMethods[m] {
			t.Errorf("%s should be accepted", m)
		}
	}
	if paymentMethods["CREDIT_CARD"] {
		t.Error("CREDIT_CARD is not offered")
	}
}

func TestSettlementMethod(t *testing.T) {
	for in, want := range map[string]string{"QRIS": "QRIS", "VIRTUAL_ACCOUNT_BCA": "VIRTUAL_ACCOUNT", "VIRTUAL_ACCOUNT_BANK_MANDIRI": "VIRTUAL_ACCOUNT"} {
		if got := settlementMethod(in); got != want {
			t.Errorf("settlementMethod(%q) = %q, want %q", in, got, want)
		}
	}
}
