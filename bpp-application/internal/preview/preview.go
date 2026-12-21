// Package preview implements preview and commit for cancel and update
// (ion-beckn.yaml context.try and context.requestDigest).
//
// A request with try: true is a preview: the BPP works out the result, sends
// it in on_cancel / on_update with try: true and changes nothing. It records
// the digest of the body it sent (Save). The buyer commits with try: false and
// requestDigest, the BLAKE2b-512 digest of that exact body; Commit checks it
// against the recorded previews and uses the preview up.
package preview

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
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

// Rejection is why a commit is refused; the handler NACKs it (HTTP 400) with
// Code and Message as the error.
type Rejection struct {
	Code    string
	Message string
}

func (r *Rejection) Error() string { return r.Message }

// IsPreview reports whether context.try asks for a preview; absent means commit.
func IsPreview(try *bool) bool { return try != nil && *try }

// Save records a preview sent for a transaction: the digest of the
// on_cancel / on_update body, the contract the preview request carried and
// the stored contract's updated_at the preview was worked out from.
func Save(ctx context.Context, pool *pgxpool.Pool, txID uuid.UUID, action, messageID, digest string, requestContract json.RawMessage, contractUpdatedAt time.Time) error {
	var updatedAt *time.Time
	if !contractUpdatedAt.IsZero() {
		updatedAt = &contractUpdatedAt
	}
	if len(requestContract) == 0 {
		requestContract = nil
	}
	_, err := pool.Exec(ctx, `
		INSERT INTO change_previews (transaction_id, action, message_id, digest, request_contract, contract_updated_at)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		txID, action, messageID, digest, requestContract, updatedAt)
	return err
}

// Commit checks a commit (try false or absent) for action on txID: it must
// carry the digest of a preview this BPP sent for the same transaction and
// action, not used before, made from the contract as it still is, and the
// commit must carry the same contract the preview request did. On success the
// preview is used up. Anything else is a *Rejection.
func Commit(ctx context.Context, pool *pgxpool.Pool, bppID string, txID uuid.UUID, action string, rd *RequestDigest, requestContract json.RawMessage) error {
	if rd == nil || rd.Digest == "" {
		return &Rejection{"CTX_MISSING_FIELD", "context.requestDigest is required on a commit (try false): send a preview (try true) first and commit with the digest of its " + "on_" + action + " body"}
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var (
		id         int64
		previewed  []byte
		madeFrom   *time.Time
		consumedAt *time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT id, request_contract, contract_updated_at, consumed_at
		  FROM change_previews
		 WHERE transaction_id = $1 AND action = $2 AND digest = $3
		 ORDER BY id DESC LIMIT 1
		 FOR UPDATE`, txID, action, rd.Digest).Scan(&id, &previewed, &madeFrom, &consumedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return &Rejection{"CTX_INVALID_FIELD", "context.requestDigest matches no on_" + action + " preview sent for this transaction"}
	}
	if err != nil {
		return err
	}
	if consumedAt != nil {
		return &Rejection{"CTX_INVALID_FIELD", "the preview this requestDigest names was already committed"}
	}

	var current *time.Time
	if err := tx.QueryRow(ctx,
		`SELECT updated_at FROM contracts WHERE transaction_id = $1 AND bpp_id = $2 AND deleted_at IS NULL LIMIT 1`,
		txID, bppID).Scan(&current); err != nil {
		return fmt.Errorf("load contract: %w", err)
	}
	if madeFrom != nil && (current == nil || !current.Equal(*madeFrom)) {
		return &Rejection{"BIZ_QUOTE_EXPIRED_OR_CHANGED", "the order changed after this preview was sent; ask for a new preview"}
	}
	if len(previewed) > 0 && !SameJSON(previewed, requestContract) {
		return &Rejection{"CTX_INVALID_FIELD", "the commit's contract is not the one that was previewed"}
	}

	if _, err := tx.Exec(ctx, `UPDATE change_previews SET consumed_at = NOW() WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SameJSON reports whether a and b hold the same JSON value (key order and
// spacing aside).
func SameJSON(a, b []byte) bool {
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return false
	}
	return reflect.DeepEqual(x, y)
}
