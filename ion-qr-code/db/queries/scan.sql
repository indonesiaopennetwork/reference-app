-- name: InsertScan :one
-- Idempotent on client_scan_key: returns no row when the key already exists
-- (callers then read the existing row with GetScanByKey).
INSERT INTO packet_scan (packet_id, client_scan_key, scan_source, user_agent, client_ip_hash, redirect_target)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (client_scan_key) DO NOTHING
RETURNING id;

-- name: GetScanByKey :one
SELECT id, packet_id FROM packet_scan WHERE client_scan_key = $1;

-- name: PurgeScanIPHashes :execrows
-- 90-day retention for client_ip_hash (spec §3.1).
UPDATE packet_scan SET client_ip_hash = NULL
WHERE client_ip_hash IS NOT NULL AND scanned_at < sqlc.arg(cutoff);

-- name: SetScanApp :exec
-- Records the app the buyer picked on the scan page (the first pick only).
UPDATE packet_scan SET app_id = sqlc.arg(app_id)
WHERE id = sqlc.arg(id) AND packet_id = sqlc.arg(packet_id) AND app_id IS NULL;
