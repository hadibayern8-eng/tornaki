-- 0018_phase06_token_ownership: phase 06 checkpoint 3 corrective pass (owner decision 62A, D2 and D11, P06-13;
-- docs/decisions/0022, section 26). Forward-only and additive: one table, one trigger and one index. No
-- 0001-0017 table, column, row or index is changed, so the 0017 release runs on this schema unchanged, and
-- its token changes are recorded too, because the trigger records them.
-- Nothing is backfilled: a token replaced before this migration left no trace, so none is claimed for it.

-- ---------------------------------------------------------------------------------------------------
-- 1. device_token_history: which session held a push token that its binding no longer stores. A detached
--    binding keeps its last token's digest until housekeeping deletes it, but a token replaced or cleared on
--    an attached binding is overwritten, and with it the evidence that a newer session held it. Only the
--    SHA-256, never the token, installation or customer. Needed only while a session that began earlier may
--    still register, and those have all ended by the session's own absolute end: expires_at, after which
--    housekeeping deletes the row (or earlier, with its session).
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE device_token_history (
  token_digest text NOT NULL CHECK (length(token_digest) = 64),
  session_id   uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  expires_at   timestamptz NOT NULL,
  CONSTRAINT device_token_history_pkey PRIMARY KEY (token_digest, session_id)
);
CREATE INDEX device_token_history_session_idx ON device_token_history (session_id);
CREATE INDEX device_token_history_expires_idx ON device_token_history (expires_at);

CREATE FUNCTION device_token_history_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO device_token_history (token_digest, session_id, expires_at)
  SELECT OLD.push_token_digest, s.id, s.expires_at FROM sessions s WHERE s.id = OLD.session_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER device_bindings_token_history AFTER UPDATE ON device_bindings
  FOR EACH ROW
  WHEN (OLD.push_token_digest IS NOT NULL AND NEW.push_token_digest IS DISTINCT FROM OLD.push_token_digest)
  EXECUTE FUNCTION device_token_history_record();

-- ---------------------------------------------------------------------------------------------------
-- 2. Every binding of a token, attached or detached (device_bindings_token_attached_idx has only the
--    attached ones).
-- ---------------------------------------------------------------------------------------------------
CREATE INDEX device_bindings_token_idx ON device_bindings (push_token_digest)
  WHERE push_token_digest IS NOT NULL;
