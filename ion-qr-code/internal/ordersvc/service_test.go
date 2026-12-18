package ordersvc

import (
	"errors"
	"testing"
	"time"
)

func TestReportParams(t *testing.T) {
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	total := 33300.004

	p, err := reportParams("app.example", ReportInput{
		OrderID: " txn-1 ", PacketID: "7ejvdt65chhr", ScanID: "0b5b6b8e-6b8e-4b8e-8b8e-0b5b6b8e6b8e",
		BppID: "pn.bpp.ion.remiges.tech", ProviderName: "  ", Status: StatusPlaced, Total: &total,
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	if p.AppID != "app.example" || p.OrderID != "txn-1" || p.Status != StatusPlaced {
		t.Errorf("ids/status = %q %q %q", p.AppID, p.OrderID, p.Status)
	}
	if !p.ScanID.Valid || p.BppID == nil || *p.BppID != "pn.bpp.ion.remiges.tech" || p.ProviderName != nil {
		t.Errorf("optional fields = %+v", p)
	}
	if p.Total == nil || *p.Total != 33300 {
		t.Errorf("total = %v, want 33300 (rounded to cents)", p.Total)
	}
	if p.Currency != "IDR" || !p.OrderedAt.Equal(now) {
		t.Errorf("defaults: currency %q ordered_at %v", p.Currency, p.OrderedAt)
	}

	p, err = reportParams("app.example", ReportInput{
		OrderID: "txn-2", PacketID: "7ejvdt65chhr", Status: StatusCancelled,
		Currency: "USD", OrderedAt: "2026-12-15T08:30:00+07:00",
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	if p.ScanID.Valid || p.Total != nil || p.Currency != "USD" || !p.OrderedAt.Equal(time.Date(2026, 12, 15, 1, 30, 0, 0, time.UTC)) {
		t.Errorf("explicit fields = %+v", p)
	}

	for _, bad := range []ReportInput{
		{OrderID: "  ", PacketID: "7ejvdt65chhr", Status: StatusPlaced},
		{OrderID: "x", PacketID: "7ejvdt65chhr", Status: StatusPlaced, ScanID: "not-a-uuid"},
		{OrderID: "x", PacketID: "7ejvdt65chhr", Status: StatusPlaced, OrderedAt: "yesterday"},
	} {
		var inputErr *InputError
		if _, err := reportParams("app.example", bad, now); !errors.As(err, &inputErr) {
			t.Errorf("reportParams(%+v) err = %v, want InputError", bad, err)
		}
	}
}
