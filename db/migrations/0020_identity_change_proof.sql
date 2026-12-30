-- 0020_identity_change_proof: proving who you are for one change of the sign-in methods (owner decision 77, Stage
-- C4.3.1; docs/decisions/0005, section 10). Forward-only and additive: one table, three nullable columns, four
-- indexes, and three checks of 0002 and 0019 replaced by wider ones that every existing row already meets. No row is
-- changed and nothing is backfilled. The 0019 release runs on this schema unchanged: it never writes the new purpose,
-- columns or table, and it finds no such code as its own.
--
-- No rule here limits an account to one method of a provider: accounts that already have two keep them, and the
-- upgrade does not fail on them. The API refuses a further one, under a lock of the account (0005, section 10).

-- ---------------------------------------------------------------------------------------------------
-- 1. A WhatsApp code for one named change. Like a deletion code it belongs to the account, the session and the
--    linked method it was sent to; it also names the change, so checking it can prove nothing else.
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE phone_challenges
  ADD COLUMN change_operation   text,
  ADD COLUMN change_method      text,
  ADD COLUMN change_identity_id uuid REFERENCES linked_identities (id) ON DELETE CASCADE;
ALTER TABLE phone_challenges DROP CONSTRAINT phone_challenges_purpose_check;
ALTER TABLE phone_challenges DROP CONSTRAINT phone_challenges_user_check;
ALTER TABLE phone_challenges DROP CONSTRAINT phone_challenges_session_check;
ALTER TABLE phone_challenges
  ADD CONSTRAINT phone_challenges_purpose_check CHECK (
    purpose IN ('sign_in', 'verify', 'deletion_request', 'identity_change')),
  ADD CONSTRAINT phone_challenges_user_check CHECK ((purpose <> 'sign_in') = (user_id IS NOT NULL)),
  ADD CONSTRAINT phone_challenges_session_check CHECK (
    (purpose IN ('deletion_request', 'identity_change')) = (session_id IS NOT NULL)
    AND (purpose IN ('deletion_request', 'identity_change')) = (identity_id IS NOT NULL)),
  ADD CONSTRAINT phone_challenges_change_check CHECK (
    CASE WHEN purpose = 'identity_change' THEN
      coalesce((change_operation = 'add' AND change_method IN ('google', 'apple', 'facebook')
                AND change_identity_id IS NULL)
            OR (change_operation = 'remove' AND change_method IS NULL AND change_identity_id IS NOT NULL), false)
    ELSE num_nonnulls(change_operation, change_method, change_identity_id) = 0 END);
-- At most one open code of a session for this purpose: a newer one always ends the one before it.
CREATE UNIQUE INDEX phone_challenges_change_open_key ON phone_challenges (session_id)
  WHERE purpose = 'identity_change' AND consumed_at IS NULL AND superseded_at IS NULL;

-- ---------------------------------------------------------------------------------------------------
-- 2. The proof. One row for each session that ever gave one, deleted with it. The change, the time of the
--    authentication and the linked method that gave it: all or none. Making the change clears them; a proof for
--    another change replaces them. sessions.authenticated_at and the deletion proof of 0019 are never touched.
--    latest is the newest authentication this session ever accepted for this purpose. It stays when the proof is
--    used, so neither the same authentication nor an older one can bring a proof back.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE identity_change_proofs (
  session_id         uuid PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
  change_operation   text,
  change_method      text,
  change_identity_id uuid REFERENCES linked_identities (id) ON DELETE CASCADE,
  proved_at          timestamptz,
  proof_identity_id  uuid REFERENCES linked_identities (id) ON DELETE CASCADE,
  latest             timestamptz NOT NULL,
  CONSTRAINT identity_change_proofs_state_check CHECK (
    CASE WHEN proved_at IS NULL THEN
      num_nonnulls(change_operation, change_method, change_identity_id, proof_identity_id) = 0
    ELSE proof_identity_id IS NOT NULL AND proved_at <= latest AND
      coalesce((change_operation = 'add' AND change_method IN ('google', 'apple', 'facebook')
                AND change_identity_id IS NULL)
            OR (change_operation = 'remove' AND change_method IS NULL AND change_identity_id IS NOT NULL), false)
    END)
);

-- ---------------------------------------------------------------------------------------------------
-- 3. Removing a method ends every session opened with it, and a confirmation from before the removal cannot bring
--    the method back. These find the sessions and the removals.
-- ---------------------------------------------------------------------------------------------------
CREATE INDEX sessions_identity_open_idx ON sessions (identity_id) WHERE revoked_at IS NULL;
CREATE INDEX linked_identities_removed_subject_idx ON linked_identities (issuer, subject)
  WHERE unlinked_at IS NOT NULL;
CREATE INDEX linked_identities_removed_upstream_idx ON linked_identities (upstream_provider, upstream_subject)
  WHERE unlinked_at IS NOT NULL AND upstream_provider IS NOT NULL;
