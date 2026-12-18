package packetsvc

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/coverage"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/idgen"
)

// Errors the handler maps to HTTP responses.
var (
	ErrNotFound          = errors.New("packet not found")
	ErrVersionConflict   = errors.New("packet version conflict")
	ErrRetired           = errors.New("packet is retired")
	ErrInvalidTransition = errors.New("status transition not allowed")
	ErrPacketActive      = errors.New("packet is active")
	// ErrNotOwner: the packet exists but another app created it. Any app
	// reads any packet, but only its creator may change it.
	ErrNotOwner = errors.New("packet belongs to another app")
)

// OwnedPacket returns owner's packet id: ErrNotFound when no packet has
// that id, ErrNotOwner when another app created it.
func OwnedPacket(ctx context.Context, q *sqlc.Queries, id, owner string) (sqlc.Packet, error) {
	p, err := q.GetPacket(ctx, sqlc.GetPacketParams{ID: id, TenantID: owner})
	if err == nil {
		return p, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return sqlc.Packet{}, err
	}
	return sqlc.Packet{}, missingPacket(ctx, q, id)
}

// missingPacket explains why owner's lookup of id found nothing.
func missingPacket(ctx context.Context, q *sqlc.Queries, id string) error {
	_, err := q.GetPacketByID(ctx, id)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrNotFound
	case err != nil:
		return err
	}
	return ErrNotOwner
}

// InputError is a request problem found after struct-tag validation
// (duplicate items, bad GTIN check digit, ...).
type InputError struct {
	Code  string
	Field string
	Vals  []string
}

func (e *InputError) Error() string {
	return fmt.Sprintf("%s: %s", e.Field, e.Code)
}

// CoverageUnavailableError means activation needed a coverage check that
// couldn't run (no buyer app configured, or it was unreachable).
type CoverageUnavailableError struct {
	Err error // coverage.ErrNotConfigured or coverage.ErrUnavailable
}

func (e *CoverageUnavailableError) Error() string { return e.Err.Error() }
func (e *CoverageUnavailableError) Unwrap() error { return e.Err }

// CoverageError means the check ran and no merchant on the network stocks
// every item.
type CoverageError struct {
	Coverage coverage.Result
}

func (e *CoverageError) Error() string { return "merchant coverage incomplete" }

// Input error codes (also used as wscutils errcodes).
const (
	errDuplicateItem = "DUPLICATE_ITEM"
	errInvalidGTIN   = "INVALID_GTIN"
	errInvalidAmount = "INVALID_AMOUNT"
	// A merchant packet's items must be that merchant's products (ION_SKU).
	errNotMerchantProduct = "NOT_MERCHANT_PRODUCT"
)

// maxIDAttempts bounds retries on the (astronomically rare) packet ID collision.
const maxIDAttempts = 5

// pgUniqueViolation is PostgreSQL's unique_violation SQLSTATE.
const pgUniqueViolation = "23505"

// Service implements packet CRUD and status transitions.
type Service struct {
	pool     *pgxpool.Pool
	cfg      *config.Config
	lh       *logharbour.Logger
	coverage *coverage.Client
}

func NewService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger, cov *coverage.Client) *Service {
	return &Service{pool: pool, cfg: cfg, lh: lh, coverage: cov}
}

// Owned returns owner's packet id (see OwnedPacket).
func (s *Service) Owned(ctx context.Context, id, owner string) (sqlc.Packet, error) {
	return OwnedPacket(ctx, sqlc.New(s.pool), id, owner)
}

// normalized is a validated PacketInput with defaults applied, ready to store.
type normalized struct {
	title, formatType   string
	allowNodeAsDelivery bool
	radiusMeters        int32
	minBasketValue      pgtype.Numeric
	merchant            *Merchant // nil: a packet from before merchant packets
	items               []sqlc.InsertPacketItemParams
}

// merchantColumns are the packet's merchant columns (all nil without one).
func (n normalized) merchantColumns() (bppID, providerID, name *string) {
	if n.merchant == nil {
		return nil, nil, nil
	}
	return &n.merchant.BppID, &n.merchant.ProviderID, &n.merchant.Name
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

// Create stores a new packet as DRAFT. When a buyer app is configured for
// coverage it also previews merchant coverage (warnings only -- activation
// is the separate Validate step), so a packet is never lost because the
// check is down.
func (s *Service) Create(ctx context.Context, owner, subject string, in PacketInput) (PacketWriteResponse, error) {
	return s.create(ctx, owner, subject, in, true)
}

// CreateForSeller stores a seller app's packet as DRAFT, without the
// coverage preview: the packet lists the seller's own products, which only
// the seller knows, and buyer apps get their live prices with discover.
func (s *Service) CreateForSeller(ctx context.Context, owner string, in PacketInput) (PacketWriteResponse, error) {
	return s.create(ctx, owner, owner, in, false)
}

func (s *Service) create(ctx context.Context, owner, subject string, in PacketInput, checkCoverage bool) (PacketWriteResponse, error) {
	n, err := normalize(in)
	if err != nil {
		return PacketWriteResponse{}, err
	}

	// Coverage preview runs before any DB transaction: never hold a
	// transaction open across an HTTP call (spec §5.2).
	var (
		coverage *coverage.Result
		warnings = []string{}
	)
	if checkCoverage {
		coverage, warnings = s.previewCoverage(ctx, n)
	}

	var created sqlc.Packet
	for attempt := 1; ; attempt++ {
		id, err := idgen.NewPacketID()
		if err != nil {
			return PacketWriteResponse{}, err
		}
		created, err = s.insertPacket(ctx, id, owner, subject, n)
		if err == nil {
			break
		}
		if isUniqueViolation(err, "packet_pkey") && attempt < maxIDAttempts {
			continue
		}
		return PacketWriteResponse{}, err
	}

	s.lh.WithModule("packetsvc").LogActivity("packet created", map[string]any{
		"packet_id": created.ID, "app": owner, "by": subject, "status": created.Status,
	})
	return s.writeResponse(ctx, created, coverage, warnings)
}

func (s *Service) insertPacket(ctx context.Context, id, owner, subject string, n normalized) (sqlc.Packet, error) {
	var created sqlc.Packet
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := sqlc.New(tx)
		var err error
		bppID, providerID, name := n.merchantColumns()
		created, err = q.CreatePacket(ctx, sqlc.CreatePacketParams{
			ID:                  id,
			TenantID:            owner,
			Title:               n.title,
			FormatType:          n.formatType,
			AllowNodeAsDelivery: n.allowNodeAsDelivery,
			RadiusMeters:        n.radiusMeters,
			MinBasketValue:      n.minBasketValue,
			MerchantBppID:       bppID,
			MerchantProviderID:  providerID,
			MerchantName:        name,
			CreatedBy:           subject,
		})
		if err != nil {
			return err
		}
		return insertItems(ctx, q, id, n.items)
	})
	return created, err
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

// Get returns one packet, with items, whichever app created it: every
// buyer app can open every QR.
func (s *Service) Get(ctx context.Context, id string) (PacketResponse, error) {
	q := sqlc.New(s.pool)
	p, err := q.GetPacketByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return PacketResponse{}, ErrNotFound
	}
	if err != nil {
		return PacketResponse{}, err
	}
	return s.withItems(ctx, q, p)
}

// List returns one page of owner's packets (without items), newest first,
// optionally filtered by status.
func (s *Service) List(ctx context.Context, owner string, status *string, page, limit int) (PacketListResponse, error) {
	return s.list(ctx, &owner, status, page, limit)
}

// ListAll is List over every app's packets: the ION console sees them all.
func (s *Service) ListAll(ctx context.Context, status *string, page, limit int) (PacketListResponse, error) {
	return s.list(ctx, nil, status, page, limit)
}

// AppOf returns the app that created packet id (ErrNotFound if none).
func (s *Service) AppOf(ctx context.Context, id string) (string, error) {
	p, err := sqlc.New(s.pool).GetPacketByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return p.TenantID, nil
}

func (s *Service) list(ctx context.Context, owner *string, status *string, page, limit int) (PacketListResponse, error) {
	q := sqlc.New(s.pool)
	total, err := q.CountPackets(ctx, sqlc.CountPacketsParams{TenantID: owner, Status: status})
	if err != nil {
		return PacketListResponse{}, err
	}
	rows, err := q.ListPackets(ctx, sqlc.ListPacketsParams{
		TenantID:  owner,
		Status:    status,
		RowLimit:  int32(limit),
		RowOffset: int32((page - 1) * limit),
	})
	if err != nil {
		return PacketListResponse{}, err
	}
	out := PacketListResponse{Packets: make([]PacketResponse, 0, len(rows)), Total: total, Page: page, Limit: limit}
	for _, p := range rows {
		out.Packets = append(out.Packets, s.toResponse(p, nil))
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

// Update replaces a packet's fields and items if version still matches.
// Changing the items of an ACTIVE packet moves it back to DRAFT so it must
// be re-validated; other edits (title, label, radius, minimum order, ...)
// keep it live.
func (s *Service) Update(ctx context.Context, owner, subject, id string, version int32, in PacketInput) (PacketWriteResponse, error) {
	return s.update(ctx, owner, subject, id, version, in, true)
}

// UpdateForSeller replaces a seller app's packet if version still matches.
// It keeps the status (an ACTIVE packet stays ACTIVE) and runs no coverage
// check: the seller changes its own products, and buyer apps read prices
// and stock live.
func (s *Service) UpdateForSeller(ctx context.Context, owner, id string, version int32, in PacketInput) (PacketWriteResponse, error) {
	return s.update(ctx, owner, owner, id, version, in, false)
}

func (s *Service) update(ctx context.Context, owner, subject, id string, version int32, in PacketInput, checkCoverage bool) (PacketWriteResponse, error) {
	n, err := normalize(in)
	if err != nil {
		return PacketWriteResponse{}, err
	}

	q := sqlc.New(s.pool)
	current, err := OwnedPacket(ctx, q, id, owner)
	if err != nil {
		return PacketWriteResponse{}, err
	}
	if current.Status == StatusRetired {
		return PacketWriteResponse{}, ErrRetired
	}
	if current.Version != version {
		return PacketWriteResponse{}, ErrVersionConflict
	}
	currentItems, err := q.ListPacketItems(ctx, id)
	if err != nil {
		return PacketWriteResponse{}, err
	}

	var (
		cov      *coverage.Result
		warnings = []string{}
	)
	newStatus := current.Status
	if checkCoverage && coverageChanged(current, currentItems, n) {
		cov, warnings = s.previewCoverage(ctx, n)
		if current.Status == StatusActive {
			newStatus = StatusDraft
			warnings = append(warnings, "Products changed on a live packet: it is DRAFT again until validated (POST /api/v1/packets/"+id+"/validate).")
		}
	}

	var updated sqlc.Packet
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tq := sqlc.New(tx)
		var err error
		bppID, providerID, name := n.merchantColumns()
		updated, err = tq.UpdatePacket(ctx, sqlc.UpdatePacketParams{
			Title:               n.title,
			FormatType:          n.formatType,
			AllowNodeAsDelivery: n.allowNodeAsDelivery,
			RadiusMeters:        n.radiusMeters,
			MinBasketValue:      n.minBasketValue,
			MerchantBppID:       bppID,
			MerchantProviderID:  providerID,
			MerchantName:        name,
			Status:              newStatus,
			ID:                  id,
			TenantID:            owner,
			ExpectedVersion:     version,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Changed (or retired) between our read and this write.
			return ErrVersionConflict
		}
		if err != nil {
			return err
		}
		if err := tq.DeletePacketItems(ctx, id); err != nil {
			return err
		}
		return insertItems(ctx, tq, id, n.items)
	})
	if err != nil {
		return PacketWriteResponse{}, err
	}

	s.lh.WithModule("packetsvc").LogActivity("packet updated", map[string]any{
		"packet_id": id, "by": subject, "version": updated.Version, "status": updated.Status,
	})
	return s.writeResponse(ctx, updated, cov, warnings)
}

// coverageChanged reports whether n differs from the stored packet in
// anything that affects whether merchants can fulfil it: the merchant and
// the items. The radius applies around each buyer at scan time, and the
// minimum order to what the buyer chooses at checkout.
func coverageChanged(p sqlc.Packet, items []sqlc.PacketItem, n normalized) bool {
	if !sameMerchant(packetMerchant(p), n.merchant) || len(items) != len(n.items) {
		return true
	}
	type key struct{ matchType, matchValue, catalogID string }
	old := make(map[key]bool, len(items))
	for _, it := range items {
		old[key{it.MatchType, it.MatchValue, deref(it.CatalogID)}] = true
	}
	for _, it := range n.items {
		if !old[key{it.MatchType, it.MatchValue, deref(it.CatalogID)}] {
			return true
		}
	}
	return false
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

// Validate checks merchant coverage and moves a DRAFT or PAUSED packet to
// ACTIVE. Without a working coverage check it fails with
// CoverageUnavailableError, unless REQUIRE_COVERAGE_FOR_ACTIVATION=false, in
// which case it activates with a warning.
func (s *Service) Validate(ctx context.Context, owner, subject, id string, version int32) (PacketWriteResponse, error) {
	q := sqlc.New(s.pool)
	p, err := OwnedPacket(ctx, q, id, owner)
	if err != nil {
		return PacketWriteResponse{}, err
	}
	if err := checkTransition(p, version, StatusDraft, StatusPaused); err != nil {
		return PacketWriteResponse{}, err
	}
	items, err := q.ListPacketItems(ctx, id)
	if err != nil {
		return PacketWriteResponse{}, err
	}

	warnings := []string{}
	var checked *coverage.Result
	res, err := s.coverage.Check(ctx, coverageMerchant(packetMerchant(p)), coverageItems(items))
	if err != nil && !errors.Is(err, coverage.ErrNotConfigured) {
		s.lh.WithModule("packetsvc").Warn().Error(err).Log("coverage check failed")
	}
	switch {
	case err == nil:
		if !res.Covered() {
			return PacketWriteResponse{}, &CoverageError{Coverage: res}
		}
		checked = &res
	case s.cfg.RequireCoverageForActivation:
		return PacketWriteResponse{}, &CoverageUnavailableError{Err: coverageCause(err)}
	default:
		warnings = append(warnings, coverageWarning(err)+" Activated WITHOUT a merchant coverage check (REQUIRE_COVERAGE_FOR_ACTIVATION=false).")
	}

	updated, err := s.transition(ctx, owner, id, version, StatusActive, StatusDraft, StatusPaused)
	if err != nil {
		return PacketWriteResponse{}, err
	}
	s.lh.WithModule("packetsvc").LogActivity("packet activated", map[string]any{
		"packet_id": id, "by": subject, "coverage_checked": checked != nil,
	})
	return s.writeResponse(ctx, updated, checked, warnings)
}

// Publish moves a seller app's DRAFT or PAUSED packet to ACTIVE at once,
// without a coverage check: the seller vouches for its own catalog.
func (s *Service) Publish(ctx context.Context, owner, subject, id string, version int32) (PacketWriteResponse, error) {
	return s.simpleTransition(ctx, owner, subject, id, version, StatusActive, StatusDraft, StatusPaused)
}

// Pause takes an ACTIVE packet offline (scans show the inactive page).
func (s *Service) Pause(ctx context.Context, owner, subject, id string, version int32) (PacketWriteResponse, error) {
	return s.simpleTransition(ctx, owner, subject, id, version, StatusPaused, StatusActive)
}

// Retire permanently retires a packet; retired packets can't be edited or
// re-activated.
func (s *Service) Retire(ctx context.Context, owner, subject, id string, version int32) (PacketWriteResponse, error) {
	return s.simpleTransition(ctx, owner, subject, id, version, StatusRetired, StatusDraft, StatusActive, StatusPaused)
}

// Delete removes a packet with its items and scan history. A live (ACTIVE)
// packet must be paused or retired first, so a printed QR can't vanish by
// accident. Orders placed from it stay in the BAP (they copy the packet id).
func (s *Service) Delete(ctx context.Context, owner, subject, id string, version int32) error {
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := sqlc.New(tx)
		p, err := q.GetPacketForUpdate(ctx, sqlc.GetPacketForUpdateParams{ID: id, TenantID: owner})
		if errors.Is(err, pgx.ErrNoRows) {
			return missingPacket(ctx, q, id)
		}
		if err != nil {
			return err
		}
		if err := checkDeletable(p, version); err != nil {
			return err
		}
		if err := q.DeletePacketScans(ctx, id); err != nil {
			return err
		}
		n, err := q.DeletePacket(ctx, sqlc.DeletePacketParams{ID: id, TenantID: owner, ExpectedVersion: version})
		if err != nil {
			return err
		}
		if n == 0 {
			return ErrVersionConflict // unreachable while the row is locked; kept as a guard
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.lh.WithModule("packetsvc").LogActivity("packet deleted", map[string]any{"packet_id": id, "by": subject})
	return nil
}

// checkDeletable reports why p can't be deleted at version: a stale version,
// or a live (ACTIVE) packet, which must be paused or retired first.
func checkDeletable(p sqlc.Packet, version int32) error {
	if p.Version != version {
		return ErrVersionConflict
	}
	if p.Status == StatusActive {
		return ErrPacketActive
	}
	return nil
}

func (s *Service) simpleTransition(ctx context.Context, owner, subject, id string, version int32, to string, from ...string) (PacketWriteResponse, error) {
	updated, err := s.transition(ctx, owner, id, version, to, from...)
	if err != nil {
		return PacketWriteResponse{}, err
	}
	s.lh.WithModule("packetsvc").LogActivity("packet status changed", map[string]any{
		"packet_id": id, "by": subject, "status": to,
	})
	return s.writeResponse(ctx, updated, nil, []string{})
}

// transition applies a guarded, version-checked status change, explaining
// a no-op update as not-found / retired / version conflict / bad transition.
func (s *Service) transition(ctx context.Context, owner, id string, version int32, to string, from ...string) (sqlc.Packet, error) {
	q := sqlc.New(s.pool)
	updated, err := q.TransitionPacketStatus(ctx, sqlc.TransitionPacketStatusParams{
		NewStatus:       to,
		ID:              id,
		TenantID:        owner,
		ExpectedVersion: version,
		FromStatuses:    from,
	})
	if err == nil {
		return updated, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return sqlc.Packet{}, err
	}
	p, err := OwnedPacket(ctx, q, id, owner)
	if err != nil {
		return sqlc.Packet{}, err
	}
	if err := checkTransition(p, version, from...); err != nil {
		return sqlc.Packet{}, err
	}
	return sqlc.Packet{}, ErrVersionConflict
}

// checkTransition reports why p can't move out of its status at version.
func checkTransition(p sqlc.Packet, version int32, from ...string) error {
	if p.Version != version {
		return ErrVersionConflict
	}
	for _, f := range from {
		if p.Status == f {
			return nil
		}
	}
	if p.Status == StatusRetired {
		return ErrRetired
	}
	return ErrInvalidTransition
}

// ---------------------------------------------------------------------------
// Coverage helpers
// ---------------------------------------------------------------------------

// previewCoverageTimeout bounds the best-effort coverage preview on
// create/update: a Beckn discover through the buyer app can take a while,
// and POST /validate repeats the check anyway.
const previewCoverageTimeout = 10 * time.Second

// previewCoverage runs a best-effort coverage check for create/update. It
// never fails the write: problems become warnings.
func (s *Service) previewCoverage(ctx context.Context, n normalized) (*coverage.Result, []string) {
	items := make([]coverage.Item, 0, len(n.items))
	for _, it := range n.items {
		items = append(items, coverage.Item{MatchType: it.MatchType, MatchValue: it.MatchValue, DisplayName: it.DisplayName})
	}
	ctx, cancel := context.WithTimeout(ctx, previewCoverageTimeout)
	defer cancel()
	res, err := s.coverage.Check(ctx, coverageMerchant(n.merchant), items)
	if err != nil {
		if !errors.Is(err, coverage.ErrNotConfigured) {
			s.lh.WithModule("packetsvc").Warn().Error(err).Log("coverage preview failed")
		}
		return nil, []string{coverageWarning(err) + " Packet saved as DRAFT; validating it runs the check."}
	}
	warnings := []string{}
	if !res.Covered() {
		who := "No merchant on the network stocks every item"
		if n.merchant != nil {
			who = merchantLabel(n.merchant) + " doesn't sell every item"
		}
		warnings = append(warnings, who+" ("+strings.Join(res.MissingItems, ", ")+"); the packet can't be activated until it does.")
	}
	return &res, warnings
}

func coverageItems(items []sqlc.PacketItem) []coverage.Item {
	out := make([]coverage.Item, 0, len(items))
	for _, it := range items {
		out = append(out, coverage.Item{MatchType: it.MatchType, MatchValue: it.MatchValue, DisplayName: it.DisplayName})
	}
	return out
}

// merchantLabel names a merchant for messages.
func merchantLabel(m *Merchant) string {
	if m.Name != "" {
		return m.Name
	}
	return m.ProviderID
}

// packetMerchant is the stored packet's merchant, nil without one.
func packetMerchant(p sqlc.Packet) *Merchant {
	if p.MerchantBppID == nil || p.MerchantProviderID == nil {
		return nil
	}
	m := &Merchant{BppID: *p.MerchantBppID, ProviderID: *p.MerchantProviderID}
	if p.MerchantName != nil {
		m.Name = *p.MerchantName
	}
	return m
}

func sameMerchant(a, b *Merchant) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.BppID == b.BppID && a.ProviderID == b.ProviderID
}

func coverageMerchant(m *Merchant) *coverage.Merchant {
	if m == nil {
		return nil
	}
	return &coverage.Merchant{BppID: m.BppID, ProviderID: m.ProviderID}
}

func coverageCause(err error) error {
	if errors.Is(err, coverage.ErrNotConfigured) {
		return coverage.ErrNotConfigured
	}
	return coverage.ErrUnavailable
}

func coverageWarning(err error) string {
	if errors.Is(err, coverage.ErrNotConfigured) {
		return "Merchant coverage was not checked: COVERAGE_BAP_URL is not configured."
	}
	return "Merchant coverage was not checked: the buyer app is unreachable or timed out."
}

// ---------------------------------------------------------------------------
// Normalisation & mapping
// ---------------------------------------------------------------------------

// normalize applies defaults and the checks struct tags can't express.
// Struct-tag validation (wscutils.WscValidate) must already have passed.
func normalize(in PacketInput) (normalized, error) {
	n := normalized{
		title:               strings.TrimSpace(in.Title),
		formatType:          in.FormatType,
		allowNodeAsDelivery: in.AllowNodeAsDelivery == nil || *in.AllowNodeAsDelivery,
		radiusMeters:        in.RadiusMeters,
	}
	if n.formatType == "" {
		n.formatType = defaultFormatType
	}
	if n.radiusMeters == 0 {
		n.radiusMeters = defaultRadiusMeters
	}

	cents := in.MinBasketValue * 100
	if math.Abs(cents-math.Round(cents)) > 1e-6 {
		return normalized{}, &InputError{Code: errInvalidAmount, Field: "min_basket_value", Vals: []string{"max 2 decimals"}}
	}
	if err := n.minBasketValue.Scan(strconv.FormatFloat(in.MinBasketValue, 'f', 2, 64)); err != nil {
		return normalized{}, &InputError{Code: errInvalidAmount, Field: "min_basket_value"}
	}

	if m := in.Merchant; m != nil {
		n.merchant = &Merchant{BppID: strings.TrimSpace(m.BppID), ProviderID: strings.TrimSpace(m.ProviderID), Name: strings.TrimSpace(m.Name)}
		if n.merchant.BppID == "" {
			return normalized{}, &InputError{Code: "missing", Field: "merchant.bpp_id"}
		}
		if n.merchant.ProviderID == "" {
			return normalized{}, &InputError{Code: "missing", Field: "merchant.provider_id"}
		}
	}

	type itemKey struct{ matchType, matchValue, catalogID string }
	seen := make(map[itemKey]bool, len(in.Items))
	for i, it := range in.Items {
		value := strings.TrimSpace(it.MatchValue)
		field := fmt.Sprintf("items[%d].match_value", i)
		if value == "" {
			return normalized{}, &InputError{Code: "missing", Field: field}
		}
		if n.merchant != nil && it.MatchType != "ION_SKU" {
			return normalized{}, &InputError{Code: errNotMerchantProduct, Field: fmt.Sprintf("items[%d].match_type", i), Vals: []string{it.MatchType}}
		}
		if it.MatchType == "GTIN" && !validGTIN(value) {
			return normalized{}, &InputError{Code: errInvalidGTIN, Field: field, Vals: []string{value}}
		}
		var catalogID *string
		if it.CatalogID != nil {
			if id := strings.TrimSpace(*it.CatalogID); id != "" {
				catalogID = &id
			}
		}
		k := itemKey{it.MatchType, value, ""}
		if catalogID != nil {
			k.catalogID = *catalogID
		}
		if seen[k] {
			vals := []string{it.MatchType, value}
			if catalogID != nil {
				vals = append(vals, *catalogID)
			}
			return normalized{}, &InputError{Code: errDuplicateItem, Field: field, Vals: vals}
		}
		seen[k] = true
		item := sqlc.InsertPacketItemParams{
			MatchType:   it.MatchType,
			MatchValue:  value,
			DisplayName: strings.TrimSpace(it.DisplayName),
			SortOrder:   it.SortOrder,
			CatalogID:   catalogID,
		}
		if it.ImageURL != nil {
			if u := strings.TrimSpace(*it.ImageURL); u != "" {
				item.ImageUrl = &u
			}
		}
		if it.Price != nil {
			if err := item.Price.Scan(strconv.FormatFloat(*it.Price, 'f', 2, 64)); err != nil {
				return normalized{}, &InputError{Code: errInvalidAmount, Field: fmt.Sprintf("items[%d].price", i)}
			}
		}
		n.items = append(n.items, item)
	}
	return n, nil
}

// validGTIN checks a GTIN-8/12/13/14's length and GS1 check digit.
func validGTIN(s string) bool {
	switch len(s) {
	case 8, 12, 13, 14:
	default:
		return false
	}
	sum := 0
	for i := len(s) - 2; i >= 0; i-- {
		c := s[i]
		if c < '0' || c > '9' {
			return false
		}
		d := int(c - '0')
		// Weights alternate 3,1,3,... starting from the digit next to the check digit.
		if (len(s)-2-i)%2 == 0 {
			d *= 3
		}
		sum += d
	}
	check := s[len(s)-1]
	if check < '0' || check > '9' {
		return false
	}
	return (10-sum%10)%10 == int(check-'0')
}

func insertItems(ctx context.Context, q *sqlc.Queries, packetID string, items []sqlc.InsertPacketItemParams) error {
	for _, it := range items {
		it.PacketID = packetID
		if err := q.InsertPacketItem(ctx, it); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) writeResponse(ctx context.Context, p sqlc.Packet, cov *coverage.Result, warnings []string) (PacketWriteResponse, error) {
	resp, err := s.withItems(ctx, sqlc.New(s.pool), p)
	if err != nil {
		return PacketWriteResponse{}, err
	}
	if warnings == nil {
		warnings = []string{}
	}
	return PacketWriteResponse{Packet: resp, Coverage: cov, Warnings: warnings}, nil
}

func (s *Service) withItems(ctx context.Context, q *sqlc.Queries, p sqlc.Packet) (PacketResponse, error) {
	items, err := q.ListPacketItems(ctx, p.ID)
	if err != nil {
		return PacketResponse{}, err
	}
	out := make([]PacketItemResponse, 0, len(items))
	for _, it := range items {
		r := PacketItemResponse{
			ID: it.ID, MatchType: it.MatchType, MatchValue: it.MatchValue, DisplayName: it.DisplayName,
			SortOrder: it.SortOrder, ImageURL: it.ImageUrl, CatalogID: it.CatalogID,
		}
		if f, err := it.Price.Float64Value(); err == nil && f.Valid {
			r.Price = &f.Float64
		}
		out = append(out, r)
	}
	return s.toResponse(p, out), nil
}

func (s *Service) toResponse(p sqlc.Packet, items []PacketItemResponse) PacketResponse {
	minBasket, _ := p.MinBasketValue.Float64Value()
	return PacketResponse{
		ID:                  p.ID,
		TenantID:            p.TenantID,
		Title:               p.Title,
		FormatType:          p.FormatType,
		AllowNodeAsDelivery: p.AllowNodeAsDelivery,
		RadiusMeters:        p.RadiusMeters,
		MinBasketValue:      minBasket.Float64,
		Status:              p.Status,
		Version:             p.Version,
		CreatedBy:           p.CreatedBy,
		CreatedAt:           p.CreatedAt,
		UpdatedAt:           p.UpdatedAt,
		DeepLinkURL:         s.cfg.DeepLinkURL(p.ID),
		Merchant:            packetMerchant(p),
		Items:               items,
	}
}

func isUniqueViolation(err error, constraint string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == pgUniqueViolation && pgErr.ConstraintName == constraint
}
