-- 0007_loyalty_integrity: phase 03 independent-review corrections and owner decision 14
-- (business-flow revision R11). Forward-only; 0001 to 0006 are untouched. Design:
-- docs/decisions/0015-historical-entitlement-and-ledger-integrity.md.
--   1. Bank transfers: the market time zone that dates a date-only bank value date (R11).
--   2. Billing facts read by historical entitlement stay as first recorded.
--   3. The Basic template catalog: a Visit card mechanic, the stamp card's qualifying item.
--   4. Published participating shops and version snapshots cannot be changed by other SQL paths.
--   5. Ledger quantities and progress balances become bigint, bounded to exact JavaScript integers.
--   6. Original operation results, so a retry returns what was committed.
-- Compatibility: no existing row changes meaning. New columns are nullable; new checks accept every
-- row the phase 03 release (8195093) writes. Rollback limits: docs/delivery/status.md.

-- 1. Bank transfers: a date-only value date is read in its market's time zone ------------------------
ALTER TABLE markets
  ADD COLUMN time_zone text CHECK (time_zone IS NULL OR length(time_zone) BETWEEN 1 AND 64);
UPDATE markets SET time_zone = CASE country_code
    WHEN 'LB' THEN 'Asia/Beirut'
    WHEN 'AE' THEN 'Asia/Dubai'
    WHEN 'SA' THEN 'Asia/Riyadh'
  END
  WHERE time_zone IS NULL;
ALTER TABLE markets ADD CONSTRAINT markets_bank_transfer_zone_check
  CHECK (NOT bank_transfer_supported OR time_zone IS NOT NULL);

-- 2. Historical billing facts ----------------------------------------------------------------------
-- Historical entitlement (which benefits were actually available at a past instant) is rebuilt
-- from covered periods, the time each invoice was settled, the uncertain-renewal grace of payment
-- attempts and shop slots. These facts are written once; the guards refuse rewriting them.

-- A covered period is never deleted or moved; only an upgrade marks it superseded, once.
CREATE FUNCTION covered_periods_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR (NEW.id, NEW.retailer_id, NEW.subscription_id, NEW.plan_id, NEW.term_months, NEW.starts_at,
        NEW.ends_at, NEW.source, NEW.invoice_id)
       IS DISTINCT FROM
       (OLD.id, OLD.retailer_id, OLD.subscription_id, OLD.plan_id, OLD.term_months, OLD.starts_at,
        OLD.ends_at, OLD.source, OLD.invoice_id)
    OR (OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at)
  THEN
    RAISE EXCEPTION 'covered periods are historical facts' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'covered_periods_history_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER covered_periods_history_guard BEFORE UPDATE OR DELETE ON covered_periods
  FOR EACH ROW EXECUTE FUNCTION covered_periods_history_guard();

-- A settled invoice keeps its settlement time and settling attempt.
CREATE FUNCTION invoices_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.paid_at IS NOT NULL AND (
    NEW.status <> 'paid' OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
    OR NEW.paid_by_attempt_id IS DISTINCT FROM OLD.paid_by_attempt_id)
  THEN
    RAISE EXCEPTION 'a settled invoice keeps its settlement' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'invoices_settlement_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER invoices_settlement_guard BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_settlement_guard();

-- When an attempt became uncertain, and when it was first resolved, bound the confirmation grace.
CREATE FUNCTION payment_attempts_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.uncertain_since IS NOT NULL AND NEW.uncertain_since IS DISTINCT FROM OLD.uncertain_since)
    OR (OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at)
  THEN
    RAISE EXCEPTION 'payment attempt history is immutable' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'payment_attempts_history_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER payment_attempts_history_guard BEFORE UPDATE ON payment_attempts
  FOR EACH ROW EXECUTE FUNCTION payment_attempts_history_guard();

-- A shop slot keeps when it was paid and when it ended; an ended slot stays ended.
CREATE FUNCTION subscription_slots_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.subscribed_at IS NOT NULL AND NEW.subscribed_at IS DISTINCT FROM OLD.subscribed_at)
    OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at)
    OR (OLD.status IN ('removed', 'rejected_refunded', 'void') AND NEW.status <> OLD.status)
  THEN
    RAISE EXCEPTION 'shop slot history is immutable' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'subscription_slots_history_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER subscription_slots_history_guard BEFORE UPDATE ON subscription_slots
  FOR EACH ROW EXECUTE FUNCTION subscription_slots_history_guard();

-- 3. Basic template catalog ------------------------------------------------------------------------
-- Item stamp card ('stamps'): stamps per qualifying item, with the qualifying item's description
-- (null only on programs written before 0007). Visit card ('visits'): one visit per qualifying
-- transaction whose spend in the program currency is at least the published minimum. Spend target
-- ('points'): unchanged.
ALTER TABLE programs
  ADD COLUMN qualifying_item text
    CHECK (qualifying_item IS NULL OR length(btrim(qualifying_item)) BETWEEN 1 AND 60),
  ADD COLUMN min_spend_minor bigint CHECK (min_spend_minor IS NULL OR min_spend_minor BETWEEN 1 AND 1000000000000);

ALTER TABLE programs DROP CONSTRAINT programs_mechanic_check;
ALTER TABLE programs ADD CONSTRAINT programs_mechanic_check CHECK (mechanic IN ('stamps', 'visits', 'points'));

ALTER TABLE programs DROP CONSTRAINT programs_mechanic_fields_check;
ALTER TABLE programs ADD CONSTRAINT programs_mechanic_fields_check CHECK (
  (mechanic = 'stamps' AND stamps_per_item IS NOT NULL
    AND spend_currency IS NULL AND unit_minor IS NULL AND points_per_unit IS NULL AND min_spend_minor IS NULL)
  OR (mechanic = 'visits' AND spend_currency IS NOT NULL AND min_spend_minor IS NOT NULL
    AND stamps_per_item IS NULL AND unit_minor IS NULL AND points_per_unit IS NULL AND qualifying_item IS NULL)
  OR (mechanic = 'points' AND spend_currency IS NOT NULL AND unit_minor IS NOT NULL AND points_per_unit IS NOT NULL
    AND stamps_per_item IS NULL AND min_spend_minor IS NULL AND qualifying_item IS NULL));

-- The published guard of 0006, extended to the two new earning fields.
CREATE OR REPLACE FUNCTION programs_published_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'published' THEN
    IF NEW.status <> 'published'
      OR NEW.retailer_id <> OLD.retailer_id OR NEW.brand_id <> OLD.brand_id
      OR NEW.mechanic <> OLD.mechanic OR NEW.threshold <> OLD.threshold
      OR NEW.stamps_per_item IS DISTINCT FROM OLD.stamps_per_item
      OR NEW.qualifying_item IS DISTINCT FROM OLD.qualifying_item
      OR NEW.min_spend_minor IS DISTINCT FROM OLD.min_spend_minor
      OR NEW.spend_currency IS DISTINCT FROM OLD.spend_currency
      OR NEW.unit_minor IS DISTINCT FROM OLD.unit_minor
      OR NEW.points_per_unit IS DISTINCT FROM OLD.points_per_unit
      OR NEW.reward_kind <> OLD.reward_kind OR NEW.reward_description <> OLD.reward_description
      OR NEW.reward_percent IS DISTINCT FROM OLD.reward_percent
      OR NEW.reward_amount_minor IS DISTINCT FROM OLD.reward_amount_minor
      OR NEW.reward_currency IS DISTINCT FROM OLD.reward_currency
      OR NEW.sharing <> OLD.sharing OR NEW.return_policy <> OLD.return_policy
      OR NEW.time_zone <> OLD.time_zone OR NEW.start_date <> OLD.start_date
      OR NEW.starts_at <> OLD.starts_at OR NEW.end_cutoff <> OLD.end_cutoff
      OR NEW.published_at <> OLD.published_at OR NEW.published_by <> OLD.published_by
    THEN
      RAISE EXCEPTION 'published program terms are immutable' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'programs_published_terms_immutable';
    END IF;
    IF NEW.ends_at < OLD.ends_at OR NEW.end_date < OLD.end_date OR NEW.current_version < OLD.current_version THEN
      RAISE EXCEPTION 'a published program is never shortened' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'programs_never_shortened';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 4. Published shops and version snapshots ---------------------------------------------------------
-- 0006 checked only the new row's program, so an UPDATE could move a published program's shop to a
-- draft. Both the old and the new program must now be drafts.
CREATE OR REPLACE FUNCTION program_shops_draft_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP IN ('UPDATE', 'DELETE')
        AND EXISTS (SELECT 1 FROM programs WHERE id = OLD.program_id AND status = 'published'))
    OR (TG_OP IN ('INSERT', 'UPDATE')
        AND EXISTS (SELECT 1 FROM programs WHERE id = NEW.program_id AND status = 'published'))
  THEN
    RAISE EXCEPTION 'participating shops of a published program are fixed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_shops_published_fixed';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

-- TRUNCATE skips row triggers: refuse it on every table whose history is protected.
CREATE TRIGGER program_shops_no_truncate BEFORE TRUNCATE ON program_shops
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER program_versions_no_truncate BEFORE TRUNCATE ON program_versions
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER covered_periods_no_truncate BEFORE TRUNCATE ON covered_periods
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- A version is the next number, equals the program's current version, and snapshots its current
-- end, name, earning rule and participating shops.
CREATE FUNCTION program_versions_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  program record;
  expected integer;
  program_shop_ids uuid[];
  version_shop_ids uuid[];
BEGIN
  SELECT status, current_version, ends_at, end_date, name, mechanic, threshold INTO program
    FROM programs WHERE id = NEW.program_id;
  SELECT coalesce(max(version), 0) + 1 INTO expected FROM program_versions WHERE program_id = NEW.program_id;
  SELECT array_agg(shop_id ORDER BY shop_id) INTO program_shop_ids FROM program_shops WHERE program_id = NEW.program_id;
  SELECT array_agg(s ORDER BY s) INTO version_shop_ids FROM unnest(NEW.shop_ids) AS s;
  IF program.status IS DISTINCT FROM 'published'
    OR NEW.version <> expected
    OR program.current_version IS DISTINCT FROM NEW.version
    OR NEW.ends_at <> program.ends_at
    OR (NEW.terms -> 'schedule' ->> 'endDate') IS DISTINCT FROM program.end_date::text
    OR (NEW.terms ->> 'name') IS DISTINCT FROM program.name
    OR (NEW.terms -> 'earning' ->> 'mechanic') IS DISTINCT FROM program.mechanic
    OR (NEW.terms -> 'earning' ->> 'threshold') IS DISTINCT FROM program.threshold::text
    OR version_shop_ids IS DISTINCT FROM program_shop_ids
  THEN
    RAISE EXCEPTION 'a program version must snapshot the current published program' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_versions_snapshot_consistent';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER program_versions_snapshot_guard BEFORE INSERT ON program_versions
  FOR EACH ROW EXECUTE FUNCTION program_versions_snapshot_guard();

-- At commit, a published program's current version exists and is its latest snapshot.
CREATE FUNCTION programs_current_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  program record;
BEGIN
  SELECT status, current_version, ends_at INTO program FROM programs WHERE id = NEW.id;
  IF program.status = 'published' AND (
    NOT EXISTS (SELECT 1 FROM program_versions v
                WHERE v.program_id = NEW.id AND v.version = program.current_version AND v.ends_at = program.ends_at)
    OR EXISTS (SELECT 1 FROM program_versions v WHERE v.program_id = NEW.id AND v.version > program.current_version))
  THEN
    RAISE EXCEPTION 'a published program must reference its latest version snapshot' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'programs_current_version_snapshot';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER programs_current_version_guard AFTER INSERT OR UPDATE ON programs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION programs_current_version_guard();

-- 5. Ledger numeric capacity -----------------------------------------------------------------------
-- One bound everywhere: |quantity| and balances never exceed 2^53 - 1, the largest integer that
-- JavaScript, JSON and the API carry exactly. Stored as bigint; nothing is truncated or wrapped:
-- a write past the bound is refused.
ALTER TABLE ledger_entries ALTER COLUMN quantity TYPE bigint;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_quantity_range_check
  CHECK (quantity BETWEEN -9007199254740991 AND 9007199254740991);
ALTER TABLE program_progress ALTER COLUMN balance TYPE bigint;
ALTER TABLE program_progress ADD CONSTRAINT program_progress_balance_range_check
  CHECK (balance <= 9007199254740991);

-- 6. Original operation results --------------------------------------------------------------------
-- What each ledger operation returned when it committed: the quantity, the balance at that moment,
-- whether it completed the program, the reward and the version applied. A retry of the same
-- operation returns this row, never the customer's later balance. request_digest binds the
-- operation identity to its inputs, so reusing an identity with different inputs is refused.
-- Entries written before 0007 have no row: their original result was not recorded and is not
-- reconstructed (a retry of one is refused as `original_result_unavailable`).
CREATE TABLE ledger_operations (
  entry_id        uuid PRIMARY KEY,
  retailer_id     uuid NOT NULL,
  program_id      uuid NOT NULL,
  customer_id     uuid NOT NULL,
  shop_id         uuid NOT NULL,
  operation_kind  text NOT NULL CHECK (operation_kind IN ('earn', 'reversal', 'adjustment')),
  request_digest  text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  program_version integer NOT NULL,
  quantity        bigint NOT NULL CHECK (quantity <> 0 AND quantity BETWEEN -9007199254740991 AND 9007199254740991),
  balance_after   bigint NOT NULL CHECK (balance_after BETWEEN 0 AND 9007199254740991),
  completed_now   boolean NOT NULL,
  reward_id       uuid,
  recorded_at     timestamptz NOT NULL,
  CONSTRAINT ledger_operations_entry_fkey FOREIGN KEY (entry_id, program_id, customer_id)
    REFERENCES ledger_entries (id, program_id, customer_id) ON DELETE RESTRICT,
  CONSTRAINT ledger_operations_program_fkey FOREIGN KEY (retailer_id, program_id)
    REFERENCES programs (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT ledger_operations_version_fkey FOREIGN KEY (program_id, program_version)
    REFERENCES program_versions (program_id, version) ON DELETE RESTRICT,
  CONSTRAINT ledger_operations_reward_fkey FOREIGN KEY (reward_id)
    REFERENCES program_rewards (id) ON DELETE RESTRICT,
  CONSTRAINT ledger_operations_completion_check CHECK (completed_now = (reward_id IS NOT NULL))
);

CREATE INDEX ledger_operations_customer_idx ON ledger_operations (program_id, customer_id);

-- The stored result describes its entry exactly.
CREATE FUNCTION ledger_operations_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ledger_entries e
    WHERE e.id = NEW.entry_id AND e.retailer_id = NEW.retailer_id AND e.shop_id = NEW.shop_id
      AND e.entry_kind = NEW.operation_kind AND e.quantity = NEW.quantity
      AND e.program_version = NEW.program_version)
    OR (NEW.reward_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM program_rewards r
      WHERE r.id = NEW.reward_id AND r.program_id = NEW.program_id AND r.customer_id = NEW.customer_id
        AND r.earned_entry_id = NEW.entry_id))
  THEN
    RAISE EXCEPTION 'an operation result must describe its ledger entry' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'ledger_operations_entry_consistent';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER ledger_operations_entry_guard BEFORE INSERT ON ledger_operations
  FOR EACH ROW EXECUTE FUNCTION ledger_operations_entry_guard();
CREATE TRIGGER ledger_operations_append_only BEFORE UPDATE OR DELETE ON ledger_operations
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER ledger_operations_no_truncate BEFORE TRUNCATE ON ledger_operations
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
