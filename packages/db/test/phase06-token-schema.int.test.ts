import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS } from '../src/index.js';
import { dropSchema, MIGRATIONS_DIR, SEEDS_DIR, testPool } from '../../../tests/support/integration.js';

/**
 * 0018_phase06_token_ownership (owner decision 62A, D11, P06-13): a clean install, the upgrade of a populated
 * 0017 database, rerun, rollback, what the trigger records (also for the 0017 release's own updates), its end
 * with the session, and the ownership lookup's indexes. Synthetic tokens only.
 */
const pool = testPool();
const q = (text: string, values?: unknown[]) => pool.query(text, values);
const VERSION = '0018_phase06_token_ownership';
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const C2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const digestOf = (sql: string) => `encode(sha256(convert_to(${sql}, 'UTF8')), 'hex')`;

afterAll(async () => {
  await pool.end();
});

async function at0017() {
  const dir = await mkdtemp(join(tmpdir(), 'tornaki-0017-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < '0018') await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await dropSchema(pool);
  await migrate(pool, dir);
  await seed(pool, SEEDS_DIR, 'test');
  return dir;
}
async function session(userId: string, digest: string): Promise<string> {
  const { rows } = await q(
    `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
       created_at, authenticated_at, idle_expires_at, expires_at)
     VALUES ($1, 'mobile', repeat($2, 64), now() + interval '15 minutes', repeat(upper($2), 64), now(), now(),
       now() + interval '7 days', now() + interval '30 days') RETURNING id`,
    [userId, digest],
  );
  return rows[0].id as string;
}
async function bind(customer: string, sessionId: string, installation: string, token: string | null) {
  const { rows } = await q(
    `INSERT INTO device_bindings (customer_id, installation_id, session_id, platform, registration_seq, push_token,
       push_token_digest, token_generation, token_state, os_permission, app_version, attached_at, last_seen_at, updated_at)
     VALUES ($1, $2, $3, 'android', 1, $4::text, ${digestOf('$4::text')}, CASE WHEN $4::text IS NULL THEN 0 ELSE 1 END,
       CASE WHEN $4::text IS NULL THEN 'none' ELSE 'active' END, 'granted', '1.0.0', now(), now(), now()) RETURNING id`,
    [customer, installation, sessionId, token],
  );
  return rows[0].id as string;
}
/** The statement shape of the 0017 release: it knows nothing of the history. */
const setToken = (id: string, token: string | null) =>
  q(
    `UPDATE device_bindings SET push_token = $2::text, push_token_digest = ${digestOf('$2::text')},
       token_generation = token_generation + 1, registration_seq = registration_seq + 1,
       token_state = CASE WHEN $2::text IS NULL THEN 'none' ELSE 'active' END WHERE id = $1`,
    [id, token],
  );
const history = async () =>
  (await q('SELECT token_digest, session_id, expires_at FROM device_token_history ORDER BY token_digest'))
    .rows;
const contents = async () => {
  const kept: Record<string, unknown> = {};
  const { rows } = await q(
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE' AND table_name NOT IN ('schema_migrations', 'device_token_history')`,
  );
  for (const { name } of rows as { name: string }[])
    kept[name] = (
      await q(`SELECT coalesce(json_agg(t ORDER BY t::text), '[]') AS rows FROM "${name}" t`)
    ).rows[0].rows;
  return kept;
};

describe('0018 install, upgrade, rerun and rollback', () => {
  it('upgrades a populated 0017 database: every row unchanged, no history invented, rerun does nothing', async () => {
    const dir = await at0017();
    const [a, b] = [await session(C1, 'a'), await session(C2, 'b')];
    const first = await bind(C1, a, 'installation-0018-one', 'synthetic-0018-token-1');
    await setToken(first, 'synthetic-0018-token-2'); // replaced before the migration: no trace is left
    const second = await bind(C2, b, 'installation-0018-two', 'synthetic-0018-token-3');
    await q(`UPDATE device_bindings SET detached_at = now(), detach_reason = 'sign_out' WHERE id = $1`, [
      second,
    ]);
    const before = await contents();
    // This migration alone: a later one may add columns.
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
    expect((await migrate(pool, dir)).applied).toEqual([]);
    expect(await contents()).toEqual(before);
    expect(await history()).toEqual([]);
  });

  it('a failed run leaves nothing of 0018 behind and can be rerun', async () => {
    const dir = await at0017();
    await q('CREATE TABLE conflict_0018 (id integer)');
    await q('CREATE INDEX device_bindings_token_idx ON conflict_0018 (id)'); // its last statement fails
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    await expect(migrate(pool, dir)).rejects.toThrow(/Migration 0018_phase06_token_ownership failed/);
    const left = await q(
      `SELECT to_regclass('public.device_token_history') AS t, to_regproc('device_token_history_record') AS f,
         (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'device_bindings_token_history') AS g`,
    );
    expect(left.rows[0]).toEqual({ t: null, f: null, g: 0 });
    await q('DROP TABLE conflict_0018');
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
  });
});

describe('0018 history of replaced tokens', () => {
  it('records each replaced or cleared token once per session, by digest; nothing for an unchanged one', async () => {
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    const a = await session(C1, 'a');
    const id = await bind(C1, a, 'installation-0018-one', 'synthetic-0018-token-1');
    await q(`UPDATE device_bindings SET os_permission = 'unknown' WHERE id = $1`, [id]);
    expect(await history()).toEqual([]);
    for (const token of ['synthetic-0018-token-2', 'synthetic-0018-token-1', null, 'synthetic-0018-token-3'])
      await setToken(id, token);
    const { rows } = await q(
      `SELECT ${digestOf(`'synthetic-0018-token-1'`)} AS one, ${digestOf(`'synthetic-0018-token-2'`)} AS two,
         (SELECT expires_at FROM sessions WHERE id = $1) AS ends`,
      [a],
    );
    const { one, two, ends } = rows[0];
    expect(await history()).toEqual(
      [one, two].sort().map((token_digest) => ({ token_digest, session_id: a, expires_at: ends })),
    );
    // It goes with its session.
    await q(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1`, [a]);
    await q('DELETE FROM sessions WHERE id = $1', [a]);
    expect(await history()).toEqual([]);
  });

  it('the ownership lookup uses the token and installation indexes on many devices', async () => {
    await q(
      `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
         created_at, authenticated_at, idle_expires_at, expires_at)
       SELECT $1, 'mobile', ${digestOf(`'plan-a' || n`)}, now(), ${digestOf(`'plan-r' || n`)}, now(), now(),
         now() + interval '7 days', now() + interval '30 days' FROM generate_series(1, 20000) n`,
      [C1],
    );
    await q(
      `INSERT INTO device_bindings (customer_id, installation_id, session_id, platform, registration_seq, push_token,
         push_token_digest, token_generation, token_state, os_permission, app_version, attached_at, last_seen_at, updated_at)
       SELECT $1, 'installation-plan-' || n, id, 'android', 1, 'synthetic-plan-' || n, ${digestOf(`'synthetic-plan-' || n`)}, 1,
         'active', 'granted', '1.0.0', now(), now(), now()
         FROM (SELECT id, row_number() OVER () AS n FROM sessions WHERE user_id = $1) s`,
      [C1],
    );
    await q(
      `INSERT INTO device_token_history (token_digest, session_id, expires_at)
       SELECT ${digestOf(`'synthetic-old-' || id::text`)}, id, expires_at FROM sessions WHERE user_id = $1`,
      [C1],
    );
    await q('ANALYZE sessions, device_bindings, device_token_history');
    const { rows } = await q(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT s.id, s.user_id, s.created_at, held.installation_seq
         FROM (SELECT session_id, registration_seq AS installation_seq FROM device_bindings WHERE installation_id = 'installation-plan-7'
               UNION ALL SELECT session_id, NULL FROM device_bindings WHERE push_token_digest = ${digestOf(`'synthetic-plan-9'`)}
               UNION ALL SELECT session_id, NULL FROM device_token_history WHERE token_digest = ${digestOf(`'synthetic-old-x'`)}) held
         JOIN sessions s ON s.id = held.session_id`,
    );
    const plan = rows.map((row) => row['QUERY PLAN'] as string).join('\n');
    console.log(plan);
    expect(plan).not.toMatch(/Seq Scan/);
    expect(plan).toContain('device_bindings_token_idx');
    expect(plan).toContain('device_token_history_pkey');
  });
});
