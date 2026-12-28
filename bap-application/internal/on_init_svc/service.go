package oninitsvc

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
	"github.com/ion/winroom/bap/internal/becknerr"
	"github.com/ion/winroom/bap/internal/config"
	reconcilesvc "github.com/ion/winroom/bap/internal/reconcile_svc"
)

// OnInitService persists the on_init contract snapshot (which carries the BPP-assigned contract id).
type OnInitService struct {
	pool *pgxpool.Pool
	cfg  *config.Config
	lh   *logharbour.Logger
}

func NewOnInitService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *OnInitService {
	return &OnInitService{pool: pool, cfg: cfg, lh: lh}
}

// becknInActivity is the structured payload logged when receiving an inbound Beckn callback.
type becknInActivity struct {
	Action  string          `json:"action"`
	TxnID   string          `json:"txn_id"`
	MsgID   string          `json:"msg_id"`
	BapID   string          `json:"bap_id"`
	BppID   string          `json:"bpp_id"`
	Payload json.RawMessage `json:"payload"`
}

// Process persists the on_init snapshot and writes to beckn_message_log.
func (s *OnInitService) Process(ctx context.Context, req *OnInitRequest) {
	start := time.Now()
	reqJSON, _ := json.Marshal(req)
	txID, _ := uuid.Parse(req.Context.TransactionID)
	msgID, _ := uuid.Parse(req.Context.MessageID)
	q := dbsqlc.New(s.pool)

	// Extract the contract id from the contract JSON (BPP assigned it during init).
	contractID := extractContractID(req.Message.Contract)

	// The seller answered with an error instead of the outcome: fail this
	// step and keep the error for the buyer app. No contract snapshot is
	// stored, so the last good one (e.g. the quote) stays the latest and a
	// retry builds on it.
	var errMsg *string
	if req.Error.Present() {
		summary := req.Error.Summary()
		errMsg = &summary
		if err := becknerr.MarkFailed(ctx, q, becknerr.Callback{
			Action:        "on_init",
			TransactionID: txID,
			BapID:         s.cfg.BapID,
			NetworkID:     req.Context.NetworkID,
			BppID:         req.Context.BppID,
			BppURI:        req.Context.BppURI,
		}, req.Error); err != nil {
			s.lh.WithModule("on_init_svc").Warn().Error(err).Log("mark transaction failed")
		}
		s.lh.WithModule("on_init_svc").Warn().Log(fmt.Sprintf("on_init error on txn %s from %s: %s", req.Context.TransactionID, req.Context.BppID, summary))
	} else {
		// Upsert transaction with INIT_RECEIVED status.
		if err := q.UpsertTransaction(ctx, dbsqlc.UpsertTransactionParams{
			TransactionID: txID,
			BapID:         s.cfg.BapID,
			NetworkID:     strPtr(req.Context.NetworkID),
			BppID:         strPtr(req.Context.BppID),
			BppUri:        strPtr(req.Context.BppURI),
			Status:        dbsqlc.TransactionStatusINITRECEIVED,
		}); err != nil {
			s.lh.WithModule("on_init_svc").Warn().Error(err).Log("upsert transaction failed")
		}

		// The BPP states the commission its final price comes to (on the price,
		// commission.amount, from its offers' terms); flag it when this BAP
		// computes otherwise -- reconciliation would dispute the commission.
		var priced map[string]any
		if json.Unmarshal(req.Message.Contract, &priced) == nil {
			if stated, computed, ok := reconcilesvc.CheckCommission(priced); ok && stated != computed {
				s.lh.WithModule("on_init_svc").Warn().Log(fmt.Sprintf(
					"commission mismatch on txn %s: seller states %v, buyer app computes %v", req.Context.TransactionID, stated, computed))
			}
		}

		// Store contract snapshot under 'on_init', keeping the BPP contract id.
		contractJSON := req.Message.Contract
		if len(contractJSON) == 0 {
			contractJSON = json.RawMessage("null")
		}
		if err := q.UpsertContractSnapshot(ctx, dbsqlc.UpsertContractSnapshotParams{
			TransactionID: txID,
			Action:        dbsqlc.BecknActionOnInit,
			ContractID:    contractID,
			Contract:      contractJSON,
		}); err != nil {
			s.lh.WithModule("on_init_svc").Warn().Error(err).Log("upsert contract snapshot failed")
		}

	}

	// Audit log.
	ms := int32(time.Since(start).Milliseconds())
	if err := q.InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:        pgtype.UUID{Bytes: txID, Valid: true},
		MessageID:            msgID,
		Action:               dbsqlc.BecknActionOnInit,
		Direction:            dbsqlc.MessageDirectionINBOUND,
		Url:                  strPtr("/api/webhook/on_init"),
		BapID:                strPtr(req.Context.BapID),
		BapUri:               strPtr(req.Context.BapURI),
		BppID:                strPtr(req.Context.BppID),
		BppUri:               strPtr(req.Context.BppURI),
		NetworkID:            strPtr(req.Context.NetworkID),
		AckStatus:            dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true},
		ErrorMessage:         errMsg,
		RequestPayload:       reqJSON,
		ProcessingDurationMs: &ms,
	}); err != nil {
		s.lh.WithModule("on_init_svc").Warn().Error(err).Log(fmt.Sprintf("message log insert failed: %v", err))
	}

	s.lh.WithModule("on_init_svc").LogActivity(
		fmt.Sprintf("← IN   ON_INIT   | txn=%.8s… | bpp=%s | contractId=%s | dur=%dms", req.Context.TransactionID, req.Context.BppID, safeStr(contractID), time.Since(start).Milliseconds()),
		becknInActivity{
			Action:  "on_init",
			TxnID:   req.Context.TransactionID,
			MsgID:   req.Context.MessageID,
			BapID:   req.Context.BapID,
			BppID:   req.Context.BppID,
			Payload: reqJSON,
		},
	)
}

// extractContractID pulls the "id" field from the contract JSON blob.
func extractContractID(raw json.RawMessage) *string {
	if len(raw) == 0 {
		return nil
	}
	var c struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(raw, &c); err != nil || c.ID == "" {
		return nil
	}
	return &c.ID
}

func safeStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
