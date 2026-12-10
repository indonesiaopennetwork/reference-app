-- name: UpsertTenant :exec
-- Phase 0 single-tenant seed, run at startup from config.
INSERT INTO bap_tenants (id, name, app_scheme_url, web_base_url, is_active)
VALUES ($1, $2, $3, $4, TRUE)
ON CONFLICT (id) DO UPDATE
SET name           = EXCLUDED.name,
    app_scheme_url = EXCLUDED.app_scheme_url,
    web_base_url   = EXCLUDED.web_base_url;

-- name: GetTenant :one
SELECT * FROM bap_tenants WHERE id = $1;
