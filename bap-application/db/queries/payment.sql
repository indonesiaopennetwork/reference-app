-- Queries for DOKU Checkout payment sessions (see migrations
-- 017_payment_sessions.sql and 018_payment_sessions_by_request_id.sql, and
-- internal/dokusvc / internal/dokunotifysvc). One row per payment attempt;
-- invoice_number is the order's transaction id (shared by every attempt of
-- that order), request_id tells the attempts apart.

-- name: InsertPaymentSession :one
-- Records that a DOKU checkout session was created for a transaction.
INSERT INTO payment_sessions (transaction_id, invoice_number, request_id, doku_token_id, amount)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetPaymentSessionByRequestID :one
-- Looks up the attempt a DOKU notification refers to, by the Request-Id of
-- the checkout call that created it (DOKU's transaction.original_request_id).
SELECT *
FROM payment_sessions
WHERE request_id = $1;

-- name: GetPaymentSessionByInvoiceNumber :one
-- Fallback for rows created before request_id existed: the newest attempt
-- with this invoice number.
SELECT *
FROM payment_sessions
WHERE invoice_number = $1
ORDER BY created_at DESC
LIMIT 1;

-- name: GetLatestPaidPaymentSession :one
-- The payment that justifies calling Confirm for this transaction -- there
-- should be at most one PAID session per transaction, but DESC + LIMIT 1
-- guards against a retried checkout leaving more than one row.
SELECT *
FROM payment_sessions
WHERE transaction_id = $1
  AND status = 'PAID'
ORDER BY updated_at DESC
LIMIT 1;

-- name: UpdatePaymentSessionStatus :exec
-- Applies the outcome reported by a verified DOKU notification to that one
-- attempt.
UPDATE payment_sessions
SET status = $2,
    gateway_ref = $3,
    method = $4,
    paid_at = $5,
    raw_notification = $6,
    updated_at = NOW()
WHERE id = $1;
