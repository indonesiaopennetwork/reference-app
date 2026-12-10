-- 002_scan_ip_hash_purge_index.sql
-- Supports the 90-day client_ip_hash purge (internal/janitor) without a
-- full scan of packet_scan: only rows still holding a hash are indexed.
CREATE INDEX idx_packet_scan_ip_hash_purge
    ON packet_scan(scanned_at)
    WHERE client_ip_hash IS NOT NULL;

---- create above / drop below ----

DROP INDEX IF EXISTS idx_packet_scan_ip_hash_purge;
