-- 005_merchant_packet.sql
-- A packet holds one merchant's products. The console picks products from a
-- network search; the packet stores which merchant they come from and, per
-- item, the merchant's own product (match_type ION_SKU, match_value = the
-- Beckn resource id) with its full name, image and the price when picked.
-- All new columns are nullable: packets saved before this have no merchant
-- and keep their GTIN / TEXT_QUERY items.
ALTER TABLE packet ADD COLUMN merchant_bpp_id TEXT;
ALTER TABLE packet ADD COLUMN merchant_provider_id TEXT;
ALTER TABLE packet ADD COLUMN merchant_name TEXT;
ALTER TABLE packet ADD CONSTRAINT packet_merchant_check CHECK (
    (merchant_bpp_id IS NULL AND merchant_provider_id IS NULL AND merchant_name IS NULL)
    OR (merchant_bpp_id <> '' AND merchant_provider_id <> '')
);

ALTER TABLE packet_item ADD COLUMN image_url TEXT;
ALTER TABLE packet_item ADD COLUMN price NUMERIC(14, 2) CHECK (price >= 0);

---- create above / drop below ----

ALTER TABLE packet_item DROP COLUMN price;
ALTER TABLE packet_item DROP COLUMN image_url;
ALTER TABLE packet DROP CONSTRAINT packet_merchant_check;
ALTER TABLE packet DROP COLUMN merchant_name;
ALTER TABLE packet DROP COLUMN merchant_provider_id;
ALTER TABLE packet DROP COLUMN merchant_bpp_id;
