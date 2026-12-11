-- 0005_billing_corrections: phase 02 independent-review corrections and owner decisions 8 to 12
-- (business-flow revisions R5 to R9). Forward-only; 0001 to 0004 are unchanged.
--   1. invoice_line_funding: durable funding of each charge line, traced to its root sources (R7).
--   2. Named two-person finance control: refunds gain approval_basis and a 'suggested' state, and
--      compensations a 'suggested' state; database checks refuse an approval without two different
--      named people (review finding 4).
--   3. Compensation calculation inputs (R6).
--   4. Durable retry decisions: threshold_at, decision_reason, 'skipped' and 'exhausted' (R8).
--   5. The initial term starts on payment (R5): awaiting_initial_payment may have no term start.
--   6. Scheduled shop removals keep their own effective date (R9).
--   7. A lease on payment attempts so one process at a time calls the provider (finding 5).
-- Compatibility: every new column is nullable or defaulted, and every new check keys on values
-- the phase 02 release (b49efe2) never writes, so that release still runs on this schema. Its
-- rollback limits are in docs/delivery/status.md (phase 02 review corrections).

-- 1. Invoice-line funding -----------------------------------------------------------------------
CREATE TABLE invoice_line_funding (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id  uuid NOT NULL,
  invoice_id   uuid NOT NULL,
  line_id      uuid NOT NULL REFERENCES invoice_lines (id) ON DELETE RESTRICT,
  root_kind    text NOT NULL CHECK (root_kind IN ('cash', 'account_credit')),
  attempt_id   uuid,
  credit_id    uuid,
  -- Set when the value reached this line through an unused-value credit from another line.
  via_line_id  uuid REFERENCES invoice_lines (id) ON DELETE RESTRICT,
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  created_at   timestamptz NOT NULL,
  CONSTRAINT invoice_line_funding_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoice_line_funding_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoice_line_funding_credit_fkey FOREIGN KEY (retailer_id, credit_id)
    REFERENCES account_credits (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoice_line_funding_root_check CHECK (
    (root_kind = 'cash' AND attempt_id IS NOT NULL AND credit_id IS NULL)
    OR (root_kind = 'account_credit' AND credit_id IS NOT NULL AND attempt_id IS NULL))
);

-- One row per line, root and path: recording an invoice's funding twice is refused.
CREATE UNIQUE INDEX invoice_line_funding_once_key ON invoice_line_funding (
  line_id, root_kind,
  COALESCE(attempt_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(credit_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(via_line_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX invoice_line_funding_invoice_idx ON invoice_line_funding (invoice_id);
CREATE INDEX invoice_line_funding_via_idx ON invoice_line_funding (via_line_id) WHERE via_line_id IS NOT NULL;

-- 2. Named two-person control -------------------------------------------------------------------
ALTER TABLE refunds
  ADD COLUMN approval_basis text CHECK (approval_basis IS NULL OR approval_basis IN ('automatic_rule', 'dual_control')),
  ADD COLUMN proposed_at timestamptz,
  ADD COLUMN root_kind text CHECK (root_kind IS NULL OR root_kind IN ('cash', 'account_credit')),
  ADD COLUMN credit_id uuid,
  ADD CONSTRAINT refunds_credit_fkey FOREIGN KEY (retailer_id, credit_id)
    REFERENCES account_credits (retailer_id, id) ON DELETE RESTRICT;

ALTER TABLE refunds DROP CONSTRAINT refunds_status_check;
ALTER TABLE refunds ADD CONSTRAINT refunds_status_check CHECK (status IN (
  'suggested', 'pending_approval', 'approved', 'submitted', 'uncertain', 'succeeded', 'failed', 'rejected'));

-- Existing rows: a system-computed refund still waiting is only a suggestion now; refunds with a
-- named proposer are dual-control; rule-driven refunds already released are automatic.
UPDATE refunds SET status = 'suggested', approval_basis = 'dual_control'
  WHERE status = 'pending_approval' AND proposed_by IS NULL;
UPDATE refunds SET approval_basis = 'dual_control' WHERE approval_basis IS NULL AND proposed_by IS NOT NULL;
UPDATE refunds SET approval_basis = 'automatic_rule' WHERE approval_basis IS NULL;

ALTER TABLE refunds ADD CONSTRAINT refunds_named_dual_control_check CHECK (
  approval_basis IS DISTINCT FROM 'dual_control'
  OR status IN ('suggested', 'rejected')
  OR (status = 'pending_approval' AND proposed_by IS NOT NULL)
  OR (proposed_by IS NOT NULL AND approved_by IS NOT NULL AND proposed_by <> approved_by));

ALTER TABLE entitlement_compensations
  ADD COLUMN net_charge_minor integer CHECK (net_charge_minor IS NULL OR net_charge_minor >= 0),
  ADD COLUMN service_start timestamptz,
  ADD COLUMN service_end timestamptz,
  ADD COLUMN proposed_at timestamptz,
  ADD CONSTRAINT entitlement_compensations_service_check CHECK (
    (service_start IS NULL) = (service_end IS NULL) AND (service_end IS NULL OR service_end > service_start));

ALTER TABLE entitlement_compensations DROP CONSTRAINT entitlement_compensations_status_check;
ALTER TABLE entitlement_compensations ADD CONSTRAINT entitlement_compensations_status_check CHECK (status IN (
  'suggested', 'pending_rule_confirmation', 'proposed', 'granted', 'declined'));
UPDATE entitlement_compensations SET status = 'suggested' WHERE status = 'pending_rule_confirmation';
ALTER TABLE entitlement_compensations ADD CONSTRAINT entitlement_compensations_named_dual_control_check CHECK (
  (status <> 'proposed' OR proposed_by IS NOT NULL)
  AND (status <> 'granted' OR (proposed_by IS NOT NULL AND approved_by IS NOT NULL AND proposed_by <> approved_by)));

-- A manually resolved reconciliation case names both people.
ALTER TABLE reconciliation_cases ADD CONSTRAINT reconciliation_cases_named_dual_control_check CHECK (
  status <> 'resolved' OR resolved_by_system
  OR (proposed_by IS NOT NULL AND approved_by IS NOT NULL AND proposed_by <> approved_by));

-- 4. Durable retry decisions ---------------------------------------------------------------------
ALTER TABLE renewal_retries
  ADD COLUMN threshold_at timestamptz,
  ADD COLUMN decision_reason text CHECK (decision_reason IS NULL OR decision_reason ~ '^[a-z_]{1,60}$'),
  ADD COLUMN decided_at timestamptz;
UPDATE renewal_retries SET threshold_at = due_at WHERE threshold_at IS NULL;
ALTER TABLE renewal_retries DROP CONSTRAINT renewal_retries_status_check;
ALTER TABLE renewal_retries ADD CONSTRAINT renewal_retries_status_check CHECK (status IN (
  'scheduled', 'done', 'cancelled', 'skipped', 'exhausted'));

-- 5. Initial term on payment ---------------------------------------------------------------------
-- awaiting_initial_payment may now have no term start; rows written by the earlier rule keep theirs
-- until settlement replaces it with the capture time.
ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_term_start_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_term_start_check CHECK (
  (status <> 'awaiting_approval' OR term_started_at IS NULL)
  AND (status IN ('awaiting_approval', 'awaiting_initial_payment') OR term_started_at IS NOT NULL));

-- 6. Scheduled removals keep their date ----------------------------------------------------------
ALTER TABLE subscription_slots ADD COLUMN removal_effective_at timestamptz;
UPDATE subscription_slots sl SET removal_effective_at = s.paid_through
  FROM subscriptions s
  WHERE sl.subscription_id = s.id AND sl.status = 'removal_scheduled' AND sl.removal_effective_at IS NULL;
CREATE INDEX subscription_slots_removal_due_idx ON subscription_slots (removal_effective_at)
  WHERE status = 'removal_scheduled';

-- 7. Provider-call lease -------------------------------------------------------------------------
ALTER TABLE payment_attempts ADD COLUMN lease_until timestamptz;
