-- name: UpsertOrderReport :one
-- Stores a buyer app's report of a QR order; a later report of the same
-- order (app_id, order_id) updates it.
INSERT INTO order_report (
    app_id, order_id, packet_id, scan_id, bpp_id, provider_id, provider_name,
    status, total, currency, ordered_at
) VALUES (
    sqlc.arg(app_id), sqlc.arg(order_id), sqlc.arg(packet_id), sqlc.narg(scan_id),
    sqlc.narg(bpp_id), sqlc.narg(provider_id), sqlc.narg(provider_name),
    sqlc.arg(status), sqlc.narg(total)::float8, sqlc.arg(currency), sqlc.arg(ordered_at)
)
ON CONFLICT (app_id, order_id) DO UPDATE
SET packet_id     = EXCLUDED.packet_id,
    scan_id       = COALESCE(EXCLUDED.scan_id, order_report.scan_id),
    bpp_id        = COALESCE(EXCLUDED.bpp_id, order_report.bpp_id),
    provider_id   = COALESCE(EXCLUDED.provider_id, order_report.provider_id),
    provider_name = COALESCE(EXCLUDED.provider_name, order_report.provider_name),
    status        = EXCLUDED.status,
    total         = COALESCE(EXCLUDED.total, order_report.total),
    currency      = EXCLUDED.currency,
    ordered_at    = EXCLUDED.ordered_at,
    updated_at    = now()
RETURNING (xmax = 0) AS created;

-- name: ListOrderReports :many
-- Every app's QR orders for the ION console, newest first.
SELECT r.app_id, t.name AS app_name, r.order_id, r.packet_id, p.title AS packet_title,
       r.scan_id, r.bpp_id, r.provider_id, r.provider_name, r.status,
       r.total, r.currency, r.ordered_at, r.created_at, r.updated_at
FROM order_report r
JOIN bap_tenants t ON t.id = r.app_id
JOIN packet p ON p.id = r.packet_id
WHERE (sqlc.narg(app_id)::text IS NULL OR r.app_id = sqlc.narg(app_id)::text)
  AND (sqlc.narg(packet_id)::text IS NULL OR r.packet_id = sqlc.narg(packet_id)::text)
  AND (sqlc.narg(status)::text IS NULL OR r.status = sqlc.narg(status)::text)
ORDER BY r.ordered_at DESC, r.app_id, r.order_id
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountOrderReports :one
SELECT count(*) FROM order_report r
WHERE (sqlc.narg(app_id)::text IS NULL OR r.app_id = sqlc.narg(app_id)::text)
  AND (sqlc.narg(packet_id)::text IS NULL OR r.packet_id = sqlc.narg(packet_id)::text)
  AND (sqlc.narg(status)::text IS NULL OR r.status = sqlc.narg(status)::text);
