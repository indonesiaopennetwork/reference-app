-- name: CreatePacket :one
INSERT INTO packet (
    id, tenant_id, title, format_type, allow_node_as_delivery,
    radius_meters, min_basket_value,
    merchant_bpp_id, merchant_provider_id, merchant_name,
    status, created_by
) VALUES (
    $1, $2, $3, $4, $5,
    $6, $7,
    $8, $9, $10,
    'DRAFT', $11
)
RETURNING *;

-- name: GetPacket :one
-- One app's own packet (changes are limited to the app that created it).
SELECT * FROM packet WHERE id = $1 AND tenant_id = $2;

-- name: GetPacketByID :one
-- Any app's packet: every buyer app can open every QR, so reads aren't
-- limited to the app that created the packet.
SELECT * FROM packet WHERE id = $1;

-- name: GetPacketWithTenant :one
-- Public lookups (/p/:id, POST /scans): whether the packet's app is active too.
SELECT p.id, p.status, p.tenant_id, t.is_active AS tenant_active
FROM packet p
JOIN bap_tenants t ON t.id = p.tenant_id
WHERE p.id = $1;

-- name: ListPackets :many
-- One app's packets, or every app's when tenant_id is NULL (the ION console).
SELECT * FROM packet
WHERE (sqlc.narg(tenant_id)::text IS NULL OR tenant_id = sqlc.narg(tenant_id)::text)
  AND (sqlc.narg(status)::text IS NULL OR status = sqlc.narg(status)::text)
ORDER BY created_at DESC, id
LIMIT sqlc.arg(row_limit) OFFSET sqlc.arg(row_offset);

-- name: CountPackets :one
SELECT COUNT(*) FROM packet
WHERE (sqlc.narg(tenant_id)::text IS NULL OR tenant_id = sqlc.narg(tenant_id)::text)
  AND (sqlc.narg(status)::text IS NULL OR status = sqlc.narg(status)::text);

-- name: UpdatePacket :one
-- Optimistic lock: matches only the caller's expected version.
UPDATE packet
SET title                  = sqlc.arg(title),
    format_type            = sqlc.arg(format_type),
    allow_node_as_delivery = sqlc.arg(allow_node_as_delivery),
    radius_meters          = sqlc.arg(radius_meters),
    min_basket_value       = sqlc.arg(min_basket_value),
    merchant_bpp_id        = sqlc.narg(merchant_bpp_id),
    merchant_provider_id   = sqlc.narg(merchant_provider_id),
    merchant_name          = sqlc.narg(merchant_name),
    status                = sqlc.arg(status),
    version                = version + 1,
    updated_at             = NOW()
WHERE id = sqlc.arg(id)
  AND tenant_id = sqlc.arg(tenant_id)
  AND version = sqlc.arg(expected_version)
  AND status <> 'RETIRED'
RETURNING *;

-- name: TransitionPacketStatus :one
-- Optimistic lock + allowed-from-state guard in one statement.
UPDATE packet
SET status = sqlc.arg(new_status), version = version + 1, updated_at = NOW()
WHERE id = sqlc.arg(id)
  AND tenant_id = sqlc.arg(tenant_id)
  AND version = sqlc.arg(expected_version)
  AND status = ANY(sqlc.arg(from_statuses)::text[])
RETURNING *;

-- name: ListPacketItems :many
SELECT * FROM packet_item WHERE packet_id = $1 ORDER BY sort_order, display_name;

-- name: DeletePacketItems :exec
DELETE FROM packet_item WHERE packet_id = $1;

-- name: InsertPacketItem :exec
INSERT INTO packet_item (packet_id, match_type, match_value, display_name, sort_order, image_url, price, catalog_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: GetPacketForUpdate :one
-- Locks the packet row for a delete. A concurrent scan insert (its foreign key
-- check takes a KEY SHARE lock on this row) waits until the delete commits, so
-- no scan can land between deleting the scans and deleting the packet.
SELECT * FROM packet WHERE id = $1 AND tenant_id = $2 FOR UPDATE;

-- name: DeletePacketScans :exec
-- Scan telemetry goes with its packet (packet_scan has no ON DELETE CASCADE).
DELETE FROM packet_scan WHERE packet_id = $1;

-- name: DeletePacket :execrows
-- Never deletes a live packet; items cascade. Optimistic lock on version.
DELETE FROM packet
WHERE id = sqlc.arg(id)
  AND tenant_id = sqlc.arg(tenant_id)
  AND version = sqlc.arg(expected_version)
  AND status <> 'ACTIVE';
