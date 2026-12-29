import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Kysely, PostgresDialect, sql, type CompiledQuery } from 'kysely';
import { SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import type { Principal } from '../src/auth/session.service.js';
import { ComplaintsService } from '../src/complaints/complaints.service.js';
import { PlatformAuthorizationService } from '../src/platform/platform-authorization.service.js';
import { RewardCasesService } from '../src/rewards/cases.service.js';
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
  SUPPORT,
  code,
  createRewardsHarness,
} from './support/rewards-harness.js';
import {
  COMPLAINT_STATES,
  VIEW_OF,
  seedCases,
  seedComplaints,
  seedNotices,
  seedProgram,
  seedRewards,
} from './support/volume.js';

/**
 * Complete and scalable queues and wallet (owner decision 52, P05-08 and P05-12) on real PostgreSQL with
 * synthetic volume: at least 250 records per queue in every state, identical timestamps, two shops, two
 * brands and two retailers. Every authorized record is reached exactly once by following the cursor; a
 * foreign cursor is refused; a page costs the same number of queries whatever its size; the plans of
 * the page queries are index ranges at volume. Measurements are printed for the evidence record.
 */
const t = createRewardsHarness();
const { h, db, reset, paidRetailerA, sessionFor, pool } = t;
const B = SYNTHETIC_TENANTS.retailerB;
const HARBOR = B.brands.harborPages.id;
const HARBOR1 = B.brands.harborPages.shops.one.id;
const OWNER_B = SYNTHETIC_PERSONAS['synthetic-owner-b'].userId;
const MANAGER_B = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
const OLIVE = A.brands.oliveCrumb.id;
const OLIVE1 = A.brands.oliveCrumb.shops.one.id;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

/** The services on a connection that counts and records every query it sends. */
function counted() {
  const sent: CompiledQuery[] = [];
  const counter = new Kysely<Database>({
    dialect: new PostgresDialect({ pool: pool as never }),
    log: (event) => {
      if (event.level === 'query') sent.push(event.query);
    },
  });
  const platform = new PlatformAuthorizationService(counter, h.clock, h.sessions);
  return {
    sent,
    wallet: new WalletService(counter, h.clock, t.c.authz),
    complaints: new ComplaintsService(counter, h.clock, t.c.authz, platform, h.sessions, t.c.limiter),
    cases: new RewardCasesService(counter, h.clock, t.c.authz, h.sessions),
  };
}

/** Follow `nextCursor` to the end; every page within the limit. */
async function traverse<T extends { id: string }>(
  page: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>,
  limit: number,
) {
  const seen: T[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const result = await page(cursor);
    pages += 1;
    expect(result.items.length).toBeLessThanOrEqual(limit);
    seen.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
    expect(pages).toBeLessThan(1000);
  }
  return { seen, pages };
}

async function plan(query: CompiledQuery) {
  const { rows } = await pool.query(`EXPLAIN (FORMAT JSON) ${query.sql}`, query.parameters as unknown[]);
  const nodes: string[] = [];
  const walk = (node: Record<string, unknown>) => {
    nodes.push(
      `${node['Node Type']}${node['Index Name'] ? ` ${node['Index Name']}` : node['Relation Name'] ? ` ${node['Relation Name']}` : ''}`,
    );
    for (const child of (node.Plans as Record<string, unknown>[] | undefined) ?? []) walk(child);
  };
  walk((rows[0]['QUERY PLAN'] as { Plan: Record<string, unknown> }[])[0]?.Plan as Record<string, unknown>);
  return nodes;
}

/** Two shops and two brands of Retailer A, and Retailer B, each with its own program and complaints. */
async function seedComplaintQueues(perProgram: number) {
  const now = h.clock.now();
  const cedar = await seedProgram(db, {
    retailerId: A.id,
    brandId: CEDAR,
    shopIds: [CEDAR1, CEDAR2],
    ownerId: OWNER_A,
    name: 'Volume Cedar',
  });
  const olive = await seedProgram(db, {
    retailerId: A.id,
    brandId: OLIVE,
    shopIds: [OLIVE1],
    ownerId: OWNER_A,
    name: 'Volume Olive',
  });
  const harbor = await seedProgram(db, {
    retailerId: B.id,
    brandId: HARBOR,
    shopIds: [HARBOR1],
    ownerId: OWNER_B,
    name: 'Volume Harbor',
  });
  for (const [tag, programId, retailerId, shopIds, managerId] of [
    [1, cedar, A.id, [CEDAR1, CEDAR2], MANAGER_A],
    [2, olive, A.id, [OLIVE1], MANAGER_A],
    [3, harbor, B.id, [HARBOR1], MANAGER_B],
  ] as const) {
    await seedRewards(db, { tag, programId, retailerId, shopIds: [...shopIds], count: perProgram });
    await seedComplaints(db, { tag, programId, managerId, supportId: SUPPORT, now });
  }
  await sql`ANALYZE`.execute(db);
  return { cedar, olive, harbor };
}

const shopComplaints = async (shopId: string, view: string) =>
  (
    await db
      .selectFrom('reward_complaints')
      .select([
        'id',
        'status',
        'escalated_at',
        'first_responded_at',
        'first_response_due_at',
        'escalation_allowed_until',
      ])
      .where('shop_id', '=', shopId)
      .execute()
  ).filter((row) => {
    const now = h.clock.now().getTime();
    const support =
      row.escalated_at !== null ||
      (row.first_responded_at === null && row.first_response_due_at.getTime() <= now);
    switch (view) {
      case 'actionable':
        return row.status === 'open' && !support;
      case 'support':
        return row.status === 'open' && support;
      case 'rejected':
        return (
          row.status === 'rejected' &&
          (!row.escalation_allowed_until || row.escalation_allowed_until.getTime() > now)
        );
      case 'appeal_ended':
        return (
          row.status === 'rejected' &&
          row.escalation_allowed_until !== null &&
          row.escalation_allowed_until.getTime() <= now
        );
      default:
        return row.status === 'upheld' || row.status === 'closed';
    }
  });

describe('P05-08: complete manager and support complaint queues', () => {
  it('every complaint of a shop is reached once in exactly one view; another shop or retailer is never shown', async () => {
    await seedComplaintQueues(560);
    const manager = await sessionFor(MANAGER_A);
    const svc = counted();
    const total = (
      await db.selectFrom('reward_complaints').select('id').where('shop_id', '=', CEDAR1).execute()
    ).length;
    expect(total).toBeGreaterThanOrEqual(250);
    const union = new Set<string>();
    for (const view of ['actionable', 'support', 'rejected', 'appeal_ended', 'resolved'] as const) {
      const { seen, pages } = await traverse(async (cursor) => {
        const page = await svc.complaints.listForShop(manager, CEDAR1, view, {
          limit: 7,
          ...(cursor ? { cursor } : {}),
        });
        return { items: page.complaints, nextCursor: page.nextCursor };
      }, 7);
      const expected = (await shopComplaints(CEDAR1, view)).map((row) => row.id).sort();
      expect(seen.map((row) => row.id).sort()).toEqual(expected);
      expect(new Set(seen.map((row) => row.id)).size).toBe(seen.length);
      for (const row of seen) {
        expect(row.shop.id).toBe(CEDAR1);
        union.add(row.id);
      }
      // The order is stable and strict, ties broken by the ID.
      const keys = seen.map((row) => `${row.filedAt}|${row.id}`);
      expect(keys).toEqual(
        [...keys].sort((a, b) => (view === 'actionable' ? a.localeCompare(b) : b.localeCompare(a))),
      );
      console.log(`queue manager/${view}: ${seen.length} complaints in ${pages} pages of 7`);
    }
    expect(union.size).toBe(total);
    // An expired appeal is not in the actionable or the rejected view.
    const ended = await shopComplaints(CEDAR1, 'appeal_ended');
    expect(ended.length).toBeGreaterThan(0);
  });

  it('a foreign or unknown cursor is refused; another retailer cannot list the shop', async () => {
    await seedComplaintQueues(60);
    const manager = await sessionFor(MANAGER_A);
    const foreign = await db
      .selectFrom('reward_complaints')
      .select('id')
      .where('shop_id', '=', HARBOR1)
      .executeTakeFirstOrThrow();
    const otherShop = await db
      .selectFrom('reward_complaints')
      .select('id')
      .where('shop_id', '=', CEDAR2)
      .executeTakeFirstOrThrow();
    for (const id of [foreign.id, otherShop.id, '00000000-0000-4000-8000-000000000000'])
      expect(
        await code(
          t.r.complaints.listForShop(manager, CEDAR1, 'resolved', {
            limit: 5,
            cursor: `shop-complaints-resolved.${id}`,
          }),
        ),
      ).toBe('invalid_request');
    expect(
      await code(t.r.complaints.listForShop(await sessionFor(MANAGER_B), CEDAR1, 'actionable', { limit: 5 })),
    ).toBe('forbidden');
    expect(
      await code(
        t.r.complaints.listForShop(await sessionFor(MANAGER_A2), CEDAR1, 'actionable', { limit: 5 }),
      ),
    ).toBe('forbidden');
  });

  it('insertions and status changes during a traversal never duplicate or drop a record that stayed in the view', async () => {
    await seedComplaintQueues(320);
    const manager = await sessionFor(MANAGER_A);
    // The actionable queue, oldest first, ten at a time.
    const first = await t.r.complaints.listForShop(manager, CEDAR1, 'actionable', { limit: 10 });
    const before = (await shopComplaints(CEDAR1, 'actionable')).map((row) => row.id);
    const later = before.filter((id) => !first.complaints.some((row) => row.id === id));
    // Meanwhile: one complaint on a later page is decided (it leaves the view), and a new complaint is
    // filed for a reward whose earlier complaint was resolved (it joins the view at its end).
    const leaving = later[25] as string;
    await sql`UPDATE reward_complaints SET status = 'upheld', decided_at = now(), decided_by = ${MANAGER_A},
                decided_by_role = 'manager', decision_reason = 'Decided during the traversal', version = version + 1,
                first_responded_at = coalesce(first_responded_at, now())
              WHERE id = ${leaving}`.execute(db);
    const resolved = await db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('shop_id', '=', CEDAR1)
      .where('status', '=', 'upheld')
      .executeTakeFirstOrThrow();
    const joined = await db
      .insertInto('reward_complaints')
      .values({
        retailer_id: resolved.retailer_id,
        shop_id: CEDAR1,
        program_id: resolved.program_id,
        reward_id: resolved.reward_id,
        customer_id: resolved.customer_id,
        reference: 'JWNEDAAA',
        description: 'Filed during the traversal',
        status: 'open',
        filed_at: h.clock.now(),
        first_response_due_at: new Date(h.clock.now().getTime() + 86_400_000),
        operation_key: 'joined-during-traversal',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const rest = await traverse(async (cursor) => {
      const page = await t.r.complaints.listForShop(manager, CEDAR1, 'actionable', {
        limit: 10,
        cursor: cursor ?? (first.nextCursor as string),
      });
      return { items: page.complaints, nextCursor: page.nextCursor };
    }, 10);
    const all = [...first.complaints, ...rest.seen].map((row) => row.id);
    expect(new Set(all).size).toBe(all.length);
    for (const id of before.filter((id) => id !== leaving)) expect(all).toContain(id);
    expect(all).not.toContain(leaving);
    expect(all.at(-1)).toBe(joined.id);
  });

  it('support sees every complaint it owns by the clock across retailers, and its resolved ones, page by page', async () => {
    await seedComplaintQueues(400);
    const agent = await sessionFor(SUPPORT, true);
    const now = h.clock.now().getTime();
    const owned = (
      await db
        .selectFrom('reward_complaints')
        .select([
          'id',
          'status',
          'escalated_at',
          'first_responded_at',
          'first_response_due_at',
          'retailer_id',
        ])
        .execute()
    ).filter(
      (row) =>
        row.status === 'open' &&
        (row.escalated_at !== null ||
          (row.first_responded_at === null && row.first_response_due_at.getTime() <= now)),
    );
    expect(owned.length).toBeGreaterThanOrEqual(250);
    expect(new Set(owned.map((row) => row.retailer_id)).size).toBe(2);
    const open = await traverse(async (cursor) => {
      const page = await t.r.complaints.supportQueue(agent, 'open', {
        limit: 50,
        ...(cursor ? { cursor } : {}),
      });
      return { items: page.complaints, nextCursor: page.nextCursor };
    }, 50);
    expect(open.seen.map((row) => row.id).sort()).toEqual(owned.map((row) => row.id).sort());
    expect(open.seen.every((row) => row.handledBy === 'support')).toBe(true);
    const resolved = await traverse(async (cursor) => {
      const page = await t.r.complaints.supportQueue(agent, 'resolved', {
        limit: 50,
        ...(cursor ? { cursor } : {}),
      });
      return { items: page.complaints, nextCursor: page.nextCursor };
    }, 50);
    const expectedResolved = await db
      .selectFrom('reward_complaints')
      .select('id')
      .where('escalated_at', 'is not', null)
      .where('status', 'in', ['upheld', 'closed'])
      .execute();
    expect(resolved.seen.map((row) => row.id).sort()).toEqual(expectedResolved.map((row) => row.id).sort());
    console.log(
      `queue support/open: ${open.seen.length} in ${open.pages} pages; support/resolved: ${resolved.seen.length}`,
    );
  });

  it('the support queue follows the coverage rule for every subscription state', async () => {
    await seedComplaintQueues(16);
    const agent = await sessionFor(SUPPORT, true);
    const now = h.clock.now();
    const cases: { status: string; paid: Date | null; cancel: boolean; ended: boolean }[] = [
      { status: 'active', paid: new Date(now.getTime() + 86_400_000), cancel: true, ended: false },
      { status: 'active', paid: new Date(now.getTime() - 1000), cancel: true, ended: true },
      { status: 'active', paid: new Date(now.getTime() - 1000), cancel: false, ended: false },
      { status: 'frozen', paid: new Date(now.getTime() - 1000), cancel: true, ended: true },
      { status: 'frozen', paid: new Date(now.getTime() - 1000), cancel: false, ended: false },
      { status: 'ended', paid: new Date(now.getTime() - 1000), cancel: true, ended: true },
    ];
    for (const state of cases) {
      await sql`UPDATE subscriptions SET status = ${state.status}, paid_through = ${state.paid},
                  cancel_at_period_end = ${state.cancel},
                  frozen_at = ${state.status === 'frozen' ? now : null},
                  freeze_reason = ${state.status === 'frozen' ? 'manual_unpaid' : null},
                  ended_at = ${state.status === 'ended' ? now : null}
                WHERE retailer_id = ${A.id}`.execute(db);
      const page = await t.r.complaints.supportQueue(agent, 'open', { limit: 50 });
      const actionableA = (
        await db
          .selectFrom('reward_complaints')
          .select('id')
          .where('retailer_id', '=', A.id)
          .where('status', '=', 'open')
          .execute()
      ).map((row) => row.id);
      const shown = new Set(page.complaints.map((row) => row.id));
      // With coverage ended, every open complaint of Retailer A is support's; otherwise only overdue or escalated ones.
      expect(actionableA.every((id) => shown.has(id))).toBe(state.ended);
      for (const row of page.complaints) expect(row.handledBy).toBe('support');
    }
  });
});

describe('P05-08: complete review-case and customer lists', () => {
  it('every open and resolved case of a shop is reached once; a page needs the same queries at 1, 20 and 50', async () => {
    const now = h.clock.now();
    const program = await seedProgram(db, {
      retailerId: A.id,
      brandId: CEDAR,
      shopIds: [CEDAR1, CEDAR2],
      ownerId: OWNER_A,
      name: 'Volume cases',
    });
    await seedRewards(db, {
      tag: 4,
      programId: program,
      retailerId: A.id,
      shopIds: [CEDAR1, CEDAR2],
      count: 1100,
    });
    await seedCases(db, { programId: program, cashierId: CASHIER_A, now });
    // Exactly even, whatever the random reward IDs are (owner decision 71B, Q71A-01).
    const groups = await db
      .selectFrom('reward_cases')
      .select(['shop_id', 'status', sql<number>`count(*)::int`.as('cases')])
      .groupBy(['shop_id', 'status'])
      .execute();
    expect(groups.map((group) => group.cases)).toEqual([275, 275, 275, 275]);
    await sql`ANALYZE`.execute(db);
    const manager = await sessionFor(MANAGER_A);
    for (const status of ['open', 'resolved'] as const) {
      const expected = await db
        .selectFrom('reward_cases')
        .select('id')
        .where('shop_id', '=', CEDAR1)
        .where('status', '=', status)
        .execute();
      expect(expected.length).toBeGreaterThanOrEqual(250);
      const { seen } = await traverse(async (cursor) => {
        const page = await t.r.cases.list(manager, CEDAR1, status, {
          limit: 50,
          ...(cursor ? { cursor } : {}),
        });
        return { items: page.cases, nextCursor: page.nextCursor };
      }, 50);
      expect(seen.map((row) => row.id).sort()).toEqual(expected.map((row) => row.id).sort());
    }
    const counts: Record<number, number> = {};
    for (const limit of [1, 20, 50]) {
      const svc = counted();
      await svc.cases.list(manager, CEDAR1, 'open', { limit });
      counts[limit] = svc.sent.length;
    }
    console.log(`queries manager cases page: ${JSON.stringify(counts)}`);
    expect(new Set(Object.values(counts)).size).toBe(1);
    const svc = counted();
    const page = await svc.cases.list(manager, CEDAR1, 'open', { limit: 20 });
    const listQuery = svc.sent.find((query) =>
      query.sql.includes('from "reward_cases" as "c" inner join'),
    ) as CompiledQuery;
    const nodes = await plan(listQuery);
    console.log(`plan manager cases: ${nodes.join(' > ')}`);
    expect(nodes.some((node) => node.includes('reward_cases_open_idx'))).toBe(true);
    expect(nodes.filter((node) => node.startsWith('Seq Scan reward_cases'))).toEqual([]);
    expect(page.cases).toHaveLength(20);
  });

  it('a customer reaches every complaint and notice; another customer cursor is refused', async () => {
    const now = h.clock.now();
    const program = await seedProgram(db, {
      retailerId: A.id,
      brandId: CEDAR,
      shopIds: [CEDAR1],
      ownerId: OWNER_A,
      name: 'Volume own',
    });
    const [owner, other] = await seedRewards(db, {
      tag: 5,
      programId: program,
      retailerId: A.id,
      shopIds: [CEDAR1],
      count: 2,
    });
    const reward = await db
      .selectFrom('program_rewards')
      .select(['id', 'customer_id'])
      .where('customer_id', '=', owner as string)
      .executeTakeFirstOrThrow();
    // 270 of this customer's complaints over time (one open, the rest decided), five per instant.
    await sql`INSERT INTO reward_complaints (retailer_id, shop_id, program_id, reward_id, customer_id, reference, description, status,
                filed_at, first_response_due_at, first_responded_at, decided_at, decided_by, decided_by_role, decision_reason, operation_key)
              SELECT ${A.id}, ${CEDAR1}, ${program}, ${reward.id}, ${owner}::uuid,
                     lpad(translate(to_hex(i + 7000000), '0123456789abcdef', 'ABCDEFGHJKLMNPQR'), 8, 'S'), 'Own ' || i,
                     CASE WHEN i = 1 THEN 'open' ELSE 'upheld' END,
                     ${now}::timestamptz - ((i / 5) || ' minutes')::interval,
                     ${now}::timestamptz - ((i / 5) || ' minutes')::interval + interval '24 hours',
                     CASE WHEN i = 1 THEN NULL ELSE ${now}::timestamptz - ((i / 5) || ' minutes')::interval + interval '1 minute' END,
                     CASE WHEN i = 1 THEN NULL ELSE ${now}::timestamptz - ((i / 5) || ' minutes')::interval + interval '2 minutes' END,
                     CASE WHEN i = 1 THEN NULL ELSE ${MANAGER_A}::uuid END,
                     CASE WHEN i = 1 THEN NULL ELSE 'manager' END,
                     CASE WHEN i = 1 THEN NULL ELSE 'Volume' END,
                     'own-key-' || lpad(i::text, 4, '0')
                FROM generate_series(1, 270) AS i`.execute(db);
    await seedNotices(db, {
      customerId: owner as string,
      rewardId: reward.id,
      retailerId: A.id,
      count: 265,
      now,
    });
    await sql`ANALYZE`.execute(db);
    const customer = { ...(await sessionFor(CUSTOMER_1)), userId: owner as string } as Principal;
    const complaints = await traverse(async (cursor) => {
      const page = await t.r.complaints.mine(customer, { limit: 50, ...(cursor ? { cursor } : {}) });
      return { items: page.complaints, nextCursor: page.nextCursor };
    }, 50);
    expect(complaints.seen).toHaveLength(270);
    expect(new Set(complaints.seen.map((row) => row.id)).size).toBe(270);
    const notices = await traverse(async (cursor) => {
      const page = await t.r.wallet.notices(customer, { limit: 50, ...(cursor ? { cursor } : {}) });
      return { items: page.notices, nextCursor: page.nextCursor };
    }, 50);
    expect(notices.seen).toHaveLength(265);
    expect(new Set(notices.seen.map((row) => row.id)).size).toBe(265);
    // Another customer's cursor (a real ID) is refused for this one.
    const stranger = { ...customer, userId: other as string } as Principal;
    expect(
      await code(t.r.wallet.notices(stranger, { limit: 5, cursor: `notices.${notices.seen[3]?.id}` })),
    ).toBe('invalid_request');
    expect(
      await code(t.r.complaints.mine(stranger, { limit: 5, cursor: `complaints.${complaints.seen[3]?.id}` })),
    ).toBe('invalid_request');
    const counts: Record<string, number> = {};
    for (const limit of [1, 20, 50]) {
      const a = counted();
      await a.complaints.mine(customer, { limit });
      const b = counted();
      await b.wallet.notices(customer, { limit });
      counts[`complaints:${limit}`] = a.sent.length;
      counts[`notices:${limit}`] = b.sent.length;
    }
    console.log(`queries customer pages: ${JSON.stringify(counts)}`);
    expect(new Set([counts['complaints:1'], counts['complaints:20'], counts['complaints:50']]).size).toBe(1);
    expect(new Set([counts['notices:1'], counts['notices:20'], counts['notices:50']]).size).toBe(1);
  });

  it('manager and support complaint pages need the same queries at 1, 20 and 50, with index plans at volume', async () => {
    await seedComplaintQueues(2000);
    const manager = await sessionFor(MANAGER_A);
    const agent = await sessionFor(SUPPORT, true);
    const counts: Record<string, number> = {};
    for (const limit of [1, 20, 50]) {
      for (const view of ['actionable', 'resolved'] as const) {
        const svc = counted();
        await svc.complaints.listForShop(manager, CEDAR1, view, { limit });
        counts[`manager/${view}:${limit}`] = svc.sent.length;
      }
      const svc = counted();
      await svc.complaints.supportQueue(agent, 'open', { limit });
      counts[`support/open:${limit}`] = svc.sent.length;
    }
    console.log(`queries complaint pages: ${JSON.stringify(counts)}`);
    for (const prefix of ['manager/actionable', 'manager/resolved', 'support/open'])
      expect(new Set([1, 20, 50].map((limit) => counts[`${prefix}:${limit}`])).size).toBe(1);
    for (const [label, run] of [
      [
        'manager actionable',
        (svc: ReturnType<typeof counted>) =>
          svc.complaints.listForShop(manager, CEDAR1, 'actionable', { limit: 20 }),
      ],
      [
        'manager resolved',
        (svc: ReturnType<typeof counted>) =>
          svc.complaints.listForShop(manager, CEDAR1, 'resolved', { limit: 20 }),
      ],
      [
        'support open',
        (svc: ReturnType<typeof counted>) => svc.complaints.supportQueue(agent, 'open', { limit: 20 }),
      ],
    ] as const) {
      const svc = counted();
      await run(svc);
      const listQuery = svc.sent.find((query) =>
        query.sql.includes('from "reward_complaints" as "c" inner join'),
      ) as CompiledQuery;
      const nodes = await plan(listQuery);
      console.log(`plan ${label}: ${nodes.join(' > ')}`);
      expect(nodes.filter((node) => node.startsWith('Seq Scan reward_complaints'))).toEqual([]);
    }
  });
});

/**
 * Wallet programs `made + 1` to `target` of Retailer A's two brands for Synthetic Customer 1. Four in five
 * are completed by this customer, so they hold a reward (expired, paused, collected, and available with an
 * open handover review, one in five programs each); every fifth is one stamp short and holds none (owner
 * decision 54, P05-R04). 500 programs hold 400 rewards; 625 hold exactly 500 (owner decision 55, P05-R04).
 */
async function seedWalletPrograms(made: number, target: number, now: Date) {
  await db.transaction().execute(async (trx) => {
    await sql`
      WITH created AS (
        INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
          reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
          starts_at, ends_at, created_by, created_at, updated_by, updated_at)
        SELECT ${A.id}, CASE WHEN i % 2 = 0 THEN ${CEDAR}::uuid ELSE ${OLIVE}::uuid END, 'Wallet ' || i, 'cup', 'stamps', 2, 1,
               'Coffee cup', 'item', 'Free coffee', 'sharing', 'pause_until_requalified', 'Asia/Beirut', '2027-05-01',
               CASE WHEN i % 5 = 1 THEN '2027-05-20'::date ELSE '2027-07-15'::date END, '22:00', '2027-04-30T21:00:00Z',
               CASE WHEN i % 5 = 1 THEN '2027-05-20T19:00:00Z'::timestamptz ELSE '2027-07-15T19:00:00Z'::timestamptz END,
               ${OWNER_A}, ${now}::timestamptz - (i || ' seconds')::interval, ${OWNER_A}, now()
          FROM generate_series(${made + 1}::int, ${target}::int) AS i
        RETURNING id, brand_id, name
      )
      INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id)
      SELECT id, ${A.id}, brand_id, CASE WHEN brand_id = ${CEDAR}::uuid THEN ${CEDAR1}::uuid ELSE ${OLIVE1}::uuid END FROM created`.execute(
      trx,
    );
    await sql`UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = ${OWNER_A}
              WHERE name LIKE 'Wallet %' AND status = 'draft'`.execute(trx);
    await sql`INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
              SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[s.shop_id], p.ends_at, ${OWNER_A}, now()
                FROM programs p JOIN program_shops s ON s.program_id = p.id
               WHERE p.name LIKE 'Wallet %' AND NOT EXISTS (SELECT 1 FROM program_versions v WHERE v.program_id = p.id)`.execute(
      trx,
    );
    await sql`INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
                source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
              SELECT p.retailer_id, p.id, 1, ${CUSTOMER_1}, s.shop_id, 'earn',
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 2 THEN 1 ELSE 2 END, 'synthetic', 'wallet-' || p.id,
                     '{"itemCount":2}', '2027-05-10T09:00:00Z', '2027-05-10T09:00:00Z'
                FROM programs p JOIN program_shops s ON s.program_id = p.id
               WHERE p.name LIKE 'Wallet %' AND NOT EXISTS (SELECT 1 FROM program_progress g WHERE g.program_id = p.id)`.execute(
      trx,
    );
    await sql`INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
              SELECT program_id, retailer_id, customer_id, quantity, 1, id, CASE WHEN quantity = 2 THEN recorded_at END, recorded_at
                FROM ledger_entries e WHERE source_ref LIKE 'wallet-%'
                 AND NOT EXISTS (SELECT 1 FROM program_progress g WHERE g.program_id = e.program_id)`.execute(
      trx,
    );
    await sql`INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
              SELECT program_id, retailer_id, customer_id, 1, id, recorded_at FROM ledger_entries e
               WHERE source_ref LIKE 'wallet-%' AND quantity = 2
                 AND NOT EXISTS (SELECT 1 FROM program_rewards r WHERE r.program_id = e.program_id)`.execute(
      trx,
    );
    // Paused (every fifth from 3), collected (every fifth from 0, by the customer), a handover review (from 4).
    await sql`UPDATE program_rewards r SET status = 'paused', paused_at = now() FROM programs p
               WHERE p.id = r.program_id AND split_part(p.name, ' ', 2)::int % 5 = 3 AND r.status = 'earned'`.execute(
      trx,
    );
    await sql`INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
                active_until, operation_key, ended_at, end_reason, confirmed_by, confirmed_at)
              SELECT r.retailer_id, r.id, r.program_id, s.shop_id, ${CASHIER_A}::uuid,
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 0 THEN 'confirmed' ELSE 'handover_review' END,
                     now(), now() + interval '1 day', 'wallet-att-' || r.id,
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 0 THEN now() END,
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 0 THEN 'customer_confirmed' END,
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 0 THEN ${CUSTOMER_1}::uuid END,
                     CASE WHEN split_part(p.name, ' ', 2)::int % 5 = 0 THEN now() END
                FROM program_rewards r JOIN programs p ON p.id = r.program_id JOIN program_shops s ON s.program_id = p.id
               WHERE r.status = 'earned' AND split_part(p.name, ' ', 2)::int % 5 IN (0, 4)
                 AND NOT EXISTS (SELECT 1 FROM reward_collection_attempts a WHERE a.reward_id = r.id)`.execute(
      trx,
    );
    await sql`UPDATE program_rewards r SET status = 'collected', collected_at = now(), collected_shop_id = a.shop_id,
                collected_attempt_id = a.id
                FROM reward_collection_attempts a WHERE a.reward_id = r.id AND a.status = 'confirmed' AND r.status = 'earned'`.execute(
      trx,
    );
    await sql`INSERT INTO reward_cases (retailer_id, shop_id, reward_id, customer_id, kind, attempt_id, status, opened_at, opened_by)
              SELECT a.retailer_id, a.shop_id, a.reward_id, ${CUSTOMER_1}::uuid, 'unconfirmed_handover', a.id, 'open', now(), ${CASHIER_A}::uuid
                FROM reward_collection_attempts a WHERE a.status = 'handover_review'
                 AND NOT EXISTS (SELECT 1 FROM reward_cases c WHERE c.attempt_id = a.id)`.execute(trx);
  });
  await sql`ANALYZE`.execute(db);
}

/** 6,000 other customers' rewards, with complaints and reviews, around the customer's wallet. */
async function seedWalletBackground() {
  const background = await seedProgram(db, {
    retailerId: A.id,
    brandId: CEDAR,
    shopIds: [CEDAR1, CEDAR2],
    ownerId: OWNER_A,
    name: 'Background volume',
  });
  await db.transaction().execute(async (trx) => {
    // Volume seeding only: the pool's statement timeout is lifted for this one transaction.
    await sql`SET LOCAL statement_timeout = 0`.execute(trx);
    let mark = performance.now();
    const lap = (what: string) => {
      console.log(`seed ${what}: ${(performance.now() - mark).toFixed(0)} ms`);
      mark = performance.now();
    };
    await seedRewards(trx, {
      tag: 9,
      programId: background,
      retailerId: A.id,
      shopIds: [CEDAR1, CEDAR2],
      count: 6_000,
    });
    lap('rewards');
    await seedComplaints(trx, {
      tag: 9,
      programId: background,
      managerId: MANAGER_A,
      supportId: SUPPORT,
      now: h.clock.now(),
    });
    lap('complaints');
    await seedCases(trx, { programId: background, cashierId: CASHIER_A, now: h.clock.now() });
    lap('cases');
  });
  await sql`ANALYZE`.execute(db);
}

describe('P05-12: the wallet reads a page in a fixed number of queries', () => {
  it('0, 1, 20, 100 and 500 programs (0, 1, 16, 80 and 400 rewards) in mixed states: every program and reward reached, constant queries per page', async () => {
    const customer = await sessionFor(CUSTOMER_1);
    const now = h.clock.now();
    const results: string[] = [];
    let made = 0;
    for (const target of [0, 1, 20, 100, 500]) {
      if (target > made) {
        await seedWalletPrograms(made, target, now);
        made = target;
      }
      const rewardsStored = (
        await db.selectFrom('program_rewards').select('id').where('customer_id', '=', CUSTOMER_1).execute()
      ).length;
      const programsStored = (
        await db
          .selectFrom('program_progress')
          .select('program_id')
          .where('customer_id', '=', CUSTOMER_1)
          .execute()
      ).length;
      const svc = counted();
      const started = performance.now();
      const first = await svc.wallet.wallet(customer, { limit: 50 });
      const ms = performance.now() - started;
      const firstPageQueries = svc.sent.length;
      // Every program and reward is reached by following the cursor.
      const programs: string[] = [...first.programs.map((p) => p.id)];
      const rewards: { id: string; state: string; handover: { reviewId: string } | null }[] = [
        ...first.rewards,
      ];
      let cursor = first.nextCursor;
      while (cursor) {
        const next = await t.r.wallet.wallet(customer, { limit: 50, cursor });
        programs.push(...next.programs.map((p) => p.id));
        rewards.push(...next.rewards);
        cursor = next.nextCursor;
      }
      expect(programs).toHaveLength(programsStored);
      expect(new Set(programs).size).toBe(programsStored);
      expect(rewards).toHaveLength(rewardsStored);
      const states = rewards.reduce<Record<string, number>>(
        (acc, reward) => ({ ...acc, [reward.state]: (acc[reward.state] ?? 0) + 1 }),
        {},
      );
      results.push(
        `rewards=${rewardsStored} programs=${programsStored} firstPageQueries=${firstPageQueries} ms=${ms.toFixed(1)} states=${JSON.stringify(states)} reviews=${rewards.filter((r) => r.handover).length}`,
      );
      expect(firstPageQueries).toBeLessThanOrEqual(1);
    }
    console.log(`wallet:\n${results.join('\n')}`);
    // The page query's plan at 500 programs (400 rewards), among 6,000 other customers' rewards, complaints and reviews.
    await seedWalletBackground();
    const svc = counted();
    await svc.wallet.wallet(customer, {
      limit: 50,
      cursor: (await t.r.wallet.wallet(customer, { limit: 50 })).nextCursor as string,
    });
    const nodes = await plan(svc.sent.at(-1) as CompiledQuery);
    console.log(`plan wallet page 2: ${nodes.join(' > ')}`);
    expect(
      nodes.filter((node) =>
        /^Seq Scan (program_rewards|reward_complaints|reward_cases|reward_collection_attempts)/.test(node),
      ),
    ).toEqual([]);
    // Another customer sees none of it, and cannot use its cursor.
    const other = await sessionFor(SYNTHETIC_PERSONAS['synthetic-customer-2'].userId);
    expect((await t.r.wallet.wallet(other, { limit: 50 })).programs).toHaveLength(0);
    const anyProgram = (
      await db
        .selectFrom('program_progress')
        .select('program_id')
        .where('customer_id', '=', CUSTOMER_1)
        .executeTakeFirstOrThrow()
    ).program_id;
    expect(await code(t.r.wallet.wallet(other, { limit: 50, cursor: `wallet.${anyProgram}` }))).toBe(
      'invalid_request',
    );
  }, 600_000);

  it("exactly 500 earned rewards for one customer (625 programs, 125 each expired, paused, collected and available with an open review) among 6,000 other customers' rewards: every reward once, 1 query for the first page, at most 2 for each later page (owner decision 55, P05-R04)", async () => {
    const customer = await sessionFor(CUSTOMER_1);
    await seedWalletPrograms(0, 625, h.clock.now());
    await seedWalletBackground();
    // What is stored: exactly 500 rewards for this customer, among other customers' rewards.
    const stored = await db
      .selectFrom('program_rewards')
      .select(['id', 'status'])
      .where('customer_id', '=', CUSTOMER_1)
      .execute();
    expect(stored).toHaveLength(500);
    const programsStored = (
      await db
        .selectFrom('program_progress')
        .select('program_id')
        .where('customer_id', '=', CUSTOMER_1)
        .execute()
    ).length;
    expect(programsStored).toBe(625);
    const others = Number(
      (
        await db
          .selectFrom('program_rewards')
          .select((eb) => eb.fn.countAll().as('n'))
          .where('customer_id', '!=', CUSTOMER_1)
          .executeTakeFirstOrThrow()
      ).n,
    );
    expect(others).toBeGreaterThanOrEqual(6_000);

    // The first page: its queries and its time (the first read, then the median of five more).
    const svc = counted();
    let started = performance.now();
    const first = await svc.wallet.wallet(customer, { limit: 50 });
    const firstMs = performance.now() - started;
    const firstPageQueries = svc.sent.length;
    const repeats: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      started = performance.now();
      await t.r.wallet.wallet(customer, { limit: 50 });
      repeats.push(performance.now() - started);
    }
    const median = [...repeats].sort((x, y) => x - y)[2] as number;

    // Every later page, each counted on its own.
    const programs = first.programs.map((p) => p.id);
    const rewards: { id: string; state: string; handover: { reviewId: string } | null }[] = [
      ...first.rewards,
    ];
    const laterQueries: number[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = counted();
      const next = await page.wallet.wallet(customer, { limit: 50, cursor });
      laterQueries.push(page.sent.length);
      programs.push(...next.programs.map((p) => p.id));
      rewards.push(...next.rewards);
      cursor = next.nextCursor;
      expect(laterQueries.length).toBeLessThan(100);
    }
    const ids = rewards.map((reward) => reward.id);
    const distinct = new Set(ids);
    const missing = stored.filter((row) => !distinct.has(row.id)).length;
    const duplicates = ids.length - distinct.size;
    const states = rewards.reduce<Record<string, number>>(
      (acc, reward) => ({ ...acc, [reward.state]: (acc[reward.state] ?? 0) + 1 }),
      {},
    );
    const reviews = rewards.filter((reward) => reward.handover).length;
    console.log(
      `wallet exact (P05-R04, decision 55): rewardsStored=${stored.length} programs=${programsStored} otherCustomersRewards=${others} ` +
        `distinctRewards=${distinct.size} missing=${missing} duplicates=${duplicates} pages=${laterQueries.length + 1} ` +
        `firstPageQueries=${firstPageQueries} laterPageQueries=${JSON.stringify(laterQueries)} ` +
        `firstMs=${firstMs.toFixed(1)} medianMs=${median.toFixed(1)} repeatsMs=${JSON.stringify(repeats.map((ms) => Number(ms.toFixed(1))))} ` +
        `states=${JSON.stringify(states)} reviews=${reviews}`,
    );
    expect(distinct.size).toBe(500);
    expect(missing).toBe(0);
    expect(duplicates).toBe(0);
    expect(new Set(programs).size).toBe(625);
    expect(programs).toHaveLength(625);
    expect(states).toEqual({ expired: 125, paused: 125, collected: 125, available: 125 });
    expect(reviews).toBe(125);
    expect(firstPageQueries).toBeLessThanOrEqual(1);
    expect(Math.max(...laterQueries)).toBeLessThanOrEqual(2);

    // The current and past views (owner decision 66, D4) split the same records, at the same cost.
    const views = { current: [] as string[], past: [] as string[] };
    const viewQueries: Record<string, number[]> = { current: [], past: [] };
    for (const view of ['current', 'past'] as const) {
      let next: string | null = null;
      do {
        const page = counted();
        const read: Awaited<ReturnType<WalletService['wallet']>> = await page.wallet.wallet(customer, {
          limit: 50,
          view,
          ...(next ? { cursor: next } : {}),
        });
        viewQueries[view]?.push(page.sent.length);
        views[view].push(...read.programs.map((p) => p.id));
        next = read.nextCursor;
      } while (next);
      expect(viewQueries[view]?.[0]).toBe(1);
      expect(Math.max(...(viewQueries[view] ?? []))).toBeLessThanOrEqual(2);
    }
    console.log(
      `wallet views: current=${views.current.length} past=${views.past.length} queries=${JSON.stringify(viewQueries)}`,
    );
    expect([...views.current, ...views.past].sort()).toEqual([...programs].sort());
    expect(views.past).toHaveLength(250);

    // The later page query's plan at 500 rewards: index ranges, no sequential scan of the reward tables.
    const second = counted();
    await second.wallet.wallet(customer, { limit: 50, cursor: first.nextCursor as string });
    const nodes = await plan(second.sent.at(-1) as CompiledQuery);
    console.log(`plan wallet page 2 at 500 rewards: ${nodes.join(' > ')}`);
    expect(
      nodes.filter((node) =>
        /^Seq Scan (program_rewards|reward_complaints|reward_cases|reward_collection_attempts)/.test(node),
      ),
    ).toEqual([]);
  }, 600_000);
});

void COMPLAINT_STATES;
void VIEW_OF;

/**
 * Owner decision 53, P05-18: a cursor belongs to one list, view and order, and to the reader's scope.
 * Its anchor's immutable ordering values continue the list even after the anchor changed status.
 */
describe('P05-18: cursor scope and filter integrity', () => {
  const firstCursor = async (read: (cursor?: string) => Promise<{ nextCursor: string | null }>) => {
    const page = await read();
    expect(page.nextCursor).not.toBeNull();
    return page.nextCursor as string;
  };

  it('a cursor of another view, order or list type is refused; so are unknown and malformed ones', async () => {
    const seeded = await seedComplaintQueues(80);
    await seedCases(db, { programId: seeded.cedar, cashierId: CASHIER_A, now: h.clock.now() });
    const manager = await sessionFor(MANAGER_A);
    const agent = await sessionFor(SUPPORT, true);
    const views = ['actionable', 'support', 'rejected', 'appeal_ended', 'resolved'] as const;
    const shopCursor: Record<string, string> = {};
    for (const view of views)
      shopCursor[view] = await firstCursor(async (cursor) =>
        t.r.complaints.listForShop(manager, CEDAR1, view, { limit: 2, ...(cursor ? { cursor } : {}) }),
      );
    // The reported case first: a resolved cursor (newest first) in the actionable view (oldest first).
    expect(shopCursor.resolved?.startsWith('shop-complaints-resolved.')).toBe(true);
    for (const from of views)
      for (const to of views) {
        if (from === to) continue;
        expect(
          await code(
            t.r.complaints.listForShop(manager, CEDAR1, to, { limit: 5, cursor: shopCursor[from] as string }),
          ),
          `${from} cursor in ${to}`,
        ).toBe('invalid_request');
      }
    const supportCursor = {
      open: await firstCursor(() => t.r.complaints.supportQueue(agent, 'open', { limit: 2 })),
      resolved: await firstCursor(() => t.r.complaints.supportQueue(agent, 'resolved', { limit: 2 })),
    };
    expect(
      await code(t.r.complaints.supportQueue(agent, 'resolved', { limit: 5, cursor: supportCursor.open })),
    ).toBe('invalid_request');
    expect(
      await code(t.r.complaints.supportQueue(agent, 'open', { limit: 5, cursor: supportCursor.resolved })),
    ).toBe('invalid_request');
    const caseCursor = {
      open: await firstCursor(() => t.r.cases.list(manager, CEDAR1, 'open', { limit: 2 })),
      resolved: await firstCursor(() => t.r.cases.list(manager, CEDAR1, 'resolved', { limit: 2 })),
    };
    expect(
      await code(t.r.cases.list(manager, CEDAR1, 'resolved', { limit: 5, cursor: caseCursor.open })),
    ).toBe('invalid_request');
    expect(
      await code(t.r.cases.list(manager, CEDAR1, 'open', { limit: 5, cursor: caseCursor.resolved })),
    ).toBe('invalid_request');
    // Another list type: a complaint cursor for the cases, a case cursor for the complaints, support's for
    // the manager's and the manager's for support's.
    expect(
      await code(t.r.cases.list(manager, CEDAR1, 'open', { limit: 5, cursor: shopCursor.actionable })),
    ).toBe('invalid_request');
    expect(
      await code(
        t.r.complaints.listForShop(manager, CEDAR1, 'resolved', { limit: 5, cursor: caseCursor.resolved }),
      ),
    ).toBe('invalid_request');
    expect(
      await code(
        t.r.complaints.listForShop(manager, CEDAR1, 'resolved', { limit: 5, cursor: supportCursor.resolved }),
      ),
    ).toBe('invalid_request');
    expect(
      await code(t.r.complaints.supportQueue(agent, 'resolved', { limit: 5, cursor: shopCursor.resolved })),
    ).toBe('invalid_request');
    // Unknown (the right list, an ID that names nothing in scope) and malformed.
    const unknownId = '00000000-0000-4000-8000-000000000000';
    for (const cursor of [
      `shop-complaints-resolved.${unknownId}`,
      'shop-complaints-resolved.',
      'shop-complaints-resolved',
      (shopCursor.resolved as string).split('.')[1] as string,
      `shop-complaints-resolved.${'x'.repeat(36)}`,
      `${shopCursor.resolved}.extra`,
      'garbage',
    ])
      expect(await code(t.r.complaints.listForShop(manager, CEDAR1, 'resolved', { limit: 5, cursor }))).toBe(
        'invalid_request',
      );
    expect(
      await code(
        t.r.cases.list(manager, CEDAR1, 'open', { limit: 5, cursor: `reward-cases-open.${unknownId}` }),
      ),
    ).toBe('invalid_request');
    // Another shop of the same retailer, and another retailer, with this view's own list name.
    for (const shopId of [CEDAR2, HARBOR1]) {
      const anchor = await db
        .selectFrom('reward_complaints')
        .select('id')
        .where('shop_id', '=', shopId)
        .where('status', 'in', ['upheld', 'closed'])
        .executeTakeFirstOrThrow();
      expect(
        await code(
          t.r.complaints.listForShop(manager, CEDAR1, 'resolved', {
            limit: 5,
            cursor: `shop-complaints-resolved.${anchor.id}`,
          }),
        ),
      ).toBe('invalid_request');
    }
    // The API's contract refuses a malformed cursor before any service runs.
    const { listPageQuery } = await import('@tornaki/contracts');
    expect(listPageQuery.safeParse({ cursor: 'garbage' }).success).toBe(false);
    expect(listPageQuery.safeParse({ cursor: unknownId }).success).toBe(false);
    expect(listPageQuery.safeParse({ cursor: shopCursor.resolved }).success).toBe(true);
  });

  it('an anchor that leaves its view after its page was shown still continues it; every record once', async () => {
    const seeded = await seedComplaintQueues(200);
    await seedCases(db, { programId: seeded.cedar, cashierId: CASHIER_A, now: h.clock.now() });
    const manager = await sessionFor(MANAGER_A);
    // Actionable (oldest first), pages of 4 over ties of 5: the anchor is decided before the next page.
    const before = (await shopComplaints(CEDAR1, 'actionable')).map((row) => row.id);
    const seen: string[] = [];
    let cursor: string | undefined;
    let changed = 0;
    for (;;) {
      const page = await t.r.complaints.listForShop(manager, CEDAR1, 'actionable', {
        limit: 4,
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...page.complaints.map((row) => row.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
      if (changed < 3) {
        const anchor = page.complaints.at(-1)?.id as string;
        await sql`UPDATE reward_complaints SET status = 'upheld', decided_at = now(), decided_by = ${MANAGER_A},
                    decided_by_role = 'manager', decision_reason = 'Decided while paging', version = version + 1,
                    first_responded_at = coalesce(first_responded_at, now())
                  WHERE id = ${anchor}`.execute(db);
        changed += 1;
      }
    }
    expect(changed).toBe(3);
    expect(new Set(seen).size).toBe(seen.length);
    expect([...seen].sort()).toEqual([...before].sort());
    // Open review cases (newest first): the anchor is resolved before the next page.
    const open = (
      await db
        .selectFrom('reward_cases')
        .select('id')
        .where('shop_id', '=', CEDAR1)
        .where('status', '=', 'open')
        .execute()
    ).map((row) => row.id);
    const cases: string[] = [];
    cursor = undefined;
    for (let pages = 0; ; pages += 1) {
      const page = await t.r.cases.list(manager, CEDAR1, 'open', { limit: 9, ...(cursor ? { cursor } : {}) });
      cases.push(...page.cases.map((row) => row.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
      if (pages === 0)
        await sql`UPDATE reward_cases SET status = 'resolved', outcome = 'customer_denied', resolved_at = now()
                  WHERE id = ${page.cases.at(-1)?.id as string}`.execute(db);
    }
    expect(new Set(cases).size).toBe(cases.length);
    expect([...cases].sort()).toEqual([...open].sort());
  });

  it('a page costs the same queries at every position; the first and later pages are counted apart', async () => {
    const seeded = await seedComplaintQueues(400);
    await seedCases(db, { programId: seeded.cedar, cashierId: CASHIER_A, now: h.clock.now() });
    const manager = await sessionFor(MANAGER_A);
    const agent = await sessionFor(SUPPORT, true);
    const lists: Record<
      string,
      (svc: ReturnType<typeof counted>, cursor?: string) => Promise<{ nextCursor: string | null }>
    > = {
      'manager complaints/resolved': (svc, cursor) =>
        svc.complaints.listForShop(manager, CEDAR1, 'resolved', { limit: 5, ...(cursor ? { cursor } : {}) }),
      'manager complaints/actionable': (svc, cursor) =>
        svc.complaints.listForShop(manager, CEDAR1, 'actionable', {
          limit: 20,
          ...(cursor ? { cursor } : {}),
        }),
      'support/open': (svc, cursor) =>
        svc.complaints.supportQueue(agent, 'open', { limit: 5, ...(cursor ? { cursor } : {}) }),
      'manager cases/open': (svc, cursor) =>
        svc.cases.list(manager, CEDAR1, 'open', { limit: 5, ...(cursor ? { cursor } : {}) }),
    };
    const report: string[] = [];
    for (const [name, read] of Object.entries(lists)) {
      const first = counted();
      const page = await read(first);
      expect(page.nextCursor, name).not.toBeNull();
      const second = counted();
      const next = await read(second, page.nextCursor as string);
      expect(next.nextCursor, name).not.toBeNull();
      const third = counted();
      await read(third, next.nextCursor as string);
      report.push(`${name}: first ${first.sent.length}, later ${second.sent.length}, ${third.sent.length}`);
      // Every later page costs the same, wherever it is in the list.
      expect(third.sent.length).toBe(second.sent.length);
    }
    console.log(`queries per page (P05-18): ${report.join('; ')}`);
  });
});
