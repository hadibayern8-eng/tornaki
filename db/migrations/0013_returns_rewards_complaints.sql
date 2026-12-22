-- 0013_returns_rewards_complaints: phase 05 (owner decision 51; docs/decisions/0021). Returns and
-- corrections against final purchases, reward pause and collection, collection attempts and QRs,
-- review cases, reward complaints, platform support for complaints, transactional notices,
-- deletion intake and an append-only audit log. Forward-only and additive: 0001 to 0012 are
-- untouched. The 0012 release still runs on this schema: every new column is nullable or has a
-- default, `earned` still means an available reward, and it writes none of the new tables.

-- 1. Audit events are append-only (AUD-02) ----------------------------------------------------------
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
-- Who read what (staff-read events and other actor queries).
CREATE INDEX audit_events_actor_idx ON audit_events (actor_user_id, occurred_at) WHERE actor_user_id IS NOT NULL;

-- 2. Ledger: returns are an originating transaction ----------------------------------------------------
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_source_kind_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_source_kind_check
  CHECK (source_kind IN ('sale', 'manager_correction', 'synthetic', 'outage_claim', 'return'));
-- A customer's history in time order across programs (data and API: planned for phase 05).
CREATE INDEX ledger_entries_history_idx ON ledger_entries (customer_id, recorded_at, id);

-- 3. Rewards: available (earned), paused, collected; expiry is derived from the clock ----------------
ALTER TABLE program_rewards DROP CONSTRAINT program_rewards_status_check;
ALTER TABLE program_rewards ADD CONSTRAINT program_rewards_status_check
  CHECK (status IN ('earned', 'paused', 'collected'));
ALTER TABLE program_rewards
  ADD COLUMN paused_at            timestamptz,
  ADD COLUMN collected_at         timestamptz,
  ADD COLUMN collected_shop_id    uuid,
  ADD COLUMN collected_attempt_id uuid,
  ADD CONSTRAINT program_rewards_paused_check CHECK ((status = 'paused') = (paused_at IS NOT NULL)),
  ADD CONSTRAINT program_rewards_collected_check CHECK (
    (status = 'collected') = (collected_at IS NOT NULL AND collected_shop_id IS NOT NULL AND collected_attempt_id IS NOT NULL)),
  ADD CONSTRAINT program_rewards_collected_shop_fkey FOREIGN KEY (program_id, collected_shop_id)
    REFERENCES program_shops (program_id, shop_id);
ALTER TABLE program_rewards ADD CONSTRAINT program_rewards_retailer_id_id_key UNIQUE (retailer_id, id);

-- A collected reward never changes again; an individual deadline is never shortened or removed.
CREATE FUNCTION program_rewards_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.program_id, NEW.retailer_id, NEW.customer_id, NEW.program_version, NEW.earned_entry_id, NEW.earned_at)
     IS DISTINCT FROM
     (OLD.id, OLD.program_id, OLD.retailer_id, OLD.customer_id, OLD.program_version, OLD.earned_entry_id, OLD.earned_at) THEN
    RAISE EXCEPTION 'a reward''s identity is fixed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_rewards_identity_immutable';
  END IF;
  IF OLD.status = 'collected' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a collected reward does not change' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_rewards_collected_final';
  END IF;
  IF OLD.individual_collect_until IS NOT NULL AND (NEW.individual_collect_until IS NULL
      OR NEW.individual_collect_until < OLD.individual_collect_until) THEN
    RAISE EXCEPTION 'an individual collection deadline is never shortened' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_rewards_deadline_never_shortened';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER program_rewards_guard BEFORE UPDATE ON program_rewards
  FOR EACH ROW EXECUTE FUNCTION program_rewards_guard();
CREATE TRIGGER program_rewards_no_delete BEFORE DELETE ON program_rewards
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER program_rewards_no_truncate BEFORE TRUNCATE ON program_rewards
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
CREATE INDEX program_rewards_customer_idx ON program_rewards (customer_id, earned_at, id);

-- 4. Purchase credits: the inputs behind each credited purchase and program (P05-01) ----------------
-- Created when a purchase is first returned or corrected. The original inputs are copied from the
-- earn entry's own earning_inputs; corrected = what was actually bought; returned = cumulative.
-- Inputs are {itemCount} | {transactionSpendMinor, currency} | {spendMinor, currency}, exact integers.
CREATE TABLE purchase_credits (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  customer_id       uuid NOT NULL REFERENCES users (id),
  program_id        uuid NOT NULL,
  purchase_kind     text NOT NULL CHECK (purchase_kind IN ('sale', 'outage_claim')),
  sale_id           uuid,
  outage_claim_id   uuid,
  earn_entry_id     uuid NOT NULL,
  program_version   integer NOT NULL,
  original_inputs   jsonb NOT NULL,
  corrected_inputs  jsonb NOT NULL,
  returned_inputs   jsonb NOT NULL,
  original_quantity bigint NOT NULL CHECK (original_quantity BETWEEN 1 AND 9007199254740991),
  credited_quantity bigint NOT NULL CHECK (credited_quantity BETWEEN 0 AND 9007199254740991),
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL,
  CONSTRAINT purchase_credits_entry_key UNIQUE (earn_entry_id),
  CONSTRAINT purchase_credits_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT purchase_credits_program_fkey FOREIGN KEY (retailer_id, program_id) REFERENCES programs (retailer_id, id),
  CONSTRAINT purchase_credits_entry_fkey FOREIGN KEY (earn_entry_id, program_id, customer_id)
    REFERENCES ledger_entries (id, program_id, customer_id),
  CONSTRAINT purchase_credits_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT purchase_credits_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT purchase_credits_outage_fkey FOREIGN KEY (retailer_id, outage_claim_id) REFERENCES outage_claims (retailer_id, id),
  CONSTRAINT purchase_credits_source_check CHECK (
    (purchase_kind = 'sale' AND sale_id IS NOT NULL AND outage_claim_id IS NULL)
    OR (purchase_kind = 'outage_claim' AND outage_claim_id IS NOT NULL AND sale_id IS NULL)),
  CONSTRAINT purchase_credits_inputs_check CHECK (
    jsonb_typeof(original_inputs) = 'object' AND jsonb_typeof(corrected_inputs) = 'object'
    AND jsonb_typeof(returned_inputs) = 'object')
);
CREATE UNIQUE INDEX purchase_credits_sale_program_idx ON purchase_credits (sale_id, program_id) WHERE sale_id IS NOT NULL;
CREATE UNIQUE INDEX purchase_credits_outage_program_idx ON purchase_credits (outage_claim_id, program_id)
  WHERE outage_claim_id IS NOT NULL;
CREATE TRIGGER purchase_credits_no_delete BEFORE DELETE ON purchase_credits
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER purchase_credits_no_truncate BEFORE TRUNCATE ON purchase_credits
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- 5. Returns, corrections and compensating corrections of a return (append-only) -------------------
CREATE TABLE purchase_changes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id        uuid NOT NULL,
  shop_id            uuid NOT NULL,
  purchase_kind      text NOT NULL CHECK (purchase_kind IN ('sale', 'outage_claim')),
  sale_id            uuid,
  outage_claim_id    uuid,
  customer_id        uuid NOT NULL REFERENCES users (id),
  kind               text NOT NULL CHECK (kind IN ('return', 'correction', 'return_correction')),
  full_return        boolean NOT NULL DEFAULT false,
  corrects_change_id uuid,
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 300),
  -- The POS return or refund document (owner decision 51, D3), with its business date and till.
  pos_reference      text CHECK (pos_reference IS NULL OR pos_reference ~ '^[A-Z0-9][A-Z0-9/._-]{0,63}$'),
  pos_till_id        text CHECK (pos_till_id IS NULL OR pos_till_id ~ '^[A-Z0-9][A-Z0-9/._-]{0,31}$'),
  pos_business_date  date,
  -- A capped-offer purchase: its redemption stays consumed and is linked for reporting (D4).
  redemption_id      uuid REFERENCES redemptions (id),
  -- The returned or restated inputs as requested (exact integers), and the actor's permanent key.
  requested_inputs   jsonb NOT NULL,
  request_digest     text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  operation_key      text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  recorded_by        uuid NOT NULL REFERENCES users (id),
  recorded_at        timestamptz NOT NULL,
  CONSTRAINT purchase_changes_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT purchase_changes_operation_key UNIQUE (recorded_by, operation_key),
  CONSTRAINT purchase_changes_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT purchase_changes_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT purchase_changes_outage_fkey FOREIGN KEY (retailer_id, outage_claim_id) REFERENCES outage_claims (retailer_id, id),
  CONSTRAINT purchase_changes_corrects_fkey FOREIGN KEY (retailer_id, corrects_change_id)
    REFERENCES purchase_changes (retailer_id, id),
  CONSTRAINT purchase_changes_source_check CHECK (
    (purchase_kind = 'sale' AND sale_id IS NOT NULL AND outage_claim_id IS NULL)
    OR (purchase_kind = 'outage_claim' AND outage_claim_id IS NOT NULL AND sale_id IS NULL)),
  CONSTRAINT purchase_changes_kind_fields_check CHECK (
    (kind = 'return_correction') = (corrects_change_id IS NOT NULL)
    AND (kind = 'return' OR (pos_reference IS NULL AND NOT full_return))),
  CONSTRAINT purchase_changes_pos_check CHECK ((pos_reference IS NULL) = (pos_business_date IS NULL)
    AND (pos_till_id IS NULL OR pos_reference IS NOT NULL))
);
-- One POS refund is recorded once, in the receipt identity scope of 0017 (shop, business date, till).
CREATE UNIQUE INDEX purchase_changes_pos_reference_idx ON purchase_changes
  (retailer_id, shop_id, pos_business_date, pos_reference, pos_till_id) NULLS NOT DISTINCT
  WHERE pos_reference IS NOT NULL;
CREATE INDEX purchase_changes_sale_idx ON purchase_changes (sale_id, recorded_at) WHERE sale_id IS NOT NULL;
CREATE INDEX purchase_changes_outage_idx ON purchase_changes (outage_claim_id, recorded_at) WHERE outage_claim_id IS NOT NULL;
CREATE INDEX purchase_changes_customer_idx ON purchase_changes (customer_id, recorded_at, id);
CREATE INDEX purchase_changes_shop_idx ON purchase_changes (shop_id, recorded_at, id);

CREATE TABLE purchase_change_lines (
  change_id          uuid NOT NULL,
  retailer_id        uuid NOT NULL,
  purchase_credit_id uuid NOT NULL,
  program_id         uuid NOT NULL,
  -- Signed change of the purchase's returned (return, return_correction) or corrected (correction) inputs.
  inputs_delta       jsonb NOT NULL CHECK (jsonb_typeof(inputs_delta) = 'object'),
  quantity_before    bigint NOT NULL CHECK (quantity_before >= 0),
  quantity_after     bigint NOT NULL CHECK (quantity_after >= 0),
  ledger_entry_id    uuid REFERENCES ledger_entries (id),
  outcome            text NOT NULL CHECK (outcome IN ('recalculated', 'unchanged', 'program_ended')),
  reward_effect      text NOT NULL DEFAULT 'none' CHECK (reward_effect IN (
                       'none', 'honored', 'paused', 'resumed', 'review_opened')),
  PRIMARY KEY (change_id, program_id),
  CONSTRAINT purchase_change_lines_change_fkey FOREIGN KEY (retailer_id, change_id) REFERENCES purchase_changes (retailer_id, id),
  CONSTRAINT purchase_change_lines_credit_fkey FOREIGN KEY (retailer_id, purchase_credit_id)
    REFERENCES purchase_credits (retailer_id, id),
  CONSTRAINT purchase_change_lines_entry_check CHECK (
    (outcome = 'recalculated') = (ledger_entry_id IS NOT NULL)
    AND (outcome = 'recalculated') = (quantity_before <> quantity_after))
);
CREATE UNIQUE INDEX purchase_change_lines_entry_idx ON purchase_change_lines (ledger_entry_id) WHERE ledger_entry_id IS NOT NULL;
CREATE INDEX purchase_change_lines_credit_idx ON purchase_change_lines (purchase_credit_id);

CREATE TRIGGER purchase_changes_append_only BEFORE UPDATE OR DELETE ON purchase_changes
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER purchase_changes_no_truncate BEFORE TRUNCATE ON purchase_changes
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER purchase_change_lines_append_only BEFORE UPDATE OR DELETE ON purchase_change_lines
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER purchase_change_lines_no_truncate BEFORE TRUNCATE ON purchase_change_lines
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- 6. Short codes (D7): HMAC digests only, ten minutes, one live per reward --------------------------
CREATE TABLE reward_codes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id   uuid NOT NULL,
  reward_id     uuid NOT NULL,
  code_digest   text NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  code_key_id   text NOT NULL CHECK (code_key_id ~ '^[a-z0-9-]{1,32}$'),
  issued_at     timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  superseded_at timestamptz,
  CONSTRAINT reward_codes_reward_fkey FOREIGN KEY (retailer_id, reward_id) REFERENCES program_rewards (retailer_id, id),
  CONSTRAINT reward_codes_expiry_check CHECK (expires_at > issued_at)
);
CREATE UNIQUE INDEX reward_codes_live_digest_idx ON reward_codes (retailer_id, code_digest) WHERE superseded_at IS NULL;
CREATE UNIQUE INDEX reward_codes_one_live_idx ON reward_codes (reward_id) WHERE superseded_at IS NULL;

-- 7. Collection attempts and QRs (P05-02; ADR 0021, section 5) ---------------------------------------
CREATE TABLE reward_collection_attempts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id    uuid NOT NULL,
  reward_id      uuid NOT NULL,
  program_id     uuid NOT NULL,
  shop_id        uuid NOT NULL,
  cashier_id     uuid NOT NULL REFERENCES users (id),
  status         text NOT NULL CHECK (status IN (
                   'reserved', 'qr_issued', 'confirmed', 'expired', 'cancelled', 'handover_review', 'review_closed')),
  verified_at    timestamptz NOT NULL,
  -- The reservation or live QR holds the reward strictly before this instant.
  active_until   timestamptz NOT NULL,
  ended_at       timestamptz,
  end_reason     text CHECK (end_reason IS NULL OR end_reason IN (
                   'qr_expired', 'reservation_expired', 'cancelled', 'reward_paused', 'reward_expired',
                   'customer_confirmed', 'customer_denied', 'manager_released', 'superseded')),
  confirmed_by   uuid REFERENCES users (id),
  confirmed_at   timestamptz,
  operation_key  text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  CONSTRAINT reward_collection_attempts_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT reward_collection_attempts_key UNIQUE (cashier_id, operation_key),
  CONSTRAINT reward_collection_attempts_reward_fkey FOREIGN KEY (retailer_id, reward_id) REFERENCES program_rewards (retailer_id, id),
  CONSTRAINT reward_collection_attempts_shop_fkey FOREIGN KEY (program_id, shop_id) REFERENCES program_shops (program_id, shop_id),
  CONSTRAINT reward_collection_attempts_confirmed_check CHECK (
    (status = 'confirmed') = (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)),
  CONSTRAINT reward_collection_attempts_ended_check CHECK (
    (status IN ('reserved', 'qr_issued', 'handover_review')) = (ended_at IS NULL))
);
-- At most one attempt holds a reward; at most one ever confirms it.
CREATE UNIQUE INDEX reward_collection_attempts_active_idx ON reward_collection_attempts (reward_id)
  WHERE status IN ('reserved', 'qr_issued', 'handover_review');
CREATE UNIQUE INDEX reward_collection_attempts_confirmed_idx ON reward_collection_attempts (reward_id)
  WHERE status = 'confirmed';
CREATE INDEX reward_collection_attempts_expiry_idx ON reward_collection_attempts (active_until)
  WHERE status IN ('reserved', 'qr_issued');
CREATE INDEX reward_collection_attempts_shop_idx ON reward_collection_attempts (shop_id, verified_at, id);

ALTER TABLE program_rewards ADD CONSTRAINT program_rewards_collected_attempt_fkey
  FOREIGN KEY (retailer_id, collected_attempt_id) REFERENCES reward_collection_attempts (retailer_id, id);

CREATE TABLE reward_collection_qrs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id        uuid NOT NULL,
  attempt_id         uuid NOT NULL,
  reward_id          uuid NOT NULL,
  token_digest       text NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  issued_at          timestamptz NOT NULL,
  -- The earlier of five minutes after issue and the collection deadline (D8).
  expires_at         timestamptz NOT NULL,
  consumed_at        timestamptz,
  invalidated_at     timestamptz,
  CONSTRAINT reward_collection_qrs_digest_key UNIQUE (token_digest),
  CONSTRAINT reward_collection_qrs_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES reward_collection_attempts (retailer_id, id),
  CONSTRAINT reward_collection_qrs_expiry_check CHECK (expires_at > issued_at),
  CONSTRAINT reward_collection_qrs_state_check CHECK (consumed_at IS NULL OR invalidated_at IS NULL)
);
CREATE UNIQUE INDEX reward_collection_qrs_live_idx ON reward_collection_qrs (attempt_id)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;
CREATE UNIQUE INDEX reward_collection_qrs_consumed_idx ON reward_collection_qrs (reward_id) WHERE consumed_at IS NOT NULL;

-- 8. Review cases: post-collection return (D6) and unconfirmed handover (D7) -------------------------
CREATE TABLE reward_cases (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  reward_id         uuid NOT NULL,
  customer_id       uuid NOT NULL REFERENCES users (id),
  kind              text NOT NULL CHECK (kind IN ('post_collection_return', 'unconfirmed_handover')),
  change_id         uuid,
  attempt_id        uuid,
  status            text NOT NULL CHECK (status IN ('open', 'resolved')),
  opened_at         timestamptz NOT NULL,
  opened_by         uuid REFERENCES users (id),
  note              text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  outcome           text CHECK (outcome IS NULL OR outcome IN (
                      'kept_by_customer', 'settled_at_till', 'other',
                      'customer_confirmed', 'customer_denied', 'manager_released', 'reward_ended')),
  resolution_reason text CHECK (resolution_reason IS NULL OR length(btrim(resolution_reason)) BETWEEN 1 AND 500),
  resolved_by       uuid REFERENCES users (id),
  resolved_at       timestamptz,
  CONSTRAINT reward_cases_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT reward_cases_reward_fkey FOREIGN KEY (retailer_id, reward_id) REFERENCES program_rewards (retailer_id, id),
  CONSTRAINT reward_cases_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT reward_cases_change_fkey FOREIGN KEY (retailer_id, change_id) REFERENCES purchase_changes (retailer_id, id),
  CONSTRAINT reward_cases_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES reward_collection_attempts (retailer_id, id),
  CONSTRAINT reward_cases_subject_check CHECK (
    (kind = 'post_collection_return' AND change_id IS NOT NULL AND attempt_id IS NULL)
    OR (kind = 'unconfirmed_handover' AND attempt_id IS NOT NULL AND change_id IS NULL)),
  CONSTRAINT reward_cases_resolved_check CHECK (
    (status = 'resolved') = (outcome IS NOT NULL AND resolved_at IS NOT NULL)
    AND (outcome IS NULL OR outcome IN ('customer_confirmed', 'customer_denied', 'reward_ended')
         OR (resolution_reason IS NOT NULL AND resolved_by IS NOT NULL)))
);
CREATE UNIQUE INDEX reward_cases_change_idx ON reward_cases (change_id, reward_id) WHERE change_id IS NOT NULL;
CREATE UNIQUE INDEX reward_cases_attempt_idx ON reward_cases (attempt_id) WHERE attempt_id IS NOT NULL;
CREATE INDEX reward_cases_open_idx ON reward_cases (shop_id, opened_at, id) WHERE status = 'open';
CREATE INDEX reward_cases_reward_idx ON reward_cases (reward_id);

-- A resolution is recorded once.
CREATE FUNCTION reward_cases_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'resolved'
     OR (NEW.id, NEW.retailer_id, NEW.shop_id, NEW.reward_id, NEW.customer_id, NEW.kind, NEW.change_id, NEW.attempt_id,
         NEW.opened_at, NEW.opened_by, NEW.note)
        IS DISTINCT FROM
        (OLD.id, OLD.retailer_id, OLD.shop_id, OLD.reward_id, OLD.customer_id, OLD.kind, OLD.change_id, OLD.attempt_id,
         OLD.opened_at, OLD.opened_by, OLD.note) THEN
    RAISE EXCEPTION 'a review case changes only by its one resolution' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'reward_cases_resolution_once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reward_cases_guard BEFORE UPDATE ON reward_cases FOR EACH ROW EXECUTE FUNCTION reward_cases_guard();
CREATE TRIGGER reward_cases_no_delete BEFORE DELETE ON reward_cases FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- 9. Reward complaints (D9 to D11; ADR 0021, section 6) ---------------------------------------------
CREATE TABLE reward_complaints (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id              uuid NOT NULL,
  shop_id                  uuid NOT NULL,
  program_id               uuid NOT NULL,
  reward_id                uuid NOT NULL,
  customer_id              uuid NOT NULL REFERENCES users (id),
  reference                text NOT NULL CHECK (reference ~ '^[A-HJ-NP-Z2-9]{8}$'),
  -- Text only (D11).
  description              text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 1000),
  status                   text NOT NULL CHECK (status IN ('open', 'rejected', 'upheld', 'closed')),
  filed_at                 timestamptz NOT NULL,
  first_response_due_at    timestamptz NOT NULL,
  first_responded_at       timestamptz,
  escalated_at             timestamptz,
  escalation_cause         text CHECK (escalation_cause IS NULL OR escalation_cause IN (
                             'first_response_missed', 'customer', 'subscription_expired')),
  -- The instant the rules decided the escalation (the due time or the coverage end), beside escalated_at.
  escalation_due_at        timestamptz,
  decided_at               timestamptz,
  decided_by               uuid REFERENCES users (id),
  -- The latest decision. A manager's rejection escalated by the customer is reopened for support: these
  -- columns are cleared then, and the rejection stays in complaint_actions and the audit log.
  decided_by_role          text CHECK (decided_by_role IS NULL OR decided_by_role IN ('manager', 'support', 'system')),
  decision_reason          text CHECK (decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 1 AND 500),
  -- After a manager's rejection: escalation open until the later of notice + 7 days and the deadline (D10).
  escalation_allowed_until timestamptz,
  operation_key            text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  version                  integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  CONSTRAINT reward_complaints_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT reward_complaints_reference_key UNIQUE (retailer_id, reference),
  CONSTRAINT reward_complaints_key UNIQUE (customer_id, operation_key),
  CONSTRAINT reward_complaints_reward_fkey FOREIGN KEY (retailer_id, reward_id) REFERENCES program_rewards (retailer_id, id),
  CONSTRAINT reward_complaints_shop_fkey FOREIGN KEY (program_id, shop_id) REFERENCES program_shops (program_id, shop_id),
  CONSTRAINT reward_complaints_due_check CHECK (first_response_due_at > filed_at),
  CONSTRAINT reward_complaints_escalated_check CHECK (
    (escalated_at IS NULL) = (escalation_cause IS NULL) AND (escalated_at IS NULL) = (escalation_due_at IS NULL)),
  CONSTRAINT reward_complaints_decided_check CHECK (
    (status IN ('rejected', 'upheld', 'closed')) = (decided_at IS NOT NULL AND decided_by_role IS NOT NULL
      AND decision_reason IS NOT NULL)
    AND (decided_by_role = 'system') = (decided_at IS NOT NULL AND decided_by IS NULL)),
  CONSTRAINT reward_complaints_rejection_window_check CHECK (
    escalation_allowed_until IS NULL OR status = 'rejected')
);
-- One unresolved complaint per reward.
CREATE UNIQUE INDEX reward_complaints_open_idx ON reward_complaints (reward_id) WHERE status IN ('open', 'rejected');
CREATE INDEX reward_complaints_due_idx ON reward_complaints (first_response_due_at)
  WHERE status = 'open' AND escalated_at IS NULL AND first_responded_at IS NULL;
CREATE INDEX reward_complaints_shop_idx ON reward_complaints (shop_id, filed_at, id);
CREATE INDEX reward_complaints_support_idx ON reward_complaints (escalated_at, id) WHERE escalated_at IS NOT NULL;
CREATE INDEX reward_complaints_customer_idx ON reward_complaints (customer_id, filed_at, id);
CREATE INDEX reward_complaints_retailer_open_idx ON reward_complaints (retailer_id) WHERE status = 'open' AND escalated_at IS NULL;

CREATE FUNCTION reward_complaints_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a complaint changes one version at a time' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'reward_complaints_version_progression';
  END IF;
  IF (NEW.id, NEW.retailer_id, NEW.shop_id, NEW.program_id, NEW.reward_id, NEW.customer_id, NEW.reference,
      NEW.description, NEW.filed_at, NEW.first_response_due_at, NEW.operation_key)
     IS DISTINCT FROM
     (OLD.id, OLD.retailer_id, OLD.shop_id, OLD.program_id, OLD.reward_id, OLD.customer_id, OLD.reference,
      OLD.description, OLD.filed_at, OLD.first_response_due_at, OLD.operation_key) THEN
    RAISE EXCEPTION 'a complaint''s filing is fixed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'reward_complaints_filing_immutable';
  END IF;
  IF OLD.status IN ('upheld', 'closed')
     OR (OLD.first_responded_at IS NOT NULL AND NEW.first_responded_at IS DISTINCT FROM OLD.first_responded_at)
     OR (OLD.escalated_at IS NOT NULL AND (NEW.escalated_at, NEW.escalation_cause, NEW.escalation_due_at)
         IS DISTINCT FROM (OLD.escalated_at, OLD.escalation_cause, OLD.escalation_due_at))
     OR NOT ((OLD.status = NEW.status) OR (OLD.status = 'open' AND NEW.status IN ('rejected', 'upheld', 'closed'))
             OR (OLD.status = 'rejected' AND NEW.status IN ('open', 'closed'))) THEN
    RAISE EXCEPTION 'complaint transition % to % is not allowed', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'reward_complaints_transition';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reward_complaints_guard BEFORE UPDATE ON reward_complaints
  FOR EACH ROW EXECUTE FUNCTION reward_complaints_guard();
CREATE TRIGGER reward_complaints_no_delete BEFORE DELETE ON reward_complaints
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

CREATE TABLE complaint_actions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id  uuid NOT NULL,
  complaint_id uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN (
                 'filed', 'response', 'note', 'pickup_note', 'escalated', 'taken_over', 'customer_escalated',
                 'upheld', 'rejected', 'pickup_available', 'closed')),
  actor_role   text NOT NULL CHECK (actor_role IN ('customer', 'manager', 'support', 'system')),
  actor_user_id uuid REFERENCES users (id),
  -- Visible to the customer (responses, decisions) or internal (support notes).
  visible_to_customer boolean NOT NULL,
  message      text CHECK (message IS NULL OR length(btrim(message)) BETWEEN 1 AND 1000),
  created_at   timestamptz NOT NULL,
  CONSTRAINT complaint_actions_complaint_fkey FOREIGN KEY (retailer_id, complaint_id)
    REFERENCES reward_complaints (retailer_id, id),
  CONSTRAINT complaint_actions_actor_check CHECK ((actor_role = 'system') = (actor_user_id IS NULL))
);
CREATE INDEX complaint_actions_complaint_idx ON complaint_actions (complaint_id, created_at, id);
CREATE TRIGGER complaint_actions_append_only BEFORE UPDATE OR DELETE ON complaint_actions
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER complaint_actions_no_truncate BEFORE TRUNCATE ON complaint_actions
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- 10. Deletion intake (D15): recorded, acknowledged; nothing is deleted ------------------------------
CREATE TABLE deletion_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id),
  reference       text NOT NULL CHECK (reference ~ '^[A-HJ-NP-Z2-9]{8}$'),
  channel         text NOT NULL CHECK (channel IN ('app', 'web')),
  -- Processing waits for approved legal and retention rules (D16).
  status          text NOT NULL CHECK (status IN ('received', 'withdrawn')),
  -- What was pending when the customer confirmed: counts only.
  pending_summary jsonb NOT NULL CHECK (jsonb_typeof(pending_summary) = 'object'),
  verified_at     timestamptz NOT NULL,
  confirmed_at    timestamptz NOT NULL,
  acknowledged_at timestamptz NOT NULL,
  withdrawn_at    timestamptz,
  operation_key   text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  CONSTRAINT deletion_requests_reference_key UNIQUE (reference),
  CONSTRAINT deletion_requests_key UNIQUE (user_id, operation_key),
  CONSTRAINT deletion_requests_withdrawn_check CHECK ((status = 'withdrawn') = (withdrawn_at IS NOT NULL))
);
CREATE UNIQUE INDEX deletion_requests_open_idx ON deletion_requests (user_id) WHERE status = 'received';
CREATE TRIGGER deletion_requests_no_delete BEFORE DELETE ON deletion_requests
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- 11. Transactional notices for the new events (I7) -------------------------------------------------
ALTER TABLE customer_notices DROP CONSTRAINT customer_notices_kind_check;
ALTER TABLE customer_notices ADD CONSTRAINT customer_notices_kind_check CHECK (kind IN (
  'reward_ready', 'return_recorded', 'reward_paused', 'reward_resumed', 'review_resolved', 'handover_reported',
  'complaint_response', 'complaint_escalated', 'complaint_rejected', 'complaint_upheld', 'pickup_available',
  'deletion_received'));
ALTER TABLE customer_notices DROP CONSTRAINT customer_notices_reward_key;
ALTER TABLE customer_notices ALTER COLUMN reward_id DROP NOT NULL;
ALTER TABLE customer_notices
  ADD COLUMN complaint_id uuid,
  ADD COLUMN change_id    uuid,
  ADD COLUMN case_id      uuid,
  ADD COLUMN deletion_request_id uuid REFERENCES deletion_requests (id),
  ADD CONSTRAINT customer_notices_complaint_fkey FOREIGN KEY (retailer_id, complaint_id)
    REFERENCES reward_complaints (retailer_id, id),
  ADD CONSTRAINT customer_notices_change_fkey FOREIGN KEY (retailer_id, change_id)
    REFERENCES purchase_changes (retailer_id, id),
  ADD CONSTRAINT customer_notices_case_fkey FOREIGN KEY (retailer_id, case_id) REFERENCES reward_cases (retailer_id, id),
  ADD CONSTRAINT customer_notices_subject_check CHECK (
    num_nonnulls(reward_id, complaint_id, change_id, case_id, deletion_request_id) >= 1
    AND (kind <> 'reward_ready' OR reward_id IS NOT NULL));
-- A deletion notice has no retailer: the column stays, holding no tenant then.
ALTER TABLE customer_notices ALTER COLUMN retailer_id DROP NOT NULL;
ALTER TABLE customer_notices ADD CONSTRAINT customer_notices_retailer_check CHECK (
  (retailer_id IS NULL) = (kind = 'deletion_received'));
-- The reward-ready notice stays once per reward (as 0009's key did).
CREATE UNIQUE INDEX customer_notices_reward_ready_idx ON customer_notices (reward_id) WHERE kind = 'reward_ready';
CREATE INDEX customer_notices_page_idx ON customer_notices (customer_id, delivered_at, id);

-- 12. Platform support for reward complaints (D13) ------------------------------------------------
ALTER TABLE platform_staff_assignments DROP CONSTRAINT platform_staff_assignments_role_check;
ALTER TABLE platform_staff_assignments ADD CONSTRAINT platform_staff_assignments_role_check CHECK (role IN (
  'platform_admin', 'verification_reviewer', 'moderator', 'finance_operator', 'finance_approver', 'support_agent'));
