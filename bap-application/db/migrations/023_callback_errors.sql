-- 023_callback_errors.sql
-- A seller can answer on_select, on_init or on_confirm with an asynchronous
-- error instead of the outcome (ION spec: the callback body carries
-- error = {code, message, details{path, cause}}, e.g. BIZ_FULFILLMENT_UNAVAILABLE
-- when it can't deliver to the buyer's address). The transaction then moves
-- to the step's *_FAILED status and keeps the seller's error here, for the
-- buyer app to show. A later request of the same step (e.g. init again with
-- another address) clears it.
ALTER TYPE transaction_status ADD VALUE IF NOT EXISTS 'QUOTE_FAILED';   -- on_select carried error
ALTER TYPE transaction_status ADD VALUE IF NOT EXISTS 'INIT_FAILED';    -- on_init carried error
ALTER TYPE transaction_status ADD VALUE IF NOT EXISTS 'CONFIRM_FAILED'; -- on_confirm carried error

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS error_action  TEXT; -- the callback that carried it, e.g. on_init
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS error_code    TEXT; -- e.g. BIZ_FULFILLMENT_UNAVAILABLE
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS error_message TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS error_path    TEXT; -- JSONPath of the field at fault, if given
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS error_cause   TEXT;

---- create above / drop below ----

ALTER TABLE transactions DROP COLUMN IF EXISTS error_cause;
ALTER TABLE transactions DROP COLUMN IF EXISTS error_path;
ALTER TABLE transactions DROP COLUMN IF EXISTS error_message;
ALTER TABLE transactions DROP COLUMN IF EXISTS error_code;
ALTER TABLE transactions DROP COLUMN IF EXISTS error_action;
-- Enum values cannot be dropped in PostgreSQL; the statuses stay.
