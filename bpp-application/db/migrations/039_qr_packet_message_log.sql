-- Audit-log rows for ION QR packets: the qr/* messages a seller sends through
-- onix-bpp to ION's QR service when it creates or changes a packet (the
-- dashboard's "QR Packets" tab). Reads (get, list, QR image) are not logged.
--
-- provider_id: the seller the message was sent for. A qr/* message carries no
-- order, catalog or reconciliation to tie it to a seller, so the row names it;
-- other rows leave it NULL.

ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/create_packet';
ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/update_packet';
ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/publish_packet';
ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/pause_packet';
ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/retire_packet';
ALTER TYPE beckn_action ADD VALUE IF NOT EXISTS 'qr/delete_packet';

ALTER TABLE beckn_message_log ADD COLUMN IF NOT EXISTS provider_id TEXT;

---- create above / drop below ----

ALTER TABLE beckn_message_log DROP COLUMN IF EXISTS provider_id;
-- enum values added to beckn_action are left in place (Postgres cannot drop them).
