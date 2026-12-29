-- 0019_deletion_identity_proof: proving who you are for a deletion request (owner decision 75, Stage C4.2;
-- docs/decisions/0005, section 11). Forward-only and additive: nullable columns, two indexes, and two checks of
-- 0002 replaced by wider ones that every existing row already meets. No table is created, no row is changed and
-- nothing is backfilled. The 0018 release runs on this schema unchanged: it never writes the new purpose or
-- columns, and it finds no such code as its own.

-- ---------------------------------------------------------------------------------------------------
-- 1. A WhatsApp code for one purpose only. It belongs to the account, the session that asked for it and the linked
--    sign-in method whose number it was sent to, so it can prove nothing anywhere else. It goes with its session,
--    and housekeeping deletes it after a day like every other code.
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE phone_challenges
  ADD COLUMN session_id  uuid REFERENCES sessions (id) ON DELETE CASCADE,
  ADD COLUMN identity_id uuid REFERENCES linked_identities (id) ON DELETE CASCADE;
ALTER TABLE phone_challenges DROP CONSTRAINT phone_challenges_purpose_check;
ALTER TABLE phone_challenges DROP CONSTRAINT phone_challenges_user_check;
ALTER TABLE phone_challenges
  ADD CONSTRAINT phone_challenges_purpose_check CHECK (purpose IN ('sign_in', 'verify', 'deletion_request')),
  ADD CONSTRAINT phone_challenges_user_check CHECK (
    (purpose IN ('verify', 'deletion_request')) = (user_id IS NOT NULL)),
  ADD CONSTRAINT phone_challenges_session_check CHECK (
    (purpose = 'deletion_request') = (session_id IS NOT NULL)
    AND (purpose = 'deletion_request') = (identity_id IS NOT NULL));
-- At most one open code of a session: a newer one always ends the one before it.
CREATE UNIQUE INDEX phone_challenges_deletion_open_key ON phone_challenges (session_id)
  WHERE purpose = 'deletion_request' AND consumed_at IS NULL AND superseded_at IS NULL;

-- ---------------------------------------------------------------------------------------------------
-- 2. The proof, on the session it belongs to: when the customer authenticated, and with which linked method. Both
--    or none. Only the deletion request reads it; authenticated_at, which other sensitive changes ask for, is
--    never touched. Recording the request clears it.
--    deletion_proof_latest is the newest authentication this session ever accepted for this purpose. It stays
--    when the proof is used, so neither the same authentication nor an older one can bring a proof back.
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE sessions
  ADD COLUMN deletion_proved_at         timestamptz,
  ADD COLUMN deletion_proof_identity_id uuid REFERENCES linked_identities (id),
  ADD COLUMN deletion_proof_latest      timestamptz,
  ADD CONSTRAINT sessions_deletion_proof_check CHECK (
    (deletion_proved_at IS NULL) = (deletion_proof_identity_id IS NULL)
    AND (deletion_proved_at IS NULL
         OR (deletion_proof_latest IS NOT NULL AND deletion_proved_at <= deletion_proof_latest)));
CREATE INDEX sessions_deletion_proof_identity_idx ON sessions (deletion_proof_identity_id)
  WHERE deletion_proof_identity_id IS NOT NULL;
