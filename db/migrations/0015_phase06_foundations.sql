-- 0015_phase06_foundations: phase 06 checkpoint 2 (owner decision 59, D13; docs/decisions/0022, sections
-- 3.4, 8 and 16.1; docs/architecture/data-api.md, Phase 06 data model and API).
-- Forward-only and additive: five new tables, their guards and the approved plan-feature values. No
-- 0001-0014 table, column, constraint or row is changed, so the 0014 release runs on this schema unchanged.
-- Nothing is backfilled: no shop gets opening hours, no customer gets a messaging profile (an absent profile
-- never means consent), and no feature flag row exists, so every flag resolves to off.

-- ---------------------------------------------------------------------------------------------------
-- 1. plan_features: approved feature entitlements and limits per plan version (catalog row).
--    Values are validated here for shape and by packages/domain (billing/plan-features.ts) for meaning;
--    an unknown key or a malformed value grants nothing. Rows are immutable: a new catalog version adds
--    rows for its own plan IDs, so historical plan versions keep their features.
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION plan_feature_value_valid(feature text, value jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(value) = 'object' AND CASE feature
    WHEN 'nearby.audience' THEN
      value ?& ARRAY['audience'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND value->>'audience' IN ('members', 'members_and_eligible_non_members')
    WHEN 'nearby.radius' THEN
      value ?& ARRAY['kind', 'meters'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 2
      AND value->>'kind' IN ('fixed', 'up_to') AND jsonb_typeof(value->'meters') = 'number'
      AND (value->>'meters')::numeric = trunc((value->>'meters')::numeric)
      AND (value->>'meters')::numeric BETWEEN 1 AND 5000
    WHEN 'nearby.interval' THEN
      value ?& ARRAY['choices'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND jsonb_typeof(value->'choices') = 'array' AND jsonb_array_length(value->'choices') BETWEEN 1 AND 4
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(value->'choices') c
                       WHERE jsonb_typeof(c) <> 'string'
                          OR c #>> '{}' NOT IN ('24h', '3d', '7d', 'every_qualifying_visit'))
    WHEN 'messaging.sending_hours' THEN
      value ?& ARRAY['mode'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND value->>'mode' IN ('opening_hours', 'selected_within_opening_hours')
    WHEN 'reminders.inactivity' THEN
      value ?& ARRAY['kind', 'days'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 2
      AND value->>'kind' = 'fixed' AND jsonb_typeof(value->'days') = 'number'
      AND (value->>'days')::numeric = trunc((value->>'days')::numeric)
      AND (value->>'days')::numeric BETWEEN 1 AND 365
    WHEN 'campaigns.promotional_push' THEN
      value ?& ARRAY['available'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND jsonb_typeof(value->'available') = 'boolean'
    WHEN 'campaigns.one_time_offers' THEN
      value ?& ARRAY['available'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND jsonb_typeof(value->'available') = 'boolean'
    WHEN 'offers.authoring' THEN
      value ?& ARRAY['available'] AND (SELECT count(*) FROM jsonb_object_keys(value)) = 1
      AND jsonb_typeof(value->'available') = 'boolean'
    ELSE false
  END
$$;

CREATE TABLE plan_features (
  plan_id    uuid NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  feature    text NOT NULL CHECK (feature IN ('nearby.audience', 'nearby.radius', 'nearby.interval',
                                              'messaging.sending_hours', 'reminders.inactivity',
                                              'campaigns.promotional_push', 'campaigns.one_time_offers',
                                              'offers.authoring')),
  value      jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_features_pkey PRIMARY KEY (plan_id, feature),
  CONSTRAINT plan_features_value_check CHECK (plan_feature_value_valid(feature, value))
);

CREATE TRIGGER plan_features_append_only BEFORE UPDATE OR DELETE ON plan_features
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER plan_features_no_truncate BEFORE TRUNCATE ON plan_features
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- Catalog version 1. Only the values the business flow approves ("Recommended plan features for review":
-- the nearby radii and intervals are confirmed pilot settings; the audiences; sending hours; Basic's
-- 30-day inactivity reminder; promotional pushes and one-time offer campaigns on Platinum) and Platinum
-- offer authoring (owner decision 57, D2). Not seeded, so unavailable until the owner answers: the Growth
-- and Platinum inactivity choices (P06-D08) and the report sets (P06-D10). Mirrors PLAN_FEATURES_V1 in
-- packages/domain/src/billing/plan-features.ts; an integration test compares the two.
INSERT INTO plan_features (plan_id, feature, value) VALUES
  ('00000000-0000-4000-8000-000000000101', 'nearby.audience', '{"audience": "members"}'),
  ('00000000-0000-4000-8000-000000000101', 'nearby.radius', '{"kind": "fixed", "meters": 50}'),
  ('00000000-0000-4000-8000-000000000101', 'nearby.interval', '{"choices": ["7d"]}'),
  ('00000000-0000-4000-8000-000000000101', 'messaging.sending_hours', '{"mode": "opening_hours"}'),
  ('00000000-0000-4000-8000-000000000101', 'reminders.inactivity', '{"kind": "fixed", "days": 30}'),
  ('00000000-0000-4000-8000-000000000101', 'campaigns.promotional_push', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000101', 'campaigns.one_time_offers', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000101', 'offers.authoring', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000102', 'nearby.audience', '{"audience": "members"}'),
  ('00000000-0000-4000-8000-000000000102', 'nearby.radius', '{"kind": "up_to", "meters": 300}'),
  ('00000000-0000-4000-8000-000000000102', 'nearby.interval', '{"choices": ["3d", "7d"]}'),
  ('00000000-0000-4000-8000-000000000102', 'messaging.sending_hours', '{"mode": "selected_within_opening_hours"}'),
  ('00000000-0000-4000-8000-000000000102', 'campaigns.promotional_push', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000102', 'campaigns.one_time_offers', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000102', 'offers.authoring', '{"available": false}'),
  ('00000000-0000-4000-8000-000000000103', 'nearby.audience', '{"audience": "members_and_eligible_non_members"}'),
  ('00000000-0000-4000-8000-000000000103', 'nearby.radius', '{"kind": "up_to", "meters": 1000}'),
  ('00000000-0000-4000-8000-000000000103', 'nearby.interval', '{"choices": ["24h", "3d", "7d", "every_qualifying_visit"]}'),
  ('00000000-0000-4000-8000-000000000103', 'messaging.sending_hours', '{"mode": "selected_within_opening_hours"}'),
  ('00000000-0000-4000-8000-000000000103', 'campaigns.promotional_push', '{"available": true}'),
  ('00000000-0000-4000-8000-000000000103', 'campaigns.one_time_offers', '{"available": true}'),
  ('00000000-0000-4000-8000-000000000103', 'offers.authoring', '{"available": true}');

-- ---------------------------------------------------------------------------------------------------
-- 2. feature_flags: one key at one scope (docs/decisions/0022, section 3.4). Keys exist only in the code
--    catalog (packages/domain/src/flags.ts), which also holds each key's activation gate: a row alone
--    never activates a blocked feature. Rows are created as `inherit` at version 0 and are never deleted;
--    every later change raises the version by one, changes the state, and must commit with its history row.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE feature_flags (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key         text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$' AND length(key) <= 80),
  scope_kind  text NOT NULL CHECK (scope_kind IN ('global', 'market', 'plan', 'retailer')),
  scope_ref   text NOT NULL,
  state       text NOT NULL CHECK (state IN ('on', 'off', 'inherit')),
  version     bigint NOT NULL CHECK (version >= 0),
  -- Referential integrity of the scope reference: a market or retailer that exists.
  market_code text GENERATED ALWAYS AS (CASE WHEN scope_kind = 'market' THEN scope_ref END) STORED
              REFERENCES markets (country_code) ON DELETE RESTRICT,
  retailer_id uuid GENERATED ALWAYS AS (CASE WHEN scope_kind = 'retailer' THEN scope_ref::uuid END) STORED
              REFERENCES retailers (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  updated_by  uuid REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT feature_flags_scope_key UNIQUE (key, scope_kind, scope_ref),
  CONSTRAINT feature_flags_identity_key UNIQUE (id, key, scope_kind, scope_ref),
  CONSTRAINT feature_flags_scope_ref_check CHECK (
    (scope_kind = 'global' AND scope_ref = 'global')
    OR (scope_kind = 'market' AND scope_ref ~ '^[A-Z]{2}$')
    OR (scope_kind = 'plan' AND scope_ref IN ('basic', 'growth', 'platinum'))
    OR (scope_kind = 'retailer' AND scope_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
  CONSTRAINT feature_flags_initial_check CHECK (version > 0 OR (state = 'inherit' AND updated_by IS NULL)),
  CONSTRAINT feature_flags_updated_check CHECK (updated_at >= created_at)
);

CREATE FUNCTION feature_flags_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.state <> 'inherit' THEN
      RAISE EXCEPTION 'a feature flag row starts as inherit at version 0' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'feature_flags_starts_inherit';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'feature flag rows are never deleted' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'feature_flags_never_deleted';
  END IF;
  IF NEW.id <> OLD.id OR NEW.key <> OLD.key OR NEW.scope_kind <> OLD.scope_kind OR NEW.scope_ref <> OLD.scope_ref
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a feature flag''s identity never changes' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'feature_flags_identity_immutable';
  END IF;
  IF NEW.version <> OLD.version + 1 OR NEW.state = OLD.state OR NEW.updated_by IS NULL THEN
    RAISE EXCEPTION 'a feature flag change sets a new state at the next version, by an actor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'feature_flags_versioned_change';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER feature_flags_guard BEFORE INSERT OR UPDATE OR DELETE ON feature_flags
  FOR EACH ROW EXECUTE FUNCTION feature_flags_guard();
CREATE TRIGGER feature_flags_no_truncate BEFORE TRUNCATE ON feature_flags
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- ---------------------------------------------------------------------------------------------------
-- 3. feature_flag_changes: the immutable history; one row per successful change, written in the same
--    transaction as the flag row, its audit event and its idempotency record.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE feature_flag_changes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flag_id          uuid NOT NULL,
  key              text NOT NULL,
  scope_kind       text NOT NULL,
  scope_ref        text NOT NULL,
  previous_state   text NOT NULL CHECK (previous_state IN ('on', 'off', 'inherit')),
  new_state        text NOT NULL CHECK (new_state IN ('on', 'off', 'inherit')),
  previous_version bigint NOT NULL CHECK (previous_version >= 0),
  new_version      bigint NOT NULL,
  actor_user_id    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- Stored trimmed; 10 to 500 characters (decision 58, D6; decision 59, D14).
  reason           text NOT NULL CHECK (reason = btrim(reason) AND length(reason) BETWEEN 10 AND 500),
  operation_key    text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  correlation_id   text NOT NULL CHECK (correlation_id ~ '^[A-Za-z0-9_-]{8,128}$'),
  occurred_at      timestamptz NOT NULL,
  CONSTRAINT feature_flag_changes_flag_fkey FOREIGN KEY (flag_id, key, scope_kind, scope_ref)
    REFERENCES feature_flags (id, key, scope_kind, scope_ref) ON DELETE RESTRICT,
  CONSTRAINT feature_flag_changes_version_key UNIQUE (flag_id, new_version),
  CONSTRAINT feature_flag_changes_step_check CHECK (new_version = previous_version + 1 AND new_state <> previous_state)
);

CREATE INDEX feature_flag_changes_history_idx ON feature_flag_changes (key, occurred_at DESC, id DESC);

CREATE TRIGGER feature_flag_changes_append_only BEFORE UPDATE OR DELETE ON feature_flag_changes
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER feature_flag_changes_no_truncate BEFORE TRUNCATE ON feature_flag_changes
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- A flag row never changes without its history row: checked when the transaction commits.
CREATE FUNCTION feature_flags_history_required() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM feature_flag_changes c
        WHERE c.flag_id = NEW.id AND c.new_version = NEW.version
          AND c.previous_version = OLD.version AND c.previous_state = OLD.state AND c.new_state = NEW.state) THEN
    RAISE EXCEPTION 'a feature flag change commits only with its history row' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'feature_flags_change_recorded';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER feature_flags_change_recorded AFTER UPDATE ON feature_flags
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION feature_flags_history_required();

-- ---------------------------------------------------------------------------------------------------
-- 4. shop_opening_hours: weekly periods in the shop's own IANA zone (shops.time_zone). A period belongs to
--    the weekday it opens on; `closes_at < opens_at` runs past midnight into the next day (Sunday into
--    Monday too); `closes_at = '24:00'` closes at the end of the day. Equal times are refused (ambiguous
--    between closed and open all day). A weekday without rows is closed. At most 3 periods a day, and no
--    two periods of a shop overlap anywhere in the week. Existing shops get no rows: rules that need
--    opening hours treat a shop without them as never open (fail closed). Holidays are out of scope.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE shop_opening_hours (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id uuid NOT NULL,
  shop_id     uuid NOT NULL,
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  opens_at    time(0) NOT NULL CHECK (opens_at < '24:00' AND extract(second FROM opens_at) = 0),
  closes_at   time(0) NOT NULL CHECK (extract(second FROM closes_at) = 0),
  created_at  timestamptz NOT NULL,
  created_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT shop_opening_hours_shop_fkey FOREIGN KEY (retailer_id, shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT shop_opening_hours_period_key UNIQUE (shop_id, weekday, opens_at),
  CONSTRAINT shop_opening_hours_length_check CHECK (closes_at <> opens_at)
);

CREATE FUNCTION shop_opening_hours_week_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  per_day integer;
BEGIN
  -- Serialize every writer of this shop's week (the API already holds this lock).
  PERFORM 1 FROM shops WHERE id = NEW.shop_id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT 1 FROM shop_opening_hours WHERE id = NEW.id) THEN
    RETURN NULL; -- deleted later in the same transaction
  END IF;
  SELECT count(*) INTO per_day FROM shop_opening_hours WHERE shop_id = NEW.shop_id AND weekday = NEW.weekday;
  IF per_day > 3 THEN
    RAISE EXCEPTION 'at most 3 opening periods a day' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'shop_opening_hours_per_day_limit';
  END IF;
  -- Weekly minutes [start, end): a period runs at most 24 hours, so comparing with the neighbouring weeks
  -- (shifts of one week) catches Sunday-into-Monday overlaps.
  IF EXISTS (
       WITH p AS (
         SELECT id, s, s + CASE WHEN c > o THEN c - o ELSE c + 1440 - o END AS e
           FROM (SELECT id, (weekday - 1) * 1440 + extract(epoch FROM opens_at)::integer / 60 AS s,
                        extract(epoch FROM opens_at)::integer / 60 AS o,
                        extract(epoch FROM closes_at)::integer / 60 AS c
                   FROM shop_opening_hours WHERE shop_id = NEW.shop_id) raw
       )
       SELECT 1 FROM p a JOIN p b ON b.id <> a.id
         CROSS JOIN (VALUES (-10080), (0), (10080)) shift(k)
        WHERE a.id = NEW.id AND a.s < b.e + shift.k AND b.s + shift.k < a.e) THEN
    RAISE EXCEPTION 'opening periods of a shop never overlap' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'shop_opening_hours_no_overlap';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER shop_opening_hours_week_guard AFTER INSERT OR UPDATE ON shop_opening_hours
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shop_opening_hours_week_guard();

CREATE INDEX shop_opening_hours_retailer_idx ON shop_opening_hours (retailer_id, shop_id);

-- ---------------------------------------------------------------------------------------------------
-- 5. customer_messaging_profiles: one row per customer, created lazily by the first messaging command
--    (checkpoint 3), never backfilled. The future coordination anchor (docs/decisions/0022, section 6.1).
--    An absent row means no consent and no known zone or language. No coordinates, device data or consent
--    are stored here; device zones and registration sequences belong to device_bindings (checkpoint 3).
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE customer_messaging_profiles (
  customer_id           uuid PRIMARY KEY REFERENCES users (id) ON DELETE RESTRICT,
  -- A geographical IANA zone (validated against the runtime's database by packages/domain); never a fixed
  -- offset or an Etc/ zone.
  time_zone             text CHECK (time_zone IS NULL OR (time_zone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2}$'
                                                          AND time_zone !~ '^Etc/' AND length(time_zone) <= 64)),
  time_zone_source      text CHECK (time_zone_source IN ('device', 'manual', 'fallback')),
  -- Server clock when the zone was observed; a client time is never stored as fact.
  time_zone_observed_at timestamptz,
  language              text CHECK (language IN ('en', 'ar')),
  eligibility_version   bigint NOT NULL DEFAULT 0 CHECK (eligibility_version >= 0),
  created_at            timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL,
  CONSTRAINT customer_messaging_profiles_zone_check CHECK (
    (time_zone IS NULL) = (time_zone_source IS NULL) AND (time_zone IS NULL) = (time_zone_observed_at IS NULL)),
  CONSTRAINT customer_messaging_profiles_updated_check CHECK (updated_at >= created_at)
);

CREATE FUNCTION customer_messaging_profiles_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id <> OLD.customer_id OR NEW.created_at <> OLD.created_at
     OR NEW.eligibility_version < OLD.eligibility_version THEN
    RAISE EXCEPTION 'a messaging profile keeps its customer and creation time; its eligibility version only rises'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'customer_messaging_profiles_monotonic';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER customer_messaging_profiles_guard BEFORE UPDATE ON customer_messaging_profiles
  FOR EACH ROW EXECUTE FUNCTION customer_messaging_profiles_guard();
