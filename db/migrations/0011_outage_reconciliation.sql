-- 0011_outage_reconciliation: phase 04 second corrective pass (owner decision 43;
-- docs/decisions/0019-outage-reconciliation-and-proof-scans.md). Forward-only: 0001 to 0010 are
-- untouched. The 0010 release still runs on this schema: the column is nullable and it never writes it.

-- 1. The outage claim that credited an online purchase ---------------------------------------------
-- An online purchase nobody scanned does not block an outage approval of its receipt. The approval
-- then closes that purchase here, so its loyalty can never be recorded a second time, whatever
-- happens to its receipt, till or QR afterwards. Set once, never cleared.
ALTER TABLE sales ADD COLUMN outage_claim_id uuid;
ALTER TABLE sales
  ADD CONSTRAINT sales_outage_claim_fkey FOREIGN KEY (retailer_id, outage_claim_id)
    REFERENCES outage_claims (retailer_id, id),
  -- A reconciled purchase never reaches a state that holds stock or credit, and is never voided.
  ADD CONSTRAINT sales_outage_reconciled_check CHECK (
    outage_claim_id IS NULL OR status NOT IN ('approved', 'claimed', 'settled', 'voided'));
CREATE INDEX sales_outage_claim_idx ON sales (outage_claim_id) WHERE outage_claim_id IS NOT NULL;

-- 2. A reconciled purchase is closed -----------------------------------------------------------------
-- Only the sweeps may still record what server time already made of it (an unscanned QR or a pending
-- claim that lapsed). The rest of the function is 0010's.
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
  IF (OLD.outage_claim_id IS NOT NULL AND (
        NEW.outage_claim_id IS DISTINCT FROM OLD.outage_claim_id
        OR NOT ((OLD.status = 'issued' AND NEW.status = 'qr_expired')
             OR (OLD.status IN ('scanned', 'parked') AND NEW.status = 'expired'))))
     OR (NEW.outage_claim_id IS NOT NULL AND
         (NEW.receipt_reference, NEW.till_id) IS DISTINCT FROM (OLD.receipt_reference, OLD.till_id)) THEN
    RAISE EXCEPTION 'a sale credited through an outage claim is closed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'sales_outage_reconciled';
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

-- 3. Purchases already reconciled before this migration ----------------------------------------------
-- Linked only where the records prove it, and only while the purchase holds no stock or credit:
-- - the approval's own audit event names it as an unscanned purchase of that receipt; or
-- - it still carries exactly the receipt and till an outage claim was credited with.
-- Final and awaiting-payment sales are left as they are (0019 lists how to find them for review).
UPDATE sales s
   SET outage_claim_id = proven.claim_id, version = s.version + 1, updated_at = now()
  FROM (
    SELECT DISTINCT ON (sale_id) sale_id, claim_id
      FROM (
        SELECT n.id AS sale_id, o.id AS claim_id, 1 AS proof
          FROM audit_events a
          JOIN outage_claims o ON o.id::text = a.details ->> 'outageClaimId' AND o.status = 'approved'
          JOIN sales n ON n.retailer_id = o.retailer_id AND n.shop_id = o.shop_id
                      AND n.reference = ANY (string_to_array(a.details ->> 'unscannedSales', ','))
         WHERE a.action = 'outage_claim.decided' AND a.details ->> 'status' = 'approved'
        UNION ALL
        SELECT n.id, r.outage_claim_id, 2
          FROM receipt_credits r
          JOIN sales n ON n.retailer_id = r.retailer_id AND n.shop_id = r.shop_id
                      AND n.business_date = r.business_date AND n.receipt_reference = r.receipt_reference
                      AND n.till_id IS NOT DISTINCT FROM r.till_id
         WHERE r.source_kind = 'outage_claim'
      ) AS found
     ORDER BY sale_id, proof, claim_id
  ) AS proven
 WHERE s.id = proven.sale_id AND s.status IN ('issued', 'editing', 'qr_expired', 'scanned', 'parked');
