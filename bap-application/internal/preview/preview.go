// Package preview keeps the previews of cancel and update (ion-beckn.yaml
// context.try and context.requestDigest).
//
// The BAP asks for a preview (try: true) and records it as SENT. The BPP's
// on_cancel / on_update with try: true is the result; it is kept exactly as
// received (RECEIVED) so the commit can carry the BLAKE2b-512 digest of those
// bytes. The buyer accepts (the BAP commits with try: false and that digest)
// or declines. An on_update preview the BAP did not ask for is the BPP's own
// proposal and is recorded the same way, started by the BPP.
package preview

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/blake2b"
)

// DigestPrefix starts every requestDigest value (RequestDigest.digest).
const DigestPrefix = "BLAKE-512="

// Digest is the requestDigest value for a preview body: BLAKE2b-512 over the
// exact bytes, base64 encoded.
func Digest(body []byte) string {
	sum := blake2b.Sum512(body)
	return DigestPrefix + base64.StdEncoding.EncodeToString(sum[:])
}

// RequestDigest is context.requestDigest.
type RequestDigest struct {
	Digest string `json:"digest"`
}

// IsPreview reports whether context.try marks a preview; absent means commit.
func IsPreview(try *bool) bool { return try != nil && *try }

// States of a preview.
const (
	StateSent     = "SENT"     // asked for, waiting for the BPP
	StateReceived = "RECEIVED" // the BPP's answer is here, waiting for the buyer
	StateAccepted = "ACCEPTED" // committed
	StateDeclined = "DECLINED"
	StateFailed   = "FAILED" // the BPP refused the preview or the commit
)

// Who started a preview.
const (
	StartedByBAP = "BAP"
	StartedByBPP = "BPP"
)

// ErrUnknown is returned for a preview callback that matches nothing this BAP
// asked for and that the BPP may not start (only on_update may).
var ErrUnknown = errors.New("preview matches no request")

// Preview is one row of change_previews.
type Preview struct {
	ID              uuid.UUID       `json:"id"`
	TransactionID   uuid.UUID       `json:"transaction_id"`
	Action          string          `json:"action"`
	StartedBy       string          `json:"started_by"`
	State           string          `json:"state"`
	RequestContract json.RawMessage `json:"-"`
	PreviewContract json.RawMessage `json:"preview_contract,omitempty"`
	Digest          string          `json:"-"`
	Error           string          `json:"error,omitempty"`
	CreatedAt       time.Time       `json:"created_at"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

// Sent records a preview request before it goes out.
func Sent(ctx context.Context, pool *pgxpool.Pool, msgID, txID uuid.UUID, action string, requestContract json.RawMessage) error {
	_, err := pool.Exec(ctx, `
		INSERT INTO change_previews (message_id, transaction_id, action, started_by, state, request_contract)
		VALUES ($1, $2, $3, $4, $5, $6)`, msgID, txID, action, StartedByBAP, StateSent, []byte(requestContract))
	return err
}

// Received records a preview callback (try: true), body exactly as received.
// It answers the BAP's request with the same messageId; an on_update the BAP
// did not ask for is the BPP's own proposal. Anything else is ErrUnknown.
func Received(ctx context.Context, pool *pgxpool.Pool, msgID, txID uuid.UUID, action string, body []byte, contract json.RawMessage) error {
	digest := Digest(body)
	tag, err := pool.Exec(ctx, `
		UPDATE change_previews
		   SET state = $4, preview_body = $5, preview_contract = $6, digest = $7, updated_at = NOW()
		 WHERE message_id = $1 AND transaction_id = $2 AND action = $3 AND started_by = $8 AND state = $9`,
		msgID, txID, action, StateReceived, body, []byte(contract), digest, StartedByBAP, StateSent)
	if err != nil {
		return err
	}
	if tag.RowsAffected() > 0 {
		return nil
	}
	if action != "update" {
		return ErrUnknown
	}
	tag, err = pool.Exec(ctx, `
		INSERT INTO change_previews (message_id, transaction_id, action, started_by, state, preview_body, preview_contract, digest)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		ON CONFLICT (message_id) DO NOTHING`,
		msgID, txID, action, StartedByBPP, StateReceived, body, []byte(contract), digest)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrUnknown
	}
	return err
}

const columns = `message_id, transaction_id, action, started_by, state, request_contract, preview_contract,
	COALESCE(digest, ''), COALESCE(error, ''), created_at, updated_at`

func scan(row pgx.Row) (Preview, error) {
	var p Preview
	var req, prev []byte
	err := row.Scan(&p.ID, &p.TransactionID, &p.Action, &p.StartedBy, &p.State, &req, &prev,
		&p.Digest, &p.Error, &p.CreatedAt, &p.UpdatedAt)
	p.RequestContract, p.PreviewContract = req, prev
	return p, err
}

// Get loads one preview.
func Get(ctx context.Context, pool *pgxpool.Pool, id uuid.UUID) (Preview, error) {
	return scan(pool.QueryRow(ctx, `SELECT `+columns+` FROM change_previews WHERE message_id = $1`, id))
}

// Open lists a transaction's previews still to be dealt with (SENT,
// RECEIVED or FAILED), newest first.
func Open(ctx context.Context, pool *pgxpool.Pool, txID uuid.UUID) ([]Preview, error) {
	rows, err := pool.Query(ctx, `SELECT `+columns+` FROM change_previews
		WHERE transaction_id = $1 AND state IN ('SENT', 'RECEIVED', 'FAILED')
		ORDER BY created_at DESC`, txID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Preview{}
	for rows.Next() {
		p, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// SetState moves a preview to state (with the error, if any) when it is in
// one of from; it reports whether it moved.
func SetState(ctx context.Context, pool *pgxpool.Pool, id uuid.UUID, state, errMsg string, from ...string) (bool, error) {
	var errPtr *string
	if errMsg != "" {
		errPtr = &errMsg
	}
	tag, err := pool.Exec(ctx, `
		UPDATE change_previews SET state = $2, error = $3, updated_at = NOW()
		 WHERE message_id = $1 AND (COALESCE(cardinality($4::text[]), 0) = 0 OR state = ANY($4))`, id, state, errPtr, from)
	return err == nil && tag.RowsAffected() > 0, err
}

// Committed records the commit sent for an accepted preview.
func Committed(ctx context.Context, pool *pgxpool.Pool, id, commitMsgID uuid.UUID) error {
	_, err := pool.Exec(ctx, `UPDATE change_previews SET commit_message_id = $2, updated_at = NOW() WHERE message_id = $1`, id, commitMsgID)
	return err
}
