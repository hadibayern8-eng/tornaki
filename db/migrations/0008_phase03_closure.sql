-- 0008_phase03_closure: final phase 03 corrections (owner decisions 15 and 16, business-flow
-- revisions R12 and R13). Forward-only; 0001 to 0007 are untouched. Design:
-- docs/decisions/0015-historical-entitlement-and-ledger-integrity.md (sections added for 0008).
--   1. Term calendars: the calendar each covered period's months were counted in.
--   2. Shop slots: when a slot's benefits actually went live (its settlement), distinct from its
--      payment; backfilled only where the settling invoice identifies it.
--   3. Compensation suggestions keep each counted unavailable interval, not only their span.
--   4. Published program snapshots must equal the program's complete canonical terms.
-- Compatibility: no existing value changes meaning. New columns are nullable. The 0007 release
-- (91db701) still runs on this schema: see docs/delivery/status.md for what it does not do.

-- 1. Term calendars ---------------------------------------------------------------------------------
-- NULL: months counted in UTC (terms that start at a timestamped card capture; every row before
-- 0008). An IANA zone: months counted in that market's local calendar (terms that start at a
-- date-only bank value date, revision R11, and extensions or on-time renewals appended to them).
ALTER TABLE covered_periods
  ADD COLUMN calendar_zone text CHECK (calendar_zone IS NULL OR length(calendar_zone) BETWEEN 1 AND 64);

CREATE OR REPLACE FUNCTION covered_periods_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR (NEW.id, NEW.retailer_id, NEW.subscription_id, NEW.plan_id, NEW.term_months, NEW.starts_at,
        NEW.ends_at, NEW.source, NEW.invoice_id, NEW.calendar_zone)
       IS DISTINCT FROM
       (OLD.id, OLD.retailer_id, OLD.subscription_id, OLD.plan_id, OLD.term_months, OLD.starts_at,
        OLD.ends_at, OLD.source, OLD.invoice_id, OLD.calendar_zone)
    OR (OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at)
  THEN
    RAISE EXCEPTION 'covered periods are historical facts' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'covered_periods_history_immutable';
  END IF;
  RETURN NEW;
END $$;

-- 2. Shop slot benefit activation -------------------------------------------------------------------
-- subscribed_at is the financial start (the payment's capture). activated_at is when the
-- settlement that confirmed the payment made the slot's benefits live; a delayed confirmation
-- separates the two, and historical shop coverage starts at the later one.
ALTER TABLE subscription_slots ADD COLUMN activated_at timestamptz;

-- Reliably reconstructable: a slot became live in the transaction that settled the invoice paying
-- for it, and that transaction recorded invoices.paid_at. Included slot: the subscription's paid
-- initial invoice. Additional slot: the first paid add-on invoice with an add-on line for it.
-- Every other settled slot keeps NULL: historical entitlement reports it as unresolved.
UPDATE subscription_slots s
   SET activated_at = i.paid_at
  FROM (SELECT subscription_id, min(paid_at) AS paid_at
          FROM invoices
         WHERE kind = 'initial' AND status = 'paid' AND paid_at IS NOT NULL
         GROUP BY subscription_id) i
 WHERE s.kind = 'included' AND s.activated_at IS NULL AND s.subscribed_at IS NOT NULL
   AND s.status IN ('active', 'removal_scheduled', 'removed')
   AND i.subscription_id = s.subscription_id;

UPDATE subscription_slots s
   SET activated_at = a.paid_at
  FROM (SELECT l.slot_id, min(i.paid_at) AS paid_at
          FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
         WHERE i.kind = 'addon' AND i.status = 'paid' AND i.paid_at IS NOT NULL
           AND l.kind = 'addon' AND l.slot_id IS NOT NULL
         GROUP BY l.slot_id) a
 WHERE s.kind = 'addon' AND s.activated_at IS NULL AND s.subscribed_at IS NOT NULL
   AND s.status IN ('active', 'removal_scheduled', 'removed')
   AND a.slot_id = s.id;

-- 0007's guard, extended: the activation is written once. From now on a slot that leaves
-- pending_payment for a live state always carries its activation: the API writes the settlement
-- time; a writer that does not know the column (the 0007 release) gets the time of the settling
-- transaction, which is when its benefits went live. A live slot without its payment time is refused.
CREATE OR REPLACE FUNCTION subscription_slots_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.subscribed_at IS NOT NULL AND NEW.subscribed_at IS DISTINCT FROM OLD.subscribed_at)
    OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at)
    OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
    OR (OLD.status IN ('removed', 'rejected_refunded', 'void') AND NEW.status <> OLD.status)
  THEN
    RAISE EXCEPTION 'shop slot history is immutable' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'subscription_slots_history_immutable';
  END IF;
  IF OLD.status = 'pending_payment' AND NEW.status IN ('active', 'removal_scheduled', 'removed') THEN
    IF NEW.subscribed_at IS NULL THEN
      RAISE EXCEPTION 'a slot goes live with its payment time' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'subscription_slots_activation_recorded';
    END IF;
    NEW.activated_at := coalesce(NEW.activated_at, now());
  END IF;
  RETURN NEW;
END $$;

-- 3. Compensation intervals -------------------------------------------------------------------------
-- The counted unavailable intervals ([from, until) ISO 8601 pairs). A grace between two intervals
-- is not compensated, so the span alone would make a later, disjoint suggestion look overlapping.
-- NULL on suggestions written before 0008: their span is used, as before.
ALTER TABLE entitlement_compensations
  ADD COLUMN unavailable_intervals jsonb
    CHECK (unavailable_intervals IS NULL OR (jsonb_typeof(unavailable_intervals) = 'array'
           AND jsonb_array_length(unavailable_intervals) >= 1));

-- 4. Complete program snapshots ---------------------------------------------------------------------
-- The canonical published terms of a program row, in the one format the API writes and reads
-- (apps/api/src/loyalty/program-rows.ts, termsOf): content, earning rule, reward, sharing, return
-- policy and schedule. A stamp card without a qualifying item (published before 0007) omits the
-- key, exactly as its snapshots did.
CREATE FUNCTION program_terms_snapshot(p programs) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'name', p.name,
    'description', p.description,
    'emblem', p.emblem,
    'earning', CASE p.mechanic
      WHEN 'stamps' THEN jsonb_strip_nulls(jsonb_build_object(
        'mechanic', 'stamps', 'threshold', p.threshold, 'stampsPerItem', p.stamps_per_item,
        'qualifyingItem', p.qualifying_item))
      WHEN 'visits' THEN jsonb_build_object(
        'mechanic', 'visits', 'threshold', p.threshold, 'currency', p.spend_currency,
        'minSpendMinor', p.min_spend_minor)
      ELSE jsonb_build_object(
        'mechanic', 'points', 'threshold', p.threshold, 'currency', p.spend_currency,
        'unitMinor', p.unit_minor, 'pointsPerUnit', p.points_per_unit)
    END,
    'reward', CASE
      WHEN p.reward_kind = 'item' THEN jsonb_build_object('kind', 'item', 'description', p.reward_description)
      WHEN p.reward_percent IS NOT NULL THEN jsonb_build_object(
        'kind', 'discount', 'description', p.reward_description, 'percent', p.reward_percent)
      ELSE jsonb_build_object(
        'kind', 'discount', 'description', p.reward_description, 'amountMinor', p.reward_amount_minor,
        'currency', p.reward_currency)
    END,
    'sharing', p.sharing,
    'returnPolicy', p.return_policy,
    'schedule', jsonb_build_object(
      'timeZone', p.time_zone,
      'startDate', to_char(p.start_date, 'YYYY-MM-DD'),
      'endDate', to_char(p.end_date, 'YYYY-MM-DD'),
      'endCutoff', p.end_cutoff))
$$;

-- A new version is the next number, created no earlier than the publication and the previous
-- version, equals the program's current version, and snapshots the program's complete current
-- terms, end and participating shops. Existing snapshots are never rewritten or re-checked here.
CREATE OR REPLACE FUNCTION program_versions_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  program programs;
  expected integer;
  latest timestamptz;
  program_shop_ids uuid[];
  version_shop_ids uuid[];
BEGIN
  SELECT * INTO program FROM programs WHERE id = NEW.program_id;
  SELECT coalesce(max(version), 0) + 1, max(created_at) INTO expected, latest
    FROM program_versions WHERE program_id = NEW.program_id;
  SELECT array_agg(shop_id ORDER BY shop_id) INTO program_shop_ids FROM program_shops WHERE program_id = NEW.program_id;
  SELECT array_agg(s ORDER BY s) INTO version_shop_ids FROM unnest(NEW.shop_ids) AS s;
  IF program.status IS DISTINCT FROM 'published'
    OR NEW.retailer_id IS DISTINCT FROM program.retailer_id
    OR NEW.version <> expected
    OR program.current_version IS DISTINCT FROM NEW.version
    OR NEW.created_at < program.published_at
    OR (latest IS NOT NULL AND NEW.created_at < latest)
    OR NEW.ends_at <> program.ends_at
    OR NEW.terms IS DISTINCT FROM program_terms_snapshot(program)
    OR version_shop_ids IS DISTINCT FROM program_shop_ids
  THEN
    RAISE EXCEPTION 'a program version must snapshot the complete current published program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'program_versions_snapshot_consistent';
  END IF;
  RETURN NEW;
END $$;

-- At commit, a published program's current version exists, is its latest, and its snapshot still
-- equals the program row (no content or end change without a new version).
CREATE OR REPLACE FUNCTION programs_current_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  program programs;
BEGIN
  SELECT * INTO program FROM programs WHERE id = NEW.id;
  IF program.status = 'published' AND (
    NOT EXISTS (SELECT 1 FROM program_versions v
                WHERE v.program_id = NEW.id AND v.version = program.current_version
                  AND v.ends_at = program.ends_at AND v.terms = program_terms_snapshot(program))
    OR EXISTS (SELECT 1 FROM program_versions v WHERE v.program_id = NEW.id AND v.version > program.current_version))
  THEN
    RAISE EXCEPTION 'a published program must reference its latest, matching version snapshot'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'programs_current_version_snapshot';
  END IF;
  RETURN NULL;
END $$;
