import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_PHONES } from '../src/index.js';
import { dropSchema, MIGRATIONS_DIR, SEEDS_DIR, testPool } from '../../../tests/support/integration.js';

/**
 * 0019_deletion_identity_proof (owner decision 75, Stage C4.2): the upgrade of a populated 0018 database, rerun,
 * rollback, the invalid combinations the database refuses, what the 0018 release still writes, and what ends with
 * a session or a method. Synthetic data only.
 */
const pool = testPool();
const q = (text: string, values?: unknown[]) => pool.query(text, values);
const VERSION = '0019_deletion_identity_proof';
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const PHONE = SYNTHETIC_PHONES.phoneCustomer;

afterAll(() => pool.end());

async function at0018() {
  const dir = await mkdtemp(join(tmpdir(), 'tornaki-0018-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < '0019') await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await dropSchema(pool);
  await migrate(pool, dir);
  await seed(pool, SEEDS_DIR, 'test');
  return dir;
}
/** The statement shape of the 0018 release: it knows nothing of the proof. */
async function session(userId: string, digest: string, identityId: string | null = null): Promise<string> {
  const { rows } = await q(
    `INSERT INTO sessions (user_id, identity_id, client_kind, access_token_digest, access_expires_at,
       refresh_token_digest, created_at, authenticated_at, idle_expires_at, expires_at)
     VALUES ($1, $3, 'mobile', repeat($2, 64), now() + interval '15 minutes', repeat(upper($2), 64), now(), now(),
       now() + interval '7 days', now() + interval '30 days') RETURNING id`,
    [userId, digest, identityId],
  );
  return rows[0].id as string;
}
const oldCode = (purpose: string, userId: string | null) =>
  q(
    `INSERT INTO phone_challenges (purpose, e164, user_id, code_digest, max_attempts, created_at, expires_at)
     VALUES ($1, $2, $3, repeat('0', 64), 5, now(), now() + interval '10 minutes') RETURNING id`,
    [purpose, PHONE.e164, userId],
  );
const code = (over: Record<string, unknown>) => {
  const row = {
    purpose: 'deletion_request',
    e164: PHONE.e164,
    code_digest: '0'.repeat(64),
    max_attempts: 5,
    created_at: new Date(),
    expires_at: new Date(Date.now() + 600_000),
    ...over,
  };
  const names = Object.keys(row);
  return q(
    `INSERT INTO phone_challenges (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})
     RETURNING id`,
    Object.values(row),
  );
};
const identityOf = async (userId: string) =>
  (
    await q(
      'SELECT id FROM linked_identities WHERE user_id = $1 AND unlinked_at IS NULL ORDER BY id LIMIT 1',
      [userId],
    )
  ).rows[0].id as string;
/** Every row of every table as the columns of 0018 show it. */
async function contents() {
  const kept: Record<string, unknown> = {};
  const { rows } = await q(
    `SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`,
  );
  for (const { name } of rows as { name: string }[])
    kept[name] = (
      await q(
        `SELECT coalesce(json_agg(x.row ORDER BY x.row::text), '[]') AS rows FROM (
           SELECT to_jsonb(t) ${
             name === 'sessions'
               ? `- '{deletion_proved_at,deletion_proof_identity_id,deletion_proof_latest}'::text[]`
               : name === 'phone_challenges'
                 ? `- '{session_id,identity_id}'::text[]`
                 : ''
           } AS row FROM "${name}" t) x`,
      )
    ).rows[0].rows;
  return kept;
}

describe('0019 install, upgrade, rerun and rollback', () => {
  it('upgrades a populated 0018 database: every row as before, the new columns empty, rerun does nothing', async () => {
    const dir = await at0018();
    await session(C1, 'a', await identityOf(C1));
    await oldCode('sign_in', null);
    await oldCode('verify', C1);
    const before = await contents();
    expect((before.sessions as unknown[]).length).toBe(1);
    expect((before.phone_challenges as unknown[]).length).toBe(2);
    // Its own step alone; the migrations after it have their own tests.
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
    expect((await migrate(pool, dir)).applied).toEqual([]);
    expect(await contents()).toEqual(before);
    const filled = await q(
      `SELECT (SELECT count(*)::int FROM sessions WHERE num_nonnulls(deletion_proved_at, deletion_proof_identity_id,
                 deletion_proof_latest) > 0) AS proofs,
              (SELECT count(*)::int FROM phone_challenges WHERE num_nonnulls(session_id, identity_id) > 0) AS codes`,
    );
    expect(filled.rows[0]).toEqual({ proofs: 0, codes: 0 });
  });

  it('a failed run leaves nothing of 0019 behind and can be rerun', async () => {
    const dir = await at0018();
    await q('CREATE TABLE conflict_0019 (id integer)');
    await q('CREATE INDEX sessions_deletion_proof_identity_idx ON conflict_0019 (id)'); // its last statement fails
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    await expect(migrate(pool, dir)).rejects.toThrow(/Migration 0019_deletion_identity_proof failed/);
    const left = await q(
      `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public'
          AND (column_name LIKE 'deletion_pro%' OR (table_name = 'phone_challenges' AND column_name = 'session_id'))`,
    );
    expect(left.rows[0].n).toBe(0);
    // The checks of 0002 are back as they were.
    await expect(oldCode('deletion_request', C1)).rejects.toMatchObject({
      constraint: 'phone_challenges_purpose_check',
    });
    await q('DROP TABLE conflict_0019');
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
  });
});

describe('0019 rules', () => {
  let sessionId: string;
  let identityId: string;
  beforeEach(async () => {
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    identityId = await identityOf(PHONE.userId);
    sessionId = await session(PHONE.userId, 'a', identityId);
  });
  const refused = (work: Promise<unknown>, constraint: string) =>
    expect(work).rejects.toMatchObject({ constraint });

  it('the earlier purposes work as the 0018 release writes them, and take nothing of the new one', async () => {
    await oldCode('sign_in', null);
    await oldCode('verify', PHONE.userId);
    await refused(oldCode('sign_in', PHONE.userId), 'phone_challenges_user_check');
    await refused(oldCode('verify', null), 'phone_challenges_user_check');
    await refused(oldCode('unlink', PHONE.userId), 'phone_challenges_purpose_check');
    await refused(
      code({ purpose: 'verify', user_id: PHONE.userId, session_id: sessionId, identity_id: identityId }),
      'phone_challenges_session_check',
    );
  });

  it('a deletion code needs its account, session and method, and a session has one open code', async () => {
    const whole = { user_id: PHONE.userId, session_id: sessionId, identity_id: identityId };
    await refused(code({ ...whole, user_id: null }), 'phone_challenges_user_check');
    await refused(code({ ...whole, session_id: null }), 'phone_challenges_session_check');
    await refused(code({ ...whole, identity_id: null }), 'phone_challenges_session_check');
    const first = (await code(whole)).rows[0].id;
    await refused(code(whole), 'phone_challenges_deletion_open_key');
    await q('UPDATE phone_challenges SET superseded_at = now() WHERE id = $1', [first]);
    await code(whole);
    // Another session of the same account has its own.
    await code({ ...whole, session_id: await session(PHONE.userId, 'b', identityId) });
  });

  it('a proof is whole or absent, never newer than the newest authentication, and names a real method', async () => {
    const set = (at: string, identity: string | null, latest: string) =>
      q(
        `UPDATE sessions SET deletion_proved_at = ${at}, deletion_proof_identity_id = $2, deletion_proof_latest = ${latest}
          WHERE id = $1`,
        [sessionId, identity],
      );
    await refused(set('now()', null, 'now()'), 'sessions_deletion_proof_check');
    await refused(set('NULL', identityId, 'now()'), 'sessions_deletion_proof_check');
    await refused(set('now()', identityId, 'NULL'), 'sessions_deletion_proof_check');
    await refused(set('now()', identityId, `now() - interval '1 second'`), 'sessions_deletion_proof_check');
    await refused(set('now()', C1, 'now()'), 'sessions_deletion_proof_identity_id_fkey');
    await set('now()', identityId, 'now()');
    // Used up: the newest authentication stays.
    await set('NULL', null, 'now()');
  });

  it('codes go with their session, and a method that a standing proof names is not deleted under it', async () => {
    await code({ user_id: PHONE.userId, session_id: sessionId, identity_id: identityId });
    await q(
      `UPDATE sessions SET deletion_proved_at = now(), deletion_proof_identity_id = $2, deletion_proof_latest = now()
        WHERE id = $1`,
      [sessionId, identityId],
    );
    // The application only marks a method as removed; the proof then no longer counts (deletion-proof tests).
    await refused(
      q('DELETE FROM linked_identities WHERE id = $1', [identityId]),
      'sessions_deletion_proof_identity_id_fkey',
    );
    await q('DELETE FROM sessions WHERE id = $1', [sessionId]);
    expect((await q('SELECT 1 FROM phone_challenges')).rowCount).toBe(0);
    await q('DELETE FROM linked_identities WHERE id = $1', [identityId]);
  });
});
