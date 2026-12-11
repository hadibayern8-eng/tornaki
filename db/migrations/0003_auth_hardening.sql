-- 0003_auth_hardening: phase 01 independent-review corrections.
--   1. Retired refresh tokens, so any rotated-away refresh token is recognized as a replay for
--      as long as its session can live (0002 remembered only the immediately previous one).
--   2. The key ID behind each phone challenge's keyed code digest (HMAC-SHA-256).
--   3. Spent MFA backup codes, so single use holds across processes, restarts and races.
-- Additive only: no 0002 table is rewritten and no 0002 column is removed, so the phase 01
-- release from before this migration keeps working against it (rollback by redeploying
-- compatible code: docs/decisions/0003-database-access-and-migrations.md).
-- Contracts: docs/architecture/data-api.md, docs/decisions/0005-identity-sessions-and-phone-verification.md.

-- Every refresh-token digest a session has rotated away. Presenting one again revokes the
-- session (session.refresh_reuse). Digests only, never tokens. A row is useful only while its
-- session can still be refreshed, so it carries the session's absolute expiry: the worker
-- deletes rows past it, and deleting a session deletes its rows.
CREATE TABLE retired_refresh_tokens (
  token_digest text PRIMARY KEY CHECK (length(token_digest) = 64),
  session_id   uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  retired_at   timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL,
  CONSTRAINT retired_refresh_tokens_window_check CHECK (expires_at >= retired_at)
);

CREATE INDEX retired_refresh_tokens_session_idx ON retired_refresh_tokens (session_id);
CREATE INDEX retired_refresh_tokens_expires_idx ON retired_refresh_tokens (expires_at);

-- Which server-side key produced code_digest. NULL means a challenge written before keyed
-- digests (or by the earlier release during a rollback): it can never be confirmed, and the
-- user requests a new code. The key itself is configuration, never stored here.
ALTER TABLE phone_challenges
  ADD COLUMN code_key_id text CHECK (code_key_id IS NULL OR code_key_id ~ '^[a-z0-9-]{1,32}$');

-- Spent MFA backup codes, as digests. The primary key makes redemption single-use under
-- concurrency: of two simultaneous redemptions of one code, exactly one inserts.
CREATE TABLE mfa_backup_code_redemptions (
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_digest text NOT NULL CHECK (length(code_digest) = 64),
  redeemed_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, code_digest)
);
