-- 0006_programs_ledger: loyalty programs, their versions and participating shops; the loyalty
-- ledger, derived progress and one reward per customer and program; retailer contact-email
-- verification. Phase 03 (docs/delivery/phases/03-programs.md; business flow: Creating a
-- loyalty program; data and API: aggregates). Forward-only; 0001 to 0005 are untouched.
-- Additive: no existing row changes, so the phase 02 release can still run on this schema.

-- 1. A shop's brand, referenceable together with the shop ------------------------------------------
-- Lets program shops prove, in the database, that every participating shop belongs to the
-- program's brand and retailer.
ALTER TABLE shops ADD CONSTRAINT shops_retailer_brand_id_key UNIQUE (retailer_id, brand_id, id);

-- 2. Retailer contact email verification ------------------------------------------------------------
-- The business flow verifies the retailer's contact email and mobile number before the first
-- program goes live. The mobile number is the owner's verified number (phase 01). The email is
-- confirmed with a one-time code; only its keyed digest is stored (docs/decisions/0005, section 7).
ALTER TABLE retailers
  ADD COLUMN contact_email_verified_at timestamptz,
  ADD COLUMN contact_email_verified_address text
    CHECK (contact_email_verified_address IS NULL OR length(contact_email_verified_address) <= 254),
  ADD CONSTRAINT retailers_contact_email_verified_check CHECK (
    (contact_email_verified_at IS NULL) = (contact_email_verified_address IS NULL));

CREATE TABLE contact_email_challenges (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id   uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  email         text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  requested_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  code_digest   text NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  code_key_id   text NOT NULL CHECK (code_key_id ~ '^[a-z0-9-]{1,32}$'),
  attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts  integer NOT NULL CHECK (max_attempts > 0),
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  superseded_at timestamptz,
  CONSTRAINT contact_email_challenges_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX contact_email_challenges_open_idx ON contact_email_challenges (retailer_id, created_at DESC)
  WHERE consumed_at IS NULL AND superseded_at IS NULL;

-- 3. Programs ---------------------------------------------------------------------------------------
-- One operating retailer and one brand per program. While a draft, every field may change (with
-- an optimistic draft revision). Once published, the earning rule, reward, sharing mode, return
-- policy, time zone, start and cutoff and the participating shops are fixed (trigger below); only
-- the name, description and emblem may be corrected, and the end may move later within paid
-- coverage. Each published state is snapshotted in program_versions.
CREATE TABLE programs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id         uuid NOT NULL,
  brand_id            uuid NOT NULL,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  name                text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  description         text NOT NULL DEFAULT '' CHECK (length(description) <= 400),
  emblem              text NOT NULL CHECK (emblem ~ '^[a-z]{2,20}$'),
  mechanic            text NOT NULL CHECK (mechanic IN ('stamps', 'points')),
  threshold           integer NOT NULL CHECK (threshold BETWEEN 1 AND 1000000),
  stamps_per_item     integer CHECK (stamps_per_item BETWEEN 1 AND 10),
  spend_currency      text CHECK (spend_currency IN ('USD', 'LBP')),
  unit_minor          bigint CHECK (unit_minor BETWEEN 1 AND 100000000),
  points_per_unit     integer CHECK (points_per_unit BETWEEN 1 AND 1000),
  reward_kind         text NOT NULL CHECK (reward_kind IN ('item', 'discount')),
  reward_description  text NOT NULL CHECK (length(btrim(reward_description)) BETWEEN 1 AND 80),
  reward_percent      integer CHECK (reward_percent BETWEEN 1 AND 100),
  reward_amount_minor bigint CHECK (reward_amount_minor BETWEEN 1 AND 100000000),
  reward_currency     text CHECK (reward_currency IN ('USD', 'LBP')),
  sharing             text NOT NULL CHECK (sharing IN ('sharing', 'exclusive')),
  return_policy       text NOT NULL CHECK (return_policy IN ('honor_until_deadline', 'pause_until_requalified')),
  -- One explicit IANA zone and one published local cutoff per program (validated by the API).
  time_zone           text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 64),
  start_date          date NOT NULL,
  end_date            date NOT NULL,
  end_cutoff          text NOT NULL CHECK (end_cutoff ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- The window in UTC, computed from the local dates, cutoff and zone.
  starts_at           timestamptz NOT NULL,
  ends_at             timestamptz NOT NULL,
  draft_revision      integer NOT NULL DEFAULT 1 CHECK (draft_revision >= 1),
  current_version     integer CHECK (current_version >= 1),
  created_by          uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at          timestamptz NOT NULL,
  updated_by          uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  updated_at          timestamptz NOT NULL,
  published_by        uuid REFERENCES users (id) ON DELETE RESTRICT,
  published_at        timestamptz,
  CONSTRAINT programs_retailer_id_id_key UNIQUE (retailer_id, id),
  CONSTRAINT programs_retailer_brand_id_key UNIQUE (retailer_id, brand_id, id),
  CONSTRAINT programs_brand_fkey FOREIGN KEY (retailer_id, brand_id)
    REFERENCES brands (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT programs_window_check CHECK (ends_at > starts_at AND end_date >= start_date),
  CONSTRAINT programs_mechanic_fields_check CHECK (
    (mechanic = 'stamps' AND stamps_per_item IS NOT NULL
      AND spend_currency IS NULL AND unit_minor IS NULL AND points_per_unit IS NULL)
    OR (mechanic = 'points' AND stamps_per_item IS NULL
      AND spend_currency IS NOT NULL AND unit_minor IS NOT NULL AND points_per_unit IS NOT NULL)),
  CONSTRAINT programs_reward_fields_check CHECK (
    (reward_kind = 'item' AND reward_percent IS NULL AND reward_amount_minor IS NULL AND reward_currency IS NULL)
    OR (reward_kind = 'discount' AND (
      (reward_percent IS NOT NULL AND reward_amount_minor IS NULL AND reward_currency IS NULL)
      OR (reward_percent IS NULL AND reward_amount_minor IS NOT NULL AND reward_currency IS NOT NULL)))),
  CONSTRAINT programs_publication_check CHECK (
    (status = 'published') = (published_at IS NOT NULL AND published_by IS NOT NULL AND current_version IS NOT NULL))
);

CREATE INDEX programs_retailer_idx ON programs (retailer_id, status, ends_at);

-- Participating shops: same retailer and brand as the program, proven by composite keys.
CREATE TABLE program_shops (
  program_id  uuid NOT NULL,
  retailer_id uuid NOT NULL,
  brand_id    uuid NOT NULL,
  shop_id     uuid NOT NULL,
  PRIMARY KEY (program_id, shop_id),
  CONSTRAINT program_shops_program_fkey FOREIGN KEY (retailer_id, brand_id, program_id)
    REFERENCES programs (retailer_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT program_shops_shop_fkey FOREIGN KEY (retailer_id, brand_id, shop_id)
    REFERENCES shops (retailer_id, brand_id, id) ON DELETE RESTRICT
);

-- Cashier tiles: active programs at the selected shop (data and API, hot paths).
CREATE INDEX program_shops_shop_idx ON program_shops (shop_id, program_id);

-- Immutable snapshots of every published state: publication (version 1), then each content
-- correction or extension. Participants keep the terms they joined under: the earning terms of
-- every version are identical by construction.
CREATE TABLE program_versions (
  program_id  uuid NOT NULL,
  retailer_id uuid NOT NULL,
  version     integer NOT NULL CHECK (version >= 1),
  change_kind text NOT NULL CHECK (change_kind IN ('publication', 'content_correction', 'extension')),
  terms       jsonb NOT NULL,
  shop_ids    uuid[] NOT NULL CHECK (cardinality(shop_ids) >= 1),
  ends_at     timestamptz NOT NULL,
  reason      text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 300),
  created_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (program_id, version),
  CONSTRAINT program_versions_program_fkey FOREIGN KEY (retailer_id, program_id)
    REFERENCES programs (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT program_versions_first_check CHECK ((version = 1) = (change_kind = 'publication'))
);

-- 4. Ledger, progress and rewards -------------------------------------------------------------------
-- The ledger is the source of truth for customer progress: immutable signed deltas linked to the
-- customer, program version, participating shop, originating transaction and authorizing actor.
-- Mistakes are corrected by linked reversals or adjustments, never by editing history.
CREATE TABLE ledger_entries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id       uuid NOT NULL,
  program_id        uuid NOT NULL,
  program_version   integer NOT NULL,
  customer_id       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  shop_id           uuid NOT NULL,
  entry_kind        text NOT NULL CHECK (entry_kind IN ('earn', 'reversal', 'adjustment')),
  quantity          integer NOT NULL CHECK (quantity <> 0),
  -- The originating transaction: a sale (phase 04), a manager correction, or a synthetic fixture.
  source_kind       text NOT NULL CHECK (source_kind IN ('sale', 'manager_correction', 'synthetic')),
  source_ref        text NOT NULL CHECK (source_ref ~ '^[A-Za-z0-9:_.-]{1,120}$'),
  earning_inputs    jsonb NOT NULL DEFAULT '{}'::jsonb,
  reverses_entry_id uuid,
  reason            text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 300),
  actor_user_id     uuid REFERENCES users (id) ON DELETE RESTRICT,
  occurred_at       timestamptz NOT NULL,
  recorded_at       timestamptz NOT NULL,
  CONSTRAINT ledger_entries_program_fkey FOREIGN KEY (retailer_id, program_id)
    REFERENCES programs (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT ledger_entries_version_fkey FOREIGN KEY (program_id, program_version)
    REFERENCES program_versions (program_id, version) ON DELETE RESTRICT,
  -- The shop participates in this program.
  CONSTRAINT ledger_entries_shop_fkey FOREIGN KEY (program_id, shop_id)
    REFERENCES program_shops (program_id, shop_id) ON DELETE RESTRICT,
  CONSTRAINT ledger_entries_scope_key UNIQUE (id, program_id, customer_id),
  -- A reversal stays inside the same program and customer as the entry it reverses.
  CONSTRAINT ledger_entries_reverses_fkey FOREIGN KEY (reverses_entry_id, program_id, customer_id)
    REFERENCES ledger_entries (id, program_id, customer_id) ON DELETE RESTRICT,
  CONSTRAINT ledger_entries_kind_check CHECK (
    (entry_kind = 'earn' AND quantity > 0 AND reverses_entry_id IS NULL)
    OR (entry_kind = 'reversal' AND quantity < 0 AND reverses_entry_id IS NOT NULL AND reason IS NOT NULL)
    OR (entry_kind = 'adjustment' AND reverses_entry_id IS NULL AND reason IS NOT NULL AND actor_user_id IS NOT NULL))
);

-- Earn once per originating transaction and program; one reversal per entry and source.
CREATE UNIQUE INDEX ledger_entries_earn_once_idx ON ledger_entries (program_id, source_kind, source_ref)
  WHERE entry_kind = 'earn';
CREATE UNIQUE INDEX ledger_entries_reversal_once_idx ON ledger_entries (reverses_entry_id, source_kind, source_ref)
  WHERE entry_kind = 'reversal';
CREATE UNIQUE INDEX ledger_entries_adjustment_once_idx ON ledger_entries (program_id, customer_id, source_kind, source_ref)
  WHERE entry_kind = 'adjustment';
CREATE INDEX ledger_entries_customer_idx ON ledger_entries (program_id, customer_id, recorded_at, id);
CREATE INDEX ledger_entries_source_idx ON ledger_entries (source_kind, source_ref);

-- One progress record per customer and program, updated in the ledger entry's transaction.
CREATE TABLE program_progress (
  program_id    uuid NOT NULL,
  retailer_id   uuid NOT NULL,
  customer_id   uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  balance       integer NOT NULL CHECK (balance >= 0),
  entry_count   integer NOT NULL CHECK (entry_count >= 1),
  last_entry_id uuid NOT NULL,
  -- The first time the balance reached the threshold; the completion badge stays in history.
  completed_at  timestamptz,
  updated_at    timestamptz NOT NULL,
  PRIMARY KEY (program_id, customer_id),
  CONSTRAINT program_progress_program_fkey FOREIGN KEY (retailer_id, program_id)
    REFERENCES programs (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT program_progress_last_entry_fkey FOREIGN KEY (last_entry_id, program_id, customer_id)
    REFERENCES ledger_entries (id, program_id, customer_id) ON DELETE RESTRICT
);

CREATE INDEX program_progress_customer_idx ON program_progress (customer_id, program_id);

-- One reward per customer per named program. Collection, returns treatment and complaints arrive
-- in later phases; an individual deadline set by them is never shortened by a program extension.
CREATE TABLE program_rewards (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id               uuid NOT NULL,
  retailer_id              uuid NOT NULL,
  customer_id              uuid NOT NULL,
  program_version          integer NOT NULL,
  earned_entry_id          uuid NOT NULL,
  earned_at                timestamptz NOT NULL,
  status                   text NOT NULL DEFAULT 'earned' CHECK (status IN ('earned')),
  individual_collect_until timestamptz,
  CONSTRAINT program_rewards_once_key UNIQUE (program_id, customer_id),
  CONSTRAINT program_rewards_program_fkey FOREIGN KEY (retailer_id, program_id)
    REFERENCES programs (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT program_rewards_progress_fkey FOREIGN KEY (program_id, customer_id)
    REFERENCES program_progress (program_id, customer_id) ON DELETE RESTRICT,
  CONSTRAINT program_rewards_entry_fkey FOREIGN KEY (earned_entry_id, program_id, customer_id)
    REFERENCES ledger_entries (id, program_id, customer_id) ON DELETE RESTRICT,
  CONSTRAINT program_rewards_version_fkey FOREIGN KEY (program_id, program_version)
    REFERENCES program_versions (program_id, version) ON DELETE RESTRICT
);

-- 5. Guards that hold even against a buggy or old writer -------------------------------------------
-- Published programs keep their earning terms, start, shops and status; the end only moves later.
CREATE FUNCTION programs_published_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'published' THEN
    IF NEW.status <> 'published'
      OR NEW.retailer_id <> OLD.retailer_id OR NEW.brand_id <> OLD.brand_id
      OR NEW.mechanic <> OLD.mechanic OR NEW.threshold <> OLD.threshold
      OR NEW.stamps_per_item IS DISTINCT FROM OLD.stamps_per_item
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

CREATE TRIGGER programs_published_guard BEFORE UPDATE ON programs
  FOR EACH ROW EXECUTE FUNCTION programs_published_guard();

-- Participating shops change only while the program is a draft.
CREATE FUNCTION program_shops_draft_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  program_status text;
BEGIN
  SELECT status INTO program_status FROM programs
    WHERE id = COALESCE(NEW.program_id, OLD.program_id) FOR SHARE;
  IF program_status = 'published' THEN
    RAISE EXCEPTION 'participating shops of a published program are fixed' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_shops_published_fixed';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER program_shops_draft_guard BEFORE INSERT OR UPDATE OR DELETE ON program_shops
  FOR EACH ROW EXECUTE FUNCTION program_shops_draft_guard();

-- Versions and ledger entries are append-only.
CREATE FUNCTION append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation',
    CONSTRAINT = TG_TABLE_NAME || '_append_only';
END $$;

CREATE TRIGGER program_versions_append_only BEFORE UPDATE OR DELETE ON program_versions
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
