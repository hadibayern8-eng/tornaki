-- 0002_identity: canonical users, provider identity mappings, verified phone numbers,
-- phone verification challenges, revocable sessions, retailer and shop role assignments,
-- audit events and PostgreSQL-backed abuse rate-limit counters.
-- Phase 01. Additive only: no 0001 table changes, so the 0001-era API keeps working
-- against this schema (docs/decisions/0003-database-access-and-migrations.md).
-- Contracts: docs/architecture/data-api.md, docs/security/security-privacy.md,
-- docs/decisions/0005-identity-sessions-and-phone-verification.md.

-- Canonical user. The internal UUID is independent of any provider subject, so that a
-- rebuilt identity pool (new subjects) maps back to the same user.
CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text CHECK (display_name IS NULL OR length(btrim(display_name)) BETWEEN 1 AND 200),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  -- Synthetic records (fixtures, monitoring probes) are excluded from business reports.
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  disabled_at  timestamptz,
  CONSTRAINT users_disabled_state_check CHECK ((status = 'disabled') = (disabled_at IS NOT NULL))
);

-- Provider issuer/subject mappings. Only the four business-flow sign-in methods exist.
-- No email is stored or matched: accounts are never merged by email.
CREATE TABLE linked_identities (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  method            text NOT NULL CHECK (method IN ('google', 'apple', 'facebook', 'phone')),
  issuer            text NOT NULL CHECK (length(issuer) BETWEEN 1 AND 512),
  subject           text NOT NULL CHECK (length(subject) BETWEEN 1 AND 512),
  -- For a social sign-in federated through Cognito: the upstream provider and its stable
  -- user ID. Kept so that a rebuilt pool can be reconciled by fresh provider sign-in.
  upstream_provider text CHECK (upstream_provider IS NULL OR length(upstream_provider) BETWEEN 1 AND 64),
  upstream_subject  text CHECK (upstream_subject IS NULL OR length(upstream_subject) BETWEEN 1 AND 512),
  linked_at         timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at   timestamptz,
  unlinked_at       timestamptz,
  CONSTRAINT linked_identities_upstream_pair_check
    CHECK ((upstream_provider IS NULL) = (upstream_subject IS NULL))
);

-- One user per provider identity at a time. Concurrent link or first sign-in attempts
-- for the same identity cannot both succeed.
CREATE UNIQUE INDEX linked_identities_issuer_subject_key
  ON linked_identities (issuer, subject) WHERE unlinked_at IS NULL;
CREATE UNIQUE INDEX linked_identities_upstream_key
  ON linked_identities (upstream_provider, upstream_subject)
  WHERE unlinked_at IS NULL AND upstream_provider IS NOT NULL;
CREATE INDEX linked_identities_user_idx ON linked_identities (user_id) WHERE unlinked_at IS NULL;

-- Verified phone numbers, normalized to E.164 before they reach the database.
CREATE TABLE verified_phones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  e164           text NOT NULL CHECK (e164 ~ '^\+[1-9][0-9]{6,14}$'),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  verified_via   text NOT NULL CHECK (verified_via IN ('whatsapp_code', 'provider_claim')),
  verified_at    timestamptz NOT NULL,
  released_at    timestamptz,
  release_reason text CHECK (release_reason IN ('user_released', 'replaced', 'user_disabled', 'support')),
  CONSTRAINT verified_phones_release_state_check
    CHECK ((status = 'released') = (released_at IS NOT NULL)
       AND (released_at IS NULL) = (release_reason IS NULL))
);

-- One active identity per normalized verified number (business flow: answers 2 and 3),
-- and at most one active verified number per user.
CREATE UNIQUE INDEX verified_phones_active_number_key ON verified_phones (e164) WHERE status = 'active';
CREATE UNIQUE INDEX verified_phones_active_user_key ON verified_phones (user_id) WHERE status = 'active';

-- WhatsApp code challenges. The code is stored only as a digest.
CREATE TABLE phone_challenges (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose       text NOT NULL CHECK (purpose IN ('sign_in', 'verify')),
  e164          text NOT NULL CHECK (e164 ~ '^\+[1-9][0-9]{6,14}$'),
  user_id       uuid REFERENCES users (id) ON DELETE CASCADE,
  code_digest   text NOT NULL CHECK (length(code_digest) = 64),
  attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts  integer NOT NULL CHECK (max_attempts > 0),
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  superseded_at timestamptz,
  CONSTRAINT phone_challenges_user_check CHECK ((purpose = 'verify') = (user_id IS NOT NULL)),
  CONSTRAINT phone_challenges_window_check CHECK (expires_at > created_at)
);

CREATE INDEX phone_challenges_open_idx ON phone_challenges (e164, purpose)
  WHERE consumed_at IS NULL AND superseded_at IS NULL;
CREATE INDEX phone_challenges_created_idx ON phone_challenges (created_at);

-- Server-side revocable sessions. Tokens are opaque and stored only as SHA-256 digests.
CREATE TABLE sessions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  identity_id             uuid REFERENCES linked_identities (id) ON DELETE SET NULL,
  client_kind             text NOT NULL CHECK (client_kind IN ('web', 'mobile')),
  access_token_digest     text NOT NULL CHECK (length(access_token_digest) = 64),
  access_expires_at       timestamptz NOT NULL,
  refresh_token_digest    text NOT NULL CHECK (length(refresh_token_digest) = 64),
  previous_refresh_digest text CHECK (previous_refresh_digest IS NULL OR length(previous_refresh_digest) = 64),
  csrf_token_digest       text CHECK (csrf_token_digest IS NULL OR length(csrf_token_digest) = 64),
  refresh_count           integer NOT NULL DEFAULT 0 CHECK (refresh_count >= 0),
  created_at              timestamptz NOT NULL,
  authenticated_at        timestamptz NOT NULL,
  mfa_verified_at         timestamptz,
  idle_expires_at         timestamptz NOT NULL,
  expires_at              timestamptz NOT NULL,
  revoked_at              timestamptz,
  revoke_reason           text CHECK (revoke_reason IN
                            ('sign_out', 'sign_out_all', 'refresh_reuse', 'user_disabled',
                             'identity_unlinked', 'support')),
  -- The shop selected at the start of a shift. Revalidated on every staff request.
  active_retailer_id      uuid,
  active_shop_id          uuid,
  CONSTRAINT sessions_access_token_digest_key UNIQUE (access_token_digest),
  CONSTRAINT sessions_refresh_token_digest_key UNIQUE (refresh_token_digest),
  CONSTRAINT sessions_revoke_state_check CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CONSTRAINT sessions_active_shop_pair_check
    CHECK ((active_retailer_id IS NULL) = (active_shop_id IS NULL)),
  CONSTRAINT sessions_active_shop_fkey FOREIGN KEY (active_retailer_id, active_shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE SET NULL,
  CONSTRAINT sessions_lifetime_check CHECK (expires_at > created_at AND idle_expires_at <= expires_at)
);

CREATE INDEX sessions_user_open_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_previous_refresh_idx ON sessions (previous_refresh_digest)
  WHERE previous_refresh_digest IS NOT NULL;
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- Retailer and shop role assignments. Owner is retailer-wide; manager and cashier are
-- per shop. The composite key keeps a shop assignment inside the shop's own retailer.
CREATE TABLE role_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  role          text NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
  retailer_id   uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  shop_id       uuid,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  granted_by    uuid REFERENCES users (id) ON DELETE RESTRICT,
  granted_at    timestamptz NOT NULL,
  revoked_by    uuid REFERENCES users (id) ON DELETE RESTRICT,
  revoked_at    timestamptz,
  revoke_reason text CHECK (revoke_reason IS NULL OR length(btrim(revoke_reason)) BETWEEN 1 AND 500),
  CONSTRAINT role_assignments_shop_fkey FOREIGN KEY (retailer_id, shop_id)
    REFERENCES shops (retailer_id, id) ON DELETE RESTRICT,
  CONSTRAINT role_assignments_scope_check CHECK (
    (role = 'owner' AND shop_id IS NULL) OR (role IN ('manager', 'cashier') AND shop_id IS NOT NULL)),
  CONSTRAINT role_assignments_revoke_state_check CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)
    AND (revoked_at IS NULL OR revoke_reason IS NOT NULL))
);

-- Assignment check on every staff operation (docs/architecture/data-api.md, phase 01 row):
-- one active role per user and shop.
CREATE UNIQUE INDEX role_assignments_active_shop_key
  ON role_assignments (user_id, shop_id) WHERE status = 'active' AND shop_id IS NOT NULL;
-- One active account owner per retailer.
CREATE UNIQUE INDEX role_assignments_active_owner_key
  ON role_assignments (retailer_id) WHERE status = 'active' AND role = 'owner';
CREATE INDEX role_assignments_user_active_idx ON role_assignments (user_id) WHERE status = 'active';
CREATE INDEX role_assignments_shop_active_idx
  ON role_assignments (retailer_id, shop_id) WHERE status = 'active';

-- Append-only record of security-relevant decisions. Details never hold tokens, codes,
-- full phone numbers or provider payloads.
CREATE TABLE audit_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at     timestamptz NOT NULL,
  action          text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  actor_user_id   uuid REFERENCES users (id) ON DELETE RESTRICT,
  subject_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  retailer_id     uuid REFERENCES retailers (id) ON DELETE RESTRICT,
  shop_id         uuid,
  details         jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_events_retailer_idx ON audit_events (retailer_id, occurred_at)
  WHERE retailer_id IS NOT NULL;
CREATE INDEX audit_events_subject_idx ON audit_events (subject_user_id, occurred_at)
  WHERE subject_user_id IS NOT NULL;

-- Shared abuse rate-limit counters for sign-in and verification sends (Launch and Growth:
-- PostgreSQL; docs/decisions/0008-abuse-rate-limits.md). Fixed windows; bucket keys hold
-- digests, never raw phone numbers or addresses.
CREATE TABLE rate_limit_counters (
  bucket       text NOT NULL CHECK (length(bucket) BETWEEN 1 AND 200),
  window_start timestamptz NOT NULL,
  window_end   timestamptz NOT NULL,
  hits         integer NOT NULL CHECK (hits >= 0),
  PRIMARY KEY (bucket, window_start),
  CONSTRAINT rate_limit_counters_window_check CHECK (window_end > window_start)
);

CREATE INDEX rate_limit_counters_window_end_idx ON rate_limit_counters (window_end);
