-- 007_seller_packet_item.sql
-- Seller apps now create packets for their own merchants through the
-- network API (qr/create_packet on the onix-qr seller entry). Each item
-- names a product by its place in the seller's published catalog:
-- catalog_id + resource_id (stored as match_type ION_SKU, match_value =
-- resource_id). With the packet's merchant_bpp_id these name exactly one
-- product on the network, even when two catalogs reuse a resource id. So
-- the item key becomes (match_type, match_value, catalog_id), and a packet
-- may hold the same resource id from two catalogs.
-- catalog_id is NULL for items saved before this (and for console packets,
-- which don't know the catalog).
ALTER TABLE packet_item ADD COLUMN catalog_id TEXT CHECK (catalog_id <> '');

ALTER TABLE packet_item DROP CONSTRAINT uq_packet_item_sku;
CREATE UNIQUE INDEX uq_packet_item_product
    ON packet_item (packet_id, match_type, match_value, COALESCE(catalog_id, ''));

---- create above / drop below ----

DROP INDEX uq_packet_item_product;
DELETE FROM packet_item a USING packet_item b
    WHERE a.packet_id = b.packet_id AND a.match_type = b.match_type
      AND a.match_value = b.match_value AND a.id > b.id;
ALTER TABLE packet_item ADD CONSTRAINT uq_packet_item_sku UNIQUE (packet_id, match_type, match_value);
ALTER TABLE packet_item DROP COLUMN catalog_id;
