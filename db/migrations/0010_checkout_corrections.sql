-- 0010_checkout_corrections: phase 04 corrective pass (owner decision 42;
-- docs/decisions/0018-checkout-corrections.md). Forward-only: 0001 to 0009 are untouched and every
-- existing row is kept. The 0009 release still runs on this schema: the new columns have defaults or
-- are nullable, and it never changes sales.pos_can_park after creation.

-- 1. Shop-level POS parking capability -----------------------------------------------------------
-- Whether staff can suspend a bill in this shop's POS, confirmed by the retailer. Every existing
-- shop starts as unknown (the safe default): only a supported shop permits new parking.
ALTER TABLE shops
  ADD COLUMN pos_parking text NOT NULL DEFAULT 'unknown'
    CONSTRAINT shops_pos_parking_check CHECK (pos_parking IN ('supported', 'unsupported', 'unknown'));

-- 2. A sale keeps the capability its shop had when it was created --------------------------------
-- sales.pos_can_park is that snapshot. It joins the facts the guard fixes, so a later shop setting
-- (or any other write) can never change an existing sale. The rest of the function is 0009's.
CREATE OR REPLACE FUNCTION sales_progression_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a sale changes one version at a time' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'sales_version_progression';
  END IF;
  IF (NEW.id, NEW.retailer_id, NEW.shop_id, NEW.reference, NEW.issued_by, NEW.create_key, NEW.purchased_at,
      NEW.business_date, NEW.offer_id, NEW.created_at, NEW.pos_can_park)
     IS DISTINCT FROM
     (OLD.id, OLD.retailer_id, OLD.shop_id, OLD.reference, OLD.issued_by, OLD.create_key, OLD.purchased_at,
      OLD.business_date, OLD.offer_id, OLD.created_at, OLD.pos_can_park) THEN
    RAISE EXCEPTION 'a sale''s identity, shop, cashier, purchase time and parking capability are fixed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_identity_immutable';
  END IF;
  IF OLD.status IN ('claimed', 'settled', 'voided', 'expired') THEN
    RAISE EXCEPTION 'a final sale does not change' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'sales_final_immutable';
  END IF;
  IF NOT (
       (OLD.status = NEW.status AND OLD.status IN ('issued', 'editing', 'qr_expired', 'scanned', 'parked', 'approved'))
    OR (OLD.status = 'issued' AND NEW.status IN ('editing', 'qr_expired', 'scanned', 'voided'))
    OR (OLD.status = 'editing' AND NEW.status IN ('issued', 'voided'))
    OR (OLD.status = 'qr_expired' AND NEW.status IN ('issued', 'editing', 'voided'))
    OR (OLD.status = 'scanned' AND NEW.status IN ('parked', 'approved', 'claimed', 'expired', 'voided'))
    OR (OLD.status = 'parked' AND NEW.status IN ('scanned', 'approved', 'expired', 'voided'))
    OR (OLD.status = 'approved' AND NEW.status IN ('settled', 'voided'))
  ) THEN
    RAISE EXCEPTION 'sale transition % to % is not allowed', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_transition';
  END IF;
  RETURN NEW;
END $$;

-- 3. Outage proof scanning: one attempt at a time, spaced out ------------------------------------
-- When the proof was last handed to the scanner, so opening the review queue never rescans a file
-- another request just tried.
ALTER TABLE outage_evidence ADD COLUMN scan_attempted_at timestamptz;

-- 4. Indexes for the paged lists and for matching a receipt ----------------------------------------
-- Outage review pages: one status, ordered by (submitted_at, id). Replaces the 0009 index, whose
-- columns are this one's prefix.
CREATE INDEX outage_claims_page_idx ON outage_claims (shop_id, status, submitted_at, id);
DROP INDEX outage_claims_review_idx;
-- Outage review history: approved and rejected together, in one order.
CREATE INDEX outage_claims_history_idx ON outage_claims (shop_id, submitted_at, id)
  WHERE status IN ('approved', 'rejected');
-- Other claims of the same receipt.
CREATE INDEX outage_claims_receipt_idx ON outage_claims (retailer_id, shop_id, business_date, receipt_reference);
-- Online purchases recorded with the same receipt.
CREATE INDEX sales_receipt_idx ON sales (retailer_id, shop_id, business_date, receipt_reference)
  WHERE receipt_reference IS NOT NULL;
-- A claimant's own purchases at the shop that day with no receipt recorded.
CREATE INDEX sales_customer_day_idx ON sales (customer_id, shop_id, business_date)
  WHERE customer_id IS NOT NULL AND receipt_reference IS NULL;
-- Shift-close reconciliation pages: scanned, parked and approved sales, ordered by (created_at, id).
-- Replaces the 0009 index of approved sales only, which served the unpaged list.
CREATE INDEX sales_unsettled_page_idx ON sales (shop_id, created_at, id)
  WHERE status IN ('scanned', 'parked', 'approved');
DROP INDEX sales_reconciliation_idx;
