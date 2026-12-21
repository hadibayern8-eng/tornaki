-- 0012_related_purchases_index: phase 04 third corrective pass (owner decision 44, D3;
-- docs/decisions/0020-proof-capacity-and-related-purchases.md). Forward-only: 0001 to 0011 are
-- untouched and no row changes. The 0011 release runs on this schema unchanged.

-- A shop's never-scanned online purchases by purchase time, for the manager's list of purchases near an
-- outage claim. Unscanned purchases are never closed, so without this every read visits all the shop
-- ever had (0020 records the measured plans).
CREATE INDEX sales_unscanned_time_idx ON sales (shop_id, purchased_at, id)
  WHERE status IN ('issued', 'editing', 'qr_expired');
