package qrsvc

import (
	"errors"
	"testing"

	"github.com/ion/winroom/bap/internal/config"
)

func TestPaymentSupportedRefusesDokuMode(t *testing.T) {
	s := &Service{cfg: &config.Config{PaymentMode: config.PaymentModeDirect}}
	if err := s.paymentSupported(); err != nil {
		t.Fatalf("direct mode: want nil, got %v", err)
	}
	s.cfg.PaymentMode = config.PaymentModeDoku
	var ae *apiError
	if err := s.paymentSupported(); !errors.As(err, &ae) || ae.code != "PAYMENT_UNAVAILABLE" || ae.status != 409 {
		t.Fatalf("doku mode: want 409 PAYMENT_UNAVAILABLE, got %v", err)
	}
}
