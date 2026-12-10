-- DOKU invoice_number is now the order's transaction_id (see
-- clientsvc.InitiatePayment), so every payment attempt for one order --
-- the first checkout and each Retry -- shares the same invoice_number.
-- DOKU accepts a repeated invoice_number while it is unpaid and answers
-- "INVOICE ALREADY USED" once it's paid.
--
-- An attempt is now identified by request_id: the Request-Id header this
-- BAP sent on that checkout call. DOKU echoes it back as
-- transaction.original_request_id in the payment notification (the join key
-- internal/dokunotifysvc uses), and the release API needs it too.
-- request_id is NULL on rows created before this migration; those are still
-- found by invoice_number.

ALTER TABLE payment_sessions DROP CONSTRAINT IF EXISTS payment_sessions_invoice_number_key;

CREATE INDEX idx_payment_sessions_invoice ON payment_sessions (invoice_number);

ALTER TABLE payment_sessions ADD COLUMN request_id TEXT UNIQUE;

COMMENT ON COLUMN payment_sessions.request_id IS
    'Request-Id of the DOKU checkout call that created this attempt; DOKU '
    'reports it back as transaction.original_request_id.';

---- create above / drop below ----

ALTER TABLE payment_sessions DROP COLUMN IF EXISTS request_id;

DROP INDEX IF EXISTS idx_payment_sessions_invoice;

-- Fails if more than one attempt already shares an invoice_number.
ALTER TABLE payment_sessions ADD CONSTRAINT payment_sessions_invoice_number_key UNIQUE (invoice_number);
