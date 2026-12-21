-- 009_wider_delivery_range.sql: delivery range up to 1,000 km (was 25 km).
ALTER TABLE packet DROP CONSTRAINT packet_radius_meters_check,
    ADD CONSTRAINT packet_radius_meters_check CHECK (radius_meters BETWEEN 100 AND 1000000);

---- create above / drop below ----

UPDATE packet SET radius_meters = LEAST(radius_meters, 25000);
ALTER TABLE packet DROP CONSTRAINT packet_radius_meters_check,
    ADD CONSTRAINT packet_radius_meters_check CHECK (radius_meters BETWEEN 100 AND 25000);
