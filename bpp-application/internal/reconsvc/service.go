package reconsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	dbsqlc "github.com/ion/winroom/bpp/db/sqlc"
	"github.com/ion/winroom/bpp/internal/cancellation"
	"github.com/ion/winroom/bpp/internal/config"
	"github.com/ion/winroom/bpp/internal/httpclient"
	"github.com/ion/winroom/bpp/internal/settlement"
)

const (
	actionReconcile   = dbsqlc.BecknAction("reconcile")
	actionOnReconcile = dbsqlc.BecknAction("on_reconcile")

	// Exchange directions: OUTBOUND is an exchange this BPP started (its
	// /on_reconcile PROPOSE), INBOUND one a BAP started (its /reconcile
	// PROPOSE).
	directionOutbound = "OUTBOUND"
	directionInbound  = "INBOUND"

	// selfRole is this participant's role: the BPP sends /on_reconcile and
	// receives /reconcile.
	selfRole = RoleBPP

	// Delivery states of a stored message.
	deliverySending  = "SENDING"
	deliverySent     = "SENT"
	deliveryFailed   = "FAILED"
	deliveryReceived = "RECEIVED"

	// deliveryAttempts is how often a message is tried before it is left
	// FAILED (to be resent with the same identity by the next send).
	deliveryAttempts = 3
)

// ErrNothingDue is returned when a BAP has no contracts due for reconciliation.
var ErrNothingDue = errors.New("no contracts are due for reconciliation with this BAP")

type Service struct {
	pool       *pgxpool.Pool
	cfg        *config.Config
	lh         *logharbour.Logger
	httpClient *http.Client
	// retryDelays are the waits between delivery attempts.
	retryDelays []time.Duration
}

func NewService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Service {
	return &Service{pool: pool, cfg: cfg, lh: lh, httpClient: httpclient.New(60 * time.Second),
		retryDelays: []time.Duration{2 * time.Second, 5 * time.Second}}
}

func (s *Service) terms() Terms {
	return Terms{Basis: s.cfg.SettlementBasis, Window: s.cfg.SettlementWindow, SelfID: s.cfg.BppID, Account: map[string]any{
		"holderRole":    "BPP",
		"bankCode":      s.cfg.SettlementBankCode,
		"accountNumber": s.cfg.SettlementAccountNumber,
		"accountName":   s.cfg.SettlementAccountName,
	}}
}

// Batch is a reconciliations row: one exchange (context.transactionId) with
// a BAP for one order date. ID is this BPP's own name for it, not sent on the
// wire.
type Batch struct {
	ID             string   `json:"id"`
	TransactionID  string   `json:"transaction_id"`
	Direction      string   `json:"direction"`
	BapID          string   `json:"bap_id"`
	SettlementDate string   `json:"settlement_date"`
	OrderDate      string   `json:"order_date,omitempty"`
	Status         string   `json:"status"`
	Phase          string   `json:"phase,omitempty"`
	InitiatedBy    string   `json:"initiated_by,omitempty"`
	ContractIDs    []string `json:"contract_ids"`
	// Step is where the exchange stands, in words; WaitingForFinal: this BPP
	// answered accord true on some settlements and waits for the BAP's FINAL;
	// Undelivered: this BPP's last message was not delivered and is resent
	// with the same identity by the next send.
	Step            string          `json:"step"`
	WaitingForFinal bool            `json:"waiting_for_final"`
	Undelivered     bool            `json:"undelivered"`
	Summary         json.RawMessage `json:"summary"`
	RequestPayload  json.RawMessage `json:"request_payload"`
	ResponsePayload json.RawMessage `json:"response_payload"`
	ErrorMessage    *string         `json:"error_message"`
	CreatedAt       time.Time       `json:"created_at"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

// Batches lists the reconciliation exchanges with this provider's contracts,
// started by either side, newest first.
func (s *Service) Batches(ctx context.Context, providerID string, limit int) ([]Batch, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT r.id, COALESCE(r.transaction_id, ''), r.direction, r.bap_id, r.settlement_date::text,
		       COALESCE(r.order_date::text, ''), r.status, COALESCE(r.phase, ''), COALESCE(r.initiated_by, ''),
		       r.contract_ids::text[], r.summary, r.request_payload, r.response_payload, r.error_message,
		       r.created_at, r.updated_at,
		       COALESCE((SELECT m.delivery_status FROM reconciliation_messages m
		                  WHERE m.reconciliation_id = r.id AND m.direction = 'OUTBOUND'
		                  ORDER BY m.created_at DESC LIMIT 1), '')
		  FROM reconciliations r
		 WHERE r.bpp_id = $1
		   AND (r.provider_id = $2 OR EXISTS (
		        SELECT 1 FROM contracts c WHERE c.id = ANY (r.contract_ids) AND c.provider_id = $2))
		 ORDER BY r.created_at DESC LIMIT $3`, s.cfg.BppID, providerID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Batch{}
	for rows.Next() {
		var b Batch
		var lastDelivery string
		if err := rows.Scan(&b.ID, &b.TransactionID, &b.Direction, &b.BapID, &b.SettlementDate, &b.OrderDate, &b.Status,
			&b.Phase, &b.InitiatedBy, &b.ContractIDs, &b.Summary, &b.RequestPayload, &b.ResponsePayload, &b.ErrorMessage,
			&b.CreatedAt, &b.UpdatedAt, &lastDelivery); err != nil {
			return nil, err
		}
		b.Undelivered = lastDelivery == deliveryFailed
		b.Step, b.WaitingForFinal = describe(b, lastDelivery)
		out = append(out, b)
	}
	return out, rows.Err()
}

// describe is an exchange's step in words, and whether this participant is
// waiting for the counterparty's FINAL.
func describe(b Batch, lastDelivery string) (step string, waiting bool) {
	started := b.Direction == directionOutbound
	switch {
	case b.Phase == "":
		return "Release 1 exchange", false
	case lastDelivery == deliveryFailed:
		return strings.ToLower(b.Phase) + " not delivered: sent again with the next send", false
	case b.Phase == PhaseFinal:
		if started {
			return "final sent: agreed", false
		}
		return "final received: agreed", false
	case b.Phase == PhaseRespond && started:
		return "response received: nothing agreed", false
	case b.Phase == PhaseRespond:
		var respond Message
		_ = json.Unmarshal(b.ResponsePayload, &respond)
		if agreed, _ := split(entries(respond.Message.Contracts)); len(agreed) > 0 {
			return "waiting for final", true
		}
		return "answered: nothing matched", false
	case started:
		return "proposed: waiting for response", false
	}
	return "proposal received", false
}

// Send proposes this provider's figures to one BAP: the selected contracts,
// or by default the unresolved settlements of an exchange this BPP started
// (again in that exchange) or else every contract due now; see choose. One
// PROPOSE goes out per order date, each its own exchange. Messages of earlier
// exchanges that were not delivered are sent again first, unchanged.
func (s *Service) Send(ctx context.Context, providerID, bapID string, selected []string) ([]*Batch, error) {
	s.resendUndelivered(ctx, bapID)

	now := time.Now().UTC()
	all, err := s.Contracts(ctx, providerID, now)
	if err != nil {
		return nil, err
	}
	var due []DueContract
	for _, d := range all {
		if selectable(d) && d.BapID == bapID {
			due = append(due, d)
		}
	}
	resendID, due := choose(due, s.cfg.BppID, selected)
	if len(due) == 0 {
		return nil, ErrNothingDue
	}
	bapURI := ""
	for _, d := range all {
		if d.BapID == bapID {
			bapURI = firstNonEmpty(bapURI, d.BapURI)
		}
	}

	var batches []*Batch
	var sendErr error
	for _, group := range byOrderDate(due) {
		b, err := s.propose(ctx, providerID, bapID, bapURI, resendID, group, all, now)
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
func (s *Service) propose(ctx context.Context, providerID, bapID, bapURI, resendID string, due, all []DueContract, now time.Time) (*Batch, error) {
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
		id = reconciliationID(now, s.cfg.BppID, s.idTaken(ctx))
	}
	if txnID == "" {
		txnID = uuid.New().String()
	}
	contracts := make([]any, 0, len(due))
	contractIDs := make([]string, 0, len(due))
	for _, d := range due {
		contracts = append(contracts, d.proposal())
		contractIDs = append(contractIDs, d.ContractID.String())
	}
	summary := summaryOf(bapID, s.cfg.BppID, date, contracts)
	summary.OrderDayCounts = s.orderDayCounts(ctx, providerID, bapID, due, all)
	network := firstNonEmpty(due[0].NetworkID, s.cfg.NetworkID)

	ex := exchange{id: id, txnID: txnID, bapID: bapID, bapURI: bapURI, network: network, initiatedBy: selfRole, orderDate: orderDate}
	msgID, body := s.build(ex, PhasePropose, inReplyTo, statusPending, date, contracts, summary)
	summaryJSON, _ := json.Marshal(summary)

	// Record the exchange, the message and the settlements' state BEFORE
	// sending: the BAP may answer before our HTTP call returns.
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `
		INSERT INTO reconciliations (id, direction, bpp_id, bap_id, provider_id, settlement_date, status, contract_ids,
		                             summary, request_message_id, request_payload, transaction_id,
		                             phase, initiated_by, order_date, last_message_id)
		VALUES ($1, $2, $3, $4, $5, $6::date, 'SENDING', $7::uuid[], $8, $9, $10, $11, $12, $13, $14::date, $15)
		ON CONFLICT (id) DO UPDATE SET status = 'SENDING', settlement_date = EXCLUDED.settlement_date,
		    contract_ids = EXCLUDED.contract_ids, summary = EXCLUDED.summary,
		    request_message_id = EXCLUDED.request_message_id, request_payload = EXCLUDED.request_payload,
		    response_payload = NULL, phase = EXCLUDED.phase, initiated_by = EXCLUDED.initiated_by,
		    order_date = EXCLUDED.order_date, last_message_id = EXCLUDED.last_message_id,
		    error_message = NULL, updated_at = NOW()`,
		id, directionOutbound, s.cfg.BppID, bapID, providerID, date, contractIDs, summaryJSON, uuidOf(msgID), body, txnID,
		PhasePropose, selfRole, orderDate, msgID); err != nil {
		return nil, fmt.Errorf("record batch: %w", err)
	}
	if err := storeMessage(ctx, tx, id, txnID, msgID, directionOutbound, PhasePropose, selfRole, inReplyTo, orderDate, body, "", deliverySending); err != nil {
		return nil, err
	}
	for _, d := range due {
		if err := setSettlementState(ctx, tx, d.ContractID, d.contract, d.settlementIDs(), id, statusPending); err != nil {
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
		// Keep an outcome the BAP's RESPOND may already have recorded.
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
	batch := &Batch{ID: id, TransactionID: txnID, Direction: directionOutbound, BapID: bapID, SettlementDate: date, OrderDate: orderDate,
		Status: status, Phase: PhasePropose, InitiatedBy: selfRole, ContractIDs: contractIDs, Summary: summaryJSON,
		RequestPayload: body, ErrorMessage: errMsg, CreatedAt: now, UpdatedAt: now}
	batch.Step, _ = describe(*batch, map[bool]string{true: deliverySent, false: deliveryFailed}[sendErr == nil])
	if sendErr != nil {
		return batch, fmt.Errorf("on_reconcile not delivered: %w", sendErr)
	}
	return batch, nil
}

// exchange is what a message of one exchange needs in its context.
type exchange struct {
	id, txnID, bapID, bapURI, network string
	initiatedBy, orderDate            string
}

// build is this BPP's /on_reconcile of an exchange: a fresh messageId, the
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
	body, _ = json.Marshal(map[string]any{
		"context": map[string]any{
			"version": "2.0.0", "action": actionOf(selfRole),
			"timestamp":     time.Now().UTC().Format(time.RFC3339),
			"messageId":     msgID,
			"transactionId": ex.txnID, // the exchange, not any one order
			"bapId":         ex.bapID, "bapUri": ex.bapURI,
			"bppId": s.cfg.BppID, "bppUri": s.cfg.BppURI,
			"senderId": s.cfg.BppID, "receiverId": ex.bapID,
			"ttl": "PT30S", "networkId": firstNonEmpty(ex.network, s.cfg.NetworkID),
		},
		"message": message,
	})
	return msgID, body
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

// actionFor is the action of a message this BPP sent (OUTBOUND) or received.
func actionFor(direction string) string {
	if direction == directionOutbound {
		return actionOf(selfRole)
	}
	return actionOf(otherRole(selfRole))
}

// deliver sends a stored outbound message through the onix BPP caller,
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
	var m Message
	_ = json.Unmarshal(body, &m)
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
		s.logMessage(ctx, uuidOf(msgID), actionOnReconcile, dbsqlc.MessageDirectionOUTBOUND, "/bpp/caller/on_reconcile",
			m.Context.BapID, m.Context.BapURI, m.Context.NetworkID, body, respBody, err)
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

// resendUndelivered sends again, unchanged, this BPP's RESPOND and FINAL
// messages to a BAP that were not delivered: a lost FINAL is retried with the
// same identity until the BAP acknowledges it. An undelivered PROPOSE is not
// resent: its settlements went back to be proposed again.
func (s *Service) resendUndelivered(ctx context.Context, bapID string) {
	rows, err := s.pool.Query(ctx, `
		SELECT m.reconciliation_id, m.message_id FROM reconciliation_messages m
		  JOIN reconciliations r ON r.id = m.reconciliation_id
		 WHERE r.bpp_id = $1 AND r.bap_id = $2 AND m.direction = $3 AND m.delivery_status <> $4
		   AND m.phase IN ('RESPOND', 'FINAL')
		 ORDER BY m.created_at`, s.cfg.BppID, bapID, directionOutbound, deliverySent)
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
			s.lh.WithModule("reconsvc").Warn().Error(err).Log("undelivered reconciliation message still not delivered")
		}
	}
}

// orderDayCounts is the settlementSummary's orderDayCounts for a batch to a
// BAP: for each order day of its contracts, this provider's orders with the
// BAP created that day, and how many of them are not yet reconciled (open:
// every contract still to reconcile).
func (s *Service) orderDayCounts(ctx context.Context, providerID, bapID string, batch, open []DueContract) []OrderDayCount {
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
			SELECT count(*) FROM contracts
			 WHERE bpp_id = $1 AND provider_id = $2 AND bap_id = $3 AND deleted_at IS NULL
			   AND status IN ('ACTIVE', 'CANCELLED', 'COMPLETE')
			   AND (created_at AT TIME ZONE 'Asia/Jakarta')::date = $4::date`,
			s.cfg.BppID, providerID, bapID, day).Scan(&c.ReportedOrderCount); err != nil {
			continue
		}
		for _, o := range open {
			if o.BapID == bapID && o.OrderDate == day {
				c.RemainingOrderCount++
			}
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].OrderDate < out[j].OrderDate })
	return out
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

// revert marks an undelivered proposal FAILED and puts its settlements back
// in their earlier state, so they go into the next batch.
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
			previous = str(asMap(asMap(paymentOf(d.contract))["settlementAttributes"])["reconciliationId"])
		}
		ids := d.settlementIDs()
		if d.AdjustmentOnly {
			previous, prevStatus = "", "" // the adjustments were not in any exchange
		}
		if err := setSettlementState(ctx, tx, d.ContractID, d.contract, ids, previous, prevStatus); err != nil {
			return fmt.Errorf("restore contract %s: %w", d.ContractID, err)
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

// Receive applies a BAP's /reconcile -- its PROPOSE, its RESPOND to this
// BPP's proposal, or its FINAL -- and stores the message and its effect
// before returning, so the ACK follows a saved result. next, when not nil,
// sends this BPP's answer; call it after the ACK. An error wrapping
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
	if err := checkInbound(m, selfRole, s.cfg.BppID); err != nil {
		return nil, reject("%v", err)
	}
	if m.Error != nil {
		return nil, reject("a /reconcile cannot carry an error")
	}
	msgID := uuidOf(m.Context.MessageID)
	s.logMessage(ctx, msgID, actionReconcile, dbsqlc.MessageDirectionINBOUND, "/webhook/reconcile",
		m.Context.BapID, m.Context.BapURI, m.Context.NetworkID, raw, nil, nil)
	switch m.Message.Phase {
	case PhasePropose:
		return s.onPropose(ctx, m, raw, signature)
	case PhaseRespond:
		return s.onRespond(ctx, m, raw, signature)
	default:
		return nil, s.onFinal(ctx, m, raw, signature)
	}
}

// duplicate reports whether an inbound messageId was received before. Same
// content: a retransmission, acknowledged again; next resends this BPP's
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

func (s *Service) deliverLogged(ctx context.Context, reconID, msgID string) {
	if err := s.deliver(ctx, reconID, msgID); err != nil {
		s.lh.WithModule("reconsvc").Err().Error(err).Log("on_reconcile not delivered")
	}
}

// onPropose answers a BAP's PROPOSE: each settlement's figures against this
// BPP's own, accord per settlement, a RESPOND with this BPP's figures. A
// settlement answered accord true is MATCHED until the BAP's FINAL; a
// disputed one DISPUTED; a pending one is left to be proposed again.
func (s *Service) onPropose(ctx context.Context, m *Message, raw []byte, signature string) (func(context.Context), error) {
	c, msg := m.Context, m.Message
	now := time.Now().UTC()

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// The exchange: the one this transactionId already has (a new proposal
	// after this BPP's response), or a new one named after the BAP.
	var id, exOrderDate string
	existing := tx.QueryRow(ctx, `
		SELECT id, COALESCE(order_date::text, '') FROM reconciliations WHERE bpp_id = $1 AND direction = $2 AND transaction_id = $3`,
		s.cfg.BppID, directionInbound, c.TransactionID).Scan(&id, &exOrderDate) == nil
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
			return nil, reject("a new proposal in exchange %s must reference this BPP's last response %s", c.TransactionID, lastRespond)
		}
	} else {
		if msg.InReplyToMessageID != "" {
			return nil, reject("inReplyToMessageId %s: there is no earlier exchange %s", msg.InReplyToMessageID, c.TransactionID)
		}
		id = reconciliationID(now, firstNonEmpty(c.SenderID, c.BapID), s.idTaken(ctx))
	}

	// This BPP's view of the contracts it holds with the BAP: when each falls
	// due, for the due date and the settlement-window check.
	views := map[string]DueContract{}
	if list, err := s.contractsWithBap(ctx, c.BapID, now); err == nil {
		for _, d := range list {
			views[d.ContractID.String()] = d
		}
	}
	proposed := entries(msg.Contracts)
	var answers []Entry
	var outcomes []outcome
	contractIDs := []string{}
	seenContract := map[string]bool{}
	for _, e := range proposed {
		bag, out := s.verify(ctx, e, msg.SettlementDate, views)
		answers = append(answers, Entry{ContractID: e.ContractID, SettlementID: e.SettlementID, ConsiderationID: e.ConsiderationID, Bag: bag})
		if out != nil {
			outcomes = append(outcomes, *out)
			if !seenContract[out.id.String()] {
				seenContract[out.id.String()] = true
				contractIDs = append(contractIDs, out.id.String())
			}
		}
	}
	answerOf := byKey(answers)
	replies := contractsOf(msg.Contracts, answers, func(e Entry) map[string]any { return answerOf[e.Key()].Bag })
	summary := summaryOf(c.BapID, s.cfg.BppID, msg.SettlementDate, replies)
	status := respondStatus(answers)
	ex := exchange{id: id, txnID: c.TransactionID, bapID: c.BapID, bapURI: c.BapURI, network: c.NetworkID,
		initiatedBy: msg.InitiatedBy, orderDate: msg.OrderDate}
	replyID, body := s.build(ex, PhaseRespond, c.MessageID, status, msg.SettlementDate, replies, summary)
	received, _ := json.Marshal(msg.SettlementSummary)

	if _, err := tx.Exec(ctx, `
		INSERT INTO reconciliations (id, direction, bpp_id, bap_id, settlement_date, status, contract_ids,
		                             summary, request_message_id, request_payload, response_payload, transaction_id,
		                             phase, initiated_by, order_date, last_message_id)
		VALUES ($1, $2, $3, $4, $5::date, $6, $7::uuid[], $8, $9, $10, $11, $12, $13, $14, $15::date, $16)
		ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, contract_ids = EXCLUDED.contract_ids,
		    summary = EXCLUDED.summary, request_message_id = EXCLUDED.request_message_id,
		    request_payload = EXCLUDED.request_payload, response_payload = EXCLUDED.response_payload,
		    phase = EXCLUDED.phase, initiated_by = EXCLUDED.initiated_by, order_date = EXCLUDED.order_date,
		    last_message_id = EXCLUDED.last_message_id, error_message = NULL, updated_at = NOW()`,
		id, directionInbound, s.cfg.BppID, c.BapID, msg.SettlementDate, status, contractIDs,
		received, uuidOf(c.MessageID), raw, body, c.TransactionID, PhaseRespond, msg.InitiatedBy, msg.OrderDate, replyID); err != nil {
		return nil, fmt.Errorf("record batch: %w", err)
	}
	if err := storeMessage(ctx, tx, id, c.TransactionID, c.MessageID, directionInbound, PhasePropose, msg.InitiatedBy,
		msg.InReplyToMessageID, msg.OrderDate, raw, signature, deliveryReceived); err != nil {
		return nil, err
	}
	if err := storeMessage(ctx, tx, id, c.TransactionID, replyID, directionOutbound, PhaseRespond, msg.InitiatedBy,
		c.MessageID, msg.OrderDate, body, "", deliverySending); err != nil {
		return nil, err
	}
	for _, o := range outcomes {
		if err := setSettlementState(ctx, tx, o.id, o.contract, o.ids, id, o.status); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return func(ctx context.Context) { s.deliverLogged(ctx, id, replyID) }, nil
}

// onRespond applies the BAP's RESPOND to this BPP's latest PROPOSE. When the
// BAP agrees with every settlement, this BPP sends FINAL and the settlements
// are AGREED. When it agrees with some, this BPP proposes those again (same
// exchange, referencing the response) and finalises them once confirmed; the
// others are disputed or pending. When it agrees with none, nothing is sent.
func (s *Service) onRespond(ctx context.Context, m *Message, raw []byte, signature string) (func(context.Context), error) {
	c, msg := m.Context, m.Message
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, txnID, bapURI, network string
	var proposalRaw []byte
	if err := tx.QueryRow(ctx, `
		SELECT m.reconciliation_id, m.transaction_id, m.payload, COALESCE(r.request_payload->'context'->>'bapUri', ''),
		       COALESCE(r.request_payload->'context'->>'networkId', '')
		  FROM reconciliation_messages m JOIN reconciliations r ON r.id = m.reconciliation_id
		 WHERE m.direction = $1 AND m.message_id = $2 AND m.phase = $3 AND r.bpp_id = $4`,
		directionOutbound, msg.InReplyToMessageID, PhasePropose, s.cfg.BppID).Scan(&id, &txnID, &proposalRaw, &bapURI, &network); err != nil {
		return nil, reject("inReplyToMessageId %s is not a proposal of this BPP", msg.InReplyToMessageID)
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

	// What follows: FINAL when all are agreed, a new PROPOSE of the agreed
	// ones when some are, nothing when none is.
	ex := exchange{id: id, txnID: txnID, bapID: c.BapID, bapURI: firstNonEmpty(c.BapURI, bapURI), network: firstNonEmpty(c.NetworkID, network),
		initiatedBy: selfRole, orderDate: msg.OrderDate}
	date := settlement.Date(time.Now())
	var nextID, nextPhase string
	var nextBody []byte
	status := respondStatus(answers)
	switch {
	case len(agreed) > 0 && len(other) == 0:
		answeredBy := byKey(answers)
		final := contractsOf(proposal.Message.Contracts, agreed, func(e Entry) map[string]any {
			return finalBag(e.Bag, answeredBy[e.Key()].Bag)
		})
		nextPhase, status = PhaseFinal, statusAgreed
		nextID, nextBody = s.build(ex, PhaseFinal, c.MessageID, statusAgreed, proposal.Message.SettlementDate, final,
			summaryOf(c.BapID, s.cfg.BppID, proposal.Message.SettlementDate, final))
	case len(agreed) > 0:
		again := contractsOf(proposal.Message.Contracts, agreed, func(e Entry) map[string]any { return copyBag(proposedBy[e.Key()].Bag) })
		nextPhase = PhasePropose
		nextID, nextBody = s.build(ex, PhasePropose, c.MessageID, statusPending, date, again,
			summaryOf(c.BapID, s.cfg.BppID, date, again))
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
	update := `UPDATE reconciliations SET status = $2, response_payload = $3, phase = $4, last_message_id = $5, updated_at = NOW()`
	args := []any{id, status, raw, phase, last}
	if nextPhase == PhasePropose {
		update += `, request_payload = $6, request_message_id = $7`
		args = append(args, nextBody, uuidOf(nextID))
	}
	if _, err := tx.Exec(ctx, update+` WHERE id = $1`, args...); err != nil {
		return nil, err
	}
	// Each settlement's new state, per contract.
	states := map[string]map[string]string{} // contract -> settlement -> state
	for _, e := range agreed {
		st := statusPending // proposed again
		if nextPhase == PhaseFinal {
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

// onFinal applies the BAP's FINAL to this BPP's RESPOND: it must carry
// exactly the settlements this BPP answered accord true, with the same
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
		SELECT m.reconciliation_id, m.transaction_id, m.payload
		  FROM reconciliation_messages m JOIN reconciliations r ON r.id = m.reconciliation_id
		 WHERE m.direction = $1 AND m.message_id = $2 AND m.phase = $3 AND r.bpp_id = $4`,
		directionOutbound, msg.InReplyToMessageID, PhaseRespond, s.cfg.BppID).Scan(&id, &txnID, &respondRaw); err != nil {
		return reject("inReplyToMessageId %s is not a response of this BPP", msg.InReplyToMessageID)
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
	if _, err := tx.Exec(ctx, `UPDATE reconciliations SET status = $2, phase = $3, last_message_id = $4, updated_at = NOW() WHERE id = $1`,
		id, status, PhaseFinal, c.MessageID); err != nil {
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

// applyStates writes each settlement's state from an answer. withRefunds: a
// payment's pre-payout refunds (counted in its figures) take the payment's
// state too; otherwise (at the FINAL) the refunds this exchange left MATCHED
// with the payment do.
func (s *Service) applyStates(ctx context.Context, tx pgx.Tx, reconID string, states map[string]map[string]string, withRefunds bool) error {
	for cid, bySettlement := range states {
		id, err := uuid.Parse(cid)
		if err != nil {
			continue
		}
		contract, err := s.storedContract(ctx, tx, id)
		if err != nil {
			continue
		}
		payment, _ := settlement.Of(contract)
		byState := map[string][]string{}
		for sid, state := range bySettlement {
			ids := []string{sid}
			if payment != nil && sid == str(payment["id"]) {
				if !withRefunds {
					ids = append(ids, matchedIn(contract, reconID)...)
				} else if f, err := contractFigures(contract, s.terms()); err == nil {
					ids = append(ids, f.RefundSettlementIDs...)
				}
			}
			byState[state] = append(byState[state], ids...)
		}
		for state, ids := range byState {
			if err := setSettlementState(ctx, tx, id, contract, ids, reconID, state); err != nil {
				return err
			}
		}
	}
	return nil
}

// outcome is what an answered settlement records: its new state.
type outcome struct {
	id       uuid.UUID
	contract map[string]any
	ids      []string
	status   string
}

// verify answers one settlement of a BAP's PROPOSE: this BPP's own figures
// with accord (and the outcome to record), or a disagreement when the
// contract or settlement is not this BPP's. A settlement already agreed is
// never changed: it is agreed again when the figures match, disputed
// otherwise, with nothing recorded either way.
func (s *Service) verify(ctx context.Context, e Entry, settlementDate string, views map[string]DueContract) (map[string]any, *outcome) {
	received := e.Bag
	cid, err := uuid.Parse(e.ContractID)
	if err != nil {
		return disagree(received, codeMissingContract, "not a contract id of this provider app"), nil
	}
	contract, err := s.storedContract(ctx, s.pool, cid)
	if err != nil {
		return disagree(received, codeMissingContract, "the provider app has no record of this contract"), nil
	}
	f, err := contractFigures(contract, s.terms())
	if err != nil {
		return disagree(received, codeMissingSettlement, "the contract has no payment"), nil
	}
	var createdAt time.Time
	if s.pool.QueryRow(ctx, `SELECT created_at FROM contracts WHERE id = $1`, cid).Scan(&createdAt) == nil {
		f.OrderDate = settlement.OrderDate(createdAt)
	}
	view, known := views[e.ContractID]

	var mine map[string]any
	var ids []string
	var current string
	switch {
	case e.SettlementID == f.SettlementID:
		mine = f.bag()
		ids = append([]string{f.SettlementID}, f.RefundSettlementIDs...)
		current = str(asMap(asMap(paymentOf(contract))["settlementAttributes"])["reconciliationStatus"])
	default:
		adj, state, ok := adjustmentOf(contract, e.SettlementID)
		if !ok {
			return disagree(received, codeMissingSettlement, fmt.Sprintf("settlement %s is not this contract's payment or one of its refunds", e.SettlementID)), nil
		}
		if adj.RelatedSettlementID == "" {
			return disagree(received, "AWAITING_INFORMATION", "the payment this refund adjusts is not agreed here yet"), nil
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
	if accord && known && !view.windowDue && !view.AdjustmentOnly {
		delete(bag, "dueDate")
		bag["dispute"] = map[string]any{"code": settlement.CodeBeforeWindow, "description": "the settlement window has not passed here yet"}
		accord = false
	}
	bag["accord"] = accord
	return bag, &outcome{id: cid, contract: contract, ids: ids, status: outcomeOf(bag)}
}

// querier is a pool or a transaction.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// storedContract is this BPP's latest full state of a contract: its
// contract_attributes, or -- for a contract whose full state is only in the
// message log (cancellation.LatestContract) -- its latest init/confirm.
func (s *Service) storedContract(ctx context.Context, q querier, id uuid.UUID) (map[string]any, error) {
	var txn uuid.UUID
	var attrs json.RawMessage
	if err := q.QueryRow(ctx, `SELECT transaction_id, contract_attributes FROM contracts WHERE id = $1 AND bpp_id = $2 AND deleted_at IS NULL`,
		id, s.cfg.BppID).Scan(&txn, &attrs); err != nil {
		return nil, err
	}
	contract, err := cancellation.LatestContract(ctx, s.pool, txn, attrs)
	if err != nil || contract == nil || contract["settlements"] == nil {
		return nil, fmt.Errorf("contract %s has no stored settlements", id)
	}
	contract["id"] = id.String()
	return contract, nil
}

// setSettlementState writes reconciliationId / reconciliationStatus onto the
// given settlements of a contract -- in its stored full contract
// (contract_attributes) and in the settlements table. An empty reconID takes
// them off again. A settlement already AGREED (or ADJUSTED) is final and is
// left as it is.
func setSettlementState(ctx context.Context, tx pgx.Tx, contractID uuid.UUID, contract map[string]any, settlementIDs []string, reconID, status string) error {
	include := map[string]bool{}
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		a := asMap(st["settlementAttributes"])
		if s := str(a["reconciliationStatus"]); s == statusAgreed || s == "ADJUSTED" {
			continue // final: never changed
		}
		for _, id := range settlementIDs {
			if str(st["id"]) == id {
				include[id] = true
			}
		}
	}
	for _, raw := range slice(contract["settlements"]) {
		st := asMap(raw)
		if include[str(st["id"])] {
			a := asMap(st["settlementAttributes"])
			if a == nil {
				a = map[string]any{}
				st["settlementAttributes"] = a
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
	if len(include) == 0 {
		return nil
	}
	b, err := json.Marshal(contract)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE contracts SET contract_attributes = $2, updated_at = updated_at WHERE id = $1`, contractID, b); err != nil {
		return fmt.Errorf("store contract %s: %w", contractID, err)
	}
	for id := range include {
		var err error
		if reconID == "" || status == "" {
			_, err = tx.Exec(ctx, `
				UPDATE settlements SET settlement_attributes = settlement_attributes - 'reconciliationId' - 'reconciliationStatus',
				       updated_at = NOW()
				 WHERE contract_id = $1 AND id = $2`, contractID, id)
		} else {
			_, err = tx.Exec(ctx, `
				UPDATE settlements
				   SET settlement_attributes = COALESCE(settlement_attributes, '{}'::jsonb)
				       || jsonb_build_object('reconciliationId', $3::text, 'reconciliationStatus', $4::text),
				       updated_at = NOW()
				 WHERE contract_id = $1 AND id = $2`, contractID, id, reconID, status)
		}
		if err != nil {
			return fmt.Errorf("store settlement %s: %w", id, err)
		}
	}
	return nil
}

// idTaken reports whether a reconciliationId is already used.
func (s *Service) idTaken(ctx context.Context) func(string) bool {
	return func(candidate string) bool {
		var exists bool
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM reconciliations WHERE id = $1)`, candidate).Scan(&exists)
		return exists
	}
}

// post sends a message through the onix BPP caller, which signs it on the
// way. A non-2xx status or a NACK body is an error.
func (s *Service) post(ctx context.Context, action string, body []byte) ([]byte, error) {
	base := strings.TrimRight(s.cfg.BppCallerURL, "/")
	if base == "" {
		return nil, errors.New("BPP_CALLER_URL is not set")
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
		return respBody, fmt.Errorf("BAP answered HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	if bytes.Contains(respBody, []byte(`"NACK"`)) {
		return respBody, fmt.Errorf("BAP NACKed: %s", strings.TrimSpace(string(respBody)))
	}
	return respBody, nil
}

func (s *Service) logMessage(ctx context.Context, msgID uuid.UUID, action dbsqlc.BecknAction, dir dbsqlc.MessageDirection,
	url, bapID, bapURI, networkID string, payload, response []byte, callErr error) {
	ack := dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true}
	var errMsg *string
	if callErr != nil {
		ack = dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusNACK, Valid: true}
		e := callErr.Error()
		errMsg = &e
	}
	var resp json.RawMessage
	if len(response) > 0 && json.Valid(response) {
		resp = response
	}
	bppID := s.cfg.BppID
	if err := dbsqlc.New(s.pool).InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:   pgtype.UUID{},
		MessageID:       msgID,
		Action:          action,
		Direction:       dir,
		Url:             &url,
		BapID:           &bapID,
		BapUri:          &bapURI,
		BppID:           &bppID,
		NetworkID:       &networkID,
		AckStatus:       ack,
		RequestPayload:  payload,
		ResponsePayload: resp,
		ErrorMessage:    errMsg,
	}); err != nil {
		s.lh.WithModule("reconsvc").Warn().Error(err).Log("failed to write beckn_message_log")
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
