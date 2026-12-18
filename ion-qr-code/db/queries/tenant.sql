-- name: UpsertTenant :exec
-- Seeds the default app (TENANT_ID) at startup from config.
INSERT INTO bap_tenants (id, name, app_scheme_url, web_base_url, is_active)
VALUES ($1, $2, $3, $4, TRUE)
ON CONFLICT (id) DO UPDATE
SET name           = EXCLUDED.name,
    app_scheme_url = EXCLUDED.app_scheme_url,
    web_base_url   = EXCLUDED.web_base_url;

-- name: GetTenant :one
SELECT * FROM bap_tenants WHERE id = $1;

-- name: EnsureNetworkApp :one
-- Adds a buyer app the first time it sends a signed message (id = its
-- network subscriber ID) and says whether it may use qr-service.
INSERT INTO bap_tenants (id, name, is_active)
VALUES ($1, $1, TRUE)
ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
RETURNING is_active;

-- name: ListApps :many
-- Every app, for the ION console's Apps page: the default app, buyer apps
-- and seller apps, oldest first.
SELECT * FROM bap_tenants ORDER BY created_at, id;

-- name: InsertApp :one
-- An app the ION console adds before it has sent any message. Returns no
-- row when the id exists already.
INSERT INTO bap_tenants (id, name, web_base_url, logo_url, is_active)
VALUES ($1, $2, $3, $4, TRUE)
ON CONFLICT (id) DO NOTHING
RETURNING *;

-- name: UpdateApp :one
UPDATE bap_tenants
SET name = $2, web_base_url = $3, logo_url = $4, is_active = $5
WHERE id = $1
RETURNING *;

-- name: ListScanPageApps :many
-- The buyer apps a scan page offers: active, with a web address.
SELECT id, name, web_base_url, logo_url FROM bap_tenants
WHERE is_active AND COALESCE(web_base_url, '') <> ''
ORDER BY lower(name), id;

-- name: GetScanPageApp :one
-- One app the scan page offers (no row when it isn't offered).
SELECT id, name, web_base_url, logo_url FROM bap_tenants
WHERE id = $1 AND is_active AND COALESCE(web_base_url, '') <> '';
