-- 006_network_apps.sql
-- qr-service is one ION service that every buyer app on the network uses.
-- Buyer apps reach it the way they reach every other ION participant: as
-- signed Beckn messages through qr-service's ONIX adapter (onix-qr), which
-- checks each signature against the network registry. There are no API
-- keys: an app is its network subscriber ID (context.bapId).
--
-- bap_tenants now holds two kinds of row:
--   * the default app seeded from config (TENANT_ID): the ION QR console,
--     managed with admin tokens;
--   * one row per buyer app, added the first time that app sends a signed
--     message (id = its subscriber ID). is_active = false blocks the app.
-- A QR isn't tied to the app that created it, so buyer apps need no web
-- address or URL scheme here: both columns become optional.
ALTER TABLE bap_tenants ALTER COLUMN app_scheme_url DROP NOT NULL;
ALTER TABLE bap_tenants ALTER COLUMN web_base_url DROP NOT NULL;

-- Orders placed from a QR scan, as each buyer app reports them
-- (qr/report_order). The ION console lists the orders of every app.
-- One row per app order; a later report of the same order updates it.
CREATE TABLE order_report (
    app_id        TEXT          NOT NULL REFERENCES bap_tenants(id),
    order_id      TEXT          NOT NULL CHECK (length(order_id) BETWEEN 1 AND 200),
    packet_id     TEXT          NOT NULL REFERENCES packet(id) ON DELETE CASCADE,
    scan_id       UUID,
    bpp_id        TEXT,
    provider_id   TEXT,
    provider_name TEXT,
    status        TEXT          NOT NULL CHECK (status IN ('PLACED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'FAILED')),
    total         NUMERIC(14,2) CHECK (total >= 0),
    currency      TEXT          NOT NULL DEFAULT 'IDR',
    ordered_at    TIMESTAMPTZ   NOT NULL,
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, order_id)
);
CREATE INDEX order_report_packet_idx  ON order_report (packet_id, ordered_at DESC);
CREATE INDEX order_report_ordered_idx ON order_report (ordered_at DESC);

---- create above / drop below ----

DROP TABLE order_report;
UPDATE bap_tenants SET web_base_url = '' WHERE web_base_url IS NULL;
UPDATE bap_tenants SET app_scheme_url = '' WHERE app_scheme_url IS NULL;
ALTER TABLE bap_tenants ALTER COLUMN web_base_url SET NOT NULL;
ALTER TABLE bap_tenants ALTER COLUMN app_scheme_url SET NOT NULL;
