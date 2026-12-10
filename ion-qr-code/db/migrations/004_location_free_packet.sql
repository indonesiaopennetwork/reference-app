-- 004_location_free_packet.sql
-- A packet is no longer tied to a physical spot: the same QR can be scanned
-- anywhere, and the buyer app searches for merchants around the scanning
-- phone's location (and delivers there). radius_meters stays: how far from
-- the buyer a merchant may be. allow_node_as_delivery now means "delivery to
-- the buyer's location is offered" (self pickup always is).
ALTER TABLE packet DROP COLUMN location_label;
ALTER TABLE packet DROP COLUMN lat;
ALTER TABLE packet DROP COLUMN lon;

---- create above / drop below ----

-- Packets created after the drop get a placeholder spot (0, 0).
ALTER TABLE packet ADD COLUMN location_label TEXT NOT NULL DEFAULT '';
ALTER TABLE packet ADD COLUMN lat DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (lat BETWEEN -90 AND 90);
ALTER TABLE packet ADD COLUMN lon DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (lon BETWEEN -180 AND 180);
ALTER TABLE packet ALTER COLUMN location_label DROP DEFAULT;
ALTER TABLE packet ALTER COLUMN lat DROP DEFAULT;
ALTER TABLE packet ALTER COLUMN lon DROP DEFAULT;
