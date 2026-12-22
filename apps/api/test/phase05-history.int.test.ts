import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Kysely, PostgresDialect, sql, type CompiledQuery } from 'kysely';
import { SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import type { Principal } from '../src/auth/session.service.js';
import { WalletService } from '../src/wallet/wallet.service.js';
import {
  A,
  CASHIER_A,
  CEDAR,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  MANAGER_A,
  MANAGER_A2,
  OWNER_A,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';
import {
  seedCollections,
  seedComplaints,
  seedOutagePurchases,
  seedProgram,
  seedPurchases,
  seedReturns,
  seedRewards,
} from './support/volume.js';

/**
 * Complete customer and shop histories (owner decision 53, P05-14) and their cursors (P05-18) on real
 * PostgreSQL. Each history merges several sources; every test compares the complete set of records the
 * reader may see, read from the tables, with the complete set reached by following `nextCursor` with
 * pages of 20: no duplicate, no missing record, no unreachable last page, newest first throughout.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, sessionFor, pool } = t;
const B = SYNTHETIC_TENANTS.retailerB;
const HARBOR = B.brands.harborPages.id;
const HARBOR1 = B.brands.harborPages.shops.one.id;
const OWNER_B = SYNTHETIC_PERSONAS['synthetic-owner-b'].userId;
const CASHIER_B = SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId;
const MANAGER_B = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const PAGE = 20;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

interface Item {
  kind: string;
  id: string;
  at: string;
}

/** Follow `nextCursor` to the end with pages of `limit`; the records reached, in order. */
async function traverse(
  page: (cursor: string | undefined) => Promise<{ items: Item[]; nextCursor: string | null }>,
  limit = PAGE,
) {
  const seen: Item[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const result = await page(cursor);
    pages += 1;
    expect(result.items.length).toBeLessThanOrEqual(limit);
    seen.push(...result.items);
    if (!result.nextCursor) break;
    // A next page is announced only when it exists.
    cursor = result.nextCursor;
    expect(pages).toBeLessThan(200);
  }
  return { seen, pages };
}

const identity = (item: { kind: string; id: string }) => `${item.kind}:${item.id}`;

/** No duplicates, newest first, and exactly the expected identities. */
function expectComplete(seen: Item[], expected: Set<string>) {
  const reached = seen.map(identity);
  expect(new Set(reached).size).toBe(reached.length);
  for (let i = 1; i < seen.length; i += 1)
    expect(Date.parse(seen[i]?.at as string)).toBeLessThanOrEqual(Date.parse(seen[i - 1]?.at as string));
  expect([...expected].filter((id) => !reached.includes(id))).toEqual([]);
  expect(reached.filter((id) => !expected.has(id))).toEqual([]);
}

/** What the customer may see, read from the tables (the same sources the history names). */
async function customerExpected(customerId: string) {
  const { rows } = await sql<{ k: string }>`
    SELECT 'purchase:' || sale_id AS k FROM claims WHERE customer_id = ${customerId}
    UNION ALL SELECT 'outage_purchase:' || id FROM outage_claims WHERE customer_id = ${customerId} AND status = 'approved'
    UNION ALL SELECT kind || ':' || id FROM purchase_changes WHERE customer_id = ${customerId}
    UNION ALL SELECT 'reward_earned:' || id FROM program_rewards WHERE customer_id = ${customerId}
    UNION ALL SELECT 'reward_collected:' || collected_attempt_id FROM program_rewards
               WHERE customer_id = ${customerId} AND status = 'collected'
    UNION ALL SELECT 'complaint:' || id FROM reward_complaints WHERE customer_id = ${customerId}`.execute(db);
  return new Set(rows.map((row) => row.k));
}

/** What the shop's manager may see, read from the tables. */
async function shopExpected(shopId: string) {
  const { rows } = await sql<{ k: string }>`
    SELECT 'purchase:' || id AS k FROM sales WHERE shop_id = ${shopId} AND status IN ('claimed', 'settled')
    UNION ALL SELECT 'outage_purchase:' || id FROM outage_claims WHERE shop_id = ${shopId} AND status = 'approved'
    UNION ALL SELECT kind || ':' || id FROM purchase_changes WHERE shop_id = ${shopId}
    UNION ALL SELECT 'reward_collected:' || id FROM reward_collection_attempts
               WHERE shop_id = ${shopId} AND status = 'confirmed'`.execute(db);
  return new Set(rows.map((row) => row.k));
}

const customerHistory = (customer: Principal, limit = PAGE) =>
  traverse((cursor) => r.wallet.history(customer, { limit, ...(cursor ? { cursor } : {}) }), limit);
const shopHistory = (manager: Principal, shopId: string, limit = PAGE) =>
  traverse(
    (cursor) => r.wallet.shopHistory(manager, shopId, { limit, ...(cursor ? { cursor } : {}) }),
    limit,
  );

const purchases = (count: number, extra: Partial<Parameters<typeof seedPurchases>[1]> = {}) =>
  seedPurchases(db, {
    tag: 1,
    retailerId: A.id,
    shopId: CEDAR1,
    customerId: CUSTOMER_1,
    cashierId: CASHIER_A,
    count,
    at: h.clock.now(),
    ...extra,
  });

describe('P05-14: a single-source history is complete', () => {
  it.each([0, 1, 20, 21, 75, 250, 500])(
    '%i ordinary purchases only: the customer and the shop manager reach every one',
    async (count) => {
      await purchases(count);
      const customer = await sessionFor(CUSTOMER_1);
      const manager = await sessionFor(MANAGER_A);
      const own = await customerHistory(customer);
      expectComplete(own.seen, await customerExpected(CUSTOMER_1));
      expect(own.seen).toHaveLength(count);
      // Pages of 20: exactly as many as needed, the last one reachable (an empty history is one page).
      expect(own.pages).toBe(Math.max(1, Math.ceil(count / PAGE)));
      const shop = await shopHistory(manager, CEDAR1);
      expectComplete(shop.seen, await shopExpected(CEDAR1));
      expect(shop.seen).toHaveLength(count);
      console.log(`history ${count} purchases: customer ${own.pages} pages, shop ${shop.pages} pages`);
    },
  );

  it('75 outage purchases only, and 75 collections only at one shop', async () => {
    await seedOutagePurchases(db, {
      tag: 2,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId: CUSTOMER_1,
      managerId: MANAGER_A,
      count: 75,
      at: h.clock.now(),
    });
    expectComplete(
      (await customerHistory(await sessionFor(CUSTOMER_1))).seen,
      await customerExpected(CUSTOMER_1),
    );
    const manager = await sessionFor(MANAGER_A);
    expectComplete((await shopHistory(manager, CEDAR1)).seen, await shopExpected(CEDAR1));
    // Collections only: 75 customers' rewards collected at one shop, 4 to an instant.
    await reset();
    await paidRetailerA();
    const program = await seedProgram(db, {
      retailerId: A.id,
      brandId: CEDAR,
      shopIds: [CEDAR2],
      ownerId: OWNER_A,
      name: 'History collections',
    });
    await seedRewards(db, { tag: 3, programId: program, retailerId: A.id, shopIds: [CEDAR2], count: 75 });
    await seedCollections(db, { programId: program, cashierId: CASHIER_A, at: h.clock.now(), sameTime: 4 });
    const collected = await shopHistory(await sessionFor(MANAGER_A2), CEDAR2);
    expect(collected.seen).toHaveLength(75);
    expectComplete(collected.seen, await shopExpected(CEDAR2));
  });

  it('records sharing one instant across page boundaries are each reached once', async () => {
    // 75 purchases at one instant, then 75 more in groups of 7: every page boundary splits a tie.
    await purchases(75, { sameTime: 75 });
    await purchases(75, { tag: 4, sameTime: 7, at: new Date(h.clock.now().getTime() - 3_600_000) });
    const own = await customerHistory(await sessionFor(CUSTOMER_1));
    expect(own.seen).toHaveLength(150);
    expectComplete(own.seen, await customerExpected(CUSTOMER_1));
    const shop = await shopHistory(await sessionFor(MANAGER_A), CEDAR1, 7);
    expect(shop.seen).toHaveLength(150);
    expectComplete(shop.seen, await shopExpected(CEDAR1));
  });

  it('a timestamp with microseconds written by SQL is not rounded away at a page boundary', async () => {
    // The clock writes milliseconds; a migration or a database default can write microseconds. Three
    // purchases within one millisecond: a millisecond cursor would skip the two older ones.
    await purchases(23, { at: new Date('2027-06-01T10:00:00.123Z'), step: '1 microsecond' });
    const own = await customerHistory(await sessionFor(CUSTOMER_1));
    expect(own.seen).toHaveLength(23);
    expectComplete(own.seen, await customerExpected(CUSTOMER_1));
  });
});

describe('P05-14: a mixed history is complete', () => {
  it('purchases, outage purchases, returns, earned and collected rewards and complaints, ties included', async () => {
    const at = h.clock.now();
    // A synthetic customer with 30 rewards of 30 programs at Cedar Cup, some collected, some complained of.
    const programs: string[] = [];
    for (let i = 0; i < 30; i += 1)
      programs.push(
        await seedProgram(db, {
          retailerId: A.id,
          brandId: CEDAR,
          shopIds: [CEDAR1, CEDAR2],
          ownerId: OWNER_A,
          name: `History ${i}`,
        }),
      );
    let customerId = '';
    for (const program of programs)
      customerId = (
        await seedRewards(db, {
          tag: 9,
          programId: program,
          retailerId: A.id,
          shopIds: [CEDAR1],
          count: 1,
        })
      )[0] as string;
    for (const program of programs.slice(0, 12))
      await seedCollections(db, { programId: program, cashierId: CASHIER_A, at, sameTime: 3 });
    for (const [i, program] of programs.slice(12, 24).entries())
      await seedComplaints(db, {
        tag: 100 + i,
        programId: program,
        managerId: MANAGER_A,
        supportId: MANAGER_A,
        now: at,
      });
    const sales = await seedPurchases(db, {
      tag: 9,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId,
      cashierId: CASHIER_A,
      count: 60,
      at,
      sameTime: 6,
    });
    await seedReturns(db, { saleIds: sales.slice(0, 25), managerId: MANAGER_A, at, sameTime: 5 });
    await seedOutagePurchases(db, {
      tag: 9,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId,
      managerId: MANAGER_A,
      count: 40,
      at,
      sameTime: 8,
    });
    const expected = await customerExpected(customerId);
    expect(expected.size).toBe(30 + 12 + 12 + 60 + 25 + 40);
    for (const limit of [20, 7, 50]) {
      const own = await customerHistory(await sessionFor(customerId), limit);
      expectComplete(own.seen, expected);
    }
    const shop = await shopHistory(await sessionFor(MANAGER_A), CEDAR1);
    expectComplete(shop.seen, await shopExpected(CEDAR1));
  });

  it('collected rewards sharing one instant keep one order, by the collection’s ID', async () => {
    const at = h.clock.now();
    const programs: string[] = [];
    for (let i = 0; i < 45; i += 1)
      programs.push(
        await seedProgram(db, {
          retailerId: A.id,
          brandId: CEDAR,
          shopIds: [CEDAR1],
          ownerId: OWNER_A,
          name: `Collected ${i}`,
        }),
      );
    let customerId = '';
    for (const program of programs) {
      customerId = (
        await seedRewards(db, {
          tag: 8,
          programId: program,
          retailerId: A.id,
          shopIds: [CEDAR1],
          count: 1,
        })
      )[0] as string;
      // Every collection at the same instant: only the ID orders them.
      await seedCollections(db, { programId: program, cashierId: CASHIER_A, at });
    }
    const own = await customerHistory(await sessionFor(customerId));
    expectComplete(own.seen, await customerExpected(customerId));
    const collected = own.seen.filter((item) => item.kind === 'reward_collected').map((item) => item.id);
    expect(collected).toHaveLength(45);
    expect(collected).toEqual([...collected].sort().reverse());
  });

  it('real returns, corrections, collection and complaints from the services are all reached', async () => {
    const royal = await t.published();
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    const first = await t.buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    const rewardId = (await t.rewardOf(royal.id, CUSTOMER_1))?.id as string;
    await r.returns.recordReturn(manager, CEDAR1, 'sale', first.saleId, key(), {
      reason: 'One cup returned',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    });
    await t.buy({ customer, programs: [{ programId: royal.id, itemCount: 1 }] });
    await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused at the till',
    });
    await purchases(45, { tag: 5, at: h.clock.now(), sameTime: 9 });
    expectComplete((await customerHistory(customer)).seen, await customerExpected(CUSTOMER_1));
    expectComplete((await shopHistory(manager, CEDAR1)).seen, await shopExpected(CEDAR1));
  });
});

describe('P05-14: isolation and concurrent inserts', () => {
  it('another shop, another brand and another retailer: each reader sees only their own records', async () => {
    await purchases(30, { tag: 1, shopId: CEDAR1 });
    await purchases(30, { tag: 2, shopId: CEDAR2 });
    await seedPurchases(db, {
      tag: 3,
      retailerId: B.id,
      shopId: HARBOR1,
      customerId: CUSTOMER_1,
      cashierId: CASHIER_B,
      count: 30,
      at: h.clock.now(),
    });
    await purchases(30, { tag: 6, customerId: CUSTOMER_2 });
    const own = await customerHistory(await sessionFor(CUSTOMER_1));
    expect(own.seen).toHaveLength(90);
    expectComplete(own.seen, await customerExpected(CUSTOMER_1));
    const managerA = await sessionFor(MANAGER_A);
    const cedar1 = await shopHistory(managerA, CEDAR1);
    expect(cedar1.seen).toHaveLength(60);
    expectComplete(cedar1.seen, await shopExpected(CEDAR1));
    expectComplete(
      (await shopHistory(await sessionFor(MANAGER_B), HARBOR1)).seen,
      await shopExpected(HARBOR1),
    );
    expect(await code(r.wallet.shopHistory(await sessionFor(MANAGER_B), CEDAR1, { limit: PAGE }))).toBe(
      'forbidden',
    );
    void OWNER_B;
    void HARBOR;
  });

  it('records added while the history is read: every earlier record once, nothing twice', async () => {
    await purchases(75, { sameTime: 3 });
    const before = await customerExpected(CUSTOMER_1);
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    let tag = 20;
    const insertMeanwhile = async () => {
      h.clock.advance(1_000);
      await purchases(3, { tag: tag++, at: h.clock.now() });
    };
    for (const read of [
      (cursor?: string) => r.wallet.history(customer, { limit: PAGE, ...(cursor ? { cursor } : {}) }),
      (cursor?: string) =>
        r.wallet.shopHistory(manager, CEDAR1, { limit: PAGE, ...(cursor ? { cursor } : {}) }),
    ]) {
      const { seen } = await traverse(async (cursor) => {
        const page = await read(cursor);
        await insertMeanwhile();
        return page;
      });
      const reached = seen.map(identity);
      expect(new Set(reached).size).toBe(reached.length);
      for (const id of before) expect(reached).toContain(id);
    }
  });
});

describe('P05-14: bounded reads', () => {
  it('a first page is one query for the customer, a later one adds the anchor; the same for the manager', async () => {
    await purchases(500, { sameTime: 4 });
    const sent: CompiledQuery[] = [];
    const counter = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: pool as never }),
      log: (event) => {
        if (event.level === 'query') sent.push(event.query);
      },
    });
    const wallet = new WalletService(counter, h.clock, t.c.authz);
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    const measure = async (read: () => Promise<{ nextCursor: string | null }>) => {
      sent.length = 0;
      const page = await read();
      return { queries: sent.length, next: page.nextCursor };
    };
    const first = await measure(() => wallet.history(customer, { limit: PAGE }));
    const second = await measure(() =>
      wallet.history(customer, { limit: PAGE, cursor: first.next as string }),
    );
    const shopFirst = await measure(() => wallet.shopHistory(manager, CEDAR1, { limit: PAGE }));
    const shopSecond = await measure(() =>
      wallet.shopHistory(manager, CEDAR1, { limit: PAGE, cursor: shopFirst.next as string }),
    );
    console.log(
      `history queries: customer first ${first.queries}, next ${second.queries}; shop first ${shopFirst.queries}, next ${shopSecond.queries}`,
    );
    expect({ first: first.queries, next: second.queries }).toEqual({ first: 1, next: 2 });
    // Authorization (staff context), the page, the staff-read audit event; plus the cursor's anchor.
    expect(shopSecond.queries).toBe(shopFirst.queries + 1);
  });
});

describe('P05-18: history cursors', () => {
  it('belong to their reader and their history; unknown, malformed and foreign ones are refused', async () => {
    await purchases(45);
    await purchases(45, { tag: 2, customerId: CUSTOMER_2 });
    await purchases(45, { tag: 3, shopId: CEDAR2 });
    const customer = await sessionFor(CUSTOMER_1);
    const other = await sessionFor(CUSTOMER_2);
    const manager = await sessionFor(MANAGER_A);
    const own = (await r.wallet.history(customer, { limit: PAGE })).nextCursor as string;
    const theirs = (await r.wallet.history(other, { limit: PAGE })).nextCursor as string;
    const shop1 = (await r.wallet.shopHistory(manager, CEDAR1, { limit: PAGE })).nextCursor as string;
    const shop2 = (await r.wallet.shopHistory(await sessionFor(MANAGER_A2), CEDAR2, { limit: PAGE }))
      .nextCursor as string;
    expect(own).toMatch(/^history-purchase\.[0-9a-f-]{36}$/);
    expect(shop1).toMatch(/^shop-history-purchase\.[0-9a-f-]{36}$/);
    // Each continues its own history.
    expect((await r.wallet.history(customer, { limit: PAGE, cursor: own })).items).toHaveLength(PAGE);
    // Another customer's, the shop's, another shop's, an unknown, malformed, or of an unknown kind.
    const unknown = '00000000-0000-4000-8000-000000000000';
    for (const cursor of [
      theirs,
      shop1,
      `history-purchase.${unknown}`,
      `history-ledger.${own.split('.')[1]}`,
      `history-complaint.${own.split('.')[1]}`,
      own.split('.')[1] as string,
      'history-purchase.',
      'garbage',
    ])
      expect(await code(r.wallet.history(customer, { limit: PAGE, cursor })), cursor).toBe('invalid_request');
    for (const cursor of [shop2, own, `shop-history-reward_earned.${shop1.split('.')[1]}`])
      expect(await code(r.wallet.shopHistory(manager, CEDAR1, { limit: PAGE, cursor })), cursor).toBe(
        'invalid_request',
      );
    // The other retailer's manager cannot read the shop at all, with or without a cursor.
    expect(
      await code(r.wallet.shopHistory(await sessionFor(MANAGER_B), CEDAR1, { limit: PAGE, cursor: shop1 })),
    ).toBe('forbidden');
  });

  it('a return recorded on the anchor purchase after its page was shown changes nothing for the next page', async () => {
    await purchases(45, { sameTime: 4 });
    const customer = await sessionFor(CUSTOMER_1);
    const first = await r.wallet.history(customer, { limit: PAGE });
    const anchor = first.items.at(-1)?.id as string;
    // The anchor purchase gains a return; its own time and ID, which order the history, are unchanged.
    await seedReturns(db, { saleIds: [anchor], managerId: MANAGER_A, at: h.clock.now() });
    const rest = await traverse((cursor) =>
      r.wallet.history(customer, { limit: PAGE, cursor: cursor ?? (first.nextCursor as string) }),
    );
    const all = [...first.items, ...rest.seen].map(identity);
    expect(new Set(all).size).toBe(all.length);
    for (const id of (await customerExpected(CUSTOMER_1)).values())
      if (!id.startsWith('return:')) expect(all).toContain(id);
  });
});
