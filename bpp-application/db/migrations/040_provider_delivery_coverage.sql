-- 040_provider_delivery_coverage.sql
-- How far from its own postal code a seller delivers (internal/deliveryarea):
-- AREA (same 5-digit postal code), CITY (same first 3 digits), PROVINCE
-- (first 2), REGION (first digit) or NATIONAL (anywhere). An init whose
-- delivery address is outside it is answered with on_init carrying error
-- BIZ_FULFILLMENT_UNAVAILABLE. NULL = the BPP's DELIVERY_COVERAGE
-- (default NATIONAL).
ALTER TABLE providers ADD COLUMN IF NOT EXISTS delivery_coverage TEXT
    CHECK (delivery_coverage IN ('AREA', 'CITY', 'PROVINCE', 'REGION', 'NATIONAL'));

---- create above / drop below ----

ALTER TABLE providers DROP COLUMN IF EXISTS delivery_coverage;
