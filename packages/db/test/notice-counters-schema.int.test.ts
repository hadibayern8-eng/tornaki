import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate, REQUIRED_SCHEMA_VERSION, seed, SYNTHETIC_PERSONAS } from '../src/index.js';
import { dropSchema, MIGRATIONS_DIR, SEEDS_DIR, testPool } from '../../../tests/support/integration.js';

/**
 * 0021_notice_counters (owner decision 87, Stage C8): the upgrade of a populated 0020 database, also while notices are
 * being written, rerun and rollback; and what the database keeps of the two numbers whoever writes at once. Every
 * race is staged with open transactions, never by timing. Synthetic data only.
 */
const pool = testPool(30);
const q = (text: string, values?: unknown[]) => pool.query(text, values);
const VERSION = '0021_notice_counters';
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const C2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;

afterAll(() => pool.end());

async function at0020() {
  const dir = await mkdtemp(join(tmpdir(), 'tornaki-0020-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < '0021') await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await dropSchema(pool);
  await migrate(pool, dir);
  await seed(pool, SEEDS_DIR, 'test');
  for (const [user, reference] of [
    [C1, 'ABCDEFGH'],
    [C2, 'ABCDEFGJ'],
  ])
    await q(
      `INSERT INTO deletion_requests (user_id, reference, channel, operation_key, status, pending_summary, verified_at,
         confirmed_at, acknowledged_at)
       VALUES ($1, $2, 'app', 'counters-1', 'received', '{}', now(), now(), now())`,
      [user, reference],
    );
  return dir;
}
/** A notice as the worker stores one, of the kind that needs no retailer. */
const NOTICE = `INSERT INTO customer_notices (customer_id, kind, deletion_request_id, outbox_event_id, delivered_at)
  SELECT user_id, 'deletion_received', id, $2, coalesce($3::timestamptz, now()) FROM deletion_requests WHERE user_id = $1
  ON CONFLICT (outbox_event_id) DO NOTHING`;
const notice = (
  customer: string,
  { client = pool, event = crypto.randomUUID(), at = null as string | null } = {} as {
    client?: pg.Pool | pg.PoolClient;
    event?: string;
    at?: string | null;
  },
) => client.query(NOTICE, [customer, event, at]);
const counters = async () =>
  Object.fromEntries(
    (await q('SELECT customer_id, arrived::int, seen::int FROM customer_notice_counters')).rows.map((row) => [
      row.customer_id,
      [row.arrived, row.seen],
    ]),
  );
/** Until so many sessions of this test wait for a lock. */
async function blocked(count: number) {
  for (;;) {
    const { rows } = await q(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows[0].n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function opened() {
  const client = await pool.connect();
  await client.query('BEGIN');
  return {
    client,
    async end(how: 'COMMIT' | 'ROLLBACK') {
      await client.query(how);
      client.release();
    },
  };
}

describe('0021 install, upgrade, rerun and rollback', () => {
  it('counts what was stored before, for each account; leaves those rows alone; rerun does nothing', async () => {
    expect(REQUIRED_SCHEMA_VERSION).toBe(VERSION);
    const dir = await at0020();
    // Seven of one instant, and two of another customer. Everyone else has had none.
    for (let i = 0; i < 7; i += 1) await notice(C1, { at: '2026-12-01T10:00:00Z' });
    for (let i = 0; i < 2; i += 1) await notice(C2);
    const stored = 'SELECT json_agg(n ORDER BY n.id) AS rows FROM customer_notices n';
    const before = (await q(stored)).rows;
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
    expect(await counters()).toEqual({ [C1]: [7, 0], [C2]: [2, 0] });
    expect((await migrate(pool, dir)).applied).toEqual([]);
    expect(await counters()).toEqual({ [C1]: [7, 0], [C2]: [2, 0] });
    expect((await q(stored)).rows).toEqual(before);
  });

  it('while notices are written: one under way is waited for, one that comes meanwhile waits; both count once', async () => {
    await at0020();
    await notice(C1);
    const early = await opened();
    await notice(C1, early);
    const upgrade = migrate(pool, MIGRATIONS_DIR);
    await blocked(1);
    const late = notice(C1);
    const other = notice(C2);
    await blocked(3);
    await early.end('COMMIT');
    expect((await upgrade).applied).toEqual([VERSION]);
    await Promise.all([late, other]);
    expect(await counters()).toEqual({ [C1]: [3, 0], [C2]: [1, 0] });
  });

  it('a failed run leaves nothing behind, deliveries go on, and it can be run again', async () => {
    const dir = await at0020();
    await notice(C1);
    await q('CREATE FUNCTION customer_notices_count() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$');
    await copyFile(join(MIGRATIONS_DIR, `${VERSION}.sql`), join(dir, `${VERSION}.sql`));
    await expect(migrate(pool, dir)).rejects.toThrow(/Migration 0021_notice_counters failed/);
    expect((await q(`SELECT to_regclass('customer_notice_counters') AS left`)).rows[0].left).toBeNull();
    await notice(C1);
    await q('DROP FUNCTION customer_notices_count()');
    expect((await migrate(pool, dir)).applied).toEqual([VERSION]);
    expect(await counters()).toEqual({ [C1]: [2, 0] });
  });
});

describe('the two numbers', () => {
  beforeEach(async () => {
    await at0020();
    await migrate(pool, MIGRATIONS_DIR);
  });

  it('a stored notice counts once; one rolled back, and one delivered twice, do not', async () => {
    expect(await counters()).toEqual({});
    const event = crypto.randomUUID();
    await notice(C1, { event });
    const again = await notice(C1, { event });
    expect(again.rowCount).toBe(0);
    const lost = await opened();
    await notice(C1, lost);
    await lost.end('ROLLBACK');
    expect(await counters()).toEqual({ [C1]: [1, 0] });
  });

  it('a first notice that is rolled back leaves no row', async () => {
    const lost = await opened();
    await notice(C2, lost);
    await lost.end('ROLLBACK');
    expect(await counters()).toEqual({});
  });

  it('40 at once for two accounts: none lost, none counted for the other', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, i) => notice(i % 4 === 0 ? C2 : C1)));
    expect(await counters()).toEqual({ [C1]: [30, 0], [C2]: [10, 0] });
  });

  it('a number is never visible before its notice: the second of two waits for the first', async () => {
    const first = await opened();
    await notice(C1, { ...first, at: '2026-12-01T10:00:05Z' });
    // With an earlier time, and committed later.
    const second = notice(C1, { at: '2026-12-01T10:00:01Z' });
    await blocked(1);
    expect(await counters()).toEqual({});
    await first.end('COMMIT');
    await second;
    expect(await counters()).toEqual({ [C1]: [2, 0] });
  });

  it('the same event from two workers: the second waits, stores nothing and counts nothing', async () => {
    const event = crypto.randomUUID();
    const first = await opened();
    await notice(C1, { ...first, event });
    const second = notice(C1, { event });
    await blocked(1);
    await first.end('COMMIT');
    expect((await second).rowCount).toBe(0);
    expect(await counters()).toEqual({ [C1]: [1, 0] });
  });

  it('the database refuses numbers that go back, pass each other, fall below zero or change their owner', async () => {
    for (let i = 0; i < 3; i += 1) await notice(C1);
    await notice(C2);
    await q('UPDATE customer_notice_counters SET seen = 2 WHERE customer_id = $1', [C1]);
    for (const [set, constraint] of [
      ['seen = 1', undefined],
      ['arrived = 2', undefined],
      ['seen = -1', undefined],
      ['seen = 4', 'customer_notice_counters_order_check'],
      [`customer_id = '${crypto.randomUUID()}'`, undefined],
    ] as const)
      await expect(
        q(`UPDATE customer_notice_counters SET ${set} WHERE customer_id = $1`, [C1]),
        set,
      ).rejects.toMatchObject({ code: '23514', constraint });
    await expect(
      q('INSERT INTO customer_notice_counters (customer_id, arrived, seen) VALUES ($1, -1, -1)', [
        SYNTHETIC_PERSONAS['synthetic-owner-a'].userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'customer_notice_counters_order_check' });
    expect(await counters()).toEqual({ [C1]: [3, 2], [C2]: [1, 0] });
  });
});
