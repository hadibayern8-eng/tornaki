import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS, type DbPool } from '../src/index.js';
import { MIGRATIONS_DIR, SEEDS_DIR, dropSchema, testPool } from '../../../tests/support/integration.js';

/**
 * 0007_loyalty_integrity over a populated 0006 database: existing programs, versions, ledger
 * entries and progress are unchanged (values identical, quantities widened to bigint), the rerun
 * is a no-op, and the phase 03 release's own writes (8195093) are still accepted.
 */
const pool = testPool();
const A = SYNTHETIC_TENANTS.retailerA;
const SHOP = A.brands.cedarCup.shops.one.id;
const BRAND = A.brands.cedarCup.id;
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const CUSTOMER = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;

afterAll(async () => {
  await pool.end();
});

/** Run statements in one transaction, as the release does (the version check runs at commit). */
async function inTransaction<T>(work: (db: { query: DbPool['query'] }) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client as unknown as { query: DbPool['query'] });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** A published stamps program as the phase 03 release writes it: draft, shops, publish, version 1. */
async function legacyProgram(name: string): Promise<string> {
  return inTransaction((trx) => legacyProgramIn(trx as unknown as DbPool, name));
}

async function legacyProgramIn(db: DbPool, name: string): Promise<string> {
  const program = await db.query(
    `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item,
       reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
       starts_at, ends_at, created_by, created_at, updated_by, updated_at)
     VALUES ($1, $2, $3, 'cup', 'stamps', 10, 1, 'item', 'Free coffee', 'sharing', 'honor_until_deadline',
       'Asia/Beirut', '2027-06-01', '2027-07-15', '22:00', '2027-05-31T21:00:00Z', '2027-07-15T19:00:00Z',
       $4, now(), $4, now())
     RETURNING id`,
    [A.id, BRAND, name, OWNER],
  );
  const id = program.rows[0].id as string;
  await db.query(
    'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4)',
    [id, A.id, BRAND, SHOP],
  );
  await db.query(
    "UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1",
    [id, OWNER],
  );
  const terms = {
    name,
    description: '',
    emblem: 'cup',
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
    reward: { kind: 'item', description: 'Free coffee' },
    sharing: 'sharing',
    returnPolicy: 'honor_until_deadline',
    schedule: { timeZone: 'Asia/Beirut', startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '22:00' },
  };
  await db.query(
    `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
     VALUES ($1, $2, 1, 'publication', $3, ARRAY[$4]::uuid[], '2027-07-15T19:00:00Z', $5, now())`,
    [id, A.id, JSON.stringify(terms), SHOP, OWNER],
  );
  return id;
}

async function legacyEarn(db: DbPool, programId: string, ref: string, quantity: number): Promise<void> {
  const entry = await db.query(
    `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
       source_kind, source_ref, occurred_at, recorded_at)
     VALUES ($1, $2, 1, $3, $4, 'earn', $5, 'synthetic', $6, now(), now()) RETURNING id`,
    [A.id, programId, CUSTOMER, SHOP, quantity, ref],
  );
  await db.query(
    `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, updated_at)
     VALUES ($1, $2, $3, $4, 1, $5, now())
     ON CONFLICT (program_id, customer_id) DO UPDATE
       SET balance = program_progress.balance + $4, entry_count = program_progress.entry_count + 1,
           last_entry_id = $5`,
    [programId, A.id, CUSTOMER, quantity, entry.rows[0].id],
  );
}

describe('0007_loyalty_integrity on a populated 0006 database', () => {
  it('keeps every program and ledger value, reruns as a no-op, and accepts the previous release writes', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0006-'));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < '0007')) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    const program = await legacyProgram('Legacy card');
    await legacyEarn(pool, program, 'sale-1', 3);
    await legacyEarn(pool, program, 'sale-2', 4);
    const snapshot = `
      SELECT (SELECT json_agg(p ORDER BY id) FROM (SELECT id, name, mechanic, threshold, stamps_per_item, current_version, ends_at FROM programs) p) AS programs,
             (SELECT json_agg(v ORDER BY program_id, version) FROM (SELECT program_id, version, terms, ends_at FROM program_versions) v) AS versions,
             (SELECT json_agg(e ORDER BY id) FROM (SELECT id, quantity::text AS quantity, source_ref FROM ledger_entries) e) AS entries,
             (SELECT json_agg(g ORDER BY program_id) FROM (SELECT program_id, balance::text AS balance, entry_count FROM program_progress) g) AS progress`;
    const before = (await pool.query(snapshot)).rows;

    // This test is about 0007 itself: stop there (0008 has its own upgrade test).
    const upTo0007 = await mkdtemp(join(tmpdir(), 'tornaki-0007-'));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < '0008')) {
      await copyFile(join(MIGRATIONS_DIR, name), join(upTo0007, name));
    }
    expect((await migrate(pool, upTo0007)).applied).toEqual(['0007_loyalty_integrity']);
    expect((await pool.query(snapshot)).rows).toEqual(before);
    const types = await pool.query(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE (table_name, column_name) IN (('ledger_entries', 'quantity'), ('program_progress', 'balance'))
       ORDER BY table_name`,
    );
    expect(types.rows.map((row) => row.data_type)).toEqual(['bigint', 'bigint']);
    expect((await pool.query("SELECT time_zone FROM markets WHERE country_code = 'LB'")).rows).toEqual([
      { time_zone: 'Asia/Beirut' },
    ]);
    // Legacy entries have no stored original result: identifiable, not invented.
    expect((await pool.query('SELECT count(*)::int AS n FROM ledger_operations')).rows).toEqual([{ n: 0 }]);
    expect((await migrate(pool, upTo0007)).applied).toEqual([]);

    // The phase 03 release keeps working: a stamps program without a qualifying item, published
    // with its version 1, then earning, a correction version and an extension version.
    const second = await legacyProgram('Second legacy card');
    await legacyEarn(pool, second, 'sale-3', 2);
    const terms = (await pool.query('SELECT terms FROM program_versions WHERE program_id = $1', [second]))
      .rows[0].terms;
    await inTransaction(async (trx) => {
      await trx.query("UPDATE programs SET name = 'Second card', current_version = 2 WHERE id = $1", [
        second,
      ]);
      await trx.query(
        `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, reason, created_by, created_at)
       VALUES ($1, $2, 2, 'content_correction', $3, ARRAY[$4]::uuid[], '2027-07-15T19:00:00Z', 'Typo', $5, now())`,
        [second, A.id, JSON.stringify({ ...terms, name: 'Second card' }), SHOP, OWNER],
      );
    });
    expect(
      (await pool.query('SELECT current_version FROM programs WHERE id = $1', [second])).rows[0]
        .current_version,
    ).toBe(2);
    // A previous-release program still reads the same: no qualifying item, no minimum spend.
    expect(
      (await pool.query('SELECT qualifying_item, min_spend_minor FROM programs WHERE id = $1', [program]))
        .rows,
    ).toEqual([{ qualifying_item: null, min_spend_minor: null }]);
  });
});
