-- Preview and commit for cancel and update (ion-beckn.yaml context.try and
-- context.requestDigest). The BAP first sends cancel / update with try: true;
-- the BPP answers in on_cancel / on_update with try: true -- the result
-- (refund, fees, new total) -- and changes nothing. Once the buyer accepts,
-- the BAP commits: the same request with try: false and requestDigest, the
-- BLAKE2b-512 digest of the exact preview body received. A BPP may also send
-- an on_update preview of its own (try: true); the buyer accepts it the same
-- way, by an update commit carrying its digest.
--
-- change_previews: one row per preview. message_id is the preview's
-- messageId (the BAP's request, echoed by the callback; or the BPP's
-- on_update). request_contract is the contract the BAP's preview request
-- carried (the commit carries the same), preview_body the callback body
-- exactly as received and digest its requestDigest value.
-- state: SENT (waiting for the BPP), RECEIVED (waiting for the buyer),
-- ACCEPTED (committed), DECLINED, FAILED (the BPP refused; error says why).

CREATE TABLE IF NOT EXISTS change_previews (
    message_id       UUID        PRIMARY KEY,
    transaction_id   UUID        NOT NULL,
    action           TEXT        NOT NULL,            -- cancel | update
    started_by       TEXT        NOT NULL,            -- BAP | BPP
    state            TEXT        NOT NULL,
    request_contract JSONB,
    preview_body     BYTEA,
    preview_contract JSONB,
    digest           TEXT,
    commit_message_id UUID,
    error            TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_change_previews_txn ON change_previews (transaction_id, created_at DESC);

---- create above / drop below ----

DROP TABLE IF EXISTS change_previews;
