// Package scansvc records QR scan telemetry (packet_scan). Every scan is
// idempotent on client_scan_key: a client retry (or a double-tap) returns the
// original scan_id instead of counting twice. Used by POST /api/v1/scans and
// by GET /p/:id (internal/redirectsvc), which generates the key server-side.
package scansvc

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/iphash"
)

// Errors the handlers map to HTTP responses.
var (
	ErrPacketNotFound = errors.New("packet not found")
	// ErrKeyConflict: the client_scan_key was already used for another packet.
	ErrKeyConflict = errors.New("client_scan_key already used for a different packet")
)

// Service stores scans.
type Service struct {
	pool   *pgxpool.Pool
	lh     *logharbour.Logger
	hasher *iphash.Hasher
}

func NewService(pool *pgxpool.Pool, lh *logharbour.Logger, hasher *iphash.Hasher) *Service {
	return &Service{pool: pool, lh: lh, hasher: hasher}
}

// LookupPacket returns the packet (any tenant) a public scan refers to.
func (s *Service) LookupPacket(ctx context.Context, packetID string) (PacketInfo, error) {
	row, err := sqlc.New(s.pool).GetPacketWithTenant(ctx, packetID)
	if errors.Is(err, pgx.ErrNoRows) {
		return PacketInfo{}, ErrPacketNotFound
	}
	if err != nil {
		return PacketInfo{}, err
	}
	return PacketInfo{ID: row.ID, Status: row.Status, TenantActive: row.TenantActive, WebBaseURL: row.WebBaseUrl}, nil
}

// Record stores r unless its client_scan_key already exists. It returns the
// scan id and whether this call created it.
func (s *Service) Record(ctx context.Context, r Record) (uuid.UUID, bool, error) {
	q := sqlc.New(s.pool)
	var ua *string
	if r.UserAgent != "" {
		v := r.UserAgent
		if len(v) > maxUserAgentLen {
			v = v[:maxUserAgentLen]
		}
		ua = &v
	}
	id, err := q.InsertScan(ctx, sqlc.InsertScanParams{
		PacketID:       r.PacketID,
		ClientScanKey:  r.ClientScanKey,
		ScanSource:     r.ScanSource,
		UserAgent:      ua,
		ClientIpHash:   s.hasher.Hash(r.ClientIP),
		RedirectTarget: r.RedirectTarget,
	})
	if err == nil {
		s.lh.WithModule("scansvc").Debug0().LogActivity("scan recorded", map[string]any{
			"packet_id": r.PacketID, "scan_id": id.String(), "scan_source": r.ScanSource, "redirect_target": r.RedirectTarget,
		})
		return id, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, err
	}

	// ON CONFLICT DO NOTHING returned no row: the key exists already.
	existing, err := q.GetScanByKey(ctx, r.ClientScanKey)
	if err != nil {
		return uuid.Nil, false, err
	}
	if existing.PacketID != r.PacketID {
		return uuid.Nil, false, ErrKeyConflict
	}
	return existing.ID, false, nil
}
