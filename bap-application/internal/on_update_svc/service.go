package onupdatesvc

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
	"github.com/ion/winroom/bap/internal/config"
	"github.com/ion/winroom/bap/internal/preview"
)

type Service struct {
	pool *pgxpool.Pool
	cfg  *config.Config
	lh   *logharbour.Logger
}

func NewService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Service {
	return &Service{pool: pool, cfg: cfg, lh: lh}
}

// Process stores the updated contract snapshot received in on_update.
func (s *Service) Process(ctx context.Context, req *OnUpdateRequest, raw []byte) {
	if preview.IsPreview(req.Context.Try) {
		s.processPreview(ctx, req, raw)
		return
	}

	start := time.Now()
	reqJSON, _ := json.Marshal(req)
	txID, _ := uuid.Parse(req.Context.TransactionID)
	msgID, _ := uuid.Parse(req.Context.MessageID)
	q := dbsqlc.New(s.pool)

	contractJSON := req.Message.Contract
	if len(contractJSON) == 0 {
		contractJSON = json.RawMessage("null")
	}
	contractID := extractContractID(contractJSON)

	// Follow the contract's status: a partial cancellation leaves it ACTIVE
	// (back to CONFIRMED), cancelling the last item makes it CANCELLED.
	var contractStatus struct {
		Status struct {
			Code string `json:"code"`
		} `json:"status"`
	}
	_ = json.Unmarshal(contractJSON, &contractStatus)
	txnStatus := map[string]dbsqlc.TransactionStatus{
		"ACTIVE":    dbsqlc.TransactionStatusCONFIRMED,
		"CANCELLED": dbsqlc.TransactionStatusCANCELLED,
		"COMPLETE":  dbsqlc.TransactionStatusCOMPLETE,
	}[contractStatus.Status.Code]
	if txnStatus != "" {
		if err := q.UpsertTransaction(ctx, dbsqlc.UpsertTransactionParams{
			TransactionID: txID,
			BapID:         s.cfg.BapID,
			NetworkID:     strPtr(req.Context.NetworkID),
			BppID:         strPtr(req.Context.BppID),
			BppUri:        strPtr(req.Context.BppURI),
			Status:        txnStatus,
		}); err != nil {
			s.lh.WithModule("on_update_svc").Warn().Error(err).Log("upsert transaction failed")
		}
	}

	if err := q.UpsertContractSnapshot(ctx, dbsqlc.UpsertContractSnapshotParams{
		TransactionID: txID,
		Action:        dbsqlc.BecknActionOnUpdate,
		ContractID:    contractID,
		Contract:      contractJSON,
	}); err != nil {
		s.lh.WithModule("on_update_svc").Warn().Error(err).Log("upsert contract snapshot failed")
	}

	ms := int32(time.Since(start).Milliseconds())
	if err := q.InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:        pgtype.UUID{Bytes: txID, Valid: true},
		MessageID:            msgID,
		Action:               dbsqlc.BecknActionOnUpdate,
		Direction:            dbsqlc.MessageDirectionINBOUND,
		Url:                  strPtr("/api/webhook/on_update"),
		BapID:                strPtr(req.Context.BapID),
		BapUri:               strPtr(req.Context.BapURI),
		BppID:                strPtr(req.Context.BppID),
		BppUri:               strPtr(req.Context.BppURI),
		NetworkID:            strPtr(req.Context.NetworkID),
		AckStatus:            dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true},
		RequestPayload:       reqJSON,
		ProcessingDurationMs: &ms,
	}); err != nil {
		s.lh.WithModule("on_update_svc").Warn().Error(err).Log(fmt.Sprintf("message log insert failed: %v", err))
	}

	s.lh.WithModule("on_update_svc").LogActivity(
		fmt.Sprintf("← IN   ON_UPDATE | txn=%.8s… | bpp=%s | dur=%dms", req.Context.TransactionID, req.Context.BppID, time.Since(start).Milliseconds()),
		json.RawMessage(reqJSON),
	)
}

// processPreview records a preview (try true) -- the result the BPP would
// apply -- for the buyer to accept or decline (internal/preview). Nothing
// else changes: not the transaction status, not the contract snapshot.
func (s *Service) processPreview(ctx context.Context, req *OnUpdateRequest, raw []byte) {
	txID, _ := uuid.Parse(req.Context.TransactionID)
	msgID, _ := uuid.Parse(req.Context.MessageID)
	reqJSON, _ := json.Marshal(req)
	err := preview.Received(ctx, s.pool, msgID, txID, "update", raw, req.Message.Contract)
	if err != nil {
		s.lh.WithModule("on_update_svc").Warn().Error(err).Log("on_update preview not recorded")
	}
	if err := dbsqlc.New(s.pool).InsertMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:  pgtype.UUID{Bytes: txID, Valid: true},
		MessageID:      msgID,
		Action:         dbsqlc.BecknActionOnUpdate,
		Direction:      dbsqlc.MessageDirectionINBOUND,
		Url:            strPtr("/api/webhook/on_update"),
		BapID:          strPtr(req.Context.BapID),
		BapUri:         strPtr(req.Context.BapURI),
		BppID:          strPtr(req.Context.BppID),
		BppUri:         strPtr(req.Context.BppURI),
		NetworkID:      strPtr(req.Context.NetworkID),
		AckStatus:      dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true},
		RequestPayload: reqJSON,
		ErrorMessage:   errStrPtr(err),
	}); err != nil {
		s.lh.WithModule("on_update_svc").Warn().Error(err).Log("message log insert failed")
	}
	s.lh.WithModule("on_update_svc").LogActivity(
		fmt.Sprintf("← IN   ON_UPDATE (preview) | txn=%.8s… | bpp=%s", req.Context.TransactionID, req.Context.BppID),
		json.RawMessage(reqJSON),
	)
}

func errStrPtr(err error) *string {
	if err == nil {
		return nil
	}
	m := err.Error()
	return &m
}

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

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
