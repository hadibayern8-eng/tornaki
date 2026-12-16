-- 0009_checkout: purchase checkout, web claims, capped offers, settlement, receipt deduplication
-- and outage receipt claims. Phase 04 (docs/delivery/phases/04-checkout.md; owner decision 41;
-- docs/decisions/0017-checkout-transactions.md). Forward-only and additive: 0001 to 0008 are
-- untouched and no existing row changes, so the phase 03 release still runs on this schema.
--
-- Tables: service_outages, offers, offer_branch_allocations, offer_recipients, sales, qr_tokens,
-- pending_claims, claims, sale_credits, redemptions, receipt_groups, receipt_credits,
-- outage_claims, outage_evidence, customer_notices.
-- Every tenant-owned reference is a composite (retailer_id, ...) foreign key (0006).

-- 1. Service outages ---------------------------------------------------------------------------------
-- The authoritative record of a platform outage and its restoration. Outage receipt claims are
-- accepted for purchases inside a recorded window and within 48 hours after its restoration
-- (business flow: Platform outage at the till). Phase 04 creates rows only from local fixtures;
-- who declares an outage in production is an owner decision (handover).
CREATE TABLE service_outages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at   timestamptz NOT NULL,
  restored_at  timestamptz NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL,
  CONSTRAINT service_outages_window_check CHECK (restored_at > started_at)
);
CREATE INDEX service_outages_restored_idx ON service_outages (restored_at);

-- 2. Offers (generic capped and customer-specific; synthetic fixtures only in phase 04, D1) --------
CREATE TABLE offers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id      uuid NOT NULL,
  brand_id         uuid NOT NULL,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  kind             text NOT NULL CHECK (kind IN ('capped', 'customer_specific')),
  -- The benefit's value in exact minor units of its currency (receipt rules, decision D5).
  value_minor      bigint NOT NULL CHECK (value_minor BETWEEN 1 AND 100000000000),
  currency         text NOT NULL CHECK (currency IN ('USD', 'LBP')),
  -- The retailer's choice whether purchases using the offer also earn loyalty credit.
  earns_loyalty    boolean NOT NULL,
  once_per_number  boolean NOT NULL DEFAULT true,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  -- Global ceiling and what is left of it; NULL only for an uncapped customer-specific offer.
  global_cap       integer CHECK (global_cap BETWEEN 1 AND 10000000),
  global_remaining integer CHECK (global_remaining >= 0),
  -- Promotional redemptions one issuing cashier may approve under this offer.
  cashier_limit    integer CHECK (cashier_limit BETWEEN 1 AND 10000000),
  is_synthetic     boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL,
  CONSTRAINT offers_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT offers_brand_fkey FOREIGN KEY (retailer_id, brand_id) REFERENCES brands (retailer_id, id),
  CONSTRAINT offers_window_check CHECK (ends_at > starts_at),
  CONSTRAINT offers_cap_check CHECK (
    (global_cap IS NULL) = (global_remaining IS NULL) AND (global_remaining IS NULL OR global_remaining <= global_cap)),
  CONSTRAINT offers_capped_has_cap_check CHECK (kind <> 'capped' OR global_cap IS NOT NULL)
);

-- Branch allocations: one row per offer and shop, never negative, never above its allocation.
CREATE TABLE offer_branch_allocations (
  offer_id    uuid NOT NULL,
  retailer_id uuid NOT NULL,
  shop_id     uuid NOT NULL,
  allocated   integer NOT NULL CHECK (allocated BETWEEN 0 AND 10000000),
  remaining   integer NOT NULL,
  PRIMARY KEY (offer_id, shop_id),
  CONSTRAINT offer_branch_allocations_offer_fkey FOREIGN KEY (retailer_id, offer_id) REFERENCES offers (retailer_id, id),
  CONSTRAINT offer_branch_allocations_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT offer_branch_allocations_remaining_check CHECK (remaining >= 0 AND remaining <= allocated)
);

-- Customer-specific offers: who may redeem them.
CREATE TABLE offer_recipients (
  offer_id    uuid NOT NULL,
  retailer_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES users (id),
  PRIMARY KEY (offer_id, customer_id),
  CONSTRAINT offer_recipients_offer_fkey FOREIGN KEY (retailer_id, offer_id) REFERENCES offers (retailer_id, id)
);

-- 3. Sales -------------------------------------------------------------------------------------------
-- One purchase: the platform transaction ID (id), its shop and issuing cashier, the original server
-- purchase instant, the validated earning inputs and the selection preview at creation. Status and
-- version follow docs/decisions/0017 (state machine); every update raises the version by one and
-- wakes long polls through NOTIFY (trigger below), delivered only if the transaction commits.
CREATE TABLE sales (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  -- Short reference the cashier reads aloud or resumes by; unique per retailer.
  reference         text NOT NULL CHECK (reference ~ '^[A-HJ-NP-Z2-9]{8}$'),
  issued_by         uuid NOT NULL REFERENCES users (id),
  -- The cashier's operation key for the creation: a permanent guard, so a retry after the
  -- replay record is gone can never create a second purchase.
  create_key        text NOT NULL CHECK (create_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  status            text NOT NULL CHECK (status IN (
                      'issued', 'editing', 'qr_expired', 'scanned', 'parked', 'approved',
                      'claimed', 'settled', 'voided', 'expired')),
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  purchased_at      timestamptz NOT NULL,
  -- The shop's local date of purchased_at (receipt identity).
  business_date     date NOT NULL,
  -- PurchaseInputs (packages/domain/src/programs/selection.ts), validated; exact minor units.
  inputs            jsonb NOT NULL,
  -- The sharing set and exclusive options at creation, for display only; claims recompute it.
  selection         jsonb NOT NULL,
  -- The shop's POS can suspend this bill (parking allowed), as the cashier attested.
  pos_can_park      boolean NOT NULL DEFAULT false,
  offer_id          uuid,
  offer_status      text NOT NULL DEFAULT 'none' CHECK (offer_status IN (
                      'none', 'open', 'approved', 'settled', 'released', 'closed_without_offer', 'lapsed')),
  -- Why the last offer approval was refused (out of stock, eligibility): shown to the cashier.
  offer_refusal     text CHECK (offer_refusal IS NULL OR offer_refusal ~ '^[a-z_]{1,60}$'),
  receipt_reference text CHECK (receipt_reference IS NULL OR receipt_reference ~ '^[A-Z0-9][A-Z0-9/._-]{0,63}$'),
  till_id           text CHECK (till_id IS NULL OR till_id ~ '^[A-Z0-9][A-Z0-9/._-]{0,31}$'),
  parked_at         timestamptz,
  park_expires_at   timestamptz,
  parked_by         uuid REFERENCES users (id),
  customer_id       uuid REFERENCES users (id),
  claimed_at        timestamptz,
  approved_at       timestamptz,
  settled_at        timestamptz,
  settled_by        uuid REFERENCES users (id),
  voided_at         timestamptz,
  voided_by         uuid REFERENCES users (id),
  void_reason       text CHECK (void_reason IS NULL OR void_reason IN ('payment_failed', 'bill_cancelled')),
  offer_closed_at   timestamptz,
  offer_closed_by   uuid REFERENCES users (id),
  closed_at         timestamptz,
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL,
  CONSTRAINT sales_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT sales_reference_key UNIQUE (retailer_id, reference),
  CONSTRAINT sales_create_key UNIQUE (issued_by, create_key),
  CONSTRAINT sales_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT sales_offer_fkey FOREIGN KEY (retailer_id, offer_id) REFERENCES offers (retailer_id, id),
  CONSTRAINT sales_offer_consistency_check CHECK ((offer_id IS NULL) = (offer_status = 'none')),
  CONSTRAINT sales_till_needs_receipt_check CHECK (till_id IS NULL OR receipt_reference IS NOT NULL),
  CONSTRAINT sales_parked_check CHECK ((status = 'parked') = (park_expires_at IS NOT NULL AND parked_at IS NOT NULL)),
  CONSTRAINT sales_claimed_check CHECK (status <> 'claimed' OR (customer_id IS NOT NULL AND claimed_at IS NOT NULL)),
  CONSTRAINT sales_approved_check CHECK (
    status NOT IN ('approved', 'settled') OR offer_id IS NULL OR approved_at IS NOT NULL),
  CONSTRAINT sales_settled_check CHECK (status <> 'settled' OR (settled_at IS NOT NULL AND settled_by IS NOT NULL)),
  CONSTRAINT sales_voided_check CHECK (
    (status = 'voided') = (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL)),
  CONSTRAINT sales_final_closed_check CHECK (
    (status IN ('claimed', 'settled', 'voided', 'expired')) = (closed_at IS NOT NULL))
);

-- Retailer-filtered purchase history, cursor pagination (data and API, indexes).
CREATE INDEX sales_history_idx ON sales (retailer_id, shop_id, created_at, id);
-- Shift-close reconciliation: sales still awaiting payment.
CREATE INDEX sales_reconciliation_idx ON sales (shop_id, created_at) WHERE status = 'approved';
-- Parking sweep.
CREATE INDEX sales_park_expiry_idx ON sales (park_expires_at) WHERE status = 'parked';
-- A shop's open sales (resume by reference, cashier lists).
CREATE INDEX sales_open_idx ON sales (shop_id, status, created_at)
  WHERE status IN ('issued', 'editing', 'qr_expired', 'scanned', 'parked', 'approved');

-- Valid status and version progression, enforced by the database.
CREATE OR REPLACE FUNCTION sales_progression_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a sale changes one version at a time' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'sales_version_progression';
  END IF;
  IF (NEW.id, NEW.retailer_id, NEW.shop_id, NEW.reference, NEW.issued_by, NEW.create_key, NEW.purchased_at,
      NEW.business_date, NEW.offer_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.retailer_id, OLD.shop_id, OLD.reference, OLD.issued_by, OLD.create_key, OLD.purchased_at,
      OLD.business_date, OLD.offer_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a sale''s identity, shop, cashier and purchase time are fixed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'sales_identity_immutable';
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

CREATE TRIGGER sales_progression BEFORE UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION sales_progression_guard();
CREATE TRIGGER sales_no_truncate BEFORE TRUNCATE ON sales
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- Long-poll wake-up: sale ID and version only, no private data. NOTIFY is delivered at commit and
-- discarded on rollback, so a waiter is woken only by committed state, which it then re-reads.
CREATE OR REPLACE FUNCTION sales_notify_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('sale_status', NEW.id::text || ':' || NEW.version::text);
  RETURN NULL;
END $$;

CREATE TRIGGER sales_notify AFTER INSERT OR UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION sales_notify_status();

-- 4. Purchase QR tokens --------------------------------------------------------------------------
-- Only the SHA-256 digest of the high-entropy token is stored. At most one live token per sale; at
-- most one token of a sale is ever scanned.
CREATE TABLE qr_tokens (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id         uuid NOT NULL,
  sale_id             uuid NOT NULL,
  token_digest        text NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  issued_at           timestamptz NOT NULL,
  first_scan_deadline timestamptz NOT NULL,
  scanned_at          timestamptz,
  invalidated_at      timestamptz,
  invalidated_reason  text CHECK (invalidated_reason IS NULL OR invalidated_reason IN (
                        'edited', 'regenerated', 'expired', 'voided')),
  CONSTRAINT qr_tokens_digest_key UNIQUE (token_digest),
  CONSTRAINT qr_tokens_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT qr_tokens_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT qr_tokens_deadline_check CHECK (first_scan_deadline > issued_at),
  CONSTRAINT qr_tokens_invalidated_check CHECK ((invalidated_at IS NULL) = (invalidated_reason IS NULL)),
  CONSTRAINT qr_tokens_scan_or_invalid_check CHECK (scanned_at IS NULL OR invalidated_at IS NULL)
);
CREATE UNIQUE INDEX qr_tokens_one_live_idx ON qr_tokens (sale_id) WHERE scanned_at IS NULL AND invalidated_at IS NULL;
CREATE UNIQUE INDEX qr_tokens_one_scanned_idx ON qr_tokens (sale_id) WHERE scanned_at IS NOT NULL;
CREATE INDEX qr_tokens_expiry_idx ON qr_tokens (first_scan_deadline) WHERE scanned_at IS NULL AND invalidated_at IS NULL;

-- 5. Pending claims --------------------------------------------------------------------------------
-- Created by the first valid scan: a private claim held by the scanning browser or app (its token
-- digest only), open until the earlier of 24 hours from the scan and the latest end of the
-- purchase's programs. One per sale and per QR token.
CREATE TABLE pending_claims (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id  uuid NOT NULL,
  sale_id      uuid NOT NULL,
  qr_token_id  uuid NOT NULL,
  token_digest text NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  status       text NOT NULL CHECK (status IN ('open', 'completed', 'expired')),
  created_at   timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL,
  completed_at timestamptz,
  customer_id  uuid REFERENCES users (id),
  CONSTRAINT pending_claims_digest_key UNIQUE (token_digest),
  CONSTRAINT pending_claims_sale_key UNIQUE (sale_id),
  CONSTRAINT pending_claims_token_key UNIQUE (qr_token_id),
  CONSTRAINT pending_claims_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT pending_claims_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT pending_claims_token_fkey FOREIGN KEY (retailer_id, qr_token_id) REFERENCES qr_tokens (retailer_id, id),
  CONSTRAINT pending_claims_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT pending_claims_completed_check CHECK (
    (status = 'completed') = (completed_at IS NOT NULL AND customer_id IS NOT NULL))
);
CREATE INDEX pending_claims_expiry_idx ON pending_claims (expires_at) WHERE status = 'open';

-- 6. Claims: the immutable shopper receipt ------------------------------------------------------
-- One claim per sale, per pending claim and per QR token. The receipt is what the claim returned
-- and what any retry of it returns; it is never rewritten (trigger).
CREATE TABLE claims (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id      uuid NOT NULL,
  sale_id          uuid NOT NULL,
  pending_claim_id uuid NOT NULL,
  qr_token_id      uuid NOT NULL,
  customer_id      uuid NOT NULL REFERENCES users (id),
  kind             text NOT NULL CHECK (kind IN ('ordinary', 'promotional')),
  selection_kind   text NOT NULL CHECK (selection_kind IN ('automatic', 'sharing_set', 'exclusive', 'none')),
  receipt          jsonb NOT NULL,
  created_at       timestamptz NOT NULL,
  CONSTRAINT claims_sale_key UNIQUE (sale_id),
  CONSTRAINT claims_pending_key UNIQUE (pending_claim_id),
  CONSTRAINT claims_token_key UNIQUE (qr_token_id),
  CONSTRAINT claims_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT claims_pending_fkey FOREIGN KEY (retailer_id, pending_claim_id) REFERENCES pending_claims (retailer_id, id),
  CONSTRAINT claims_token_fkey FOREIGN KEY (retailer_id, qr_token_id) REFERENCES qr_tokens (retailer_id, id)
);
CREATE INDEX claims_customer_idx ON claims (customer_id, created_at);

CREATE OR REPLACE FUNCTION claims_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a claim receipt is immutable' USING ERRCODE = 'check_violation', CONSTRAINT = 'claims_immutable';
END $$;
CREATE TRIGGER claims_no_change BEFORE UPDATE OR DELETE ON claims FOR EACH ROW EXECUTE FUNCTION claims_immutable();

-- 7. Credits per program -----------------------------------------------------------------------------
-- The actual selection credited by a sale, one row per program. An ordinary claim writes them as
-- credited with their ledger entry. A promotional approval writes them provisional: no ledger entry,
-- no progress and no reward exist until Confirm paid records the earning; a void cancels them.
CREATE TABLE sale_credits (
  sale_id         uuid NOT NULL,
  retailer_id     uuid NOT NULL,
  program_id      uuid NOT NULL,
  program_version integer NOT NULL CHECK (program_version >= 1),
  quantity        bigint NOT NULL CHECK (quantity BETWEEN 1 AND 9007199254740991),
  inputs          jsonb NOT NULL,
  status          text NOT NULL CHECK (status IN ('provisional', 'credited', 'cancelled')),
  ledger_entry_id uuid REFERENCES ledger_entries (id),
  balance_after   bigint,
  reward_id       uuid,
  created_at      timestamptz NOT NULL,
  resolved_at     timestamptz,
  PRIMARY KEY (sale_id, program_id),
  CONSTRAINT sale_credits_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT sale_credits_program_fkey FOREIGN KEY (retailer_id, program_id) REFERENCES programs (retailer_id, id),
  CONSTRAINT sale_credits_entry_check CHECK ((status = 'credited') = (ledger_entry_id IS NOT NULL)),
  CONSTRAINT sale_credits_resolved_check CHECK ((status = 'provisional') = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX sale_credits_entry_idx ON sale_credits (ledger_entry_id) WHERE ledger_entry_id IS NOT NULL;

-- 8. Redemptions -----------------------------------------------------------------------------------
-- One per sale. A once-per-number offer stores the verified number itself (E.164) in
-- per_number_key, not the verification row: a number released by one account and verified again by
-- another keeps its redemption. At most one approved or settled redemption per offer and number.
CREATE TABLE redemptions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  offer_id          uuid NOT NULL,
  sale_id           uuid NOT NULL,
  shop_id           uuid NOT NULL,
  customer_id       uuid NOT NULL REFERENCES users (id),
  verified_phone_id uuid NOT NULL REFERENCES verified_phones (id),
  per_number_key    text CHECK (per_number_key IS NULL OR per_number_key ~ '^\+[1-9][0-9]{6,14}$'),
  issued_by         uuid NOT NULL REFERENCES users (id),
  status            text NOT NULL CHECK (status IN ('approved', 'settled', 'voided')),
  approved_at       timestamptz NOT NULL,
  settled_at        timestamptz,
  voided_at         timestamptz,
  CONSTRAINT redemptions_sale_key UNIQUE (sale_id),
  CONSTRAINT redemptions_offer_fkey FOREIGN KEY (retailer_id, offer_id) REFERENCES offers (retailer_id, id),
  CONSTRAINT redemptions_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id),
  CONSTRAINT redemptions_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT redemptions_settled_check CHECK ((status = 'settled') = (settled_at IS NOT NULL)),
  CONSTRAINT redemptions_voided_check CHECK ((status = 'voided') = (voided_at IS NOT NULL))
);
CREATE UNIQUE INDEX redemptions_once_per_number_idx ON redemptions (offer_id, per_number_key)
  WHERE status IN ('approved', 'settled') AND per_number_key IS NOT NULL;
CREATE INDEX redemptions_cashier_idx ON redemptions (offer_id, issued_by) WHERE status IN ('approved', 'settled');

-- 9. Receipt deduplication across online purchases and outage claims (decision D3) --------------
-- One group row per (retailer, shop, business date, receipt reference); every credit of that
-- reference locks it first (trigger), so the till rule is decided serially:
-- - the same till (or both without a till) is a duplicate: the unique key refuses it;
-- - a receipt recorded with a till and another without one is ambiguous: refused, for manager or
--   support review, never credited automatically;
-- - different tills may issue the same reference: both are credited.
CREATE TABLE receipt_groups (
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  business_date     date NOT NULL,
  receipt_reference text NOT NULL CHECK (receipt_reference ~ '^[A-Z0-9][A-Z0-9/._-]{0,63}$'),
  PRIMARY KEY (retailer_id, shop_id, business_date, receipt_reference),
  CONSTRAINT receipt_groups_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id)
);

CREATE TABLE receipt_credits (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  business_date     date NOT NULL,
  receipt_reference text NOT NULL,
  till_id           text CHECK (till_id IS NULL OR till_id ~ '^[A-Z0-9][A-Z0-9/._-]{0,31}$'),
  source_kind       text NOT NULL CHECK (source_kind IN ('sale', 'outage_claim')),
  sale_id           uuid,
  outage_claim_id   uuid,
  created_at        timestamptz NOT NULL,
  CONSTRAINT receipt_credits_identity_key UNIQUE NULLS NOT DISTINCT
    (retailer_id, shop_id, business_date, receipt_reference, till_id),
  CONSTRAINT receipt_credits_group_fkey FOREIGN KEY (retailer_id, shop_id, business_date, receipt_reference)
    REFERENCES receipt_groups (retailer_id, shop_id, business_date, receipt_reference),
  CONSTRAINT receipt_credits_sale_key UNIQUE (sale_id),
  CONSTRAINT receipt_credits_outage_key UNIQUE (outage_claim_id),
  CONSTRAINT receipt_credits_source_check CHECK (
    (source_kind = 'sale' AND sale_id IS NOT NULL AND outage_claim_id IS NULL)
    OR (source_kind = 'outage_claim' AND outage_claim_id IS NOT NULL AND sale_id IS NULL))
);

CREATE OR REPLACE FUNCTION receipt_credits_till_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO receipt_groups (retailer_id, shop_id, business_date, receipt_reference)
  VALUES (NEW.retailer_id, NEW.shop_id, NEW.business_date, NEW.receipt_reference)
  ON CONFLICT DO NOTHING;
  -- Serialize every credit of this reference; each query below then sees the committed rows.
  PERFORM 1 FROM receipt_groups
   WHERE retailer_id = NEW.retailer_id AND shop_id = NEW.shop_id
     AND business_date = NEW.business_date AND receipt_reference = NEW.receipt_reference
   FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM receipt_credits
     WHERE retailer_id = NEW.retailer_id AND shop_id = NEW.shop_id
       AND business_date = NEW.business_date AND receipt_reference = NEW.receipt_reference
       AND ((NEW.till_id IS NULL AND till_id IS NOT NULL) OR (NEW.till_id IS NOT NULL AND till_id IS NULL))
  ) THEN
    RAISE EXCEPTION 'receipt reference matches a credit with different till information'
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'receipt_credits_till_ambiguous';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER receipt_credits_till BEFORE INSERT ON receipt_credits
  FOR EACH ROW EXECUTE FUNCTION receipt_credits_till_guard();
CREATE TRIGGER receipt_credits_no_change BEFORE UPDATE OR DELETE ON receipt_credits
  FOR EACH ROW EXECUTE FUNCTION claims_immutable();

ALTER TABLE receipt_credits
  ADD CONSTRAINT receipt_credits_sale_fkey FOREIGN KEY (retailer_id, sale_id) REFERENCES sales (retailer_id, id);

-- 10. Outage receipt claims and their private evidence (decision D4) ----------------------------
CREATE TABLE outage_claims (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  shop_id           uuid NOT NULL,
  customer_id       uuid NOT NULL REFERENCES users (id),
  outage_id         uuid NOT NULL REFERENCES service_outages (id),
  -- The customer's operation key: a permanent guard against a second submission.
  submit_key        text NOT NULL CHECK (submit_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  purchased_at      timestamptz NOT NULL,
  business_date     date NOT NULL,
  receipt_reference text NOT NULL CHECK (receipt_reference ~ '^[A-Z0-9][A-Z0-9/._-]{0,63}$'),
  till_id           text CHECK (till_id IS NULL OR till_id ~ '^[A-Z0-9][A-Z0-9/._-]{0,31}$'),
  status            text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'needs_support')),
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  submitted_at      timestamptz NOT NULL,
  -- The manager-confirmed purchase inputs and the credited programs, once approved.
  inputs            jsonb,
  credited          jsonb,
  decided_at        timestamptz,
  decided_by        uuid REFERENCES users (id),
  decision_reason   text CHECK (decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 1 AND 500),
  closed_at         timestamptz,
  CONSTRAINT outage_claims_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT outage_claims_submit_key UNIQUE (customer_id, submit_key),
  CONSTRAINT outage_claims_shop_fkey FOREIGN KEY (retailer_id, shop_id) REFERENCES shops (retailer_id, id),
  CONSTRAINT outage_claims_decided_check CHECK ((status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT outage_claims_closed_check CHECK ((status IN ('approved', 'rejected')) = (closed_at IS NOT NULL)),
  CONSTRAINT outage_claims_approved_check CHECK (status <> 'approved' OR (inputs IS NOT NULL AND credited IS NOT NULL))
);
-- One live claim per customer and receipt identity: a repeated submission is refused. Competing
-- claimants may each submit; only one can ever be credited (receipt_credits).
CREATE UNIQUE INDEX outage_claims_customer_receipt_idx ON outage_claims
  (customer_id, retailer_id, shop_id, business_date, receipt_reference, till_id) NULLS NOT DISTINCT
  WHERE status IN ('pending', 'approved', 'needs_support');
CREATE INDEX outage_claims_review_idx ON outage_claims (shop_id, status, submitted_at);

ALTER TABLE receipt_credits
  ADD CONSTRAINT receipt_credits_outage_fkey FOREIGN KEY (retailer_id, outage_claim_id)
    REFERENCES outage_claims (retailer_id, id);

-- Proof of purchase: opaque key, sniffed type, size, digest and scan state; no filename (0011).
-- retain_until is set 90 days after the claim closes (provisional policy, decision D4); nothing
-- deletes production evidence until the legal retention schedule is confirmed.
CREATE TABLE outage_evidence (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id     uuid NOT NULL,
  outage_claim_id uuid NOT NULL,
  object_key      text NOT NULL CHECK (object_key ~ '^[a-z0-9/_-]{1,200}$'),
  content_type    text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  byte_size       integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  sha256          text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status     text NOT NULL CHECK (scan_status IN ('quarantined', 'clean', 'rejected')),
  uploaded_by     uuid NOT NULL REFERENCES users (id),
  uploaded_at     timestamptz NOT NULL,
  scanned_at      timestamptz,
  retain_until    timestamptz,
  deleted_at      timestamptz,
  CONSTRAINT outage_evidence_key UNIQUE (object_key),
  CONSTRAINT outage_evidence_claim_key UNIQUE (outage_claim_id),
  CONSTRAINT outage_evidence_claim_fkey FOREIGN KEY (retailer_id, outage_claim_id) REFERENCES outage_claims (retailer_id, id)
);
CREATE INDEX outage_evidence_quarantine_idx ON outage_evidence (uploaded_at) WHERE scan_status = 'quarantined';

-- An approved outage claim is its own originating transaction in the ledger (source_ref = the
-- claim's ID): its entries record the original purchase time, the approval time, the customer and
-- the reviewing manager. Widening the allowed kinds changes no existing row.
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_source_kind_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_source_kind_check
  CHECK (source_kind IN ('sale', 'manager_correction', 'synthetic', 'outage_claim'));

-- 11. In-app customer notices (transactional only) ------------------------------------------------
-- The reward-ready notice is recorded in the customer's in-app notices; its creation is the
-- confirmed delivery from which a post-expiry outage reward's seven-day collection window runs.
CREATE TABLE customer_notices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES users (id),
  retailer_id     uuid NOT NULL REFERENCES retailers (id),
  kind            text NOT NULL CHECK (kind IN ('reward_ready')),
  reward_id       uuid NOT NULL REFERENCES program_rewards (id),
  outbox_event_id uuid NOT NULL,
  delivered_at    timestamptz NOT NULL,
  CONSTRAINT customer_notices_event_key UNIQUE (outbox_event_id),
  CONSTRAINT customer_notices_reward_key UNIQUE (reward_id, kind)
);
CREATE INDEX customer_notices_customer_idx ON customer_notices (customer_id, delivered_at);
