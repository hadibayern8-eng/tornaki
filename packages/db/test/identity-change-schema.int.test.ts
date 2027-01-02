import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_IDENTITY_ISSUER, migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_PHONES } from '../src/index.js';
import { dropSchema, MIGRATIONS_DIR, SEEDS_DIR, testPool } from '../../../tests/support/integration.js';

/**
 * 0020_identity_change_proof (owner decision 77, Stage C4.3.1): the upgrade of a populated 0019 database with
 * accounts that have two methods of one provider, rerun, rollback, what the 0019 release still writes, and the
 * combinations the database refuses. Synthetic data only.
 */
const pool = testPool();
const q = (text: string, values?: unknown[]) => pool.query(text, values);
const VERSION = '0020_identity_change_proof';
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const PHONE = SYNTHETIC_PHONES.phoneCustomer;

afterAll(() => pool.end());

async function at0019() {
  const dir = await mkdtemp(join(tmpdir(), 'tornaki-0019-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < '0020') await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await dropSchema(pool);
  await migrate(pool, dir);
  await seed(pool, SEEDS_DIR, 'test');
  return dir;
}
const insert = async (table: string, row: Record<string, unknown>) => {
  const names = Object.keys(row);
  const { rows } = await q(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    Object.values(row),
  );
  return rows[0] as Record<string, string>;
};
const session = async (userId: string, digest: string, identityId: string | null = null) =>
  (
    await insert('sessions', {
      user_id: userId,
      identity_id: identityId,
      client_kind: 'mobile',
      access_token_digest: digest.repeat(64),
      access_expires_at: new Date(Date.now() + 900_000),
      refresh_token_digest: digest.toUpperCase().repeat(64),
      created_at: new Date(),
      authenticated_at: new Date(),
      idle_expires_at: new Date(Date.now() + 86_400_000),
      expires_at: new Date(Date.now() + 172_800_000),
    })
  ).id as string;
const code = (over: Record<string, unknown>) =>
  insert('phone_challenges', {
    e164: PHONE.e164,
    code_digest: '0'.repeat(64),
    max_attempts: 5,
    created_at: new Date(),
    expires_at: new Date(Date.now() + 600_000),
    ...over,
  });
const method = (userId: string, subject: string) =>
  insert('linked_identities', { user_id: userId, method: 'google', issuer: FAKE_IDENTITY_ISSUER, subject });
const methodOf = async (userId: string) =>
  (await q('SELECT id FROM linked_identities WHERE user_id = $1 ORDER BY id LIMIT 1', [userId])).rows[0]
    .id as string;
/** Every row of every table of 0019, as its columns show it. */
async function contents() {
  const kept: Record<string, unknown> = {};
  const { rows } = await q(
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE' AND table_name NOT IN ('schema_migrations', 'identity_change_proofs')`,
  );
  for (const { name } of rows as { name: string }[])
    kept[name] = (
      await q(
        `SELECT coalesce(json_agg(x.row ORDER BY x.row::text), '[]') AS rows FROM (
           SELECT to_jsonb(t) - '{change_operation,change_method,change_identity_id}'::text[] AS row
             FROM "${name}" t) x`,
      )
    ).rows[0].rows;
  return kept;
}

describe('0020 install, upgrade, rerun and rollback', () => {
  it('upgrades a populated 0019 database: every row as before, two methods of a provider too; rerun does nothing', async () => {
    const dir = await at0019();
    const google = await methodOf(C1);
    await method(C1, 'synthetic-second-google');
    const own = await methodOf(PHONE.userId);
    const phone = await session(PHONE.userId, 'b', own);
    const proved = await session(C1, 'a', google);
    await q(
      `UPDATE sessions SET deletion_proved_at = now(), deletion_proof_identity_id = $2, deletion_proof_latest = now()
        WHERE id = $1`,
      [proved, google],
    );
    await code({ purpose: 'sign_in' });
    await code({ purpose: 'verify', user_id: C1 });
    await code({ purpose: 'deletion_request', user_id: PHONE.userId, session_id: phone, identity_id: own });
    const before = await contents();
    expect(
      (before.sessions as { deletion_proved_at: unknown }[]).map((row) => !!row.deletion_proved_at),
    ).toContain(true);
    expect((before.phone_challenges as unknown[]).length).toBe(3);
    // Its own step alone; the migrations after it have their own tests.
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
    expect((await migrate(pool, dir)).applied).toEqual([]);
    expect(await contents()).toEqual(before);
    const left = await q(
      `SELECT (SELECT count(*)::int FROM identity_change_proofs) AS proofs,
              (SELECT count(*)::int FROM phone_challenges WHERE change_operation IS NOT NULL) AS codes,
              (SELECT count(*)::int FROM linked_identities WHERE user_id = $1 AND method = 'google') AS google`,
      [C1],
    );
    expect(left.rows[0]).toEqual({ proofs: 0, codes: 0, google: 2 });
  });

  it('a clean install ends at the same schema as the upgrade', async () => {
    const shape = async () =>
      (
        await q(
          `SELECT 'column' AS kind, table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable AS what
             FROM information_schema.columns WHERE table_schema = 'public'
           UNION ALL SELECT 'index', indexdef FROM pg_indexes WHERE schemaname = 'public'
           UNION ALL SELECT 'check', conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint
             WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
        )
      ).rows;
    await at0019();
    await migrate(pool, MIGRATIONS_DIR);
    const upgraded = await shape();
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    expect(await shape()).toEqual(upgraded);
  });

  it('a failed run leaves nothing of 0020 behind and can be rerun', async () => {
    const dir = await at0019();
    await q('CREATE TABLE conflict_0020 (id integer)');
    await q('CREATE INDEX linked_identities_removed_upstream_idx ON conflict_0020 (id)'); // its last statement fails
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    await expect(migrate(pool, dir)).rejects.toThrow(/Migration 0020_identity_change_proof failed/);
    const left = await q(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_schema = 'public' AND (table_name = 'identity_change_proofs'
           OR (table_name = 'phone_challenges' AND column_name LIKE 'change\\_%'))`,
    );
    expect(left.rows[0].n).toBe(0);
    // The checks of 0019 are back as they were.
    await expect(code({ purpose: 'identity_change', user_id: C1 })).rejects.toMatchObject({
      constraint: 'phone_challenges_purpose_check',
    });
    await q('DROP TABLE conflict_0020');
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
  });
});

describe('0020 rules', () => {
  let sessionId: string;
  let own: string;
  beforeEach(async () => {
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    own = await methodOf(PHONE.userId);
    sessionId = await session(PHONE.userId, 'a', own);
  });
  const refused = (work: Promise<unknown>, constraint: string) =>
    expect(work).rejects.toMatchObject({ constraint });

  it('a code for a change names one whole change; the others name none', async () => {
    const whole = {
      purpose: 'identity_change',
      user_id: PHONE.userId,
      session_id: sessionId,
      identity_id: own,
      change_operation: 'add',
      change_method: 'google',
    };
    for (const wrong of [
      { change_operation: null },
      { change_method: null },
      { change_method: 'phone' },
      { change_identity_id: own },
      { change_operation: 'remove' },
      { change_operation: 'remove', change_method: null },
      { change_operation: null, change_method: null },
    ])
      await refused(code({ ...whole, ...wrong }), 'phone_challenges_change_check');
    await refused(code({ ...whole, purpose: 'deletion_request' }), 'phone_challenges_change_check');
    await refused(code({ ...whole, session_id: null }), 'phone_challenges_session_check');
    await refused(code({ ...whole, user_id: null }), 'phone_challenges_user_check');
    await code(whole);
    await refused(code(whole), 'phone_challenges_change_open_key');
    // A deletion code of the same session has its own place.
    await code({
      purpose: 'deletion_request',
      user_id: PHONE.userId,
      session_id: sessionId,
      identity_id: own,
    });
  });

  it('a proof is whole or used up, names one change, and goes with its session', async () => {
    const proof = (over: Record<string, unknown>) =>
      insert('identity_change_proofs', {
        session_id: sessionId,
        change_operation: 'remove',
        change_identity_id: own,
        proved_at: new Date(1_000),
        proof_identity_id: own,
        latest: new Date(1_000),
        ...over,
      });
    for (const wrong of [
      { proof_identity_id: null },
      { change_operation: null },
      { change_method: 'google' },
      { change_identity_id: null },
      { latest: new Date(999) },
      { proved_at: null },
    ])
      await refused(proof(wrong), 'identity_change_proofs_state_check');
    await proof({});
    await refused(proof({}), 'identity_change_proofs_pkey');
    await q(
      `UPDATE identity_change_proofs SET change_operation = NULL, change_identity_id = NULL, proved_at = NULL,
         proof_identity_id = NULL`,
    );
    await q('DELETE FROM sessions WHERE id = $1', [sessionId]);
    expect((await q('SELECT 1 FROM identity_change_proofs')).rowCount).toBe(0);
  });
});
