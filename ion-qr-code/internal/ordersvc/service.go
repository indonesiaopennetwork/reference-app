// Package ordersvc keeps the orders buyer apps place from a QR scan.
//
// qr-service takes no part in an order: the buyer app runs the Beckn
// select/init/confirm with the merchant directly. So that the ION console
// can still show the orders of every app, each buyer app reports its QR
// orders back with the qr/report_order network message (internal/netapi);
// a later report of the same order (same app, same order_id) updates it.
package ordersvc

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
)

// Order statuses (order_report.status CHECK constraint).
const (
	StatusPlaced    = "PLACED"    // confirm sent, the merchant hasn't answered yet
	StatusConfirmed = "CONFIRMED" // the merchant accepted it (on_confirm)
	StatusCompleted = "COMPLETED" // fulfilled
	StatusCancelled = "CANCELLED"
	StatusFailed    = "FAILED"
)

const (
	defaultCurrency = "IDR"
	defaultPageSize = 20
	maxPageSize     = 100
)

// ErrPacketNotFound means the report names a packet qr-service doesn't have.
var ErrPacketNotFound = errors.New("packet not found")

// InputError is a report field that passed struct validation but is still
// unusable (an unparseable scan_id or ordered_at).
type InputError struct {
	Field string
	Value string
}

func (e *InputError) Error() string { return "invalid " + e.Field }

// ReportInput is the message of qr/report_order.
type ReportInput struct {
	// The buyer app's own id for the order (e.g. its Beckn transaction id);
	// unique within that app.
	OrderID  string `json:"order_id" validate:"required,max=200"`
	PacketID string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	// The scan the order came from, when the app recorded one
	// (qr/report_scan's scan_id).
	ScanID       string `json:"scan_id" validate:"omitempty,uuid"`
	BppID        string `json:"bpp_id" validate:"max=200"`
	ProviderID   string `json:"provider_id" validate:"max=200"`
	ProviderName string `json:"provider_name" validate:"max=200"`
	Status       string `json:"status" validate:"required,oneof=PLACED CONFIRMED COMPLETED CANCELLED FAILED"`
	// The order total the buyer pays, delivery included.
	Total    *float64 `json:"total" validate:"omitempty,min=0,max=999999999999.99"`
	Currency string   `json:"currency" validate:"omitempty,len=3,alpha,uppercase"`
	// When the buyer placed the order (RFC 3339); default now.
	OrderedAt string `json:"ordered_at" validate:"omitempty,max=40"`
}

// ReportResponse answers qr/report_order.
type ReportResponse struct {
	OrderID  string `json:"order_id"`
	PacketID string `json:"packet_id"`
	Status   string `json:"status"`
	// False when this updated an earlier report of the same order.
	Created bool `json:"created"`
}

// Order is one reported order, as the console lists it.
type Order struct {
	AppID        string     `json:"app_id"`
	AppName      string     `json:"app_name"`
	OrderID      string     `json:"order_id"`
	PacketID     string     `json:"packet_id"`
	PacketTitle  string     `json:"packet_title"`
	ScanID       *uuid.UUID `json:"scan_id"`
	BppID        *string    `json:"bpp_id"`
	ProviderID   *string    `json:"provider_id"`
	ProviderName *string    `json:"provider_name"`
	Status       string     `json:"status"`
	Total        *float64   `json:"total"`
	Currency     string     `json:"currency"`
	OrderedAt    time.Time  `json:"ordered_at"`
	ReportedAt   time.Time  `json:"reported_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

// ListResponse answers GET /api/v1/orders.
type ListResponse struct {
	Orders []Order `json:"orders"`
	// Total matching rows across all pages.
	Total int64 `json:"total"`
	Page  int   `json:"page"`
	Limit int   `json:"limit"`
}

// Filter narrows List; empty fields match everything.
type Filter struct {
	AppID    string
	PacketID string
	Status   string
	Page     int
	Limit    int
}

// Service stores and lists order reports.
type Service struct {
	pool *pgxpool.Pool
	lh   *logharbour.Logger
}

func NewService(pool *pgxpool.Pool, lh *logharbour.Logger) *Service {
	return &Service{pool: pool, lh: lh}
}

// Report stores appID's report of one of its QR orders.
func (s *Service) Report(ctx context.Context, appID string, in ReportInput) (ReportResponse, error) {
	params, err := reportParams(appID, in, time.Now())
	if err != nil {
		return ReportResponse{}, err
	}
	q := sqlc.New(s.pool)
	if _, err := q.GetPacketByID(ctx, params.PacketID); errors.Is(err, pgx.ErrNoRows) {
		return ReportResponse{}, ErrPacketNotFound
	} else if err != nil {
		return ReportResponse{}, err
	}
	created, err := q.UpsertOrderReport(ctx, params)
	if err != nil {
		return ReportResponse{}, err
	}
	s.lh.WithModule("ordersvc").LogActivity("order reported", map[string]any{
		"app": appID, "order_id": params.OrderID, "packet_id": params.PacketID, "status": params.Status, "created": created,
	})
	return ReportResponse{OrderID: params.OrderID, PacketID: params.PacketID, Status: params.Status, Created: created}, nil
}

// reportParams turns a validated report into the upsert's parameters.
func reportParams(appID string, in ReportInput, now time.Time) (sqlc.UpsertOrderReportParams, error) {
	p := sqlc.UpsertOrderReportParams{
		AppID:        appID,
		OrderID:      strings.TrimSpace(in.OrderID),
		PacketID:     in.PacketID,
		BppID:        optional(in.BppID),
		ProviderID:   optional(in.ProviderID),
		ProviderName: optional(in.ProviderName),
		Status:       in.Status,
		Currency:     defaultCurrency,
		OrderedAt:    now,
	}
	if p.OrderID == "" {
		return p, &InputError{Field: "order_id", Value: in.OrderID}
	}
	if in.ScanID != "" {
		id, err := uuid.Parse(in.ScanID)
		if err != nil {
			return p, &InputError{Field: "scan_id", Value: in.ScanID}
		}
		p.ScanID = pgtype.UUID{Bytes: id, Valid: true}
	}
	if in.Total != nil {
		t := math.Round(*in.Total*100) / 100
		p.Total = &t
	}
	if in.Currency != "" {
		p.Currency = in.Currency
	}
	if in.OrderedAt != "" {
		t, err := time.Parse(time.RFC3339, in.OrderedAt)
		if err != nil {
			return p, &InputError{Field: "ordered_at", Value: in.OrderedAt}
		}
		p.OrderedAt = t
	}
	return p, nil
}

// List returns one page of reported orders, every app's, newest first.
func (s *Service) List(ctx context.Context, f Filter) (ListResponse, error) {
	if f.Page < 1 {
		f.Page = 1
	}
	if f.Limit < 1 {
		f.Limit = defaultPageSize
	}
	f.Limit = min(f.Limit, maxPageSize)
	q := sqlc.New(s.pool)
	rows, err := q.ListOrderReports(ctx, sqlc.ListOrderReportsParams{
		AppID:      optional(f.AppID),
		PacketID:   optional(f.PacketID),
		Status:     optional(f.Status),
		PageLimit:  int32(f.Limit),
		PageOffset: int32((f.Page - 1) * f.Limit),
	})
	if err != nil {
		return ListResponse{}, err
	}
	total, err := q.CountOrderReports(ctx, sqlc.CountOrderReportsParams{
		AppID:    optional(f.AppID),
		PacketID: optional(f.PacketID),
		Status:   optional(f.Status),
	})
	if err != nil {
		return ListResponse{}, err
	}
	out := ListResponse{Orders: make([]Order, 0, len(rows)), Total: total, Page: f.Page, Limit: f.Limit}
	for _, r := range rows {
		o := Order{
			AppID: r.AppID, AppName: r.AppName, OrderID: r.OrderID, PacketID: r.PacketID,
			PacketTitle: r.PacketTitle, BppID: r.BppID, ProviderID: r.ProviderID,
			ProviderName: r.ProviderName, Status: r.Status, Currency: r.Currency,
			OrderedAt: r.OrderedAt, ReportedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		}
		if r.ScanID.Valid {
			id := uuid.UUID(r.ScanID.Bytes)
			o.ScanID = &id
		}
		if f, err := r.Total.Float64Value(); err == nil && f.Valid {
			v := f.Float64
			o.Total = &v
		}
		out.Orders = append(out.Orders, o)
	}
	return out, nil
}

func optional(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return &s
}
