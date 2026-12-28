-- Queries for persisting contract state received in on_* callbacks.

-- name: UpsertTransaction :exec
-- Creates or updates the transaction tracking row. buyer_subject is
-- deliberately excluded from the ON CONFLICT update, same as bap_id --
-- it's set once at creation (by Select, the only call site that has a
-- buyer identity to give it) and never clobbered by later lifecycle
-- upserts that don't.
INSERT INTO transactions (transaction_id, bap_id, network_id, bpp_id, bpp_uri, status, buyer_subject)
VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (transaction_id) DO UPDATE SET
    bpp_id        = EXCLUDED.bpp_id,
    bpp_uri       = EXCLUDED.bpp_uri,
    status        = EXCLUDED.status,
    -- A new step (or a retry of a failed one) clears the seller's last error.
    error_action  = NULL,
    error_code    = NULL,
    error_message = NULL,
    error_path    = NULL,
    error_cause   = NULL,
    updated_at    = NOW();

-- name: MarkTransactionFailed :exec
-- Moves the transaction to a *_FAILED status and records the error the
-- seller's callback carried. Creates the row if it doesn't exist yet, the
-- same as UpsertTransaction (buyer_subject stays NULL then).
INSERT INTO transactions (transaction_id, bap_id, network_id, bpp_id, bpp_uri, status,
                          error_action, error_code, error_message, error_path, error_cause)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (transaction_id) DO UPDATE SET
    bpp_id        = EXCLUDED.bpp_id,
    bpp_uri       = EXCLUDED.bpp_uri,
    status        = EXCLUDED.status,
    error_action  = EXCLUDED.error_action,
    error_code    = EXCLUDED.error_code,
    error_message = EXCLUDED.error_message,
    error_path    = EXCLUDED.error_path,
    error_cause   = EXCLUDED.error_cause,
    updated_at    = NOW();

-- name: UpsertContractSnapshot :exec
-- Stores (or replaces) the full contract JSON for a given (transaction_id, action).
INSERT INTO contract_snapshots (transaction_id, action, contract_id, contract)
VALUES ($1, $2, $3, $4);

-- name: GetTransaction :one
-- Returns the transaction row for the given transaction UUID.
SELECT transaction_id, bap_id, network_id, bpp_id, bpp_uri, status, created_at, updated_at,
       error_action, error_code, error_message, error_path, error_cause
FROM transactions
WHERE transaction_id = $1;

-- name: GetTransactionForBuyer :one
-- Same as GetTransaction, but scoped to the given buyer_subject -- returns
-- no rows if the transaction belongs to someone else (or has no owner).
SELECT transaction_id, bap_id, network_id, bpp_id, bpp_uri, status, created_at, updated_at,
       error_action, error_code, error_message, error_path, error_cause
FROM transactions
WHERE transaction_id = $1
  AND buyer_subject = $2;

-- name: GetContractSnapshot :one
-- Returns the most recent contract snapshot for a (transaction_id, action) pair.
SELECT id, transaction_id, action, contract_id, contract, created_at, updated_at
FROM contract_snapshots
WHERE transaction_id = $1
  AND action = $2;

-- name: GetLatestContractSnapshot :one
-- Returns the latest snapshot for a transaction (highest priority action).
SELECT id, transaction_id, action, contract_id, contract, created_at, updated_at
FROM contract_snapshots
WHERE transaction_id = $1
ORDER BY created_at DESC
LIMIT 1;

-- name: ListTransactions :many
-- Returns paginated transactions newest-first, with their latest contract snapshot.
SELECT
    t.transaction_id,
    t.bpp_id,
    t.bpp_uri,
    t.status,
    t.created_at,
    t.updated_at,
    cs.contract,
    cs.action AS latest_action
FROM transactions t
LEFT JOIN LATERAL (
    SELECT contract, action
    FROM contract_snapshots
    WHERE transaction_id = t.transaction_id
    ORDER BY created_at DESC
    LIMIT 1
) cs ON true
ORDER BY t.created_at DESC
LIMIT $1 OFFSET $2;

-- name: CountTransactions :one
SELECT COUNT(*) FROM transactions;
