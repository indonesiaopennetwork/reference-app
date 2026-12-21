package cancellation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	dbsqlc "github.com/ion/winroom/bpp/db/sqlc"
	"github.com/ion/winroom/bpp/internal/config"
	"github.com/ion/winroom/bpp/internal/settlement"
)

// ErrNotActive is returned when the contract is no longer ACTIVE (or, for
// a return, COMPLETE).
var ErrNotActive = errors.New("contract is not ACTIVE")

// LatestContract returns a contract's latest full state: contract_attributes
// when it holds a full contract (the return flow and cancellations keep it
// there), otherwise the most recent init/confirm payload in beckn_message_log.
func LatestContract(ctx context.Context, pool *pgxpool.Pool, txID uuid.UUID, contractAttributes json.RawMessage) (map[string]any, error) {
	var c map[string]any
	if len(contractAttributes) > 0 && json.Unmarshal(contractAttributes, &c) == nil && c["commitments"] != nil {
		return settlement.CurrentContext(normalizeSettlementBasis(c)), nil
	}
	var payload []byte
	if err := pool.QueryRow(ctx, `
		SELECT request_payload FROM beckn_message_log
		WHERE transaction_id = $1 AND action IN ('on_confirm', 'confirm', 'on_init', 'init')
		ORDER BY created_at DESC LIMIT 1`, txID).Scan(&payload); err != nil {
		return nil, fmt.Errorf("load contract from message log: %w", err)
	}
	var msg struct {
		Message struct {
			Contract map[string]any `json:"contract"`
		} `json:"message"`
	}
	if err := json.Unmarshal(payload, &msg); err != nil || msg.Message.Contract == nil {
		return nil, fmt.Errorf("parse stored contract payload: %v", err)
	}
	return settlement.CurrentContext(normalizeSettlementBasis(msg.Message.Contract)), nil
}

// normalizeSettlementBasis renames a pre-ION settlementBasis (DELIVERY, ...)
// in c's settlements, so a contract loaded from an older message still
// validates when it is sent again.
func normalizeSettlementBasis(c map[string]any) map[string]any {
	settlements, _ := c["settlements"].([]any)
	for _, raw := range settlements {
		st, _ := raw.(map[string]any)
		attrs, _ := st["settlementAttributes"].(map[string]any)
		if basis, ok := attrs["settlementBasis"].(string); ok {
			attrs["settlementBasis"] = config.NormalizeSettlementBasis(basis)
		}
	}
	return c
}

// Preview works out what Execute would do -- the resulting contract, fee and
// refund -- and saves nothing (a request with context.try true). The result's
// ContractUpdatedAt is the contract's updated_at it was worked out from.
func Preview(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, items []Item, req Request) (*Result, error) {
	_, res, err := prepare(ctx, pool, bppID, txID, items, req)
	return res, err
}

// Execute cancels items (everything when empty) for req's reason on the
// transaction's ACTIVE contract and persists the outcome in one transaction: the new contract
// state (contract_attributes, and status CANCELLED when full), the refund
// settlement, and the stock returned by the cancelled units.
func Execute(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, items []Item, req Request) (*Result, error) {
	row, res, err := prepare(ctx, pool, bppID, txID, items, req)
	if err != nil {
		return nil, err
	}
	contractJSON, err := json.Marshal(res.Contract)
	if err != nil {
		return nil, err
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	status := row.Status
	if res.Full && req.Return {
		status = dbsqlc.ContractStatusCOMPLETE
	} else if res.Full {
		status = dbsqlc.ContractStatusCANCELLED
	}
	tag, err := tx.Exec(ctx,
		`UPDATE contracts SET status = $1, contract_attributes = $2, updated_at = NOW()
		  WHERE id = $3 AND bpp_id = $4 AND status = $5 AND deleted_at IS NULL`,
		status, contractJSON, row.ID, bppID, row.Status)
	if err != nil {
		return nil, fmt.Errorf("update contract: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrNotActive
	}

	// The payment, with the refund recorded on it, in the settlements table.
	if res.RefundID != "" {
		if st, pa := settlement.Of(res.Contract); st != nil {
			attrs, _ := json.Marshal(pa)
			attrCtx, attrType := settlement.PaymentContext, settlement.PaymentType
			if _, err := tx.Exec(ctx,
				`UPDATE settlements SET settlement_attributes = $3, settlement_attributes_context = $4,
				        settlement_attributes_type = $5, updated_at = NOW()
				  WHERE contract_id = $1 AND id = $2`,
				row.ID, str(st["id"]), attrs, attrCtx, attrType); err != nil {
				return nil, fmt.Errorf("store refunded payment: %w", err)
			}
		}
	}

	// Keep the commitments table in step: close each cancelled commitment and
	// add its ACTIVE replacement (same offer, remaining quantity).
	for oldID, replID := range res.Closed {
		if _, err := tx.Exec(ctx,
			`UPDATE commitments SET status = 'CLOSED'::commitment_status, updated_at = NOW()
			  WHERE contract_id = $1 AND id = $2`, row.ID, oldID); err != nil {
			return nil, fmt.Errorf("close commitment %s: %w", oldID, err)
		}
		if replID == "" {
			continue
		}
		attrs, _ := json.Marshal(commitmentByID(res.Contract, replID)["commitmentAttributes"])
		if _, err := tx.Exec(ctx,
			`INSERT INTO commitments (id, contract_id, status, commitment_attributes, commitment_attributes_context, commitment_attributes_type)
			 SELECT $3, contract_id, 'ACTIVE'::commitment_status, $4, commitment_attributes_context, commitment_attributes_type
			   FROM commitments WHERE contract_id = $1 AND id = $2
			 ON CONFLICT DO NOTHING`, row.ID, oldID, replID, attrs); err != nil {
			return nil, fmt.Errorf("add replacement commitment %s: %w", replID, err)
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO commitment_offers (commitment_id, contract_id, offer_id, offer_descriptor, offer_attributes, resource_ids)
			 SELECT $3, contract_id, offer_id, offer_descriptor, offer_attributes, resource_ids
			   FROM commitment_offers WHERE contract_id = $1 AND commitment_id = $2`, row.ID, oldID, replID); err != nil {
			return nil, fmt.Errorf("copy offer for commitment %s: %w", replID, err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return res, nil
}

// prepare loads the contract and applies the change to a copy of it.
func prepare(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, items []Item, req Request) (dbsqlc.GetActiveContractByTxnIDRow, *Result, error) {
	row, err := dbsqlc.New(pool).GetActiveContractByTxnID(ctx, dbsqlc.GetActiveContractByTxnIDParams{TransactionID: txID, BppID: bppID})
	if err != nil {
		return row, nil, fmt.Errorf("contract not found: %w", err)
	}
	// A delivered contract may already be COMPLETE (its settlement basis
	// event has passed); it can still be returned.
	if row.Status != dbsqlc.ContractStatusACTIVE && !(req.Return && row.Status == dbsqlc.ContractStatusCOMPLETE) {
		return row, nil, fmt.Errorf("%w (status %s)", ErrNotActive, row.Status)
	}
	contract, err := LatestContract(ctx, pool, txID, row.ContractAttributes)
	if err != nil {
		return row, nil, err
	}
	contract["id"] = row.ID.String()
	contract["status"] = map[string]any{"code": string(row.Status)}

	// The seller's dashboard records fulfillment progress in
	// contract_performances; check the cutoff against the furthest stage.
	if rows, err := pool.Query(ctx, `SELECT status_code FROM contract_performances WHERE contract_id = $1`, row.ID); err == nil {
		for rows.Next() {
			var code string
			if rows.Scan(&code) == nil && StageRank(code) > StageRank(req.FulfillmentStatus) {
				req.FulfillmentStatus = code
			}
		}
		rows.Close()
	}

	if req.Return {
		req.DeliveredAt = deliveredAt(ctx, pool, row.ID)
	}
	res, err := Apply(contract, items, req, time.Now())
	if err != nil {
		return row, nil, err
	}
	res.ContractUpdatedAt = row.UpdatedAt.Time
	return row, res, nil
}

func commitmentByID(contract map[string]any, id string) map[string]any {
	for _, cm := range slice(contract["commitments"]) {
		if m := asMap(cm); str(m["id"]) == id {
			return m
		}
	}
	return nil
}

// deliveredAt is when the contract was delivered (contracts.delivered_at, set
// by the seller dashboard); zero when unknown, which leaves the return window
// unchecked.
func deliveredAt(ctx context.Context, pool *pgxpool.Pool, contractID uuid.UUID) time.Time {
	var t *time.Time
	if err := pool.QueryRow(ctx, `SELECT delivered_at FROM contracts WHERE id = $1`, contractID).Scan(&t); err != nil || t == nil {
		return time.Time{}
	}
	return *t
}

// StoreRejectedReturn records a refused return request as the contract's
// latest state (the RETURN performance as Return_Rejected, with the reason)
// and returns that contract for on_update.
func StoreRejectedReturn(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, perf map[string]any, reason string) (map[string]any, error) {
	c, row, err := rejectedReturn(ctx, pool, bppID, txID, perf, reason)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(c)
	if _, err := pool.Exec(ctx, `UPDATE contracts SET contract_attributes = $1, updated_at = NOW() WHERE id = $2 AND bpp_id = $3`, b, row.ID, bppID); err != nil {
		return nil, fmt.Errorf("store rejected return: %w", err)
	}
	return c, nil
}

// PreviewRejectedReturn is StoreRejectedReturn without saving anything (a
// preview, context.try true); it also returns the stored contract's
// updated_at the answer was worked out from.
func PreviewRejectedReturn(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, perf map[string]any, reason string) (map[string]any, time.Time, error) {
	c, row, err := rejectedReturn(ctx, pool, bppID, txID, perf, reason)
	if err != nil {
		return nil, time.Time{}, err
	}
	return c, row.UpdatedAt.Time, nil
}

func rejectedReturn(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, perf map[string]any, reason string) (map[string]any, dbsqlc.GetActiveContractByTxnIDRow, error) {
	row, err := dbsqlc.New(pool).GetActiveContractByTxnID(ctx, dbsqlc.GetActiveContractByTxnIDParams{TransactionID: txID, BppID: bppID})
	if err != nil {
		return nil, row, fmt.Errorf("contract not found: %w", err)
	}
	stored, err := LatestContract(ctx, pool, txID, row.ContractAttributes)
	if err != nil {
		return nil, row, err
	}
	stored["id"] = row.ID.String()
	stored["status"] = map[string]any{"code": string(row.Status)}
	return RejectReturn(stored, perf, reason), row, nil
}
