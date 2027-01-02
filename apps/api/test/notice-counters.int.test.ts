import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { noticesSeenRequest } from '@tornaki/contracts';
import { laterCounters, readNoticeCounters, readNoticesPage } from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import { deliverRewardNotices } from '../../worker/src/checkout.js';
import { deliverPhase05Notices } from '../../worker/src/rewards.js';
import {
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';

/**
 * Whether there are notices a customer has not been shown (owner decision 87, C8-D06 to D08) on real PostgreSQL, with
 * the real worker and the real reads. Every race is staged with locks, never by timing. Synthetic data only.
 */
const t = createRewardsHarness(30);
const { h, db, r, pool, reset, paidRetailerA, published, sessionFor, buy } = t;
beforeEach(async () => {
  await reset();
  await paidRetailerA();
});
afterAll(async () => {
  await db.destroy();
});

const read = (who: Principal, limit = 50) => r.wallet.notices(who, { limit });
const counters = async (who: Principal) => readNoticeCounters(await read(who, 1));
/** `count` returns of the customer, each waiting in the outbox for a worker. */
async function waiting(customerId: string, programId: string, count: number) {
  const { saleId } = await buy({
    customer: await sessionFor(customerId),
    programs: [{ programId, itemCount: count + 1 }],
  });
  const first = await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
    reason: 'Returned at the till',
    full: false,
    returned: { programs: [{ programId, itemCount: 1 }] },
  } as never);
  const payload = JSON.stringify({ customerId, changeId: first.changeId });
  for (let i = 1; i < count; i += 1)
    await db.insertInto('outbox').values({ topic: 'loyalty.return_recorded', payload }).execute();
}
const deliver = async (limit?: number) => {
  await deliverRewardNotices(db, h.clock, limit);
  return deliverPhase05Notices(db, h.clock, limit);
};
const LOCK = 'SELECT 1 FROM customer_notice_counters WHERE customer_id = $1 FOR UPDATE';

describe('what is new', () => {
  it('nothing without a notice; each delivery counts once; the list shown makes all of them seen', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    expect(await counters(customer)).toEqual({ arrived: 0, seen: 0 });
    expect(await r.wallet.noticesSeen(customer, 0)).toEqual({ arrived: 0, seen: 0 });
    await waiting(CUSTOMER_1, program.id, 30);
    // And one more: the purchase they came from earned the reward.
    await deliver(100);
    // Reading, also of all of them, changes nothing: only the report that the list was shown does.
    const shown = await read(customer, 20);
    expect(readNoticesPage(shown)?.nextCursor).not.toBeNull();
    expect(await counters(customer)).toEqual({ arrived: 31, seen: 0 });
    expect(await r.wallet.noticesSeen(customer, shown.arrived)).toEqual({ arrived: 31, seen: 31 });
    // Nothing is left to deliver, and nothing is counted again.
    expect(await deliver(100)).toBe(0);
    expect(await counters(customer)).toEqual({ arrived: 31, seen: 31 });
  });

  it('an event that comes back after its delivery stores nothing and counts nothing', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 2);
    await deliver();
    await sql`UPDATE outbox SET published_at = NULL, next_attempt_at = NULL WHERE topic = 'loyalty.return_recorded'`.execute(
      db,
    );
    expect(await deliver()).toBe(2);
    expect(await counters(await sessionFor(CUSTOMER_1))).toEqual({ arrived: 2, seen: 0 });
  });

  it('a notice dated earlier and committed after the list was shown stays new, and so does one of the same time', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 1);
    await deliver();
    const customer = await sessionFor(CUSTOMER_1);
    await r.wallet.noticesSeen(customer, (await read(customer)).arrived);
    const { rows } = await sql<{ delivered_at: Date }>`SELECT delivered_at FROM customer_notices`.execute(db);
    for (const earlier of [5_000, 0])
      await sql`
        INSERT INTO customer_notices (customer_id, retailer_id, kind, change_id, outbox_event_id, delivered_at)
        SELECT customer_id, retailer_id, kind, change_id, gen_random_uuid(),
               ${new Date((rows[0]?.delivered_at.getTime() ?? 0) - earlier)}
          FROM customer_notices LIMIT 1`.execute(db);
    expect(await counters(customer)).toEqual({ arrived: 3, seen: 1 });
  });
});

describe('at the same time', () => {
  it('two workers, two customers: every notice delivered and counted once, and nobody waits for ever', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 30);
    await waiting(CUSTOMER_2, program.id, 30);
    const delivered = await Promise.all(
      Array.from({ length: 4 }, () => deliverPhase05Notices(db, h.clock, 20)),
    );
    expect(delivered.reduce((sum, count) => sum + count, 0)).toBe(60);
    for (const id of [CUSTOMER_1, CUSTOMER_2]) {
      const who = await sessionFor(id);
      expect(await counters(who)).toEqual({ arrived: 30, seen: 0 });
      expect((await read(who)).notices).toHaveLength(30);
    }
  });

  it('a delivery between the read and its report stays new', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 2);
    await deliver();
    const customer = await sessionFor(CUSTOMER_1);
    const shown = await read(customer);
    await waiting(CUSTOMER_1, program.id, 1);
    await deliver();
    expect(await r.wallet.noticesSeen(customer, shown.arrived)).toEqual({ arrived: 3, seen: 2 });
  });

  it('a delivery not committed yet is in neither the list nor the number; a report waits for it and leaves it new', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 1);
    await deliver();
    const customer = await sessionFor(CUSTOMER_1);
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO customer_notices (customer_id, retailer_id, kind, change_id, outbox_event_id, delivered_at)
       SELECT customer_id, retailer_id, kind, change_id, gen_random_uuid(), delivered_at FROM customer_notices`,
    );
    const shown = await read(customer);
    expect([shown.notices.length, shown.arrived]).toEqual([1, 1]);
    const report = r.wallet.noticesSeen(customer, shown.arrived);
    await t.blocked(1);
    await client.query('COMMIT');
    client.release();
    expect(await report).toEqual({ arrived: 2, seen: 1 });
  });

  it('the list and its number are of one moment, also when notices arrive between the two reads', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    await waiting(CUSTOMER_1, program.id, 40);
    const [, ...pages] = await Promise.all([
      deliverPhase05Notices(db, h.clock, 50),
      ...Array.from({ length: 25 }, () => read(customer)),
    ]);
    for (const page of pages) expect(page.arrived).toBe(page.notices.length);
    expect((await read(customer)).arrived).toBe(40);
  });

  it('two phones: the later report wins whatever their order, and the other phone learns it at its next read', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 3);
    await deliver();
    const [one, two] = [await sessionFor(CUSTOMER_1), await sessionFor(CUSTOMER_1)];
    const old = await read(one);
    await waiting(CUSTOMER_1, program.id, 2);
    await deliver();
    const recent = await read(two);
    const release = await t.hold(LOCK, [CUSTOMER_1]);
    const reports = [r.wallet.noticesSeen(two, recent.arrived), r.wallet.noticesSeen(one, old.arrived)];
    await t.blocked(2);
    await release();
    await Promise.all(reports);
    expect(await counters(one)).toEqual({ arrived: 5, seen: 5 });
    // The older one again, later: nothing goes back.
    expect(await r.wallet.noticesSeen(one, old.arrived)).toEqual({ arrived: 5, seen: 5 });
  });
});

describe('what is refused', () => {
  it('a number that never arrived, for this account or for one without notices; nothing of another account', async () => {
    const program = await published();
    await waiting(CUSTOMER_1, program.id, 2);
    await deliver();
    const [one, two] = [await sessionFor(CUSTOMER_1), await sessionFor(CUSTOMER_2)];
    expect(await code(r.wallet.noticesSeen(one, 3))).toBe('invalid_request');
    expect(await code(r.wallet.noticesSeen(two, 2))).toBe('invalid_request');
    expect(await counters(one)).toEqual({ arrived: 2, seen: 0 });
    expect(await counters(two)).toEqual({ arrived: 0, seen: 0 });
  });

  it('every body but one whole number from zero', () => {
    for (const body of [
      undefined,
      null,
      {},
      [],
      { arrived: -1 },
      { arrived: 1.5 },
      { arrived: '1' },
      { arrived: null },
      { arrived: 2 ** 53 },
      { arrived: 1, customerId: CUSTOMER_2 },
    ])
      expect(noticesSeenRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    expect(noticesSeenRequest.safeParse({ arrived: 0 }).success).toBe(true);
  });

  it('answers in any order end at the later numbers', async () => {
    const answers = [
      { arrived: 3, seen: 0 },
      { arrived: 5, seen: 3 },
      { arrived: 4, seen: 3 },
    ];
    for (const order of [answers, [...answers].reverse()])
      expect(order.reduce(laterCounters, null as never)).toEqual({ arrived: 5, seen: 3 });
  });
});
