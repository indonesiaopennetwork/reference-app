-- 022_qr_quoted_fulfillment.sql
-- The QR checkout now asks pickup or delivery (and the delivery postal code)
-- before quoting, so the seller prices delivery for it. The order keeps what
-- was quoted ("SELF_PICKUP|<pickup point id>" or
-- "DELIVERY_TO_QR_NODE|<postal code>"); checkout must match it, or the price
-- would be for another fulfilment. NULL for orders quoted before this.
ALTER TABLE qr_orders ADD COLUMN IF NOT EXISTS quoted_fulfillment TEXT;

---- create above / drop below ----

ALTER TABLE qr_orders DROP COLUMN IF EXISTS quoted_fulfillment;
