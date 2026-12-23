-- 0016_plan_feature_validation: phase 06 checkpoint 2 corrective pass (owner decision 60, D2; finding P06-06).
-- Forward-only. 0015's plan_feature_value_valid() returned SQL NULL instead of false when an enumerated
-- string property held an explicit JSON null ({"audience": null}, {"kind": null, ...}, {"mode": null}), and
-- a CHECK constraint accepts NULL, so such a row could be stored although packages/domain refuses it. Its
-- numeric casts were also safe only because PostgreSQL happened to evaluate AND from left to right, which
-- it does not guarantee.
--
-- This migration:
--   1. replaces the function with one that never returns NULL and guards every cast with CASE (whose order
--      of evaluation is guaranteed), so it gives the same answer as parsePlanFeature() in
--      packages/domain/src/billing/plan-features.ts for every input;
--   2. checks every existing plan_features row against it and stops with the offending rows listed if any
--      fails. It never deletes, normalizes or replaces a value: such a row needs an owner-approved
--      correction (a new catalog version), after which this migration is run again;
--   3. replaces plan_features_value_check with `... IS TRUE`, which PostgreSQL validates against every
--      existing row when it is added, so the constraint also fails closed whatever the function returns.
-- No row of any table is written or changed. The 0015 release runs on this schema unchanged.

-- Helpers: each returns true or false, never NULL (a missing property is SQL NULL here and gives false).
CREATE FUNCTION plan_feature_exact_keys(value jsonb, keys text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(value) = 'object'
              THEN coalesce((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(value) k)
                              = (SELECT array_agg(k ORDER BY k) FROM unnest(keys) k), false)
              ELSE false END
$$;

CREATE FUNCTION plan_feature_text_in(item jsonb, allowed text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(item) = 'string' THEN coalesce((item #>> '{}') = ANY (allowed), false)
              ELSE false END
$$;

CREATE FUNCTION plan_feature_whole_between(item jsonb, low numeric, high numeric) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(item) = 'number'
              THEN CASE WHEN item::numeric = trunc(item::numeric)
                        THEN coalesce(item::numeric BETWEEN low AND high, false)
                        ELSE false END
              ELSE false END
$$;

CREATE FUNCTION plan_feature_text_array(item jsonb, min_length integer, max_length integer, allowed text[])
  RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(item) = 'array'
              THEN CASE WHEN jsonb_array_length(item) BETWEEN min_length AND max_length
                        THEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(item) e
                                          WHERE NOT plan_feature_text_in(e, allowed))
                        ELSE false END
              ELSE false END
$$;

CREATE FUNCTION plan_feature_boolean(item jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_typeof(item) = 'boolean', false)
$$;

-- The same shapes, keys, types, enumerations and bounds as 0015 and as parsePlanFeature(); only the
-- handling of NULL and the order of evaluation change.
CREATE OR REPLACE FUNCTION plan_feature_value_valid(feature text, value jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(CASE
    WHEN feature IS NULL OR jsonb_typeof(value) IS DISTINCT FROM 'object' THEN false
    WHEN feature = 'nearby.audience' THEN
      plan_feature_exact_keys(value, ARRAY['audience'])
      AND plan_feature_text_in(value -> 'audience', ARRAY['members', 'members_and_eligible_non_members'])
    WHEN feature = 'nearby.radius' THEN
      plan_feature_exact_keys(value, ARRAY['kind', 'meters'])
      AND plan_feature_text_in(value -> 'kind', ARRAY['fixed', 'up_to'])
      AND plan_feature_whole_between(value -> 'meters', 1, 5000)
    WHEN feature = 'nearby.interval' THEN
      plan_feature_exact_keys(value, ARRAY['choices'])
      AND plan_feature_text_array(value -> 'choices', 1, 4, ARRAY['24h', '3d', '7d', 'every_qualifying_visit'])
    WHEN feature = 'messaging.sending_hours' THEN
      plan_feature_exact_keys(value, ARRAY['mode'])
      AND plan_feature_text_in(value -> 'mode', ARRAY['opening_hours', 'selected_within_opening_hours'])
    WHEN feature = 'reminders.inactivity' THEN
      plan_feature_exact_keys(value, ARRAY['kind', 'days'])
      AND plan_feature_text_in(value -> 'kind', ARRAY['fixed'])
      AND plan_feature_whole_between(value -> 'days', 1, 365)
    WHEN feature IN ('campaigns.promotional_push', 'campaigns.one_time_offers', 'offers.authoring') THEN
      plan_feature_exact_keys(value, ARRAY['available']) AND plan_feature_boolean(value -> 'available')
    ELSE false
  END, false)
$$;

-- Every stored row must pass before the constraint is replaced. On failure the whole migration rolls
-- back (the 0015 function and constraint stay) and the message names each refused row.
DO $$
DECLARE
  refused text;
  n integer;
BEGIN
  SELECT count(*), string_agg(format('(plan %s, feature %s, value %s)', plan_id, feature, value), ', '
                              ORDER BY plan_id, feature)
    INTO n, refused
    FROM plan_features
   WHERE plan_feature_value_valid(feature, value) IS NOT TRUE;
  IF n > 0 THEN
    RAISE EXCEPTION 'plan_features: % stored row(s) fail the corrected validation: %. 0016 changes no row; '
      'correct them through an owner-approved catalog change, then run the migrations again', n, refused
      USING ERRCODE = 'check_violation', CONSTRAINT = 'plan_features_value_check';
  END IF;
END $$;

ALTER TABLE plan_features DROP CONSTRAINT plan_features_value_check;
ALTER TABLE plan_features ADD CONSTRAINT plan_features_value_check
  CHECK (plan_feature_value_valid(feature, value) IS TRUE);
