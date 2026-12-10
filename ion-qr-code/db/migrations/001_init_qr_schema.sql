-- 001_init_qr_schema.sql
-- qr_db schema owned by qr-service (spec v3.2 §3.1, migrations 001a-001c).
-- qr-service owns packet definitions, QR images and scan telemetry only.

-- Part 1: tenant registry. Phase 0 is single-tenant ('ion-ref-bap');
-- tenant_id on packet is a forward-compatible partition key for Phase 2.
CREATE TABLE bap_tenants (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    app_scheme_url  TEXT NOT NULL,
    web_base_url    TEXT NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Part 2: packet definition (12-16 char CSPRNG id, optimistic locking).
CREATE TABLE packet (
    id                      TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9]{12,16}$'),
    tenant_id               TEXT NOT NULL REFERENCES bap_tenants(id),
    title                   TEXT NOT NULL,
    format_type             TEXT NOT NULL CHECK (format_type IN (
                                'KOS_KOSAN', 'CAFE_TO_HOME', 'APARTMENT_LOBBY',
                                'WARUNG_B2B', 'CATALOG_WALL'
                            )),
    fulfillment_mode        TEXT NOT NULL DEFAULT 'INSTANT_BUNDLE' CHECK (fulfillment_mode IN (
                                'INSTANT_BUNDLE', 'SCHEDULED_BULK'
                            )),
    allow_node_as_delivery  BOOLEAN NOT NULL DEFAULT TRUE,
    location_label          TEXT NOT NULL, -- Physical node address (separate from buyer unit/room)
    lat                     DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lon                     DOUBLE PRECISION NOT NULL CHECK (lon BETWEEN -180 AND 180),
    radius_meters           INTEGER NOT NULL DEFAULT 3000 CHECK (radius_meters BETWEEN 100 AND 25000),
    min_basket_value        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_basket_value >= 0), -- Product subtotal only
    currency                TEXT NOT NULL DEFAULT 'IDR',
    status                  TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
                                'DRAFT', 'ACTIVE', 'PAUSED', 'RETIRED'
                            )),
    version                 INTEGER NOT NULL DEFAULT 1, -- Optimistic locking
    metadata                JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by              TEXT NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_packet_tenant_status ON packet(tenant_id, status);

-- Part 3: packet items and mandatory-idempotency scan telemetry.
CREATE TABLE packet_item (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    packet_id       TEXT NOT NULL REFERENCES packet(id) ON DELETE CASCADE,
    match_type      TEXT NOT NULL CHECK (match_type IN ('GTIN', 'ION_SKU', 'TEXT_QUERY')),
    match_value     TEXT NOT NULL,
    display_name    TEXT NOT NULL,
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    is_required     BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT uq_packet_item_sku UNIQUE (packet_id, match_type, match_value)
);
CREATE INDEX idx_packet_item_packet_id ON packet_item(packet_id);

CREATE TABLE packet_scan (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    packet_id         TEXT NOT NULL REFERENCES packet(id),
    client_scan_key   TEXT NOT NULL UNIQUE, -- Mandatory from client; server-generated on /p/:id redirect
    scanned_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scan_source       TEXT NOT NULL CHECK (scan_source IN (
                          'REDIRECT', 'UNIVERSAL_LINK', 'DIRECT_RESOLVE'
                      )),
    user_agent        TEXT,
    client_ip_hash    TEXT, -- Rotating-salt SHA-256; purged after 90 days
    redirect_target   TEXT NOT NULL CHECK (redirect_target IN (
                          'UNIVERSAL_LINK', 'WEB_FALLBACK', 'APP_STORE',
                          'INACTIVE_PAGE', 'NONE'
                      ))
);
CREATE INDEX idx_packet_scan_packet_time ON packet_scan(packet_id, scanned_at DESC);

---- create above / drop below ----

DROP TABLE IF EXISTS packet_scan;
DROP TABLE IF EXISTS packet_item;
DROP TABLE IF EXISTS packet;
DROP TABLE IF EXISTS bap_tenants;
