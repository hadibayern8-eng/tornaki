-- 0014_phase05_corrections: phase 05 first corrective pass (owner decision 52; docs/decisions/0021).
-- Forward-only. 0001 to 0013 are untouched. The 0013 release still runs on this schema: no column it
-- writes becomes required, and its inserts get the same values they meant.

-- 1. A pause ends an exceptional handover review (P05-05) --------------------------------------------
-- The review's case records why the hold ended: `reward_paused` (a system outcome, like `reward_ended`).
ALTER TABLE reward_cases DROP CONSTRAINT reward_cases_outcome_check;
ALTER TABLE reward_cases ADD CONSTRAINT reward_cases_outcome_check CHECK (outcome IS NULL OR outcome IN (
  'kept_by_customer', 'settled_at_till', 'other',
  'customer_confirmed', 'customer_denied', 'manager_released', 'reward_ended', 'reward_paused'));
ALTER TABLE reward_cases DROP CONSTRAINT reward_cases_resolved_check;
ALTER TABLE reward_cases ADD CONSTRAINT reward_cases_resolved_check CHECK (
  (status = 'resolved') = (outcome IS NOT NULL AND resolved_at IS NOT NULL)
  AND (outcome IS NULL OR outcome IN ('customer_confirmed', 'customer_denied', 'reward_ended', 'reward_paused')
       OR (resolution_reason IS NOT NULL AND resolved_by IS NOT NULL)));

-- Reviews left open on a paused reward by the 0013 release: the pause ended them (ADR 0021, section 5).
-- The attempt, the report, the case and the audit history stay; only the hold ends, with its reason.
WITH stale AS (
  SELECT a.id AS attempt_id, a.retailer_id, a.shop_id, a.reward_id, r.customer_id, r.paused_at
    FROM reward_collection_attempts a
    JOIN program_rewards r ON r.id = a.reward_id
   WHERE a.status = 'handover_review' AND r.status = 'paused'
), ended AS (
  UPDATE reward_collection_attempts a
     SET status = 'review_closed', ended_at = s.paused_at, end_reason = 'reward_paused'
    FROM stale s WHERE a.id = s.attempt_id
  RETURNING a.id
), resolved AS (
  UPDATE reward_cases c
     SET status = 'resolved', outcome = 'reward_paused', resolved_at = s.paused_at
    FROM stale s WHERE c.attempt_id = s.attempt_id AND c.status = 'open'
  RETURNING c.id, c.attempt_id
)
INSERT INTO audit_events (occurred_at, action, subject_user_id, retailer_id, shop_id, details)
SELECT now(), 'reward.handover_review_ended', s.customer_id, s.retailer_id, s.shop_id,
       jsonb_build_object('rewardId', s.reward_id, 'attemptId', s.attempt_id, 'caseId', c.id,
                          'reason', 'reward_paused', 'by', 'migration_0014')
  FROM stale s JOIN resolved c ON c.attempt_id = s.attempt_id;

-- 2. Only the customer confirms a collection (owner decision 52, D4) --------------------------------
-- A reward becomes collected only through an attempt its own customer confirmed, and an attempt is
-- confirmed only by the reward's customer, never by the cashier who handed it over. No staff role,
-- retailer owner, support agent or administrator has another path, here or in the API.
CREATE FUNCTION reward_collection_attempts_confirm_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'confirmed' AND (TG_OP = 'INSERT' OR OLD.status <> 'confirmed') THEN
    IF NEW.confirmed_by = NEW.cashier_id OR NOT EXISTS (
         SELECT 1 FROM program_rewards r WHERE r.id = NEW.reward_id AND r.customer_id = NEW.confirmed_by) THEN
      RAISE EXCEPTION 'only the reward''s customer confirms its collection' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'reward_collection_customer_only';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reward_collection_attempts_confirm_guard BEFORE INSERT OR UPDATE ON reward_collection_attempts
  FOR EACH ROW EXECUTE FUNCTION reward_collection_attempts_confirm_guard();

CREATE FUNCTION program_rewards_collection_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'collected' AND OLD.status <> 'collected' THEN
    IF OLD.status <> 'earned' OR NOT EXISTS (
         SELECT 1 FROM reward_collection_attempts a
          WHERE a.id = NEW.collected_attempt_id AND a.reward_id = NEW.id AND a.status = 'confirmed'
            AND a.confirmed_by = NEW.customer_id AND a.shop_id = NEW.collected_shop_id) THEN
      RAISE EXCEPTION 'a reward is collected only by its customer''s confirmation of an available reward'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'program_rewards_customer_confirmation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER program_rewards_collection_guard BEFORE UPDATE ON program_rewards
  FOR EACH ROW EXECUTE FUNCTION program_rewards_collection_guard();

-- 3. The actual POS refund business date (owner decision 52, D5; P05-13) ----------------------------
-- From now on `pos_business_date` is the business date of the refund in the POS, entered by the manager,
-- and `pos_date_basis` says so ('pos_refund'). Rows recorded under 0013, and inserts by the 0013 release,
-- leave it NULL: their `pos_business_date` is the Tornaki recording date in the shop's zone. They are
-- not rewritten (append-only) and no refund date is invented for them; they keep their identity.
ALTER TABLE purchase_changes ADD COLUMN pos_date_basis text
  CONSTRAINT purchase_changes_pos_date_basis_check
  CHECK (pos_date_basis IS NULL OR (pos_date_basis = 'pos_refund' AND pos_reference IS NOT NULL));

-- 4. Complete queues (P05-08): every list is a keyset page; these keep each page an index range -----
CREATE INDEX reward_cases_shop_resolved_idx ON reward_cases (shop_id, opened_at, id) WHERE status = 'resolved';
CREATE INDEX reward_complaints_shop_unresolved_idx ON reward_complaints (shop_id, filed_at, id)
  WHERE status IN ('open', 'rejected');
CREATE INDEX reward_complaints_shop_resolved_idx ON reward_complaints (shop_id, filed_at, id)
  WHERE status IN ('upheld', 'closed');
CREATE INDEX reward_complaints_open_idx_filed ON reward_complaints (filed_at, id) WHERE status = 'open';
CREATE INDEX reward_complaints_support_resolved_idx ON reward_complaints (filed_at, id)
  WHERE escalated_at IS NOT NULL AND status IN ('upheld', 'closed');
-- A reward's latest complaint, read for every reward of a wallet page (P05-12): an index probe each.
CREATE INDEX reward_complaints_reward_idx ON reward_complaints (reward_id, filed_at DESC, id DESC);
