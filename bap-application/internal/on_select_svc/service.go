package onselectsvc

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
)

// OnSelectService persists the quoted contract snapshot received from the BPP's on_select.
type OnSelectService struct {
	pool *pgxpool.Pool
	cfg  *config.Config
	lh   *logharbour.Logger
}

func NewOnSelectService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *OnSelectService {
	return &OnSelectService{pool: pool, cfg: cfg, lh: lh}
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

// Process persists the on_select snapshot and writes to beckn_message_log.
func (s *OnSelectService) Process(ctx context.Context, req *OnSelectRequest) {
	start := time.Now()
	reqJSON, _ := json.Marshal(req)
	txID, _ := uuid.Parse(req.Context.TransactionID)
	msgID, _ := uuid.Parse(req.Context.MessageID)
	q := dbsqlc.New(s.pool)

	// The seller answered with an error instead of the outcome: fail this
	// step and keep the error for the buyer app. No contract snapshot is
	// stored, so the last good one (e.g. the quote) stays the latest and a
	// retry builds on it.
	var errMsg *string
	if req.Error.Present() {
		summary := req.Error.Summary()
		errMsg = &summary
		if err := becknerr.MarkFailed(ctx, q, becknerr.Callback{
			Action:        "on_select",
			TransactionID: txID,
			BapID:         s.cfg.BapID,
			NetworkID:     req.Context.NetworkID,
			BppID:         req.Context.BppID,
			BppURI:        req.Context.BppURI,
		}, req.Error); err != nil {
			s.lh.WithModule("on_select_svc").Warn().Error(err).Log("mark transaction failed")
		}
		s.lh.WithModule("on_select_svc").Warn().Log(fmt.Sprintf("on_select error on txn %s from %s: %s", req.Context.TransactionID, req.Context.BppID, summary))
	} else {
		// Upsert transaction row (creates it if it doesn't exist from a prior step).
		if err := q.UpsertTransaction(ctx, dbsqlc.UpsertTransactionParams{
			TransactionID: txID,
			BapID:         s.cfg.BapID,
			NetworkID:     strPtr(req.Context.NetworkID),
			BppID:         strPtr(req.Context.BppID),
			BppUri:        strPtr(req.Context.BppURI),
			Status:        dbsqlc.TransactionStatusQUOTERECEIVED,
		}); err != nil {
			s.lh.WithModule("on_select_svc").Warn().Error(err).Log("upsert transaction failed")
		}

		// Store the contract snapshot.
		contractJSON := req.Message.Contract
		if len(contractJSON) == 0 {
			contractJSON = json.RawMessage("null")
		}
		if err := q.UpsertContractSnapshot(ctx, dbsqlc.UpsertContractSnapshotParams{
			TransactionID: txID,
			Action:        dbsqlc.BecknActionOnSelect,
			ContractID:    nil, // BPP assigns contract id during on_init, not on_select
			Contract:      contractJSON,
		}); err != nil {
			s.lh.WithModule("on_select_svc").Warn().Error(err).Log("upsert contract snapshot failed")
		}

	}

	// Audit log.
	ms := int32(time.Since(start).Milliseconds())
	if err := q.InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:        pgtype.UUID{Bytes: txID, Valid: true},
		MessageID:            msgID,
		Action:               dbsqlc.BecknActionOnSelect,
		Direction:            dbsqlc.MessageDirectionINBOUND,
		Url:                  strPtr("/api/webhook/on_select"),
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
		s.lh.WithModule("on_select_svc").Warn().Error(err).Log(fmt.Sprintf("message log insert failed: %v", err))
	}

	s.lh.WithModule("on_select_svc").LogActivity(
		fmt.Sprintf("← IN   ON_SELECT | txn=%.8s… | bpp=%s | dur=%dms", req.Context.TransactionID, req.Context.BppID, time.Since(start).Milliseconds()),
		becknInActivity{
			Action:  "on_select",
			TxnID:   req.Context.TransactionID,
			MsgID:   req.Context.MessageID,
			BapID:   req.Context.BapID,
			BppID:   req.Context.BppID,
			Payload: reqJSON,
		},
	)
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
