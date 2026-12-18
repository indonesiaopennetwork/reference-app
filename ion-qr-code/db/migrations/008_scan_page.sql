-- 008_scan_page.sql
-- A scanned QR now opens a scan page on qr-service (GET /p/:id): the
-- packet's products and the buyer apps the buyer can order them in. An app
-- is listed there when it is active and has a web_base_url: its QR page,
-- which opens with ?packet_id=..&scan_id=.. The ION console sets each app's
-- name, logo and web address, and blocks apps.
ALTER TABLE bap_tenants ADD COLUMN logo_url TEXT CHECK (logo_url <> '');

-- The app the buyer picked on the scan page (NULL until then).
ALTER TABLE packet_scan ADD COLUMN app_id TEXT REFERENCES bap_tenants(id);
ALTER TABLE packet_scan DROP CONSTRAINT packet_scan_redirect_target_check;
ALTER TABLE packet_scan ADD CONSTRAINT packet_scan_redirect_target_check
    CHECK (redirect_target IN ('UNIVERSAL_LINK', 'WEB_FALLBACK', 'APP_STORE', 'INACTIVE_PAGE', 'NONE', 'SCAN_PAGE'));

---- create above / drop below ----

UPDATE packet_scan SET redirect_target = 'WEB_FALLBACK' WHERE redirect_target = 'SCAN_PAGE';
ALTER TABLE packet_scan DROP CONSTRAINT packet_scan_redirect_target_check;
ALTER TABLE packet_scan ADD CONSTRAINT packet_scan_redirect_target_check
    CHECK (redirect_target IN ('UNIVERSAL_LINK', 'WEB_FALLBACK', 'APP_STORE', 'INACTIVE_PAGE', 'NONE'));
ALTER TABLE packet_scan DROP COLUMN app_id;
ALTER TABLE bap_tenants DROP COLUMN logo_url;
