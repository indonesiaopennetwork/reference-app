-- 003_simplify_packet.sql
-- v1 packet: a spot plus the items a buyer can choose from. The buyer app
-- decides quantities at checkout, every item must be stocked by the chosen
-- merchant, and orders are in IDR, so these columns go:
--   packet.fulfillment_mode, packet.currency, packet.metadata,
--   packet_item.quantity, packet_item.is_required.
-- format_type becomes an optional label (shown on the poster); a packet
-- created without one is GENERAL.
ALTER TABLE packet DROP COLUMN fulfillment_mode;
ALTER TABLE packet DROP COLUMN currency;
ALTER TABLE packet DROP COLUMN metadata;
ALTER TABLE packet_item DROP COLUMN quantity;
ALTER TABLE packet_item DROP COLUMN is_required;

ALTER TABLE packet DROP CONSTRAINT packet_format_type_check;
ALTER TABLE packet ALTER COLUMN format_type SET DEFAULT 'GENERAL';
ALTER TABLE packet ADD CONSTRAINT packet_format_type_check CHECK (format_type IN (
    'GENERAL', 'KOS_KOSAN', 'CAFE_TO_HOME', 'APARTMENT_LOBBY', 'WARUNG_B2B', 'CATALOG_WALL'
));

---- create above / drop below ----

UPDATE packet SET format_type = 'KOS_KOSAN' WHERE format_type = 'GENERAL';
ALTER TABLE packet DROP CONSTRAINT packet_format_type_check;
ALTER TABLE packet ALTER COLUMN format_type DROP DEFAULT;
ALTER TABLE packet ADD CONSTRAINT packet_format_type_check CHECK (format_type IN (
    'KOS_KOSAN', 'CAFE_TO_HOME', 'APARTMENT_LOBBY', 'WARUNG_B2B', 'CATALOG_WALL'
));

ALTER TABLE packet_item ADD COLUMN is_required BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE packet_item ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0);
ALTER TABLE packet ADD COLUMN metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE packet ADD COLUMN currency TEXT NOT NULL DEFAULT 'IDR';
ALTER TABLE packet ADD COLUMN fulfillment_mode TEXT NOT NULL DEFAULT 'INSTANT_BUNDLE' CHECK (fulfillment_mode IN (
    'INSTANT_BUNDLE', 'SCHEDULED_BULK'
));
