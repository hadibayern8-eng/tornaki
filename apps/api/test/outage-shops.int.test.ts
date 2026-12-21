import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { outageShopQuery } from '@tornaki/contracts';
import { A, CUSTOMER_1, SYNTHETIC_PNG, createOutageHarness, key, outcome } from './support/outage-harness.js';

/**
 * P04-11 (owner decision 44; docs/decisions/0020): a customer can reach and name every active shop,
 * not only the first 200. 501 synthetic shops and more, read through the request schema.
 */
const t = createOutageHarness();
const { h, db, pool, c, reset, sessionFor } = t;
const page = (query: Record<string, string> = {}) => c.outage.shops(outageShopQuery.parse(query));

/** Every page of one traversal. */
async function walk(query: Record<string, string> = {}) {
  const seen: { id: string; name: string; brand: string }[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const answer: Awaited<ReturnType<typeof page>> = await page({ ...query, ...(cursor ? { cursor } : {}) });
    seen.push(...answer.shops);
    pages += 1;
    cursor = answer.nextCursor;
  } while (cursor);
  return { seen, pages };
}

beforeAll(async () => {
  await reset();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO brands (retailer_id, name) VALUES ($1, 'Synthetic Walnut'), ($1, 'Synthetic Fig') RETURNING id`,
    [A.id],
  );
  // 501 shops: 480 numbered ones in two brands, and 21 that share one name.
  await pool.query(
    `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status)
     SELECT $1, CASE WHEN i % 2 = 0 THEN $2::uuid ELSE $3::uuid END,
            CASE WHEN i > 480 THEN 'Twin Shop' ELSE 'Branch ' || lpad(i::text, 4, '0') END, 'Asia/Beirut', 'active'
     FROM generate_series(1, 501) AS i`,
    [A.id, rows[0]?.id, rows[1]?.id],
  );
  await pool.query(
    `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status)
     SELECT $1, $2, 'Closed ' || status, 'Asia/Beirut', status
     FROM unnest($3::text[]) AS status`,
    [A.id, rows[0]?.id, await inactiveStatuses()],
  );
});

afterAll(async () => {
  await db.destroy();
});

/** Every lifecycle status the database allows but active. */
async function inactiveStatuses(): Promise<string[]> {
  const { rows } = await pool.query<{ def: string }>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'shops'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%lifecycle_status%'`,
  );
  const names = rows.flatMap((row) =>
    [...row.def.matchAll(/'([a-z_]+)'/g)].map((match) => match[1] as string),
  );
  return [...new Set(names)].filter((name) => name !== 'active');
}

describe('P04-11: the outage claim shop list', () => {
  it('reaches every active shop exactly once at any page size, in name order, and no other', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM shops WHERE lifecycle_status = 'active' ORDER BY name, id`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(501);
    for (const limit of ['50', '7']) {
      const { seen, pages } = await walk({ limit });
      expect(seen.map((shop) => shop.id)).toEqual(rows.map((row) => row.id));
      expect(pages).toBe(Math.ceil(rows.length / Number(limit)));
    }
    const first = await page();
    expect(first.shops).toHaveLength(20);
    expect(Object.keys(first.shops[0] ?? {}).sort()).toEqual(['brand', 'id', 'name']);
    expect((await inactiveStatuses()).length).toBeGreaterThan(0);
    expect((await walk({ q: 'Closed' })).seen).toEqual([]);
  });

  it('pages through shops that share a name, with their brands', async () => {
    const { seen, pages } = await walk({ q: 'twin shop', limit: '5' });
    expect([seen.length, new Set(seen.map((shop) => shop.id)).size, pages]).toEqual([21, 21, 5]);
    expect(new Set(seen.map((shop) => shop.brand))).toEqual(new Set(['Synthetic Walnut', 'Synthetic Fig']));
  });

  it('narrows by shop or brand text, taken literally', async () => {
    expect((await walk({ q: ' branch 0444 ' })).seen.map((shop) => shop.name)).toEqual(['Branch 0444']);
    expect((await walk({ q: 'SYNTHETIC FIG', limit: '50' })).seen).toHaveLength(251);
    for (const q of ['%', '_', "' OR 1=1 --", 'no such shop']) expect((await page({ q })).shops).toEqual([]);
  });

  it('refuses bad page sizes and cursors', async () => {
    for (const query of [
      { limit: '0' },
      { limit: '51' },
      { limit: 'x' },
      { cursor: '1' },
      { q: 'x'.repeat(61) },
    ])
      expect(outageShopQuery.safeParse(query).success, JSON.stringify(query)).toBe(false);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM shops WHERE lifecycle_status <> 'active' LIMIT 1`,
    );
    for (const cursor of [randomUUID(), rows[0]?.id as string])
      expect(await outcome(page({ cursor }))).toBe('invalid_request');
  });

  it('a claim can name a shop beyond the former limit of 200', async () => {
    const { seen } = await walk({ limit: '50' });
    const shop = seen[350] as (typeof seen)[number];
    await t.outage();
    const claimId = await t.submit(CUSTOMER_1, '00350', '1', shop.id);
    const row = await db
      .selectFrom('outage_claims')
      .select('shop_id')
      .where('id', '=', claimId)
      .executeTakeFirstOrThrow();
    expect(row.shop_id).toBe(shop.id);
    // The list is a convenience; the server still decides eligibility.
    const sent = c.outage.submit(await sessionFor(CUSTOMER_1), key(), {
      shopId: randomUUID(),
      purchasedAt: h.clock.now().toISOString(),
      receiptReference: '1',
      evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
    });
    expect(await outcome(sent)).toBe('shop_not_found');
  });
});
