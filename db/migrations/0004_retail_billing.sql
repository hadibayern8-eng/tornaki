-- 0004_retail_billing: phase 02. Retailer onboarding and market eligibility, business, brand and
-- shop verification with private evidence, platform staff roles, staff invitations, the
-- versioned plan catalog, subscriptions, invoices, payments, reconciliation, refunds, credits,
-- accounting events, idempotency records and outbox delivery state.
-- Additive only: no 0001-0003 table is rewritten. New columns on existing tables are nullable or
-- carry a default, so the phase 01 release keeps working against this schema.
-- Contracts: docs/architecture/data-api.md, docs/product/billing.md (states and invariants),
-- docs/security/security-privacy.md, docs/decisions/0009 to 0011.

-- ---------------------------------------------------------------------------------------------
-- Markets: whether billing and shop activation are supported in a country (business flow, Launch
-- scope: "Before requesting verification documents, show whether billing and shop activation are
-- supported in the retailer's country"). A country with no row: signup only.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE markets (
  country_code            text PRIMARY KEY CHECK (country_code ~ '^[A-Z]{2}$'),
  signup_enabled          boolean NOT NULL,
  billing_supported       boolean NOT NULL,
  activation_supported    boolean NOT NULL,
  billing_currency        text CHECK (billing_currency IS NULL OR billing_currency ~ '^[A-Z]{3}$'),
  -- Basis points. Zero and unconfirmed until local tax advice confirms the rate.
  tax_rate_bps            integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  tax_confirmed           boolean NOT NULL DEFAULT false,
  bank_transfer_supported boolean NOT NULL DEFAULT false,
  verification_policy     text CHECK (verification_policy IS NULL OR verification_policy ~ '^[A-Z]{2}-v[0-9]+$'),
  CONSTRAINT markets_billing_requires_currency_check CHECK (NOT billing_supported OR billing_currency IS NOT NULL),
  CONSTRAINT markets_activation_check
    CHECK (NOT activation_supported OR (billing_supported AND verification_policy IS NOT NULL))
);

-- Lebanon first (pilot billing, subject to NetCommerce qualification). The UAE and Saudi Arabia
-- are Gulf candidates: signup only until a gateway and entity qualify.
INSERT INTO markets (country_code, signup_enabled, billing_supported, activation_supported,
                     billing_currency, tax_rate_bps, tax_confirmed, bank_transfer_supported, verification_policy)
VALUES ('LB', true, true, true, 'USD', 0, false, true, 'LB-v1'),
       ('AE', true, false, false, NULL, 0, false, false, NULL),
       ('SA', true, false, false, NULL, 0, false, false, NULL);

-- ---------------------------------------------------------------------------------------------
-- Retailer profile, brand and shop details (additive columns).
-- ---------------------------------------------------------------------------------------------
ALTER TABLE retailers
  ADD COLUMN country_code text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  ADD COLUMN trade_name text CHECK (trade_name IS NULL OR length(btrim(trade_name)) BETWEEN 1 AND 200),
  ADD COLUMN billing_email text CHECK (billing_email IS NULL OR (length(billing_email) <= 254
                                       AND billing_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  ADD COLUMN whatsapp_billing_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN tax_registered boolean,
  ADD COLUMN created_by uuid REFERENCES users (id) ON DELETE RESTRICT,
  ADD COLUMN registered_at timestamptz;

ALTER TABLE brands
  ADD COLUMN third_party_brand boolean NOT NULL DEFAULT false;

-- lifecycle_status defaults to 'active' only so that the shops written before this migration
-- (synthetic fixtures) keep working; the API always sets it explicitly ('draft' for new shops).
ALTER TABLE shops
  ADD COLUMN lifecycle_status text NOT NULL DEFAULT 'active'
    CHECK (lifecycle_status IN ('draft', 'pending_verification', 'active', 'rejected', 'removed')),
  ADD COLUMN address_line text CHECK (address_line IS NULL OR length(btrim(address_line)) BETWEEN 1 AND 300),
  ADD COLUMN city text CHECK (city IS NULL OR length(btrim(city)) BETWEEN 1 AND 120),
  ADD COLUMN country_code text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  ADD COLUMN latitude numeric(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  ADD COLUMN longitude numeric(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  ADD COLUMN floor_unit text CHECK (floor_unit IS NULL OR length(btrim(floor_unit)) BETWEEN 1 AND 60),
  ADD COLUMN profile_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (profile_status IN ('not_submitted', 'pending_moderation', 'approved', 'rejected')),
  ADD COLUMN profile_reason text CHECK (profile_reason IS NULL OR length(btrim(profile_reason)) BETWEEN 1 AND 1000),
  ADD COLUMN activated_at timestamptz,
  ADD CONSTRAINT shops_pin_pair_check CHECK ((latitude IS NULL) = (longitude IS NULL));

CREATE INDEX shops_lifecycle_idx ON shops (retailer_id, lifecycle_status);
CREATE INDEX shops_moderation_queue_idx ON shops (created_at) WHERE profile_status = 'pending_moderation';

-- ---------------------------------------------------------------------------------------------
-- Platform staff (docs/decisions/0009). Never derived from retailer roles.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE platform_staff_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  role          text NOT NULL CHECK (role IN ('platform_admin', 'verification_reviewer', 'moderator',
                                              'finance_operator', 'finance_approver')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  granted_by    uuid REFERENCES users (id) ON DELETE RESTRICT,
  granted_at    timestamptz NOT NULL,
  revoked_by    uuid REFERENCES users (id) ON DELETE RESTRICT,
  revoked_at    timestamptz,
  revoke_reason text CHECK (revoke_reason IS NULL OR length(btrim(revoke_reason)) BETWEEN 1 AND 500),
  CONSTRAINT platform_staff_revoke_state_check CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL) AND (revoked_at IS NULL OR revoke_reason IS NOT NULL))
);

CREATE UNIQUE INDEX platform_staff_active_role_key
  ON platform_staff_assignments (user_id, role) WHERE status = 'active';

-- ---------------------------------------------------------------------------------------------
-- Verification cases (business flow revision R2). One open case per subject; a rejected
-- business or brand case can be followed by a new one (resubmission after rejection). A shop
-- rejection is final for that shop.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE verification_cases (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id          uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  subject_kind         text NOT NULL CHECK (subject_kind IN ('business', 'brand', 'shop')),
  brand_id             uuid,
  shop_id              uuid,
  policy               text NOT NULL CHECK (policy ~ '^[A-Z]{2}-v[0-9]+$'),
  status               text NOT NULL CHECK (status IN ('draft', 'pending_review', 'info_requested',
                                                       'approved', 'rejected')),
  assigned_reviewer_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  created_at           timestamptz NOT NULL,
  submitted_at         timestamptz,
  decided_at           timestamptz,
  decided_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  decision_reason      text CHECK (decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 1 AND 1000),
  version              integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT verification_cases_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT verification_cases_brand_fkey FOREIGN KEY (retailer_id, brand_id)
    REFERENCES brands (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT verification_cases_shop_fkey FOREIGN KEY (retailer_id, shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT verification_cases_subject_check CHECK (
    (subject_kind = 'business' AND brand_id IS NULL AND shop_id IS NULL)
    OR (subject_kind = 'brand' AND brand_id IS NOT NULL AND shop_id IS NULL)
    OR (subject_kind = 'shop' AND brand_id IS NULL AND shop_id IS NOT NULL)),
  CONSTRAINT verification_cases_decision_check CHECK (
    status NOT IN ('approved', 'rejected') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CONSTRAINT verification_cases_reason_check CHECK (
    status NOT IN ('rejected', 'info_requested') OR decision_reason IS NOT NULL)
);

CREATE UNIQUE INDEX verification_cases_open_business_key
  ON verification_cases (retailer_id) WHERE subject_kind = 'business' AND status <> 'rejected';
CREATE UNIQUE INDEX verification_cases_open_brand_key
  ON verification_cases (brand_id) WHERE subject_kind = 'brand' AND status <> 'rejected';
CREATE UNIQUE INDEX verification_cases_open_shop_key
  ON verification_cases (shop_id) WHERE subject_kind = 'shop' AND status <> 'rejected';
CREATE INDEX verification_cases_queue_idx ON verification_cases (submitted_at, id) WHERE status = 'pending_review';
CREATE INDEX verification_cases_retailer_idx ON verification_cases (retailer_id, created_at);

-- Append-only decision and submission history.
CREATE TABLE review_decisions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  retailer_id   uuid NOT NULL,
  case_id       uuid NOT NULL,
  action        text NOT NULL CHECK (action IN ('created', 'submitted', 'resubmitted', 'claimed', 'released',
                                                'approved', 'info_requested', 'rejected')),
  actor_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  reason        text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 1000),
  occurred_at   timestamptz NOT NULL,
  CONSTRAINT review_decisions_case_fkey FOREIGN KEY (retailer_id, case_id)
    REFERENCES verification_cases (retailer_id, id) ON DELETE RESTRICT
);

CREATE INDEX review_decisions_case_idx ON review_decisions (case_id, id);

-- Private evidence (docs/decisions/0011). Only metadata here; the bytes live in the private
-- object store under an opaque key. No original filename is kept.
CREATE TABLE evidence_objects (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id      uuid NOT NULL,
  case_id          uuid NOT NULL,
  requirement_code text NOT NULL CHECK (requirement_code ~ '^[a-z_]{1,64}$'),
  object_key       text NOT NULL CHECK (object_key ~ '^[a-z0-9/_-]{1,200}$'),
  content_type     text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  byte_size        integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status      text NOT NULL CHECK (scan_status IN ('quarantined', 'clean', 'rejected')),
  uploaded_by      uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  uploaded_at      timestamptz NOT NULL,
  scanned_at       timestamptz,
  superseded_at    timestamptz,
  deleted_at       timestamptz,
  CONSTRAINT evidence_objects_object_key_key UNIQUE (object_key),
  CONSTRAINT evidence_objects_case_fkey FOREIGN KEY (retailer_id, case_id)
    REFERENCES verification_cases (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT evidence_objects_scan_state_check CHECK ((scan_status = 'quarantined') = (scanned_at IS NULL))
);

CREATE INDEX evidence_objects_case_idx ON evidence_objects (case_id)
  WHERE superseded_at IS NULL AND deleted_at IS NULL;
CREATE INDEX evidence_objects_quarantine_idx ON evidence_objects (uploaded_at) WHERE scan_status = 'quarantined';

-- ---------------------------------------------------------------------------------------------
-- Staff invitations (business flow, Retailer permissions and cashier invitations).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE invitations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id     uuid NOT NULL,
  shop_id         uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('manager', 'cashier')),
  token_digest    text NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  invited_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  status          text NOT NULL CHECK (status IN ('pending', 'accepted', 'revoked')),
  created_by      uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL,
  expires_at      timestamptz NOT NULL,
  accepted_by     uuid REFERENCES users (id) ON DELETE RESTRICT,
  accepted_at     timestamptz,
  assignment_id   uuid REFERENCES role_assignments (id) ON DELETE RESTRICT,
  revoked_by      uuid REFERENCES users (id) ON DELETE RESTRICT,
  revoked_at      timestamptz,
  CONSTRAINT invitations_token_digest_key UNIQUE (token_digest),
  CONSTRAINT invitations_shop_fkey FOREIGN KEY (retailer_id, shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invitations_window_check CHECK (expires_at > created_at),
  CONSTRAINT invitations_accept_state_check CHECK (
    (status = 'accepted') = (accepted_at IS NOT NULL AND accepted_by IS NOT NULL AND assignment_id IS NOT NULL)),
  CONSTRAINT invitations_revoke_state_check CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);

CREATE INDEX invitations_shop_idx ON invitations (retailer_id, shop_id, created_at);

-- ---------------------------------------------------------------------------------------------
-- Plan catalog, version 1: the provisional pilot prices (packages/domain PLAN_CATALOG_V1).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE plans (
  id                    uuid PRIMARY KEY,
  catalog_version       integer NOT NULL CHECK (catalog_version > 0),
  code                  text NOT NULL CHECK (code IN ('basic', 'growth', 'platinum')),
  rank                  integer NOT NULL CHECK (rank > 0),
  currency              text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  base_monthly_minor    integer NOT NULL CHECK (base_monthly_minor > 0),
  addon_monthly_minor   integer NOT NULL CHECK (addon_monthly_minor > 0),
  annual_months_charged integer NOT NULL CHECK (annual_months_charged BETWEEN 1 AND 12),
  status                text NOT NULL CHECK (status IN ('provisional', 'approved', 'retired')),
  CONSTRAINT plans_version_code_key UNIQUE (catalog_version, code)
);

INSERT INTO plans (id, catalog_version, code, rank, currency, base_monthly_minor, addon_monthly_minor,
                   annual_months_charged, status)
VALUES ('00000000-0000-4000-8000-000000000101', 1, 'basic', 1, 'USD', 1000, 500, 10, 'provisional'),
       ('00000000-0000-4000-8000-000000000102', 1, 'growth', 2, 'USD', 2000, 800, 10, 'provisional'),
       ('00000000-0000-4000-8000-000000000103', 1, 'platinum', 3, 'USD', 3000, 1200, 10, 'provisional');

-- ---------------------------------------------------------------------------------------------
-- Subscriptions: one per retailer. States and transitions: docs/product/billing.md.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE payment_methods (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id    uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  provider       text NOT NULL CHECK (provider ~ '^[a-z0-9_]{1,32}$'),
  -- An opaque provider token reference, never card data (cards stay in hosted checkout).
  provider_token text NOT NULL CHECK (length(provider_token) BETWEEN 1 AND 200),
  label          text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
  status         text NOT NULL CHECK (status IN ('active', 'removed')),
  created_at     timestamptz NOT NULL,
  CONSTRAINT payment_methods_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT payment_methods_provider_token_key UNIQUE (provider, provider_token)
);

CREATE TABLE subscriptions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id          uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  plan_id              uuid NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  term_months          integer NOT NULL CHECK (term_months IN (1, 3, 12)),
  renewal_mode         text NOT NULL CHECK (renewal_mode IN ('automatic', 'manual')),
  status               text NOT NULL CHECK (status IN ('awaiting_approval', 'awaiting_initial_payment', 'active',
                                                       'renewal_pending_confirmation', 'frozen', 'ended')),
  term_started_at      timestamptz,
  paid_through         timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scheduled_plan_id    uuid REFERENCES plans (id) ON DELETE RESTRICT,
  payment_method_id    uuid,
  frozen_at            timestamptz,
  freeze_reason        text CHECK (freeze_reason IN ('renewal_failed', 'manual_unpaid', 'confirmation_grace_expired')),
  ended_at             timestamptz,
  -- Bumped by every financially relevant change; quotes and change invoices bind to it.
  version              integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at           timestamptz NOT NULL,
  updated_at           timestamptz NOT NULL,
  CONSTRAINT subscriptions_retailer_key UNIQUE (retailer_id),
  CONSTRAINT subscriptions_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT subscriptions_payment_method_fkey FOREIGN KEY (retailer_id, payment_method_id)
    REFERENCES payment_methods (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT subscriptions_paid_through_check CHECK (
    (status IN ('awaiting_approval', 'awaiting_initial_payment')) = (paid_through IS NULL)),
  CONSTRAINT subscriptions_term_start_check CHECK ((status = 'awaiting_approval') = (term_started_at IS NULL)),
  CONSTRAINT subscriptions_freeze_state_check CHECK (
    (status = 'frozen') = (frozen_at IS NOT NULL) AND (frozen_at IS NULL) = (freeze_reason IS NULL)),
  CONSTRAINT subscriptions_ended_check CHECK ((status = 'ended') = (ended_at IS NOT NULL))
);

CREATE INDEX subscriptions_due_idx ON subscriptions (paid_through)
  WHERE status IN ('active', 'renewal_pending_confirmation');

-- Prepaid coverage: each settled term or extension. An upgrade supersedes the periods it credits.
CREATE TABLE covered_periods (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id     uuid NOT NULL,
  subscription_id uuid NOT NULL,
  plan_id         uuid NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  term_months     integer NOT NULL CHECK (term_months IN (1, 3, 12)),
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL,
  source          text NOT NULL CHECK (source IN ('initial', 'renewal', 'extension', 'upgrade')),
  invoice_id      uuid NOT NULL,
  superseded_at   timestamptz,
  CONSTRAINT covered_periods_subscription_fkey FOREIGN KEY (retailer_id, subscription_id)
    REFERENCES subscriptions (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT covered_periods_window_check CHECK (ends_at > starts_at),
  CONSTRAINT covered_periods_invoice_key UNIQUE (invoice_id)
);

CREATE INDEX covered_periods_live_idx ON covered_periods (subscription_id, ends_at) WHERE superseded_at IS NULL;

-- One included shop per subscription; additional shops are paid add-on slots.
CREATE TABLE subscription_slots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id     uuid NOT NULL,
  subscription_id uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('included', 'addon')),
  shop_id         uuid,
  status          text NOT NULL CHECK (status IN ('pending_payment', 'active', 'removal_scheduled', 'removed',
                                                  'rejected_refunded', 'void')),
  subscribed_at   timestamptz,
  ended_at        timestamptz,
  created_at      timestamptz NOT NULL,
  CONSTRAINT subscription_slots_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT subscription_slots_subscription_fkey FOREIGN KEY (retailer_id, subscription_id)
    REFERENCES subscriptions (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT subscription_slots_shop_fkey FOREIGN KEY (retailer_id, shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT subscription_slots_addon_paid_check CHECK (
    kind = 'included' OR status IN ('pending_payment', 'void') OR subscribed_at IS NOT NULL)
);

CREATE UNIQUE INDEX subscription_slots_included_key ON subscription_slots (subscription_id) WHERE kind = 'included';
CREATE UNIQUE INDEX subscription_slots_shop_key ON subscription_slots (shop_id)
  WHERE shop_id IS NOT NULL AND status IN ('pending_payment', 'active', 'removal_scheduled');

-- Quotes: server-computed prices, bound to the subscription version and an expiry.
CREATE TABLE quotes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id          uuid NOT NULL,
  subscription_id      uuid NOT NULL,
  kind                 text NOT NULL CHECK (kind IN ('addon', 'extension', 'upgrade')),
  status               text NOT NULL CHECK (status IN ('open', 'committed', 'expired')),
  payload              jsonb NOT NULL,
  total_minor          integer NOT NULL CHECK (total_minor >= 0),
  currency             text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  catalog_version      integer NOT NULL,
  subscription_version integer NOT NULL,
  created_by           uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at           timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  committed_at         timestamptz,
  CONSTRAINT quotes_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT quotes_subscription_fkey FOREIGN KEY (retailer_id, subscription_id)
    REFERENCES subscriptions (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT quotes_window_check CHECK (expires_at > created_at),
  CONSTRAINT quotes_commit_state_check CHECK ((status = 'committed') = (committed_at IS NOT NULL))
);

-- ---------------------------------------------------------------------------------------------
-- Invoices and lines. Amounts are integer minor units. total = max(charges - unused credit, 0)
-- - account credit + tax; excess unused credit is carried forward as account credit.
-- ---------------------------------------------------------------------------------------------
CREATE SEQUENCE invoice_reference_seq START 1;

CREATE TABLE invoices (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id               uuid NOT NULL,
  subscription_id           uuid NOT NULL,
  reference                 text NOT NULL CHECK (reference ~ '^TK-[0-9]{4}-[0-9]{6,}$'),
  kind                      text NOT NULL CHECK (kind IN ('initial', 'addon', 'extension', 'upgrade', 'renewal')),
  status                    text NOT NULL CHECK (status IN ('open', 'paid', 'void')),
  currency                  text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  plan_id                   uuid NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  term_months               integer CHECK (term_months IN (1, 3, 12)),
  subtotal_minor            integer NOT NULL CHECK (subtotal_minor >= 0),
  unused_credit_minor       integer NOT NULL DEFAULT 0 CHECK (unused_credit_minor >= 0),
  account_credit_minor      integer NOT NULL DEFAULT 0 CHECK (account_credit_minor >= 0),
  tax_minor                 integer NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  tax_rate_bps              integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  tax_confirmed             boolean NOT NULL DEFAULT false,
  total_minor               integer NOT NULL CHECK (total_minor >= 0),
  excess_credit_minor       integer NOT NULL DEFAULT 0 CHECK (excess_credit_minor >= 0),
  quote_id                  uuid,
  base_subscription_version integer,
  -- The paid-through date this renewal invoice renews (renewals only).
  renewal_for               timestamptz,
  service_start             timestamptz,
  service_end               timestamptz,
  due_at                    timestamptz NOT NULL,
  paid_at                   timestamptz,
  paid_by_attempt_id        uuid,
  voided_at                 timestamptz,
  void_reason               text CHECK (void_reason IS NULL OR void_reason ~ '^[a-z_]{1,40}$'),
  created_at                timestamptz NOT NULL,
  CONSTRAINT invoices_reference_key UNIQUE (reference),
  CONSTRAINT invoices_quote_key UNIQUE (quote_id),
  CONSTRAINT invoices_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT invoices_subscription_fkey FOREIGN KEY (retailer_id, subscription_id)
    REFERENCES subscriptions (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoices_totals_check CHECK (
    account_credit_minor <= GREATEST(subtotal_minor - unused_credit_minor, 0)
    AND total_minor = GREATEST(subtotal_minor - unused_credit_minor, 0) - account_credit_minor + tax_minor
    AND excess_credit_minor = GREATEST(unused_credit_minor - subtotal_minor, 0)),
  CONSTRAINT invoices_paid_state_check CHECK (
    (status = 'paid') = (paid_at IS NOT NULL AND paid_by_attempt_id IS NOT NULL)),
  CONSTRAINT invoices_void_state_check CHECK ((status = 'void') = (voided_at IS NOT NULL)),
  CONSTRAINT invoices_renewal_check CHECK ((kind = 'renewal') = (renewal_for IS NOT NULL))
);

-- One renewal invoice per renewal date, and at most one open change invoice per subscription.
CREATE UNIQUE INDEX invoices_renewal_key ON invoices (subscription_id, renewal_for)
  WHERE kind = 'renewal' AND status <> 'void';
CREATE UNIQUE INDEX invoices_open_change_key ON invoices (subscription_id)
  WHERE status = 'open' AND kind IN ('addon', 'extension', 'upgrade');
CREATE UNIQUE INDEX invoices_initial_key ON invoices (subscription_id) WHERE kind = 'initial' AND status <> 'void';
CREATE INDEX invoices_retailer_idx ON invoices (retailer_id, created_at);
CREATE INDEX invoices_open_due_idx ON invoices (due_at) WHERE status = 'open';

CREATE TABLE invoice_lines (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id    uuid NOT NULL,
  invoice_id     uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('base', 'addon', 'unused_credit')),
  slot_id        uuid,
  plan_id        uuid NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  service_start  timestamptz NOT NULL,
  service_end    timestamptz NOT NULL,
  amount_minor   integer NOT NULL CHECK (amount_minor >= 0),
  source_line_id uuid REFERENCES invoice_lines (id) ON DELETE RESTRICT,
  -- False once the invoice is void, so a voided credit never blocks a later one.
  active         boolean NOT NULL DEFAULT true,
  CONSTRAINT invoice_lines_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoice_lines_slot_fkey FOREIGN KEY (retailer_id, slot_id)
    REFERENCES subscription_slots (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT invoice_lines_source_check CHECK ((kind = 'unused_credit') = (source_line_id IS NOT NULL)),
  CONSTRAINT invoice_lines_slot_check CHECK (kind <> 'addon' OR slot_id IS NOT NULL),
  CONSTRAINT invoice_lines_window_check CHECK (service_end > service_start)
);

-- Unused credit is allocated once per source line (BILL-02).
CREATE UNIQUE INDEX invoice_lines_credit_once_key ON invoice_lines (source_line_id)
  WHERE kind = 'unused_credit' AND active;
CREATE INDEX invoice_lines_invoice_idx ON invoice_lines (invoice_id);
CREATE INDEX invoice_lines_slot_idx ON invoice_lines (slot_id) WHERE slot_id IS NOT NULL;

-- Noncash account credit and its applications.
CREATE TABLE account_credits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id      uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  amount_minor     integer NOT NULL CHECK (amount_minor > 0),
  remaining_minor  integer NOT NULL,
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source_kind      text NOT NULL CHECK (source_kind IN ('upgrade_excess', 'compensation', 'refund_to_credit')),
  source_ref       uuid NOT NULL,
  source_invoice_id uuid,
  source_slot_id   uuid,
  created_at       timestamptz NOT NULL,
  CONSTRAINT account_credits_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT account_credits_source_key UNIQUE (source_kind, source_ref),
  CONSTRAINT account_credits_remaining_check CHECK (remaining_minor BETWEEN 0 AND amount_minor)
);

CREATE INDEX account_credits_available_idx ON account_credits (retailer_id, created_at) WHERE remaining_minor > 0;

CREATE TABLE credit_applications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id  uuid NOT NULL,
  credit_id    uuid NOT NULL,
  invoice_id   uuid NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  created_at   timestamptz NOT NULL,
  released_at  timestamptz,
  CONSTRAINT credit_applications_credit_fkey FOREIGN KEY (retailer_id, credit_id)
    REFERENCES account_credits (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT credit_applications_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT credit_applications_once_key UNIQUE (credit_id, invoice_id)
);

-- ---------------------------------------------------------------------------------------------
-- Payments. At most one open attempt per invoice: the database guard against a second charge
-- while an attempt is pending or uncertain (business flow revision R3, rules 12 and 13).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE payment_attempts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id        uuid NOT NULL,
  invoice_id         uuid NOT NULL,
  channel            text NOT NULL CHECK (channel IN ('hosted_checkout', 'stored_method', 'bank_transfer', 'zero_amount')),
  purpose            text NOT NULL CHECK (purpose IN ('initial', 'addon', 'extension', 'upgrade', 'renewal',
                                                      'renewal_retry', 'pay_now')),
  retry_number       integer NOT NULL DEFAULT 0 CHECK (retry_number BETWEEN 0 AND 2),
  status             text NOT NULL CHECK (status IN ('created', 'pending', 'uncertain', 'succeeded', 'failed',
                                                     'not_settled')),
  amount_minor       integer NOT NULL CHECK (amount_minor >= 0),
  currency           text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  provider           text NOT NULL CHECK (provider ~ '^[a-z0-9_]{1,32}$'),
  provider_reference text CHECK (provider_reference IS NULL OR length(provider_reference) BETWEEN 1 AND 200),
  redirect_url       text CHECK (redirect_url IS NULL OR length(redirect_url) <= 2000),
  store_method       boolean NOT NULL DEFAULT false,
  -- Benefits stay active while this attempt is uncertain (renewal of an active subscription only).
  grace_applies      boolean NOT NULL DEFAULT false,
  created_by         uuid REFERENCES users (id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL,
  uncertain_since    timestamptz,
  next_lookup_at     timestamptz,
  lookup_count       integer NOT NULL DEFAULT 0 CHECK (lookup_count >= 0),
  escalated_at       timestamptz,
  captured_at        timestamptz,
  resolved_at        timestamptz,
  failure_code       text CHECK (failure_code IS NULL OR failure_code ~ '^[a-z_]{1,60}$'),
  CONSTRAINT payment_attempts_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT payment_attempts_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT payment_attempts_provider_reference_key UNIQUE (provider, provider_reference),
  CONSTRAINT payment_attempts_resolution_check CHECK (
    (status IN ('succeeded', 'failed', 'not_settled')) = (resolved_at IS NOT NULL)),
  CONSTRAINT payment_attempts_capture_check CHECK ((status = 'succeeded') = (captured_at IS NOT NULL)),
  CONSTRAINT payment_attempts_uncertain_check CHECK (status <> 'uncertain' OR uncertain_since IS NOT NULL)
);

CREATE UNIQUE INDEX payment_attempts_one_open_key ON payment_attempts (invoice_id)
  WHERE status IN ('created', 'pending', 'uncertain');
CREATE INDEX payment_attempts_lookup_due_idx ON payment_attempts (next_lookup_at)
  WHERE status IN ('created', 'pending', 'uncertain') AND next_lookup_at IS NOT NULL;
CREATE INDEX payment_attempts_grace_idx ON payment_attempts (uncertain_since)
  WHERE status = 'uncertain' AND grace_applies;

ALTER TABLE invoices
  ADD CONSTRAINT invoices_paid_by_attempt_fkey FOREIGN KEY (retailer_id, paid_by_attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT;

-- Every provider lookup, kept as finance evidence (R3, rule 21).
CREATE TABLE payment_lookups (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  retailer_id  uuid NOT NULL,
  attempt_id   uuid NOT NULL,
  looked_up_at timestamptz NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('pending', 'succeeded', 'failed', 'not_settled', 'not_found', 'error')),
  CONSTRAINT payment_lookups_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT
);

CREATE INDEX payment_lookups_attempt_idx ON payment_lookups (attempt_id, id);

-- Signed provider callbacks, stored once (docs/product/billing.md, payment callbacks).
CREATE TABLE payment_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider           text NOT NULL CHECK (provider ~ '^[a-z0-9_]{1,32}$'),
  provider_event_id  text NOT NULL CHECK (length(provider_event_id) BETWEEN 1 AND 200),
  raw_digest         text NOT NULL CHECK (raw_digest ~ '^[0-9a-f]{64}$'),
  event_type         text NOT NULL CHECK (event_type ~ '^[a-z_]+\.[a-z_]+$'),
  provider_reference text CHECK (provider_reference IS NULL OR length(provider_reference) BETWEEN 1 AND 200),
  -- The merchant order reference the provider echoes back: the platform's attempt ID.
  order_reference    text CHECK (order_reference IS NULL OR length(order_reference) BETWEEN 1 AND 200),
  amount_minor       integer CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency           text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  occurred_at        timestamptz,
  received_at        timestamptz NOT NULL,
  processed_at       timestamptz,
  outcome            text CHECK (outcome IS NULL OR outcome ~ '^[a-z_]{1,60}$'),
  attempts           integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  CONSTRAINT payment_events_provider_event_key UNIQUE (provider, provider_event_id)
);

CREATE INDEX payment_events_unprocessed_idx ON payment_events (received_at) WHERE processed_at IS NULL;

-- Bank transfers matched by finance with dual control.
CREATE TABLE bank_transfers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id      uuid NOT NULL,
  invoice_id       uuid NOT NULL,
  amount_minor     integer NOT NULL CHECK (amount_minor > 0),
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  bank_reference   text NOT NULL CHECK (length(btrim(bank_reference)) BETWEEN 1 AND 100),
  value_date       date NOT NULL,
  status           text NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected')),
  proposed_by      uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  approved_by      uuid REFERENCES users (id) ON DELETE RESTRICT,
  decision_reason  text CHECK (decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 1 AND 500),
  attempt_id       uuid,
  created_at       timestamptz NOT NULL,
  decided_at       timestamptz,
  CONSTRAINT bank_transfers_reference_key UNIQUE (bank_reference),
  CONSTRAINT bank_transfers_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_transfers_dual_control_check CHECK (approved_by IS NULL OR approved_by <> proposed_by),
  CONSTRAINT bank_transfers_decision_check CHECK ((status = 'proposed') = (decided_at IS NULL))
);

-- Finance reconciliation cases (R3, rules 5, 6, 21, 22, 25).
CREATE TABLE reconciliation_cases (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id           uuid,
  attempt_id            uuid,
  invoice_id            uuid,
  payment_event_id      uuid REFERENCES payment_events (id) ON DELETE RESTRICT,
  reason                text NOT NULL CHECK (reason IN ('uncertain_payment', 'unmatched_event', 'amount_mismatch')),
  status                text NOT NULL CHECK (status IN ('open', 'resolution_proposed', 'resolved')),
  opened_at             timestamptz NOT NULL,
  due_at                timestamptz NOT NULL,
  overdue_alerted_at    timestamptz,
  proposed_resolution   text CHECK (proposed_resolution IN ('settled', 'not_settled')),
  proposed_captured_at  timestamptz,
  evidence_reference    text CHECK (evidence_reference IS NULL OR length(btrim(evidence_reference)) BETWEEN 1 AND 200),
  proposal_note         text CHECK (proposal_note IS NULL OR length(btrim(proposal_note)) BETWEEN 1 AND 1000),
  proposed_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  proposed_at           timestamptz,
  approved_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  approved_at           timestamptz,
  resolved_at           timestamptz,
  resolved_by_system    boolean NOT NULL DEFAULT false,
  CONSTRAINT reconciliation_cases_attempt_key UNIQUE (attempt_id),
  CONSTRAINT reconciliation_cases_event_key UNIQUE (payment_event_id),
  CONSTRAINT reconciliation_cases_dual_control_check CHECK (approved_by IS NULL OR approved_by <> proposed_by),
  CONSTRAINT reconciliation_cases_proposal_check CHECK (
    status <> 'resolution_proposed'
    OR (proposed_resolution IS NOT NULL AND proposed_by IS NOT NULL AND evidence_reference IS NOT NULL)),
  CONSTRAINT reconciliation_cases_resolved_check CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);

CREATE INDEX reconciliation_cases_open_idx ON reconciliation_cases (due_at) WHERE status <> 'resolved';

-- Refunds: unique source key, so each rule-driven refund happens once.
CREATE TABLE refunds (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id               uuid NOT NULL,
  invoice_id                uuid,
  attempt_id                uuid,
  slot_id                   uuid,
  reason                    text NOT NULL CHECK (reason IN ('shop_rejected', 'duplicate_payment', 'adjustment')),
  destination               text NOT NULL CHECK (destination IN ('original_method', 'account_credit')),
  amount_minor              integer NOT NULL CHECK (amount_minor > 0),
  currency                  text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status                    text NOT NULL CHECK (status IN ('pending_approval', 'approved', 'submitted', 'uncertain',
                                                            'succeeded', 'failed', 'rejected')),
  source_key                text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 200),
  reconciliation            jsonb NOT NULL DEFAULT '{}'::jsonb,
  proposed_by               uuid REFERENCES users (id) ON DELETE RESTRICT,
  approved_by               uuid REFERENCES users (id) ON DELETE RESTRICT,
  provider_refund_reference text CHECK (provider_refund_reference IS NULL OR length(provider_refund_reference) BETWEEN 1 AND 200),
  failure_code              text CHECK (failure_code IS NULL OR failure_code ~ '^[a-z_]{1,60}$'),
  created_at                timestamptz NOT NULL,
  approved_at               timestamptz,
  submitted_at              timestamptz,
  resolved_at               timestamptz,
  CONSTRAINT refunds_source_key UNIQUE (source_key),
  CONSTRAINT refunds_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT refunds_slot_fkey FOREIGN KEY (retailer_id, slot_id)
    REFERENCES subscription_slots (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT refunds_dual_control_check CHECK (approved_by IS NULL OR proposed_by IS NULL OR approved_by <> proposed_by),
  CONSTRAINT refunds_original_method_check CHECK (destination = 'account_credit' OR attempt_id IS NOT NULL)
);

CREATE INDEX refunds_retailer_idx ON refunds (retailer_id, created_at);
CREATE INDEX refunds_pending_idx ON refunds (created_at) WHERE status IN ('pending_approval', 'approved', 'submitted', 'uncertain');

-- Compensation for benefits frozen while the renewal had already succeeded (R3, rule 11).
CREATE TABLE entitlement_compensations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id           uuid NOT NULL,
  subscription_id       uuid NOT NULL,
  attempt_id            uuid NOT NULL,
  invoice_id            uuid NOT NULL,
  unavailable_from      timestamptz NOT NULL,
  unavailable_until     timestamptz NOT NULL,
  suggested_amount_minor integer NOT NULL CHECK (suggested_amount_minor >= 0),
  amount_minor          integer CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency              text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status                text NOT NULL CHECK (status IN ('pending_rule_confirmation', 'proposed', 'granted', 'declined')),
  proposed_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  approved_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  credit_id             uuid,
  note                  text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 1000),
  created_at            timestamptz NOT NULL,
  decided_at            timestamptz,
  CONSTRAINT entitlement_compensations_attempt_key UNIQUE (attempt_id),
  CONSTRAINT entitlement_compensations_window_check CHECK (unavailable_until > unavailable_from),
  CONSTRAINT entitlement_compensations_dual_control_check CHECK (approved_by IS NULL OR approved_by <> proposed_by),
  CONSTRAINT entitlement_compensations_subscription_fkey FOREIGN KEY (retailer_id, subscription_id)
    REFERENCES subscriptions (retailer_id, id) ON DELETE RESTRICT
);

-- Automatic renewal retries, anchored to the original attempt (24 h and 72 h).
CREATE TABLE renewal_retries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id  uuid NOT NULL,
  invoice_id   uuid NOT NULL,
  retry_number integer NOT NULL CHECK (retry_number IN (1, 2)),
  due_at       timestamptz NOT NULL,
  status       text NOT NULL CHECK (status IN ('scheduled', 'done', 'cancelled')),
  attempt_id   uuid,
  CONSTRAINT renewal_retries_once_key UNIQUE (invoice_id, retry_number),
  CONSTRAINT renewal_retries_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT
);

CREATE INDEX renewal_retries_due_idx ON renewal_retries (due_at) WHERE status = 'scheduled';

-- One reminder per subscription and paid-through date: an extension moves the date, so a
-- superseded reminder never fires.
CREATE TABLE renewal_reminders (
  subscription_id uuid NOT NULL REFERENCES subscriptions (id) ON DELETE RESTRICT,
  paid_through    timestamptz NOT NULL,
  sent_at         timestamptz NOT NULL,
  PRIMARY KEY (subscription_id, paid_through)
);

-- Accounting events for the Odoo sink: one per settled invoice or refund.
CREATE TABLE accounting_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id        uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  kind               text NOT NULL CHECK (kind IN ('invoice_settled', 'refund_settled', 'credit_issued')),
  source_id          uuid NOT NULL,
  amount_minor       integer NOT NULL CHECK (amount_minor >= 0),
  currency           text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  payload            jsonb NOT NULL,
  status             text NOT NULL CHECK (status IN ('pending', 'posted')),
  created_at         timestamptz NOT NULL,
  posted_at          timestamptz,
  external_reference text CHECK (external_reference IS NULL OR length(external_reference) BETWEEN 1 AND 200),
  CONSTRAINT accounting_events_source_key UNIQUE (kind, source_id),
  CONSTRAINT accounting_events_posted_check CHECK ((status = 'posted') = (posted_at IS NOT NULL))
);

-- Retailer billing notices (dashboard list; email and WhatsApp delivered from the outbox).
CREATE TABLE retailer_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  kind        text NOT NULL CHECK (kind ~ '^[a-z_]{1,60}$'),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL
);

CREATE INDEX retailer_notices_retailer_idx ON retailer_notices (retailer_id, created_at);

CREATE TABLE notification_deliveries (
  outbox_event_id uuid NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  status          text NOT NULL CHECK (status IN ('sent', 'skipped', 'failed')),
  detail          text CHECK (detail IS NULL OR detail ~ '^[a-z_]{1,60}$'),
  delivered_at    timestamptz NOT NULL,
  PRIMARY KEY (outbox_event_id, channel)
);

-- Idempotent replay of billing commands (docs/architecture/data-api.md, idempotent retries).
-- Retention is open until phase 04 (docs/decisions/0001, unresolved); rows are kept until then.
CREATE TABLE idempotency_records (
  actor_user_id   uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  command         text NOT NULL CHECK (command ~ '^[a-z_.]{1,60}$'),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  request_hash    text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  response_status integer NOT NULL,
  response_body   jsonb NOT NULL,
  created_at      timestamptz NOT NULL,
  PRIMARY KEY (actor_user_id, command, idempotency_key)
);

-- Composite tenant keys for references declared before their target tables existed
-- (docs/decisions/0006: every tenant-owned reference carries retailer_id). A NULL retailer_id
-- (an unmatched provider event) skips the check, as MATCH SIMPLE specifies.
ALTER TABLE covered_periods
  ADD CONSTRAINT covered_periods_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT;
ALTER TABLE reconciliation_cases
  ADD CONSTRAINT reconciliation_cases_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT reconciliation_cases_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT;
ALTER TABLE entitlement_compensations
  ADD CONSTRAINT entitlement_compensations_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT entitlement_compensations_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT;
ALTER TABLE bank_transfers
  ADD CONSTRAINT bank_transfers_attempt_fkey FOREIGN KEY (retailer_id, attempt_id)
    REFERENCES payment_attempts (retailer_id, id) ON DELETE RESTRICT;
ALTER TABLE refunds
  ADD CONSTRAINT refunds_invoice_fkey FOREIGN KEY (retailer_id, invoice_id)
    REFERENCES invoices (retailer_id, id) ON DELETE RESTRICT;

-- Outbox delivery state: retries with backoff, then dead-letter.
ALTER TABLE outbox
  ADD COLUMN next_attempt_at timestamptz,
  ADD COLUMN last_error text CHECK (last_error IS NULL OR length(last_error) <= 500),
  ADD COLUMN dead_at timestamptz;
