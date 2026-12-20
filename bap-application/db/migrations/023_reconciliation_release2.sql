-- ION Release 2 reconciliation (ion-specs releases/release2/schema/core,
-- "Settlement reconciliation"): an exchange (context.transactionId) is
-- PROPOSE, RESPOND, FINAL -- the BAP always sends /reconcile, the BPP always
-- /on_reconcile -- and one batch covers one BAP/BPP pair and one orderDate.
--
-- reconciliations: one row per exchange, as before. direction now says who
-- started it (OUTBOUND: this BAP; INBOUND: the BPP), initiated_by the same as
-- BAP or BPP, phase the last logical message, order_date the batch's
-- orderDate and last_message_id that message's messageId.
--
-- reconciliation_messages: every message of an exchange, sent or received,
-- kept as evidence: the full body, its digest (to tell a retransmission from
-- a reused messageId with changed content), the signature it arrived with,
-- and the synchronous ACK. An outbound message is stored before it is sent
-- and resent with the same identity until it is acknowledged.

ALTER TABLE reconciliations ADD COLUMN IF NOT EXISTS phase           TEXT;
ALTER TABLE reconciliations ADD COLUMN IF NOT EXISTS initiated_by    TEXT;
ALTER TABLE reconciliations ADD COLUMN IF NOT EXISTS order_date      DATE;
ALTER TABLE reconciliations ADD COLUMN IF NOT EXISTS last_message_id TEXT;

CREATE TABLE IF NOT EXISTS reconciliation_messages (
    id                     BIGSERIAL   PRIMARY KEY,
    reconciliation_id      TEXT        NOT NULL REFERENCES reconciliations (id) ON DELETE CASCADE,
    transaction_id         TEXT        NOT NULL,
    message_id             TEXT        NOT NULL,
    action                 TEXT        NOT NULL,            -- reconcile | on_reconcile
    direction              TEXT        NOT NULL,            -- INBOUND | OUTBOUND
    phase                  TEXT,                            -- PROPOSE | RESPOND | FINAL; NULL for an error report
    initiated_by           TEXT,                            -- BAP | BPP
    in_reply_to_message_id TEXT,
    order_date             DATE,
    payload                JSONB       NOT NULL,
    payload_digest         TEXT        NOT NULL,
    signature              TEXT,                            -- Authorization header received, when forwarded
    -- OUTBOUND: SENDING | SENT | FAILED. INBOUND: RECEIVED.
    delivery_status        TEXT        NOT NULL,
    ack_payload            JSONB,                           -- the synchronous ACK (or NACK)
    error_message          TEXT,
    attempts               INT         NOT NULL DEFAULT 0,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (direction, message_id)
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_messages_exchange
    ON reconciliation_messages (reconciliation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reconciliation_messages_undelivered
    ON reconciliation_messages (delivery_status) WHERE direction = 'OUTBOUND' AND delivery_status <> 'SENT';

---- create above / drop below ----

DROP TABLE IF EXISTS reconciliation_messages;
ALTER TABLE reconciliations DROP COLUMN IF EXISTS last_message_id;
ALTER TABLE reconciliations DROP COLUMN IF EXISTS order_date;
ALTER TABLE reconciliations DROP COLUMN IF EXISTS initiated_by;
ALTER TABLE reconciliations DROP COLUMN IF EXISTS phase;
