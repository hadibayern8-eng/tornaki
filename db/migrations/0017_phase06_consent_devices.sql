-- 0017_phase06_consent_devices: phase 06 checkpoint 3 (owner decision 61, D11 and D12; docs/decisions/0022,
-- sections 5, 6.3 and 7.9; docs/architecture/data-api.md, Phase 06 data model and API).
-- Forward-only and additive: five new tables, their guards, and one unique key on sessions. No 0001-0016
-- table, column or row is changed, so the 0016 release runs on this schema unchanged.
-- Nothing is backfilled: no wording (the synthetic wordings are a local and test seed), no consent, no
-- preference, no mute and no device binding is created for any existing customer. An absent preference
-- row means "not consented, not muted" (decision 61, D7 and D8).

-- ---------------------------------------------------------------------------------------------------
-- 0. A device binding's session must be its own customer's session: sessions gain the (id, user_id) key
--    the composite foreign key needs. Building it changes no row.
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE sessions ADD CONSTRAINT sessions_id_user_key UNIQUE (id, user_id);

-- ---------------------------------------------------------------------------------------------------
-- 1. consent_wordings: the exact texts a customer is shown when switching a brand's marketing on or off.
--    Immutable: a new wording is a new row with a new version, so recorded consent can never change
--    meaning. The SHA-256 is checked against the exact text. Synthetic wordings are version 0 only and
--    can never be marked approved (legal approval: P06-D19). The channels are the approved marketing
--    channels (decision 61, D9): Tornaki push notifications and the in-app updates list.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE consent_wordings (
  id                uuid PRIMARY KEY,
  wording_key       text NOT NULL CHECK (wording_key = 'brand_marketing'),
  version           integer NOT NULL CHECK (version >= 0),
  language          text NOT NULL CHECK (language IN ('en', 'ar')),
  body              text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000 AND body = btrim(body)),
  body_sha256       text NOT NULL,
  legal_status      text NOT NULL CHECK (legal_status IN ('synthetic_v0', 'approved')),
  delivery_channels text[] NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consent_wordings_digest_check
    CHECK (body_sha256 = encode(sha256(convert_to(body, 'UTF8')), 'hex')),
  CONSTRAINT consent_wordings_channels_check
    CHECK (delivery_channels = ARRAY['push', 'in_app_list']::text[]),
  CONSTRAINT consent_wordings_status_check CHECK ((legal_status = 'synthetic_v0') = (version = 0)),
  CONSTRAINT consent_wordings_version_key UNIQUE (wording_key, version, language),
  CONSTRAINT consent_wordings_language_key UNIQUE (id, language)
);

CREATE TRIGGER consent_wordings_append_only BEFORE UPDATE OR DELETE ON consent_wordings
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER consent_wordings_no_truncate BEFORE TRUNCATE ON consent_wordings
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- ---------------------------------------------------------------------------------------------------
-- 2. marketing_consent_events: the append-only consent record (docs/decisions/0022, section 5.2). One row
--    per committed change of a customer's consent to one brand, numbered per customer and brand. The
--    first is a grant and grants and withdrawals alternate, so an unchanged state never adds a row. The
--    language is the wording's own (composite key). Time is the server's, read after the locks.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE marketing_consent_events (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  retailer_id       uuid NOT NULL,
  brand_id          uuid NOT NULL,
  sequence          integer NOT NULL CHECK (sequence >= 1),
  action            text NOT NULL CHECK (action IN ('granted', 'withdrawn')),
  wording_id        uuid NOT NULL,
  language          text NOT NULL CHECK (language IN ('en', 'ar')),
  capture_channel   text NOT NULL CHECK (capture_channel IN ('app', 'web')),
  surface           text NOT NULL CHECK (surface IN ('brand_page', 'after_enrollment', 'claim_result', 'settings')),
  delivery_channels text[] NOT NULL CHECK (delivery_channels = ARRAY['push', 'in_app_list']::text[]),
  occurred_at       timestamptz NOT NULL,
  operation_key     text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  CONSTRAINT marketing_consent_events_brand_fkey FOREIGN KEY (retailer_id, brand_id)
    REFERENCES brands (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT marketing_consent_events_wording_fkey FOREIGN KEY (wording_id, language)
    REFERENCES consent_wordings (id, language) ON DELETE RESTRICT,
  CONSTRAINT marketing_consent_events_sequence_key UNIQUE (customer_id, brand_id, sequence),
  CONSTRAINT marketing_consent_events_operation_key UNIQUE (customer_id, operation_key),
  CONSTRAINT marketing_consent_events_identity_key UNIQUE (id, customer_id, brand_id)
);

CREATE INDEX marketing_consent_events_brand_idx ON marketing_consent_events (brand_id, occurred_at);

CREATE FUNCTION marketing_consent_events_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous record;
BEGIN
  SELECT sequence, action INTO previous FROM marketing_consent_events
   WHERE customer_id = NEW.customer_id AND brand_id = NEW.brand_id
   ORDER BY sequence DESC LIMIT 1;
  IF previous IS NULL THEN
    IF NEW.sequence <> 1 OR NEW.action <> 'granted' THEN
      RAISE EXCEPTION 'the first consent event of a customer and brand is a grant numbered 1'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'marketing_consent_events_order';
    END IF;
  ELSIF NEW.sequence <> previous.sequence + 1 OR NEW.action = previous.action THEN
    RAISE EXCEPTION 'consent events are numbered in order and grants and withdrawals alternate'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'marketing_consent_events_order';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER marketing_consent_events_order BEFORE INSERT ON marketing_consent_events
  FOR EACH ROW EXECUTE FUNCTION marketing_consent_events_order();
CREATE TRIGGER marketing_consent_events_append_only BEFORE UPDATE OR DELETE ON marketing_consent_events
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER marketing_consent_events_no_truncate BEFORE TRUNCATE ON marketing_consent_events
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- ---------------------------------------------------------------------------------------------------
-- 3. marketing_preferences: the current consent and brand mute per customer and brand. Written in the same
--    transaction as the event that changes consent; a mute never touches consent and unmuting never
--    creates it. Never deleted. A deferred check keeps the current state equal to the latest event.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE marketing_preferences (
  customer_id      uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  retailer_id      uuid NOT NULL,
  brand_id         uuid NOT NULL,
  consented        boolean NOT NULL DEFAULT false,
  consent_event_id uuid,
  consented_at     timestamptz,
  brand_muted      boolean NOT NULL DEFAULT false,
  brand_muted_at   timestamptz,
  created_at       timestamptz NOT NULL,
  updated_at       timestamptz NOT NULL,
  CONSTRAINT marketing_preferences_pkey PRIMARY KEY (customer_id, brand_id),
  CONSTRAINT marketing_preferences_brand_fkey FOREIGN KEY (retailer_id, brand_id)
    REFERENCES brands (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT marketing_preferences_event_fkey FOREIGN KEY (consent_event_id, customer_id, brand_id)
    REFERENCES marketing_consent_events (id, customer_id, brand_id) ON DELETE RESTRICT,
  CONSTRAINT marketing_preferences_consent_check
    CHECK (consented = (consented_at IS NOT NULL) AND (NOT consented OR consent_event_id IS NOT NULL)),
  CONSTRAINT marketing_preferences_mute_check CHECK (brand_muted = (brand_muted_at IS NOT NULL)),
  CONSTRAINT marketing_preferences_updated_check CHECK (updated_at >= created_at)
);

-- The future audience query (checkpoint 7): consented and unmuted customers of a brand.
CREATE INDEX marketing_preferences_audience_idx ON marketing_preferences (brand_id)
  WHERE consented AND NOT brand_muted;

CREATE FUNCTION marketing_preferences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'marketing preferences are never deleted' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'marketing_preferences_never_deleted';
  END IF;
  IF NEW.customer_id <> OLD.customer_id OR NEW.brand_id <> OLD.brand_id OR NEW.retailer_id <> OLD.retailer_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a marketing preference keeps its customer and brand' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'marketing_preferences_identity_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER marketing_preferences_guard BEFORE UPDATE OR DELETE ON marketing_preferences
  FOR EACH ROW EXECUTE FUNCTION marketing_preferences_guard();
CREATE TRIGGER marketing_preferences_no_truncate BEFORE TRUNCATE ON marketing_preferences
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- History and current state never diverge, checked when the transaction commits: the preference names the
-- latest event and agrees with its action; without any event it is not consented and names none.
CREATE FUNCTION marketing_consent_consistent(p_customer uuid, p_brand uuid) RETURNS void
  LANGUAGE plpgsql AS $$
DECLARE
  latest record;
  current record;
BEGIN
  SELECT id, action INTO latest FROM marketing_consent_events
   WHERE customer_id = p_customer AND brand_id = p_brand ORDER BY sequence DESC LIMIT 1;
  SELECT consented, consent_event_id INTO current FROM marketing_preferences
   WHERE customer_id = p_customer AND brand_id = p_brand;
  IF latest IS NULL THEN
    IF current IS NOT NULL AND (current.consented OR current.consent_event_id IS NOT NULL) THEN
      RAISE EXCEPTION 'consent without a consent event' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'marketing_consent_consistent';
    END IF;
  ELSIF current IS NULL OR current.consent_event_id IS DISTINCT FROM latest.id
        OR current.consented <> (latest.action = 'granted') THEN
    RAISE EXCEPTION 'the current consent differs from the latest consent event' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'marketing_consent_consistent';
  END IF;
END $$;

CREATE FUNCTION marketing_consent_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM marketing_consent_consistent(NEW.customer_id, NEW.brand_id);
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER marketing_preferences_consistency AFTER INSERT OR UPDATE ON marketing_preferences
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketing_consent_consistency();
CREATE CONSTRAINT TRIGGER marketing_consent_events_consistency AFTER INSERT ON marketing_consent_events
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketing_consent_consistency();

-- ---------------------------------------------------------------------------------------------------
-- 4. program_mutes: a customer's mute of one program (separate from consent and from the brand mute).
--    The brand comes from the program's own composite key. Never deleted; unmuting sets muted = false.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE program_mutes (
  customer_id uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  retailer_id uuid NOT NULL,
  brand_id    uuid NOT NULL,
  program_id  uuid NOT NULL,
  muted       boolean NOT NULL,
  created_at  timestamptz NOT NULL,
  changed_at  timestamptz NOT NULL,
  CONSTRAINT program_mutes_pkey PRIMARY KEY (customer_id, program_id),
  CONSTRAINT program_mutes_program_fkey FOREIGN KEY (retailer_id, brand_id, program_id)
    REFERENCES programs (retailer_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT program_mutes_changed_check CHECK (changed_at >= created_at)
);

CREATE FUNCTION program_mutes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'program mutes are never deleted' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_mutes_never_deleted';
  END IF;
  IF NEW.customer_id <> OLD.customer_id OR NEW.program_id <> OLD.program_id OR NEW.retailer_id <> OLD.retailer_id
     OR NEW.brand_id <> OLD.brand_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a program mute keeps its customer and program' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'program_mutes_identity_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER program_mutes_guard BEFORE UPDATE OR DELETE ON program_mutes
  FOR EACH ROW EXECUTE FUNCTION program_mutes_guard();
CREATE TRIGGER program_mutes_no_truncate BEFORE TRUNCATE ON program_mutes
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();

-- ---------------------------------------------------------------------------------------------------
-- 5. device_bindings: one app installation signed into one customer account through one session
--    (docs/decisions/0022, section 7.9). The customer, installation, session and platform never change.
--    One attached binding per installation; one attached binding per active push token. The token is
--    stored because sending will need it (checkpoint 5), with its SHA-256 for the unique key, and is
--    never returned, logged or audited. Its generation rises by exactly one whenever the stored token
--    changes, and only then. The registration sequence of an installation only rises, across bindings,
--    so an older registration can never create or reattach a binding.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE device_bindings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id        uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  installation_id    text NOT NULL CHECK (installation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  session_id         uuid NOT NULL,
  platform           text NOT NULL CHECK (platform IN ('android', 'ios')),
  registration_seq   bigint NOT NULL CHECK (registration_seq BETWEEN 0 AND 9007199254740991),
  push_token         text CHECK (push_token IS NULL OR (length(push_token) BETWEEN 8 AND 4096
                                                        AND push_token ~ '^[!-~]+$')),
  push_token_digest  text,
  token_generation   bigint NOT NULL CHECK (token_generation >= 0),
  token_state        text NOT NULL CHECK (token_state IN ('none', 'active', 'invalid')),
  os_permission      text NOT NULL CHECK (os_permission IN ('granted', 'denied', 'unknown', 'unavailable')),
  -- The device's own last valid zone and the server time it was reported; an invalid report changes neither.
  reported_time_zone text CHECK (reported_time_zone IS NULL OR (reported_time_zone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2}$'
                                 AND reported_time_zone !~ '^Etc/' AND length(reported_time_zone) <= 64)),
  reported_at        timestamptz,
  reported_language  text CHECK (reported_language IN ('en', 'ar')),
  app_version        text NOT NULL CHECK (app_version ~ '^[0-9A-Za-z.+_-]{1,40}$'),
  attached_at        timestamptz NOT NULL,
  last_seen_at       timestamptz NOT NULL,
  updated_at         timestamptz NOT NULL,
  detached_at        timestamptz,
  detach_reason      text CHECK (detach_reason IN ('sign_out', 'installation_reassigned', 'session_replaced',
                                                   'token_moved', 'device_removed')),
  -- Deleted with its session (30 days after the session ended, by housekeeping).
  CONSTRAINT device_bindings_session_fkey FOREIGN KEY (session_id, customer_id)
    REFERENCES sessions (id, user_id) ON DELETE CASCADE,
  CONSTRAINT device_bindings_token_check CHECK (
    (push_token IS NULL) = (push_token_digest IS NULL) AND (push_token IS NULL) = (token_state = 'none')
    AND (push_token IS NULL OR push_token_digest = encode(sha256(convert_to(push_token, 'UTF8')), 'hex'))),
  CONSTRAINT device_bindings_zone_check CHECK ((reported_time_zone IS NULL) = (reported_at IS NULL)),
  CONSTRAINT device_bindings_detach_check CHECK (
    (detached_at IS NULL) = (detach_reason IS NULL) AND (detached_at IS NULL OR detached_at >= attached_at)),
  CONSTRAINT device_bindings_times_check CHECK (last_seen_at >= attached_at AND updated_at >= attached_at)
);

CREATE UNIQUE INDEX device_bindings_installation_attached_key ON device_bindings (installation_id)
  WHERE detached_at IS NULL;
CREATE UNIQUE INDEX device_bindings_token_active_key ON device_bindings (push_token_digest)
  WHERE detached_at IS NULL AND token_state = 'active';
CREATE INDEX device_bindings_customer_attached_idx ON device_bindings (customer_id) WHERE detached_at IS NULL;
CREATE INDEX device_bindings_session_attached_idx ON device_bindings (session_id) WHERE detached_at IS NULL;
CREATE INDEX device_bindings_token_attached_idx ON device_bindings (push_token_digest)
  WHERE detached_at IS NULL AND push_token_digest IS NOT NULL;
CREATE INDEX device_bindings_installation_seq_idx ON device_bindings (installation_id, registration_seq DESC);
CREATE INDEX device_bindings_detached_idx ON device_bindings (detached_at) WHERE detached_at IS NOT NULL;

CREATE FUNCTION device_bindings_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.detached_at IS NOT NULL OR NEW.token_generation <> (CASE WHEN NEW.push_token IS NULL THEN 0 ELSE 1 END) THEN
      RAISE EXCEPTION 'a device binding starts attached, at token generation 0 without a token or 1 with one'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'device_bindings_initial';
    END IF;
    IF EXISTS (SELECT 1 FROM device_bindings
                WHERE installation_id = NEW.installation_id AND registration_seq >= NEW.registration_seq) THEN
      RAISE EXCEPTION 'a new binding needs a newer registration sequence than any earlier one of its installation'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'device_bindings_sequence_rises';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Only detached bindings, or bindings whose session has ended or is being deleted with it.
    IF OLD.detached_at IS NULL AND EXISTS (
         SELECT 1 FROM sessions s WHERE s.id = OLD.session_id AND s.revoked_at IS NULL AND s.expires_at > now()) THEN
      RAISE EXCEPTION 'an attached binding of a usable session is detached, not deleted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'device_bindings_delete_detached';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id <> OLD.id OR NEW.customer_id <> OLD.customer_id OR NEW.installation_id <> OLD.installation_id
     OR NEW.session_id <> OLD.session_id OR NEW.platform <> OLD.platform OR NEW.attached_at <> OLD.attached_at THEN
    RAISE EXCEPTION 'a device binding keeps its customer, installation, session and platform'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'device_bindings_identity_immutable';
  END IF;
  IF OLD.detached_at IS NOT NULL THEN
    RAISE EXCEPTION 'a detached binding never changes again' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'device_bindings_detached_final';
  END IF;
  IF NEW.registration_seq < OLD.registration_seq THEN
    RAISE EXCEPTION 'a registration sequence never moves backwards' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'device_bindings_sequence_rises';
  END IF;
  IF NEW.token_generation <> OLD.token_generation
       + (CASE WHEN NEW.push_token_digest IS DISTINCT FROM OLD.push_token_digest THEN 1 ELSE 0 END) THEN
    RAISE EXCEPTION 'the token generation rises by one exactly when the token changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'device_bindings_generation';
  END IF;
  IF OLD.token_state = 'invalid' AND NEW.token_state = 'active' AND NEW.push_token_digest IS NOT DISTINCT FROM OLD.push_token_digest THEN
    RAISE EXCEPTION 'an invalid token is never used again' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'device_bindings_invalid_final';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER device_bindings_guard BEFORE INSERT OR UPDATE OR DELETE ON device_bindings
  FOR EACH ROW EXECUTE FUNCTION device_bindings_guard();
CREATE TRIGGER device_bindings_no_truncate BEFORE TRUNCATE ON device_bindings
  FOR EACH STATEMENT EXECUTE FUNCTION append_only_guard();
