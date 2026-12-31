-- Preview and commit for cancel and update (ion-beckn.yaml context.try and
-- context.requestDigest). A request with try: true is a preview: the BPP
-- works out the result, sends it in on_cancel / on_update with try: true and
-- changes nothing. The buyer then commits with try: false and requestDigest,
-- the BLAKE2b-512 digest of the exact preview body the BPP sent.
--
-- change_previews: one row per preview sent. digest is that of the on_cancel /
-- on_update body as sent; request_contract the contract the preview request
-- carried (the commit must carry the same); contract_updated_at the
-- contract's updated_at when the preview was made -- a contract changed since
-- makes the preview stale. consumed_at is set when a commit uses the preview,
-- so it can be used only once.

CREATE TABLE IF NOT EXISTS change_previews (
    id                  BIGSERIAL   PRIMARY KEY,
    transaction_id      UUID        NOT NULL,
    action              TEXT        NOT NULL,            -- cancel | update
    message_id          TEXT        NOT NULL,            -- the preview request's messageId (echoed by the callback)
    digest              TEXT        NOT NULL,            -- BLAKE-512=<base64> of the callback body
    request_contract    JSONB,
    contract_updated_at TIMESTAMPTZ,
    consumed_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_change_previews_txn ON change_previews (transaction_id, action, digest);

---- create above / drop below ----

DROP TABLE IF EXISTS change_previews;
