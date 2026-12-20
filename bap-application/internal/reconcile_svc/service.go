// Package reconcilesvc is the BAP side of ION settlement reconciliation (ION
// Release 2 core/api/v2.0.0/ion-additional.yaml in ion-specs; see
// exchange.go). The BAP always sends /reconcile and receives /on_reconcile:
// it proposes its figures for contracts that are due (PROPOSE), answers a
// BPP's proposal with its own figures (RESPOND), and finalises an exchange it
// started once the BPP agrees (FINAL). Only FINAL makes a settlement agreed.
// The buyer's payment is held at the PJP; once a settlement is agreed SEAM
// has the PJP pay it out, reading the agreement from the message log --
// nothing about the payout is recorded here.
package reconcilesvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
	"github.com/ion/winroom/bap/internal/config"
	"github.com/ion/winroom/bap/internal/settlement"
)

const (
	actionReconcile   = dbsqlc.BecknAction("reconcile")
	actionOnReconcile = dbsqlc.BecknAction("on_reconcile")

	// Exchange directions: INBOUND is an exchange a BPP started (its
	// /on_reconcile PROPOSE), OUTBOUND one this BAP started (its /reconcile
	// PROPOSE).
	directionInbound  = "INBOUND"
	directionOutbound = "OUTBOUND"

	// selfRole is this participant's role: the BAP sends /reconcile and
	// receives /on_reconcile.
	selfRole = RoleBAP

	// Delivery states of a stored message.
	deliverySending  = "SENDING"
	deliverySent     = "SENT"
	deliveryFailed   = "FAILED"
	deliveryReceived = "RECEIVED"

	// deliveryAttempts is how often a message is tried before it is left
	// FAILED (to be resent with the same identity by the next send).
	deliveryAttempts = 3
)

// defaultTerms are the payout terms assumed for a contract whose seller
// stated none (a contract agreed before the terms were carried).
var defaultTerms = Terms{Basis: "AFTER_DELIVERY", Window: "P1D"}

// terms are defaultTerms with this BAP's own payout account (see
// Terms.Account).
func (s *Service) terms() Terms {
	t := defaultTerms
	t.Account, t.SelfID = s.account(), s.cfg.BapID
	return t
}

// account is this BAP's payout account (for the finder fee).
func (s *Service) account() map[string]any {
	return map[string]any{
		"holderRole":    "BAP",
		"bankCode":      s.cfg.SettlementBankCode,
		"accountNumber": s.cfg.SettlementAccountNumber,
		"accountName":   s.cfg.SettlementAccountName,
	}
}

// ErrNothingDue is returned when no contract with a BPP is due.
var ErrNothingDue = errors.New("no contracts are due for reconciliation with this seller")

type Service struct {
	pool       *pgxpool.Pool
	cfg        *config.Config
	lh         *logharbour.Logger
	httpClient *http.Client
	// retryDelays are the waits between delivery attempts.
	retryDelays []time.Duration
}

func NewService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Service {
	return &Service{pool: pool, cfg: cfg, lh: lh, httpClient: &http.Client{Timeout: 60 * time.Second},
		retryDelays: []time.Duration{2 * time.Second, 5 * time.Second}}
}

// Context is a Beckn context.
type Context struct {
	Version       string `json:"version"`
	Action        string `json:"action"`
	Timestamp     string `json:"timestamp"`
	MessageID     string `json:"messageId"`
	TransactionID string `json:"transactionId"`
	BapID         string `json:"bapId"`
	BapURI        string `json:"bapUri"`
	BppID         string `json:"bppId"`
	BppURI        string `json:"bppUri"`
	SenderID      string `json:"senderId,omitempty"`
	ReceiverID    string `json:"receiverId,omitempty"`
	TTL           string `json:"ttl,omitempty"`
	NetworkID     string `json:"networkId"`
}

// Request is an inbound /on_reconcile (ION Release 2), as the API docs
// show it.
type Request struct {
	Context Context `json:"context"`
	Message struct {
		SettlementDate string `json:"settlementDate" format:"date"`
		// The batch's order date (Asia/Jakarta); every settlement has it.
		OrderDate string `json:"orderDate" format:"date"`
		Phase     string `json:"phase" enums:"PROPOSE,RESPOND,FINAL"`
		// Who started the current proposal sequence.
		InitiatedBy string `json:"initiatedBy" enums:"BAP,BPP"`
		// The message a RESPOND or FINAL answers.
		InReplyToMessageID   string `json:"inReplyToMessageId,omitempty"`
		ReconciliationStatus string `json:"reconciliationStatus" enums:"PENDING,DISPUTED,AGREED"`
		// Contracts with their settlements' settlementAttributes figures
		// (orderAmount, commission, withholding, refund, netPayable, accord,
		// dispute, ...).
		Contracts         []any          `json:"contracts" swaggertype:"array,object"`
		SettlementSummary map[string]any `json:"settlementSummary"`
	} `json:"message"`
}

// Verdict is one contract's outcome, as stored on the batch. Accord is true
// only once the settlement is agreed (FINAL); Matched when both sides'
// figures match and the FINAL is still to come.
type Verdict struct {
	ContractID   string         `json:"contractId"`
	SettlementID string         `json:"settlementId"`
	Accord       bool           `json:"accord"`
	Matched      bool           `json:"matched,omitempty"`
	Dispute      map[string]any `json:"dispute,omitempty"`
	NetPayable   float64        `json:"netPayable"`
	Commission   float64        `json:"commission"`
}

// verdicts are the per-settlement outcomes of an answer. final: the
// settlements are agreed (FINAL), not only matched.
func verdicts(list []Entry, final bool) []Verdict {
	out := make([]Verdict, 0, len(list))
	for _, e := range list {
		matched := accepted(e.Bag)
		out = append(out, Verdict{ContractID: e.ContractID, SettlementID: e.SettlementID,
			Accord: matched && final, Matched: matched && !final, Dispute: asMap(e.Bag["dispute"]),
			NetPayable: num(asMap(e.Bag["netPayable"])["value"]), Commission: num(asMap(e.Bag["commission"])["value"])})
	}
	return out
}

// stored is this BAP's latest copy of a contract.
type stored struct {
	txnID    uuid.UUID
	id       string
	contract map[string]any
}

// DueContract is one of this BAP's contracts with a BPP whose settlement is
// not yet agreed, and when it falls due.
type DueContract struct {
	ContractID           string `json:"contract_id"`
	TransactionID        string `json:"transaction_id" format:"uuid"`
	BppID                string `json:"bpp_id"`
	BppURI               string `json:"bpp_uri"`
	Status               string `json:"status" enums:"SELECT_SENT,QUOTE_RECEIVED,INIT_SENT,INIT_RECEIVED,CONFIRM_SENT,CONFIRMED,CANCELLED,COMPLETE,STATUS_SENT,CANCEL_SENT,UPDATE_SENT,RATE_SENT,SUPPORT_SENT,DISCOVER_SENT,DISCOVER_RECEIVED"`
	ReconciliationStatus string `json:"reconciliation_status,omitempty"`
	// ReconciliationID is the batch the contract was last in.
	ReconciliationID string `json:"reconciliation_id,omitempty"`
	// InNextBatch: the contract goes in this BAP's next /reconcile (see
	// nextBatch).
	InNextBatch bool `json:"in_next_batch"`
	// Selectable: the operator can choose the contract for a /reconcile (due
	// or disputed; see choose).
	Selectable bool `json:"selectable"`
	// CreatedAt is when the contract was created: its first snapshot.
	CreatedAt *time.Time `json:"created_at" format:"date-time" extensions:"x-nullable"`
	// LastResult: for a contract its last batch didn't reconcile (disputed,
	// or sent before its settlement window), how it fared there.
	LastResult *Result    `json:"last_result,omitempty"`
	BasisEvent string     `json:"basis_event"`
	DueAt      *time.Time `json:"due_at" format:"date-time" extensions:"x-nullable"`
	Due        bool       `json:"due"`
	// Adjustments are refunds made after the payment was agreed, reconciled
	// as settlements of their own. AdjustmentOnly: the payment is agreed and
	// only these remain.
	Adjustments    []Adjustment `json:"adjustments,omitempty"`
	AdjustmentOnly bool         `json:"adjustment_only,omitempty"`
	*Figures

	own stored
	// windowDue: the settlement window has passed (Due before
	// RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW=false makes everything due).
	windowDue bool
}

// entries are the settlements d sends in a PROPOSE: the payment with this
// participant's figures (unless it is agreed already) and each adjustment.
func (d DueContract) entries() []Entry {
	var out []Entry
	if !d.AdjustmentOnly {
		out = append(out, Entry{ContractID: d.ContractID, SettlementID: d.SettlementID,
			ConsiderationID: nonEmpty(d.ConsiderationID), Bag: d.Figures.bag()})
	}
	for _, a := range d.Adjustments {
		b := adjustmentBag(a, d.Figures)
		b["dueDate"] = settlement.Date(time.Now())
		out = append(out, Entry{ContractID: d.ContractID, SettlementID: a.SettlementID, Bag: b})
	}
	return out
}

// proposal is d as a PROPOSE carries it.
func (d DueContract) proposal() map[string]any {
	return snapshotOf(d.own.contract, d.entries())
}

// settlementIDs are the settlements d's proposal covers: the payment and its
// pre-payout refunds, unless the payment is agreed already, and any
// adjustments.
func (d DueContract) settlementIDs() []string {
	var ids []string
	if !d.AdjustmentOnly {
		ids = append([]string{d.SettlementID}, d.RefundSettlementIDs...)
	}
	for _, a := range d.Adjustments {
		ids = append(ids, a.SettlementID)
	}
	return ids
}

// Contracts lists this BAP's contracts whose settlement is not yet agreed
// (due ones first), optionally only those with one BPP.
func (s *Service) Contracts(ctx context.Context, bppID string, now time.Time) ([]DueContract, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT t.transaction_id, COALESCE(t.bpp_id, ''), COALESCE(t.bpp_uri, ''), t.status::text,
		       s.contract_id, s.contract, s.created_at,
		       (SELECT min(created_at) FROM contract_snapshots f WHERE f.transaction_id = t.transaction_id),
		       (SELECT min(created_at) FROM contract_snapshots d WHERE d.transaction_id = t.transaction_id
		          AND (d.contract->'performance' @> '[{"status":{"code":"Delivered"}}]'
		            OR d.contract->'performance' @> '[{"status":{"code":"DELIVERED"}}]'))
		  FROM transactions t
		  JOIN LATERAL (SELECT contract_id, contract, created_at FROM contract_snapshots
		                 WHERE transaction_id = t.transaction_id ORDER BY created_at DESC LIMIT 1) s ON TRUE
		 WHERE t.status IN ('CONFIRMED', 'CANCELLED', 'COMPLETE', 'UPDATE_SENT', 'CANCEL_SENT', 'STATUS_SENT')
		   AND ($1 = '' OR t.bpp_id = $1)`, bppID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DueContract
	for rows.Next() {
		var d DueContract
		var txn uuid.UUID
		var contractID *string
		var raw json.RawMessage
		var snapAt time.Time
		var deliveredAt *time.Time
		if err := rows.Scan(&txn, &d.BppID, &d.BppURI, &d.Status, &contractID, &raw, &snapAt, &d.CreatedAt, &deliveredAt); err != nil {
			return nil, err
		}
		var contract map[string]any
		if json.Unmarshal(unwrap(raw), &contract) != nil || contract == nil || contractID == nil {
			continue
		}
		contract["id"] = *contractID
		d.ContractID, d.TransactionID = *contractID, txn.String()
		d.own = stored{txnID: txn, id: *contractID, contract: contract}
		if !assess(&d, deliveredAt, snapAt, now) {
			continue
		}
		d.Figures.Accounts = settlement.Allocate(withAccount(d.Figures.Accounts, s.account()), "BAP", s.cfg.BapID, d.Commission)
		if !d.AdjustmentOnly {
			d.windowDue = d.Due
		}
		if s.cfg.ReconcileBeforeWindow { // RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW=false
			d.Due = true
		}
		out = append(out, d)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Due != out[j].Due {
			return out[i].Due
		}
		if out[i].DueAt == nil || out[j].DueAt == nil {
			return out[j].DueAt == nil && out[i].DueAt != nil
		}
		return out[i].DueAt.Before(*out[j].DueAt)
	})
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	s.attachResults(ctx, out)
	return out, nil
}

// assess fills d's figures and due time; false when there is nothing to
// reconcile: no payment, or it is in an exchange (PENDING, or MATCHED and
// waiting for the FINAL), or it is agreed with no refund since.
func assess(d *DueContract, deliveredAt *time.Time, snapAt, now time.Time) bool {
	payment := paymentOf(d.own.contract)
	if payment == nil {
		return false
	}
	pa := asMap(payment["settlementAttributes"])
	switch status := str(pa["reconciliationStatus"]); status {
	case statusAgreed, "ADJUSTED":
		// Agreed: never reconciled again. A refund made since is an
		// adjustment settlement of its own, due at once.
		adj := adjustments(d.own.contract)
		if len(adj) == 0 {
			return false
		}
		f, err := contractFigures(d.own.contract, defaultTerms)
		if err != nil {
			return false
		}
		if d.CreatedAt != nil {
			f.OrderDate = settlement.OrderDate(*d.CreatedAt)
		}
		d.Figures, d.Adjustments, d.AdjustmentOnly = f, adj, true
		d.ReconciliationStatus = status
		d.BasisEvent, d.Due, d.windowDue = "refunded after agreement", true, true
		return true
	case statusPending, stateMatched:
		return false
	default:
		d.ReconciliationStatus = status
		d.ReconciliationID = str(pa["reconciliationId"])
	}
	f, err := contractFigures(d.own.contract, defaultTerms)
	if err != nil {
		return false
	}
	d.Figures = f
	if d.CreatedAt != nil {
		f.OrderDate = settlement.OrderDate(*d.CreatedAt)
	}
	// When each payout term falls due; the contract falls due at the latest.
	var paid *time.Time
	if paidAt, err := time.Parse(time.RFC3339, str(pa["paidAt"])); err == nil {
		paid = &paidAt
	}
	cancelled := str(asMap(d.own.contract["status"])["code"]) == "CANCELLED" || d.Status == "CANCELLED"
	for _, t := range f.Terms {
		event, due, ok := termDue(t, paid, deliveredAt, cancelled, snapAt)
		if !ok {
			// A term whose due date isn't known yet.
			f.Basis, f.Window = t.Basis, t.Window
			d.BasisEvent, d.DueAt, d.Due = event, nil, false
			return true
		}
		if d.DueAt == nil || due.After(*d.DueAt) {
			f.Basis, f.Window = t.Basis, t.Window
			d.BasisEvent, d.DueAt = event, &due
		}
	}
	d.Due = d.DueAt != nil && !now.Before(*d.DueAt)
	if d.DueAt != nil {
		f.DueDate = settlement.Date(*d.DueAt)
	}
	return true
}

// termDue is when a payout term falls due: what starts its clock and the due
// time; ok is false while that isn't known -- the event hasn't happened, or
// (AFTER_RETURN_WINDOW) this BAP doesn't track the seller's return windows
// and leaves the contract to the seller to reconcile.
func termDue(t settlement.Term, paidAt, deliveredAt *time.Time, cancelled bool, snapAt time.Time) (event string, due time.Time, ok bool) {
	var at *time.Time
	switch {
	case t.Basis == "ON_CONFIRMATION" && paidAt != nil:
		event, at = "confirmed", paidAt
	case deliveredAt != nil:
		if t.Basis == "AFTER_RETURN_WINDOW" {
			return "awaiting return window", time.Time{}, false
		}
		event, at = "delivered", deliveredAt
	case cancelled:
		event, at = "cancelled", &snapAt
	default:
		return "awaiting delivery", time.Time{}, false
	}
	window, err := parseISODuration(t.Window)
	if err != nil {
		window = 0
	}
	return event, at.Add(window), true
}

// Send proposes this BAP's figures to a BPP: the selected contracts, or by
// default the unresolved settlements of an exchange this BAP started (again
// in that exchange) or else every contract with it due now; see choose. One
// PROPOSE goes out per order date, each its own exchange. Messages of earlier
// exchanges that were not delivered are sent again first, unchanged.
func (s *Service) Send(ctx context.Context, bppID string, selected []string) ([]*BatchView, error) {
	s.resendUndelivered(ctx, bppID)

	now := time.Now().UTC()
	all, err := s.Contracts(ctx, bppID, now)
	if err != nil {
		return nil, err
	}
	var due []DueContract
	for _, d := range all {
		if selectable(d) {
			due = append(due, d)
		}
	}
	resendID, due := choose(due, s.cfg.BapID, selected)
	if len(due) == 0 {
		return nil, ErrNothingDue
	}
	bppURI := ""
	for _, d := range all {
		if bppURI == "" {
			bppURI = d.BppURI
		}
	}
	var batches []*BatchView
	var sendErr error
	for _, group := range byOrderDate(due) {
		b, err := s.propose(ctx, bppID, bppURI, resendID, group, all, now)
		if b != nil {
			batches = append(batches, b)
		}
		if err != nil {
			if b == nil {
				return batches, err
			}
			sendErr = err
		}
		resendID = "" // only one order date can continue the earlier exchange
	}
	return batches, sendErr
}

// byOrderDate splits contracts into one group per order date, oldest first.
func byOrderDate(due []DueContract) [][]DueContract {
	groups := map[string][]DueContract{}
	for _, d := range due {
		groups[d.OrderDate] = append(groups[d.OrderDate], d)
	}
	dates := make([]string, 0, len(groups))
	for d := range groups {
		dates = append(dates, d)
	}
	sort.Strings(dates)
	out := make([][]DueContract, 0, len(dates))
	for _, d := range dates {
		out = append(out, groups[d])
	}
	return out
}

// propose sends one PROPOSE for contracts of one order date: in the exchange
// resendID when it continues one of the same order date (referencing its last
// response), otherwise in a new exchange.
func (s *Service) propose(ctx context.Context, bppID, bppURI, resendID string, due, all []DueContract, now time.Time) (*BatchView, error) {
	orderDate := due[0].OrderDate
	date := settlement.Date(now)
	id, txnID, inReplyTo := "", "", ""
	if resendID != "" {
		var exOrderDate string
		if s.pool.QueryRow(ctx, `SELECT COALESCE(transaction_id, ''), COALESCE(order_date::text, '') FROM reconciliations WHERE id = $1`,
			resendID).Scan(&txnID, &exOrderDate) == nil && exOrderDate == orderDate {
			id = resendID
			_ = s.pool.QueryRow(ctx, `
				SELECT message_id FROM reconciliation_messages
				 WHERE reconciliation_id = $1 AND direction = $2 AND phase = $3
				 ORDER BY created_at DESC LIMIT 1`, id, directionInbound, PhaseRespond).Scan(&inReplyTo)
		} else {
			txnID = ""
		}
	}
	if id == "" {
		id = reconciliationID(now, s.cfg.BapID, s.idTaken(ctx))
	}
	if txnID == "" {
		txnID = uuid.New().String()
	}
	contracts := make([]any, 0, len(due))
	for _, d := range due {
		contracts = append(contracts, d.proposal())
	}
	summary := summaryOf(s.cfg.BapID, bppID, date, contracts)
	summary.OrderDayCounts = s.orderDayCounts(ctx, bppID, due, all)
	ex := exchange{id: id, txnID: txnID, bppID: bppID, bppURI: bppURI, initiatedBy: selfRole, orderDate: orderDate}
	msgID, body := s.build(ex, PhasePropose, inReplyTo, statusPending, date, contracts, summary)
	sj, _ := json.Marshal(summary)

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `
		INSERT INTO reconciliations (id, direction, bpp_id, settlement_date, status, claimed_summary,
		                             request_message_id, request_payload, transaction_id,
		                             phase, initiated_by, order_date, last_message_id)
		VALUES ($1, $2, $3, $4::date, 'SENDING', $5, $6, $7, $8, $9, $10, $11::date, $12)
		ON CONFLICT (id) DO UPDATE SET status = 'SENDING', settlement_date = EXCLUDED.settlement_date,
		    claimed_summary = EXCLUDED.claimed_summary, computed_summary = NULL, contracts = NULL,
		    request_message_id = EXCLUDED.request_message_id, request_payload = EXCLUDED.request_payload,
		    response_payload = NULL, transaction_id = EXCLUDED.transaction_id, phase = EXCLUDED.phase,
		    initiated_by = EXCLUDED.initiated_by, order_date = EXCLUDED.order_date,
		    last_message_id = EXCLUDED.last_message_id, error_message = NULL, updated_at = NOW()`,
		id, directionOutbound, bppID, date, sj, uuidOf(msgID), body, txnID, PhasePropose, selfRole, orderDate, msgID); err != nil {
		return nil, fmt.Errorf("record batch: %w", err)
	}
	if err := storeMessage(ctx, tx, id, txnID, msgID, directionOutbound, PhasePropose, selfRole, inReplyTo, orderDate, body, "", deliverySending); err != nil {
		return nil, err
	}
	for _, d := range due {
		if err := stampOwn(ctx, tx, d.own, d.settlementIDs(), id, statusPending); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	sendErr := s.deliver(ctx, id, msgID)
	status := "SENT"
	var errMsg *string
	if sendErr == nil {
		if _, err := s.pool.Exec(ctx, `UPDATE reconciliations SET status = 'SENT', updated_at = NOW() WHERE id = $1 AND status = 'SENDING'`, id); err != nil {
			return nil, err
		}
		_ = s.pool.QueryRow(ctx, `SELECT status FROM reconciliations WHERE id = $1`, id).Scan(&status)
	} else {
		status = "FAILED"
		e := sendErr.Error()
		errMsg = &e
		if err := s.revert(ctx, id, due, e); err != nil {
			return nil, err
		}
	}
	b := &BatchView{ID: id, TransactionID: txnID, Direction: directionOutbound, SettlementDate: date, OrderDate: orderDate,
		Status: status, Phase: PhasePropose, InitiatedBy: selfRole, ClaimedSummary: sj, RequestPayload: body,
		ErrorMessage: errMsg, CreatedAt: now}
	b.Step, _ = describe(*b, map[bool]string{true: deliverySent, false: deliveryFailed}[sendErr == nil])
	if sendErr != nil {
		return b, fmt.Errorf("reconcile not delivered: %w", sendErr)
	}
	return b, nil
}

// exchange is what a message of one exchange needs in its context.
type exchange struct {
	id, txnID, bppID, bppURI string
	initiatedBy, orderDate   string
}

// build is this BAP's /reconcile of an exchange: a fresh messageId, the
// phase, the message it answers, and the figures.
func (s *Service) build(ex exchange, phase, inReplyTo, status, settlementDate string, contracts []any, summary Summary) (msgID string, body []byte) {
	msgID = uuid.New().String()
	message := map[string]any{
		"settlementDate":       settlementDate,
		"orderDate":            ex.orderDate,
		"phase":                phase,
		"initiatedBy":          ex.initiatedBy,
		"reconciliationStatus": status,
		"contracts":            contracts,
		"settlementSummary":    summary,
	}
	if inReplyTo != "" {
		message["inReplyToMessageId"] = inReplyTo
	}
	rc := s.contextFor(ex, msgID)
	body, _ = json.Marshal(map[string]any{"context": rc, "message": message})
	return msgID, body
}

// contextFor is the context of this BAP's message msgID in an exchange.
func (s *Service) contextFor(ex exchange, msgID string) Context {
	return Context{
		Version: "2.0.0", Action: actionOf(selfRole), Timestamp: time.Now().UTC().Format(time.RFC3339),
		MessageID: msgID, TransactionID: ex.txnID,
		BapID: s.cfg.BapID, BapURI: s.cfg.BapURI, BppID: ex.bppID, BppURI: ex.bppURI,
		SenderID: s.cfg.BapID, ReceiverID: ex.bppID, TTL: "PT30S", NetworkID: s.cfg.NetworkID,
	}
}

// storeMessage records a message of an exchange.
func storeMessage(ctx context.Context, tx pgx.Tx, reconID, txnID, msgID, direction, phase, initiatedBy, inReplyTo, orderDate string,
	body []byte, signature, delivery string) error {
	if _, err := tx.Exec(ctx, `
		INSERT INTO reconciliation_messages (reconciliation_id, transaction_id, message_id, action, direction, phase,
		                                     initiated_by, in_reply_to_message_id, order_date, payload, payload_digest,
		                                     signature, delivery_status)
		VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), NULLIF($7, ''), NULLIF($8, ''), NULLIF($9, '')::date, $10, $11, NULLIF($12, ''), $13)`,
		reconID, txnID, msgID, actionFor(direction), direction, phase, initiatedBy, inReplyTo, orderDate, body, digest(body),
		signature, delivery); err != nil {
		return fmt.Errorf("record message %s: %w", msgID, err)
	}
	return nil
}

// actionFor is the action of a message this BAP sent (OUTBOUND) or received.
func actionFor(direction string) string {
	if direction == directionOutbound {
		return actionOf(selfRole)
	}
	return actionOf(otherRole(selfRole))
}

// deliver sends a stored outbound message through the onix BAP caller,
// trying deliveryAttempts times, and records the ACK or the failure. A
// message already delivered is not sent again.
func (s *Service) deliver(ctx context.Context, reconID, msgID string) error {
	var body []byte
	var status string
	if err := s.pool.QueryRow(ctx, `
		SELECT payload, delivery_status FROM reconciliation_messages WHERE direction = $1 AND message_id = $2`,
		directionOutbound, msgID).Scan(&body, &status); err != nil {
		return fmt.Errorf("message %s not found: %w", msgID, err)
	}
	if status == deliverySent {
		return nil
	}
	var env struct {
		Context Context `json:"context"`
	}
	_ = json.Unmarshal(body, &env)
	txn, _ := uuid.Parse(env.Context.TransactionID)
	var respBody []byte
	var err error
	tries := 0
	for attempt := 0; attempt < deliveryAttempts; attempt++ {
		if attempt > 0 {
			select {
			case <-time.After(s.delay(attempt - 1)):
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		tries++
		respBody, err = s.post(ctx, actionOf(selfRole), body)
		s.logMessage(ctx, messageLog{txn: txn, msgID: uuidOf(msgID), action: actionReconcile, dir: dbsqlc.MessageDirectionOUTBOUND,
			url: s.cfg.BapCallerURL + "/reconcile", context: env.Context, payload: body, response: respBody, err: err})
		if err == nil {
			break
		}
	}
	var ack json.RawMessage
	if json.Valid(respBody) {
		ack = respBody
	}
	delivery, errText := deliverySent, ""
	if err != nil {
		delivery, errText = deliveryFailed, err.Error()
	}
	if _, dbErr := s.pool.Exec(ctx, `
		UPDATE reconciliation_messages
		   SET delivery_status = $3, ack_payload = $4, error_message = NULLIF($5, ''), attempts = attempts + $6, updated_at = NOW()
		 WHERE direction = $1 AND message_id = $2`,
		directionOutbound, msgID, delivery, ack, errText, tries); dbErr != nil {
		return dbErr
	}
	if err != nil {
		_, _ = s.pool.Exec(ctx, `UPDATE reconciliations SET error_message = $2, updated_at = NOW() WHERE id = $1`, reconID, errText)
	}
	return err
}

func (s *Service) delay(i int) time.Duration {
	if i < len(s.retryDelays) {
		return s.retryDelays[i]
	}
	if len(s.retryDelays) > 0 {
		return s.retryDelays[len(s.retryDelays)-1]
	}
	return 0
}

func (s *Service) deliverLogged(ctx context.Context, reconID, msgID string) {
	if err := s.deliver(ctx, reconID, msgID); err != nil {
		s.lh.WithModule("reconcile_svc").Err().Error(err).Log("reconcile not delivered")
	}
}

// resendUndelivered sends again, unchanged, this BAP's RESPOND and FINAL
// messages to a BPP that were not delivered: a lost FINAL is retried with the
// same identity until the BPP acknowledges it. An undelivered PROPOSE is not
// resent: its settlements went back to be proposed again.
func (s *Service) resendUndelivered(ctx context.Context, bppID string) {
	rows, err := s.pool.Query(ctx, `
		SELECT m.reconciliation_id, m.message_id FROM reconciliation_messages m
		  JOIN reconciliations r ON r.id = m.reconciliation_id
		 WHERE r.bpp_id = $1 AND m.direction = $2 AND m.delivery_status <> $3
		   AND m.phase IN ('RESPOND', 'FINAL')
		 ORDER BY m.created_at`, bppID, directionOutbound, deliverySent)
	if err != nil {
		return
	}
	type pending struct{ reconID, msgID string }
	var list []pending
	for rows.Next() {
		var p pending
		if rows.Scan(&p.reconID, &p.msgID) == nil {
			list = append(list, p)
		}
	}
	rows.Close()
	for _, p := range list {
		if err := s.deliver(ctx, p.reconID, p.msgID); err != nil {
			s.lh.WithModule("reconcile_svc").Warn().Error(err).Log("undelivered reconciliation message still not delivered")
		}
	}
}

// idTaken reports whether a batch id is already used.
func (s *Service) idTaken(ctx context.Context) func(string) bool {
	return func(candidate string) bool {
		var exists bool
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM reconciliations WHERE id = $1)`, candidate).Scan(&exists)
		return exists
	}
}

// orderDayCounts is the settlementSummary's orderDayCounts for a batch to a
// BPP: for each order day of its contracts, this BAP's orders with the BPP
// created that day, and how many of them are not yet reconciled (open: every
// contract still to reconcile with it).
func (s *Service) orderDayCounts(ctx context.Context, bppID string, batch, open []DueContract) []OrderDayCount {
	var out []OrderDayCount
	seen := map[string]bool{}
	for _, d := range batch {
		day := d.OrderDate
		if day == "" || seen[day] {
			continue
		}
		seen[day] = true
		c := OrderDayCount{OrderDate: day}
		if err := s.pool.QueryRow(ctx, `
			SELECT count(*) FROM transactions t
			 WHERE t.bpp_id = $1
			   AND t.status IN ('CONFIRMED', 'CANCELLED', 'COMPLETE', 'UPDATE_SENT', 'CANCEL_SENT', 'STATUS_SENT')
			   AND ((SELECT min(created_at) FROM contract_snapshots f WHERE f.transaction_id = t.transaction_id)
			        AT TIME ZONE 'Asia/Jakarta')::date = $2::date`, bppID, day).Scan(&c.ReportedOrderCount); err != nil {
			continue
		}
		for _, o := range open {
			if o.BppID == bppID && o.OrderDate == day {
				c.RemainingOrderCount++
			}
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].OrderDate < out[j].OrderDate })
	return out
}

// revert marks an undelivered proposal FAILED and restores its contracts'
// earlier reconciliation state, so they go into the next batch.
func (s *Service) revert(ctx context.Context, id string, due []DueContract, reason string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `UPDATE reconciliations SET status = 'FAILED', error_message = $2, updated_at = NOW() WHERE id = $1`, id, reason); err != nil {
		return err
	}
	for _, d := range due {
		previous, prevStatus := "", d.ReconciliationStatus
		if prevStatus != "" {
			previous = str(asMap(asMap(paymentOf(d.own.contract))["settlementAttributes"])["reconciliationId"])
		}
		if d.AdjustmentOnly {
			previous, prevStatus = "", "" // the adjustments were not in any exchange
		}
		// stampOwn wrote a newer snapshot: restore on that one.
		own, err := s.latest(ctx, tx, d.ContractID)
		if err != nil {
			return err
		}
		if err := stampOwn(ctx, tx, *own, d.settlementIDs(), previous, prevStatus); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// ErrRejected wraps why an inbound message was refused: it is answered with
// a NACK and changes nothing.
var ErrRejected = errors.New("reconciliation message rejected")

func reject(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrRejected, fmt.Sprintf(format, args...))
}

// Receive applies a BPP's /on_reconcile -- its PROPOSE, its RESPOND to this
// BAP's proposal, its FINAL, or an error report -- and stores the message and
// its effect before returning, so the ACK follows a saved result. next, when
// not nil, sends this BAP's answer; call it after the ACK. An error wrapping
// ErrRejected means the message breaks the rules and is NACKed; any other
// error is a failure here.
//
// An exact retransmission (same messageId, same content) is acknowledged
// again without being applied twice; the same messageId with changed content
// is rejected.
func (s *Service) Receive(ctx context.Context, raw []byte, signature string) (next func(context.Context), err error) {
	m, err := parseMessage(raw)
	if err != nil {
		return nil, reject("%v", err)
	}
	if dup, nextDup, err := s.duplicate(ctx, m.Context.MessageID, raw); dup || err != nil {
		return nextDup, err
	}
	if err := checkInbound(m, selfRole, s.cfg.BapID); err != nil {
		return nil, reject("%v", err)
	}
	rc := ctxOf(m)
	txn, _ := uuid.Parse(rc.TransactionID)
	s.logMessage(ctx, messageLog{txn: txn, msgID: uuidOf(rc.MessageID), action: actionOnReconcile, dir: dbsqlc.MessageDirectionINBOUND,
		url: "/api/webhook/on_reconcile", context: rc, payload: raw})
	if m.Error != nil {
		return nil, s.onError(ctx, m, raw, signature)
	}
	switch m.Message.Phase {
	case PhasePropose:
		return s.onPropose(ctx, m, raw, signature)
	case PhaseRespond:
		return s.onRespond(ctx, m, raw, signature)
	default:
		return nil, s.onFinal(ctx, m, raw, signature)
	}
}

// ctxOf is a received message's context.
func ctxOf(m *Message) Context {
	c := m.Context
	return Context{Version: c.Version, Action: c.Action, MessageID: c.MessageID, TransactionID: c.TransactionID,
		BapID: c.BapID, BapURI: c.BapURI, BppID: c.BppID, BppURI: c.BppURI, SenderID: c.SenderID,
		ReceiverID: c.ReceiverID, TTL: c.TTL, NetworkID: c.NetworkID}
}

// duplicate reports whether an inbound messageId was received before. Same
// content: a retransmission, acknowledged again; next resends this BAP's
// answer to it if that was not delivered. Changed content: rejected.
func (s *Service) duplicate(ctx context.Context, msgID string, raw []byte) (dup bool, next func(context.Context), err error) {
	var reconID, stored string
	if err := s.pool.QueryRow(ctx, `
		SELECT reconciliation_id, payload_digest FROM reconciliation_messages WHERE direction = $1 AND message_id = $2`,
		directionInbound, msgID).Scan(&reconID, &stored); err != nil {
		return false, nil, nil
	}
	if stored != digest(raw) {
		return true, nil, reject("messageId %s was already received with different content", msgID)
	}
	var reply string
	if s.pool.QueryRow(ctx, `
		SELECT message_id FROM reconciliation_messages
		 WHERE direction = $1 AND in_reply_to_message_id = $2 AND delivery_status <> $3`,
		directionOutbound, msgID, deliverySent).Scan(&reply) == nil {
		return true, func(ctx context.Context) { s.deliverLogged(ctx, reconID, reply) }, nil
	}
	return true, nil, nil
}

// onPropose answers a BPP's PROPOSE: each settlement's figures against this
// BAP's own copy, accord per settlement, a RESPOND with this BAP's figures. A
// settlement answered accord true is MATCHED until the BPP's FINAL; a
// disputed one DISPUTED; a pending one is left to be proposed again.
// Contracts whose settlement window hasn't passed here are answered accord
// false, SETTLEMENT_WINDOW_NOT_REACHED: pending.
func (s *Service) onPropose(ctx context.Context, m *Message, raw []byte, signature string) (func(context.Context), error) {
	c, msg := m.Context, m.Message
	now := time.Now().UTC()

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, exOrderDate string
	existing := tx.QueryRow(ctx, `
		SELECT id, COALESCE(order_date::text, '') FROM reconciliations WHERE direction = $1 AND transaction_id = $2`,
		directionInbound, c.TransactionID).Scan(&id, &exOrderDate) == nil
	if existing {
		if exOrderDate != "" && exOrderDate != msg.OrderDate {
			return nil, reject("exchange %s is for orderDate %s, not %s", c.TransactionID, exOrderDate, msg.OrderDate)
		}
		var lastRespond string
		_ = tx.QueryRow(ctx, `
			SELECT message_id FROM reconciliation_messages
			 WHERE reconciliation_id = $1 AND direction = $2 AND phase = $3 ORDER BY created_at DESC LIMIT 1`,
			id, directionOutbound, PhaseRespond).Scan(&lastRespond)
		if msg.InReplyToMessageID != lastRespond {
			return nil, reject("a new proposal in exchange %s must reference this BAP's last response %s", c.TransactionID, lastRespond)
		}
	} else {
		if msg.InReplyToMessageID != "" {
			return nil, reject("inReplyToMessageId %s: there is no earlier exchange %s", msg.InReplyToMessageID, c.TransactionID)
		}
		id = reconciliationID(now, firstNonEmpty(c.SenderID, c.BppID), s.idTaken(ctx))
	}

	views := map[string]DueContract{}
	if list, err := s.Contracts(ctx, c.BppID, now); err == nil {
		for _, d := range list {
			views[d.ContractID] = d
		}
	}
	proposed := entries(msg.Contracts)
	var answers []Entry
	type stamp struct {
		ids   []string
		state string
	}
	stamps := map[string][]stamp{}
	for _, e := range proposed {
		bag, ids := s.verify(ctx, e, msg.SettlementDate, views)
		answers = append(answers, Entry{ContractID: e.ContractID, SettlementID: e.SettlementID, ConsiderationID: e.ConsiderationID, Bag: bag})
		if ids != nil {
			stamps[e.ContractID] = append(stamps[e.ContractID], stamp{ids, outcomeOf(bag)})
		}
	}
	answerOf := byKey(answers)
	replies := contractsOf(msg.Contracts, answers, func(e Entry) map[string]any { return answerOf[e.Key()].Bag })
	computed := summaryOf(s.cfg.BapID, c.BppID, msg.SettlementDate, replies)
	status := respondStatus(answers)
	ex := exchange{id: id, txnID: c.TransactionID, bppID: c.BppID, bppURI: c.BppURI, initiatedBy: msg.InitiatedBy, orderDate: msg.OrderDate}
	replyID, body := s.build(ex, PhaseRespond, c.MessageID, status, msg.SettlementDate, replies, computed)

	claimed, _ := json.Marshal(msg.SettlementSummary)
	comp, _ := json.Marshal(computed)
	vj, _ := json.Marshal(verdicts(answers, false))
	if _, err := tx.Exec(ctx, `
		INSERT INTO reconciliations (id, direction, bpp_id, settlement_date, status, claimed_summary, computed_summary,
		                             contracts, request_message_id, request_payload, response_payload, transaction_id,
		                             phase, initiated_by, order_date, last_message_id)
		VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::date, $16)
		ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, claimed_summary = EXCLUDED.claimed_summary,
		    computed_summary = EXCLUDED.computed_summary, contracts = EXCLUDED.contracts,
		    request_message_id = EXCLUDED.request_message_id, request_payload = EXCLUDED.request_payload,
		    response_payload = EXCLUDED.response_payload, phase = EXCLUDED.phase, initiated_by = EXCLUDED.initiated_by,
		    order_date = EXCLUDED.order_date, last_message_id = EXCLUDED.last_message_id, error_message = NULL, updated_at = NOW()`,
		id, directionInbound, c.BppID, msg.SettlementDate, status, claimed, comp, vj, uuidOf(c.MessageID), raw, body,
		c.TransactionID, PhaseRespond, msg.InitiatedBy, msg.OrderDate, replyID); err != nil {
		return nil, fmt.Errorf("record reconciliation: %w", err)
	}
	if err := storeMessage(ctx, tx, id, c.TransactionID, c.MessageID, directionInbound, PhasePropose, msg.InitiatedBy,
		msg.InReplyToMessageID, msg.OrderDate, raw, signature, deliveryReceived); err != nil {
		return nil, err
	}
	if err := storeMessage(ctx, tx, id, c.TransactionID, replyID, directionOutbound, PhaseRespond, msg.InitiatedBy,
		c.MessageID, msg.OrderDate, body, "", deliverySending); err != nil {
		return nil, err
	}
	for cid, list := range stamps {
		for _, st := range list {
			own, err := s.latest(ctx, tx, cid)
			if err != nil {
				return nil, err
			}
			if err := stampOwn(ctx, tx, *own, st.ids, id, st.state); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return func(ctx context.Context) { s.deliverLogged(ctx, id, replyID) }, nil
}

// onRespond applies the BPP's RESPOND to this BAP's latest PROPOSE. When the
// BPP agrees with every settlement, this BAP sends FINAL and the settlements
// are AGREED. When it agrees with some, this BAP proposes those again (same
// exchange, referencing the response) and finalises them once confirmed; the
// others are disputed or pending. When it agrees with none, nothing is sent.
func (s *Service) onRespond(ctx context.Context, m *Message, raw []byte, signature string) (func(context.Context), error) {
	c, msg := m.Context, m.Message
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, txnID, bppURI string
	var proposalRaw []byte
	if err := tx.QueryRow(ctx, `
		SELECT m.reconciliation_id, m.transaction_id, m.payload, COALESCE(r.request_payload->'context'->>'bppUri', '')
		  FROM reconciliation_messages m JOIN reconciliations r ON r.id = m.reconciliation_id
		 WHERE m.direction = $1 AND m.message_id = $2 AND m.phase = $3`,
		directionOutbound, msg.InReplyToMessageID, PhasePropose).Scan(&id, &txnID, &proposalRaw, &bppURI); err != nil {
		return nil, reject("inReplyToMessageId %s is not a proposal of this BAP", msg.InReplyToMessageID)
	}
	if txnID != c.TransactionID {
		return nil, reject("the response's transactionId %s is not the proposal's %s", c.TransactionID, txnID)
	}
	var latest string
	_ = tx.QueryRow(ctx, `
		SELECT message_id FROM reconciliation_messages
		 WHERE reconciliation_id = $1 AND direction = $2 AND phase = $3 ORDER BY created_at DESC LIMIT 1`,
		id, directionOutbound, PhasePropose).Scan(&latest)
	if latest != msg.InReplyToMessageID {
		return nil, reject("proposal %s was replaced by %s", msg.InReplyToMessageID, latest)
	}
	var answered bool
	_ = tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM reconciliation_messages WHERE direction = $1 AND in_reply_to_message_id = $2)`,
		directionInbound, msg.InReplyToMessageID).Scan(&answered)
	if answered {
		return nil, reject("proposal %s was already answered", msg.InReplyToMessageID)
	}
	proposal, err := parseMessage(proposalRaw)
	if err != nil {
		return nil, err
	}
	if proposal.Message.InitiatedBy != msg.InitiatedBy || proposal.Message.OrderDate != msg.OrderDate {
		return nil, reject("the response's initiatedBy/orderDate do not match the proposal's")
	}
	proposed, answers := entries(proposal.Message.Contracts), entries(msg.Contracts)
	if err := checkReply(answers, proposed); err != nil {
		return nil, reject("%v", err)
	}
	agreed, other := split(answers)
	proposedBy := byKey(proposed)

	ex := exchange{id: id, txnID: txnID, bppID: c.BppID, bppURI: firstNonEmpty(c.BppURI, bppURI), initiatedBy: selfRole, orderDate: msg.OrderDate}
	date := settlement.Date(time.Now())
	var nextID, nextPhase string
	var nextBody []byte
	status := respondStatus(answers)
	final := false
	switch {
	case len(agreed) > 0 && len(other) == 0:
		answeredBy := byKey(answers)
		contracts := contractsOf(proposal.Message.Contracts, agreed, func(e Entry) map[string]any {
			return finalBag(e.Bag, answeredBy[e.Key()].Bag)
		})
		nextPhase, status, final = PhaseFinal, statusAgreed, true
		nextID, nextBody = s.build(ex, PhaseFinal, c.MessageID, statusAgreed, proposal.Message.SettlementDate, contracts,
			summaryOf(s.cfg.BapID, c.BppID, proposal.Message.SettlementDate, contracts))
	case len(agreed) > 0:
		again := contractsOf(proposal.Message.Contracts, agreed, func(e Entry) map[string]any { return copyBag(proposedBy[e.Key()].Bag) })
		nextPhase = PhasePropose
		nextID, nextBody = s.build(ex, PhasePropose, c.MessageID, statusPending, date, again,
			summaryOf(s.cfg.BapID, c.BppID, date, again))
	}

	if err := storeMessage(ctx, tx, id, txnID, c.MessageID, directionInbound, PhaseRespond, msg.InitiatedBy,
		msg.InReplyToMessageID, msg.OrderDate, raw, signature, deliveryReceived); err != nil {
		return nil, err
	}
	phase, last := PhaseRespond, c.MessageID
	if nextID != "" {
		if err := storeMessage(ctx, tx, id, txnID, nextID, directionOutbound, nextPhase, selfRole, c.MessageID, msg.OrderDate,
			nextBody, "", deliverySending); err != nil {
			return nil, err
		}
		phase, last = nextPhase, nextID
	}
	if nextPhase == PhasePropose {
		status = "SENDING"
	}
	comp, _ := json.Marshal(msg.SettlementSummary)
	vj, _ := json.Marshal(verdicts(answers, final))
	update := `UPDATE reconciliations SET status = $2, computed_summary = $3, contracts = $4, response_payload = $5,
	           phase = $6, last_message_id = $7, updated_at = NOW()`
	args := []any{id, status, comp, vj, raw, phase, last}
	if nextPhase == PhasePropose {
		update += `, request_payload = $8, request_message_id = $9`
		args = append(args, nextBody, uuidOf(nextID))
	}
	if _, err := tx.Exec(ctx, update+` WHERE id = $1`, args...); err != nil {
		return nil, err
	}
	states := map[string]map[string]string{}
	for _, e := range agreed {
		st := statusPending // proposed again
		if final {
			st = statusAgreed
		}
		setIn(states, e.ContractID, e.SettlementID, st)
	}
	for _, e := range other {
		setIn(states, e.ContractID, e.SettlementID, outcomeOf(e.Bag))
	}
	if err := s.applyStates(ctx, tx, id, states, true); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	if nextID == "" {
		return nil, nil
	}
	return func(ctx context.Context) { s.deliverLogged(ctx, id, nextID) }, nil
}

// onFinal applies the BPP's FINAL to this BAP's RESPOND: it must carry
// exactly the settlements this BAP answered accord true, with the same
// figures. They become AGREED.
func (s *Service) onFinal(ctx context.Context, m *Message, raw []byte, signature string) error {
	c, msg := m.Context, m.Message
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, txnID string
	var respondRaw []byte
	if err := tx.QueryRow(ctx, `
		SELECT reconciliation_id, transaction_id, payload FROM reconciliation_messages
		 WHERE direction = $1 AND message_id = $2 AND phase = $3`,
		directionOutbound, msg.InReplyToMessageID, PhaseRespond).Scan(&id, &txnID, &respondRaw); err != nil {
		return reject("inReplyToMessageId %s is not a response of this BAP", msg.InReplyToMessageID)
	}
	if txnID != c.TransactionID {
		return reject("the FINAL's transactionId %s is not the response's %s", c.TransactionID, txnID)
	}
	var finalised bool
	_ = tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM reconciliation_messages WHERE direction = $1 AND phase = $2 AND in_reply_to_message_id = $3)`,
		directionInbound, PhaseFinal, msg.InReplyToMessageID).Scan(&finalised)
	if finalised {
		return reject("response %s was already finalised", msg.InReplyToMessageID)
	}
	respond, err := parseMessage(respondRaw)
	if err != nil {
		return err
	}
	if respond.Message.InitiatedBy != msg.InitiatedBy || respond.Message.OrderDate != msg.OrderDate {
		return reject("the FINAL's initiatedBy/orderDate do not match the response's")
	}
	finals, answers := entries(msg.Contracts), entries(respond.Message.Contracts)
	if err := checkFinal(finals, answers); err != nil {
		return reject("%v", err)
	}
	if err := storeMessage(ctx, tx, id, txnID, c.MessageID, directionInbound, PhaseFinal, msg.InitiatedBy,
		msg.InReplyToMessageID, msg.OrderDate, raw, signature, deliveryReceived); err != nil {
		return err
	}
	_, other := split(answers)
	status := statusAgreed
	if len(other) > 0 {
		status = "PARTIALLY_AGREED" // the others stay disputed or pending
	}
	// The verdicts: the finalised settlements agreed, the others as answered.
	finalKeys := byKey(finals)
	var list []Verdict
	for _, v := range verdicts(answers, false) {
		if _, ok := finalKeys[v.ContractID+"/"+v.SettlementID]; ok {
			v.Accord, v.Matched = true, false
		}
		list = append(list, v)
	}
	vj, _ := json.Marshal(list)
	if _, err := tx.Exec(ctx, `UPDATE reconciliations SET status = $2, contracts = $3, phase = $4, last_message_id = $5, updated_at = NOW() WHERE id = $1`,
		id, status, vj, PhaseFinal, c.MessageID); err != nil {
		return err
	}
	states := map[string]map[string]string{}
	for _, e := range finals {
		setIn(states, e.ContractID, e.SettlementID, statusAgreed)
	}
	if err := s.applyStates(ctx, tx, id, states, false); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// onError records an /on_reconcile that reports an error instead of an
// answer. It is neither a response nor an agreement. It names the failed
// message by its messageId (or by inReplyToMessageId). A failed proposal's
// settlements go back to be proposed again as a new request; a failed RESPOND
// leaves the BPP to propose again; a failed FINAL stays to be resent with the
// same identity.
func (s *Service) onError(ctx context.Context, m *Message, raw []byte, signature string) error {
	c := m.Context
	errText := firstNonEmpty(str(m.Error["message"]), str(m.Error["code"]), "error reported")
	if code := str(m.Error["code"]); code != "" && code != errText {
		errText = code + ": " + errText
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, failedID, phase string
	var failedRaw []byte
	if err := tx.QueryRow(ctx, `
		SELECT reconciliation_id, message_id, COALESCE(phase, ''), payload FROM reconciliation_messages
		 WHERE direction = $1 AND transaction_id = $2 AND message_id IN ($3, $4)
		 ORDER BY created_at DESC LIMIT 1`,
		directionOutbound, c.TransactionID, c.MessageID, m.Message.InReplyToMessageID).Scan(&id, &failedID, &phase, &failedRaw); err != nil {
		return reject("the error names no message this BAP sent (messageId %s)", c.MessageID)
	}
	// The error's own messageId may be the failed message's: keep both apart.
	errMsgID := c.MessageID
	if errMsgID == failedID {
		errMsgID = c.MessageID + ":error"
	}
	if err := storeMessage(ctx, tx, id, c.TransactionID, errMsgID, directionInbound, "", "", failedID, "", raw, signature, deliveryReceived); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE reconciliation_messages SET error_message = $3, updated_at = NOW() WHERE direction = $1 AND message_id = $2`,
		directionOutbound, failedID, errText); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE reconciliations SET error_message = $2, updated_at = NOW() WHERE id = $1`, id, errText); err != nil {
		return err
	}
	switch phase {
	case PhasePropose, PhaseRespond:
		failed, _ := parseMessage(failedRaw)
		states := map[string]map[string]string{}
		for _, e := range entries(failed.Message.Contracts) {
			setIn(states, e.ContractID, e.SettlementID, "")
		}
		if phase == PhasePropose {
			if _, err := tx.Exec(ctx, `UPDATE reconciliations SET status = 'FAILED' WHERE id = $1`, id); err != nil {
				return err
			}
		}
		if err := s.applyStatesClear(ctx, tx, states); err != nil {
			return err
		}
	case PhaseFinal:
		if _, err := tx.Exec(ctx, `UPDATE reconciliation_messages SET delivery_status = $3 WHERE direction = $1 AND message_id = $2`,
			directionOutbound, failedID, deliveryFailed); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// applyStates writes each settlement's state from an answer onto a new
// snapshot of this BAP's copy. withRefunds: a payment's pre-payout refunds
// (counted in its figures) take the payment's state too; otherwise (at the
// FINAL) the refunds this exchange left MATCHED with the payment do.
func (s *Service) applyStates(ctx context.Context, tx pgx.Tx, reconID string, states map[string]map[string]string, withRefunds bool) error {
	for cid, bySettlement := range states {
		own, err := s.latest(ctx, tx, cid)
		if err != nil {
			continue
		}
		payment := paymentOf(own.contract)
		byState := map[string][]string{}
		for sid, state := range bySettlement {
			ids := []string{sid}
			if payment != nil && sid == str(payment["id"]) {
				if !withRefunds {
					ids = append(ids, matchedIn(own.contract, reconID)...)
				} else if f, err := contractFigures(own.contract, s.terms()); err == nil {
					ids = append(ids, f.RefundSettlementIDs...)
				}
			}
			byState[state] = append(byState[state], ids...)
		}
		for state, ids := range byState {
			if err := stampOwn(ctx, tx, *own, ids, reconID, state); err != nil {
				return err
			}
		}
	}
	return nil
}

// applyStatesClear takes settlements out of any exchange, back to be
// proposed again.
func (s *Service) applyStatesClear(ctx context.Context, tx pgx.Tx, states map[string]map[string]string) error {
	for cid, bySettlement := range states {
		own, err := s.latest(ctx, tx, cid)
		if err != nil {
			continue
		}
		var ids []string
		for sid := range bySettlement {
			ids = append(ids, sid)
		}
		if payment := paymentOf(own.contract); payment != nil {
			if f, err := contractFigures(own.contract, s.terms()); err == nil {
				for _, sid := range ids {
					if sid == str(payment["id"]) {
						ids = append(ids, f.RefundSettlementIDs...)
						break
					}
				}
			}
		}
		if err := stampOwn(ctx, tx, *own, ids, "", ""); err != nil {
			return err
		}
	}
	return nil
}

// verify answers one settlement of a BPP's PROPOSE: the reply figures with
// accord, and -- when this BAP holds the settlement and its state may change
// -- the settlement ids to record the outcome on. A settlement already agreed
// is never changed: it is agreed again when the figures match, disputed
// otherwise, with nothing recorded either way.
func (s *Service) verify(ctx context.Context, e Entry, settlementDate string, views map[string]DueContract) (map[string]any, []string) {
	received := e.Bag
	own, err := s.latest(ctx, s.pool, e.ContractID)
	if err != nil {
		return disagree(received, codeMissingContract, "the buyer app has no record of this contract"), nil
	}
	f, err := contractFigures(own.contract, s.terms())
	if err != nil {
		return disagree(received, codeMissingSettlement, "the contract has no payment"), nil
	}
	var createdAt *time.Time
	if s.pool.QueryRow(ctx, `SELECT min(created_at) FROM contract_snapshots WHERE transaction_id = $1`, own.txnID).Scan(&createdAt) == nil && createdAt != nil {
		f.OrderDate = settlement.OrderDate(*createdAt)
	}
	f.Accounts = settlement.Allocate(withAccount(f.Accounts, s.account()), "BAP", s.cfg.BapID, f.Commission)
	view, known := views[e.ContractID]

	var mine map[string]any
	var ids []string
	var current string
	switch {
	case e.SettlementID == f.SettlementID:
		mine = f.bag()
		ids = append([]string{f.SettlementID}, f.RefundSettlementIDs...)
		current = str(asMap(asMap(paymentOf(own.contract))["settlementAttributes"])["reconciliationStatus"])
	default:
		adj, state, ok := adjustmentOf(own.contract, e.SettlementID)
		if !ok {
			return disagree(received, codeMissingSettlement, fmt.Sprintf("settlement %s is not this contract's payment or one of its refunds", e.SettlementID)), nil
		}
		if adj.RelatedSettlementID == "" {
			return disagree(received, settlement.CodeAwaitingInformation, "the payment this refund adjusts is not agreed here yet"), nil
		}
		mine = adjustmentBag(adj, f)
		ids, current = []string{e.SettlementID}, state
	}
	bag, accord, dispute := answer(received, mine)
	if accord {
		bag["dueDate"] = settlementDate
		if known && view.DueDate != "" && !view.AdjustmentOnly {
			bag["dueDate"] = view.DueDate
		}
	} else {
		bag["dispute"] = dispute
	}
	if current == statusAgreed || current == "ADJUSTED" {
		if accord {
			return withAccord(bag, true), nil // agreed before: agreed again, never paid twice
		}
		bag["dispute"] = map[string]any{"code": "OTHER", "description": "this settlement is already agreed; its figures cannot change: " + str(dispute["description"])}
		return withAccord(bag, false), nil
	}
	if accord && known && !view.AdjustmentOnly {
		if reason, early := beforeWindow(view); early {
			delete(bag, "dueDate")
			bag["dispute"] = map[string]any{"code": CodeBeforeWindow, "description": reason}
			accord = false
		}
	}
	bag["accord"] = accord
	return bag, ids
}

// querier is a pool or a transaction.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// latest is this BAP's latest snapshot of a contract.
func (s *Service) latest(ctx context.Context, q querier, contractID string) (*stored, error) {
	var txn uuid.UUID
	var raw json.RawMessage
	if err := q.QueryRow(ctx, `
		SELECT transaction_id, contract FROM contract_snapshots
		 WHERE contract_id = $1 ORDER BY created_at DESC LIMIT 1`, contractID).Scan(&txn, &raw); err != nil {
		return nil, err
	}
	var contract map[string]any
	if err := json.Unmarshal(unwrap(raw), &contract); err != nil || contract == nil {
		return nil, fmt.Errorf("contract %s: unreadable snapshot", contractID)
	}
	contract["id"] = contractID
	return &stored{txnID: txn, id: contractID, contract: contract}, nil
}

// stampOwn records a new snapshot of this BAP's copy with the given
// settlements marked reconciliationId / reconciliationStatus (or unmarked when
// reconID is empty). A settlement already AGREED (or ADJUSTED) is final and
// is left as it is.
func stampOwn(ctx context.Context, tx pgx.Tx, own stored, ids []string, reconID, status string) error {
	include := map[string]bool{}
	for _, st := range slice(own.contract["settlements"]) {
		a := asMap(asMap(st)["settlementAttributes"])
		if s := str(a["reconciliationStatus"]); s == statusAgreed || s == "ADJUSTED" {
			continue // final: never changed
		}
		for _, id := range ids {
			if str(asMap(st)["id"]) == id {
				include[id] = true
			}
		}
	}
	if len(include) == 0 {
		return nil
	}
	for _, st := range slice(own.contract["settlements"]) {
		if include[str(asMap(st)["id"])] {
			a := asMap(asMap(st)["settlementAttributes"])
			if a == nil {
				a = map[string]any{}
				asMap(st)["settlementAttributes"] = a
			}
			if reconID == "" {
				delete(a, "reconciliationId")
				delete(a, "reconciliationStatus")
			} else if status == "" {
				// last in that batch, but not reconciled by it (pending)
				a["reconciliationId"] = reconID
				delete(a, "reconciliationStatus")
			} else {
				a["reconciliationId"], a["reconciliationStatus"] = reconID, status
			}
		}
	}
	b, err := json.Marshal(own.contract)
	if err != nil {
		return err
	}
	if err := dbsqlc.New(tx).UpsertContractSnapshot(ctx, dbsqlc.UpsertContractSnapshotParams{
		TransactionID: own.txnID,
		Action:        actionReconcile,
		ContractID:    &own.id,
		Contract:      b,
	}); err != nil {
		return fmt.Errorf("snapshot %s: %w", own.id, err)
	}
	return nil
}

// reconciliationID names a batch by when it is sent and who sends it:
// recon-<settlement date>T<HHMMSS>Z-<senderId>.
func reconciliationID(at time.Time, senderID string, taken func(string) bool) string {
	base := fmt.Sprintf("recon-%sZ-%s", at.UTC().Format("2006-01-02T150405"), senderID)
	if !taken(base) {
		return base
	}
	for n := 2; ; n++ {
		if id := fmt.Sprintf("%s-%d", base, n); !taken(id) {
			return id
		}
	}
}

// post sends through the onix BAP caller; a non-2xx or NACK is an error.
//
// Retries once, after a short delay, specifically when the BPP's reply looks
// like a known beckn-onix race: the BPP's own outbound pipeline (addRoute,
// sign, storePayload, ...) can still be mid-flight -- its storePayload step
// hasn't finished writing the "I sent this, expect a reply" record to Redis
// yet -- when our reply arrives and gets validated against that
// not-yet-written record, so the BPP NACKs a perfectly real,
// correctly-correlated reply with "no outbound signature on record". A
// measured instance of this took 1.6s for the BPP's own send to fully
// complete, so 2s is comfortable margin for a single retry to land after
// that write has happened. Any other failure (including a second attempt's)
// is returned as-is.
func (s *Service) post(ctx context.Context, action string, body []byte) ([]byte, error) {
	respBody, err := s.postOnce(ctx, action, body)
	if err != nil && isUnsolicitedCallbackRace(err) {
		select {
		case <-time.After(2 * time.Second):
		case <-ctx.Done():
			return respBody, err
		}
		respBody, err = s.postOnce(ctx, action, body)
	}
	return respBody, err
}

// isUnsolicitedCallbackRace reports whether err is beckn-onix's
// AUT_SIGNATURE_INVALID "no outbound signature on record ... callback may be
// unsolicited or entry expired" failure -- see post's doc comment.
func isUnsolicitedCallbackRace(err error) bool {
	msg := err.Error()
	return strings.Contains(msg, "AUT_SIGNATURE_INVALID") && strings.Contains(msg, "no outbound signature on record")
}

// postOnce makes a single attempt to send through the onix BAP caller; a
// non-2xx or NACK is an error.
func (s *Service) postOnce(ctx context.Context, action string, body []byte) ([]byte, error) {
	base := strings.TrimRight(s.cfg.BapCallerURL, "/")
	if base == "" {
		return nil, errors.New("BAP_CALLER_URL is not set")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/"+action, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%s call failed: %w", action, err)
	}
	defer resp.Body.Close() //nolint:errcheck
	respBody, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return respBody, fmt.Errorf("BPP answered HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	if bytes.Contains(respBody, []byte(`"NACK"`)) {
		return respBody, fmt.Errorf("BPP NACKed: %s", strings.TrimSpace(string(respBody)))
	}
	return respBody, nil
}

// messageLog is one reconciliation message for the message log: the batch
// transaction, the message, where it went or came from, its context, what
// was sent or received, the answer, and the error of a failed send.
type messageLog struct {
	txn, msgID        uuid.UUID
	action            dbsqlc.BecknAction
	dir               dbsqlc.MessageDirection
	url               string
	context           Context
	payload, response []byte
	err               error
}

func (s *Service) logMessage(ctx context.Context, e messageLog) {
	ack := dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true}
	var errMsg *string
	if e.err != nil {
		ack = dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusNACK, Valid: true}
		msg := e.err.Error()
		errMsg = &msg
	}
	var resp json.RawMessage
	if len(e.response) > 0 && json.Valid(e.response) {
		resp = e.response
	}
	c := e.context
	if err := dbsqlc.New(s.pool).InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:   pgtype.UUID{Bytes: e.txn, Valid: e.txn != uuid.Nil},
		MessageID:       e.msgID,
		Action:          e.action,
		Direction:       e.dir,
		Url:             &e.url,
		BapID:           &c.BapID,
		BapUri:          &c.BapURI,
		BppID:           &c.BppID,
		BppUri:          &c.BppURI,
		NetworkID:       &c.NetworkID,
		AckStatus:       ack,
		RequestPayload:  e.payload,
		ResponsePayload: resp,
		ErrorMessage:    errMsg,
	}); err != nil {
		s.lh.WithModule("reconcile_svc").Warn().Error(err).Log("message log insert failed")
	}
}

// uuidOf is id as a UUID; a messageId that is not one maps to a fixed UUID
// derived from it, so the message log and request_message_id still hold it.
func uuidOf(id string) uuid.UUID {
	if u, err := uuid.Parse(id); err == nil {
		return u
	}
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte(id))
}

func firstOf(v []any) any {
	if len(v) == 0 {
		return nil
	}
	return v[0]
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }
func slice(v any) []any          { s, _ := v.([]any); return s }
func str(v any) string           { s, _ := v.(string); return s }
func num(v any) float64          { f, _ := v.(float64); return f }
func round2(f float64) float64   { return math.Round(f*100) / 100 }

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}
