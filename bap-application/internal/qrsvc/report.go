package qrsvc

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// Order statuses as qr/report_order states them.
const (
	reportPlaced    = "PLACED"    // confirm sent
	reportConfirmed = "CONFIRMED" // the seller's on_confirm is in
	reportCancelled = "CANCELLED" // the buyer's cancel was sent and allowed
	reportFailed    = "FAILED"    // confirm failed
)

// reportTimeout bounds one order report.
const reportTimeout = 30 * time.Second

// reportOrder tells qr-service, in the background, that a QR order reached
// status, so the ION console lists it with every other app's orders
// (qr/report_order). A failed report is only logged: it never holds up or
// fails the buyer's order. Demo orders (no Beckn) aren't reported.
func (s *Service) reportOrder(txnID uuid.UUID, status string) {
	if !s.qr.reportsOrders() {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), reportTimeout)
		defer cancel()
		r, demo, err := s.orderReport(ctx, txnID, status)
		if err != nil {
			s.log().Warn().Error(err).LogActivity("QR order report: order not found", map[string]any{"transaction_id": txnID.String()})
			return
		}
		if demo {
			return
		}
		if err := s.qr.reportOrder(ctx, r); err != nil {
			s.log().Warn().Error(err).LogActivity("QR order report failed", map[string]any{"transaction_id": txnID.String(), "status": status})
			return
		}
		s.log().LogActivity("QR order reported", map[string]any{"transaction_id": txnID.String(), "status": status})
	}()
}

// orderReport builds the report of one QR order; demo is true for a demo
// scenario order.
func (s *Service) orderReport(ctx context.Context, txnID uuid.UUID, status string) (orderReport, bool, error) {
	var (
		r         = orderReport{OrderID: txnID.String(), Status: status}
		scanID    *uuid.UUID
		createdAt time.Time
		demo      string
	)
	err := s.pool.QueryRow(ctx, `
		SELECT o.packet_id, o.scan_id, c.bpp_id, c.provider_id, COALESCE(o.provider_name, ''),
		       o.quoted_total::float8, o.currency, o.created_at, COALESCE(o.demo_scenario, '')
		  FROM qr_orders o
		  JOIN qr_candidates c ON c.id = o.candidate_id
		 WHERE o.transaction_id = $1`, txnID).
		Scan(&r.PacketID, &scanID, &r.BppID, &r.ProviderID, &r.ProviderName, &r.Total, &r.Currency, &createdAt, &demo)
	if err != nil {
		return r, false, err
	}
	if scanID != nil {
		r.ScanID = scanID.String()
	}
	r.OrderedAt = createdAt.UTC().Format(time.RFC3339)
	return r, demo != "", nil
}
