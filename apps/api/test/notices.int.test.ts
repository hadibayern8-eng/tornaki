import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Kysely, PostgresDialect, sql, type CompiledQuery } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  isAbout,
  noticeTarget,
  readNoticesPage,
  readPurchaseRecord,
  type NoticeChange,
  type NoticeRecord,
  type RecordKind,
} from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import { WalletService } from '../src/wallet/wallet.service.js';
import { deliverRewardNotices } from '../../worker/src/checkout.js';
import { deliverPhase05Notices } from '../../worker/src/rewards.js';
import {
  A,
  CASHIER_A,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  SUPPORT,
  SYNTHETIC_PNG,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';
import { seedPurchases, seedReturns } from './support/volume.js';

/**
 * What a notice says and opens (owner decision 84, Stage C7.1) on real PostgreSQL, written by the real worker.
 * Every answer is also read by the check the app uses (`@tornaki/domain`). Synthetic data only.
 */
const t = createRewardsHarness();
const { h, db, c, r, pool, reset, paidRetailerA, published, sessionFor, buy } = t;
const MINUTE = 60_000;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});
afterAll(async () => {
  await db.destroy();
});

/** The whole list through the app's own reader, page by page. */
async function notices(customer: Principal, limit = 50): Promise<NoticeRecord[]> {
  const all: NoticeRecord[] = [];
  let cursor: string | undefined;
  for (let pages = 0; pages < 50; pages += 1) {
    const answer = await r.wallet.notices(customer, { limit, ...(cursor ? { cursor } : {}) });
    const page = readNoticesPage(answer, { above: all.length });
    if (!page) throw new Error(`the app refuses this page: ${JSON.stringify(answer)}`);
    all.push(...page.records);
    if (page.nextCursor === null) return all;
    cursor = page.nextCursor;
  }
  throw new Error('the notices do not end');
}
const deliver = async () => {
  await deliverRewardNotices(db, h.clock);
  await deliverPhase05Notices(db, h.clock);
};
/** The changes the notices are about, oldest first: several may have been delivered in one instant. */
const changesOf = async (customer: Principal) =>
  (await notices(customer))
    .flatMap(({ change }) => (change ? [change] : []))
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));

const returned = async (kind: RecordKind, id: string, body: object) =>
  r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, kind, id, key(), {
    reason: 'Returned at the till',
    full: false,
    ...body,
  } as never);
const items = (programId: string, itemCount: number) => ({ programs: [{ programId, itemCount }] });

/** The purchase as the app opens it from the notice, held against what the notice said of its change. */
async function opens(customer: Principal, { id, kind, recordedAt, purchase, fullReturn }: NoticeChange) {
  const answer = await r.wallet.purchaseRecord(customer, purchase.kind, purchase.id);
  const record = readPurchaseRecord(answer, purchase);
  if (!record) throw new Error('the app refuses this purchase');
  const about = (at: string) => isAbout(record, { kind, id, at, purchase, purchasedAt: null, fullReturn });
  return { about, change: record.changes.find((change) => change.id === id), recordedAt };
}

describe('a notice names the change it is about', () => {
  it('a part, all and an unknown extent of a purchase; a correction; a corrected return: each its own', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    const sale = async (itemCount: number) =>
      (await buy({ customer, programs: [{ programId: program.id, itemCount }] })).saleId;
    const [partial, whole, unknown, corrected] = [await sale(3), await sale(1), await sale(1), await sale(2)];
    const part = await returned('sale', partial, { returned: items(program.id, 1) });
    h.clock.advance(1_000);
    await returned('sale', whole, { full: true });
    h.clock.advance(1_000);
    // Everything that counted came back, and nobody recorded whether that was the whole purchase.
    await returned('sale', unknown, { returned: items(program.id, 1) });
    h.clock.advance(1_000);
    await r.returns.recordCorrection(manager, CEDAR1, 'sale', corrected, key(), {
      reason: 'One, not two',
      actual: items(program.id, 1),
    });
    h.clock.advance(1_000);
    await r.returns.correctReturn(manager, CEDAR1, 'sale', partial, part.changeId, key(), {
      reason: 'It was kept',
      returned: items(program.id, 0),
    });
    h.clock.advance(3 * MINUTE);
    await deliver();

    const all = await notices(customer);
    const told = await changesOf(customer);
    expect(told.map(({ kind, fullReturn, purchase }) => [kind, fullReturn, purchase.id])).toEqual([
      ['return', false, partial],
      ['return', true, whole],
      ['return', null, unknown],
      ['correction', null, corrected],
      ['return_correction', null, partial],
    ]);
    const about = all.filter(({ kind }) => kind === 'return_recorded');
    expect(new Set(about.map(({ shop }) => shop))).toEqual(new Set(['Cedar Cup · Shop 1']));
    expect(about.every(({ timeZone }) => timeZone === 'Asia/Beirut')).toBe(true);
    for (const change of told) {
      const page = await opens(customer, change);
      // The same extent as the page of the change and the history say.
      expect(page.change).toMatchObject({ kind: change.kind, fullReturn: change.fullReturn });
      expect(page.about(change.recordedAt)).toBe(true);
    }
  });

  it('C7-R09: a late delivery keeps the time of the change, and only that time opens it', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 2 }] });
    const recordedAt = h.clock.now().toISOString();
    await returned('sale', saleId, { returned: items(program.id, 1) });
    h.clock.advance(3 * MINUTE);
    await deliver();
    const deliveredAt = h.clock.now().toISOString();
    const [notice] = (await notices(customer)).filter(({ change }) => change);
    expect(notice).toMatchObject({ deliveredAt, change: { recordedAt } });
    const page = await opens(customer, notice?.change as NoticeChange);
    expect(page.about(recordedAt)).toBe(true);
    expect(page.about(deliveredAt)).toBe(false);
  });

  it('a return in a program that has ended moves nothing, so its extent is not known', async () => {
    const program = await published();
    const { saleId } = await buy({
      customer: await sessionFor(CUSTOMER_1),
      programs: [{ programId: program.id, itemCount: 2 }],
    });
    h.clock.set('2027-07-16T08:00:00Z');
    await returned('sale', saleId, { returned: items(program.id, 1) });
    await deliver();
    const customer = await sessionFor(CUSTOMER_1);
    const [change] = await changesOf(customer);
    expect(change).toMatchObject({ kind: 'return', fullReturn: null });
    expect((await opens(customer, change as NoticeChange)).change?.lines[0]?.outcome).toBe('program_ended');
  });

  it('a purchase made during an outage is named as one', async () => {
    const program = await published();
    const purchasedAt = h.clock.now();
    const around = (ms: number) => new Date(purchasedAt.getTime() + ms);
    await db
      .insertInto('service_outages')
      .values({ started_at: around(-MINUTE), restored_at: around(MINUTE), created_at: purchasedAt })
      .execute();
    h.clock.advance(2 * MINUTE);
    const { claim } = await c.outage.submit(await sessionFor(CUSTOMER_1), key(), {
      shopId: CEDAR1,
      purchasedAt: purchasedAt.toISOString(),
      receiptReference: 'OUT-1',
      evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
    });
    h.clock.advance(60 * MINUTE);
    await c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Matched POS',
      inputs: items(program.id, 3),
    });
    h.clock.advance(1_000);
    await returned('outage_claim', claim.id, {
      returned: items(program.id, 1),
      posReference: 'RF-1',
      posBusinessDate: await t.businessDate(),
    });
    await deliver();
    const customer = await sessionFor(CUSTOMER_1);
    const [change] = await changesOf(customer);
    expect(change).toMatchObject({ fullReturn: false, purchase: { kind: 'outage_claim', id: claim.id } });
    expect((await opens(customer, change as NoticeChange)).about(change?.recordedAt as string)).toBe(true);
  });
});

describe('every kind leads to its own record', () => {
  it('the eleven kinds, as the worker writes them', async () => {
    const program = await published({ returnPolicy: 'pause_until_requalified' });
    let customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 10 }] });
    const rewardId = (await t.rewardOf(program.id, CUSTOMER_1))?.id as string;
    await deliver();
    const back = await returned('sale', saleId, { returned: items(program.id, 1) });
    await deliver();
    await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    await deliver();

    // A handover the customer never confirmed, closed by the manager.
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    await r.collection.issueQr(cashier, attempt.attemptId, key());
    await r.collection.reportHandover(cashier, attempt.attemptId, key(), {});
    await deliver();
    const open = await db
      .selectFrom('reward_cases')
      .select('id')
      .where('status', '=', 'open')
      .executeTakeFirstOrThrow();
    await r.cases.resolve(manager, CEDAR1, open.id, key(), {
      outcome: 'manager_released',
      reason: 'Still in the shop',
    } as never);
    await deliver();

    // A report the shop answers and rejects, support takes and upholds.
    const report = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused at the till',
    });
    await r.complaints.respond(manager, CEDAR1, report.id, key(), { message: 'We are checking' });
    await r.complaints.decideAsManager(manager, CEDAR1, report.id, key(), {
      outcome: 'rejected',
      reason: 'No refusal recorded',
    });
    await deliver();
    await r.complaints.escalate(customer, report.id, key());
    await r.complaints.supportDecide(await sessionFor(SUPPORT, true), report.id, key(), {
      outcome: 'upheld',
      reason: 'Refused in error',
    });
    await deliver();
    // Support takes another one over by itself, and the customer asks for the deletion of the account.
    await db
      .insertInto('outbox')
      .values({
        topic: 'loyalty.complaint_escalated',
        payload: JSON.stringify({ complaintId: report.id, customerId: CUSTOMER_1 }),
      })
      .execute();
    const { rows: requests } = await sql<{ id: string }>`
      INSERT INTO deletion_requests (user_id, reference, channel, operation_key, status, pending_summary,
                                     verified_at, confirmed_at, acknowledged_at)
      VALUES (${CUSTOMER_1}, 'ABCDEFGH', 'app', 'notices-test-1', 'received', '{}', ${h.clock.now()}, ${h.clock.now()},
              ${h.clock.now()}) RETURNING id`.execute(db);
    await db
      .insertInto('outbox')
      .values({
        topic: 'privacy.deletion_received',
        payload: JSON.stringify({ deletionRequestId: requests[0]?.id, customerId: CUSTOMER_1 }),
      })
      .execute();
    await deliver();

    customer = await sessionFor(CUSTOMER_1);
    const told = new Map((await notices(customer)).map((notice) => [notice.kind, notice]));
    const targets = Object.fromEntries([...told].map(([kind, notice]) => [kind, noticeTarget(notice)]));
    const reward = { kind: 'reward', rewardId };
    const own = { kind: 'report', complaintId: report.id };
    expect(targets).toEqual({
      reward_ready: reward,
      reward_resumed: reward,
      pickup_available: reward,
      reward_paused: reward,
      review_resolved: reward,
      handover_reported: reward,
      complaint_response: own,
      complaint_escalated: own,
      complaint_rejected: own,
      return_recorded: {
        kind: 'change',
        change: expect.objectContaining({ id: back.changeId, purchase: { kind: 'sale', id: saleId } }),
      },
      deletion_received: { kind: 'deletion' },
    });
    for (const [kind, notice] of told) {
      const ofProgram = kind !== 'return_recorded' && kind !== 'deletion_received';
      expect(notice.program, kind).toBe(ofProgram ? 'Christmas Royal' : null);
      expect(notice.timeZone, kind).toBe(kind === 'deletion_received' ? null : 'Asia/Beirut');
    }
    // The deadline is the one that holds now, as on the reward's own page.
    expect(told.get('pickup_available')?.pickupUntil).toBe(
      (await r.wallet.reward(customer, rewardId)).deadline,
    );
  });
});

describe('what the answer never does', () => {
  it('keeps every field of before, and tells nothing of staff, notes or keys', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 2 }] });
    await returned('sale', saleId, {
      returned: items(program.id, 1),
      reason: 'REASON-SECRET',
      posReference: 'RF-SECRET',
      posBusinessDate: await t.businessDate(),
    });
    await deliver();
    const { notices: raw } = await r.wallet.notices(customer, { limit: 50 });
    expect(Object.keys(raw[0] ?? {})).toEqual([
      'id',
      'kind',
      'deliveredAt',
      'rewardId',
      'complaintId',
      'program',
      'complaintReference',
      'pickupUntil',
      'extended',
      'timeZone',
      'shop',
      'change',
    ]);
    expect(Object.keys(raw[0]?.change ?? {})).toEqual(['id', 'kind', 'recordedAt', 'fullReturn', 'purchase']);
    for (const secret of ['SECRET', MANAGER_A, CASHIER_A, CUSTOMER_1, A.id])
      expect(JSON.stringify(raw)).not.toContain(secret);
  });

  it('shows one customer nothing of another, even if a stored notice named their change', async () => {
    const program = await published();
    const { saleId } = await buy({
      customer: await sessionFor(CUSTOMER_1),
      programs: [{ programId: program.id, itemCount: 2 }],
    });
    const { changeId } = await returned('sale', saleId, { returned: items(program.id, 1) });
    await deliver();
    const other = await sessionFor(CUSTOMER_2);
    expect(await notices(other)).toEqual([]);
    await db
      .insertInto('customer_notices')
      .values({
        customer_id: CUSTOMER_2,
        retailer_id: A.id,
        kind: 'return_recorded',
        change_id: changeId,
        outbox_event_id: crypto.randomUUID(),
        delivered_at: h.clock.now(),
      } as never)
      .execute();
    expect(await notices(other)).toMatchObject([{ kind: 'return_recorded', change: null, shop: null }]);
    const [mine] = await notices(await sessionFor(CUSTOMER_1));
    expect(await code(r.wallet.notices(other, { limit: 5, cursor: `notices.${mine?.id}` }))).toBe(
      'invalid_request',
    );
  });
});

/** A return on each of `count` purchases with its notice, delivered in groups of one instant. */
async function seedChangeNotices(customerId: string, tag: number, count: number, sameTime: number) {
  const sales = await seedPurchases(db, {
    tag,
    retailerId: A.id,
    shopId: CEDAR1,
    customerId,
    cashierId: CASHIER_A,
    count,
    at: h.clock.now(),
  });
  const changes = await seedReturns(db, { saleIds: sales, managerId: MANAGER_A, at: h.clock.now() });
  await sql`
    INSERT INTO customer_notices (customer_id, retailer_id, kind, change_id, outbox_event_id, delivered_at)
    SELECT ${customerId}::uuid, ${A.id}::uuid, 'return_recorded', x.id, gen_random_uuid(),
           ${h.clock.now()}::timestamptz - ((x.i / ${sameTime}) || ' seconds')::interval
      FROM unnest(${changes}::uuid[]) WITH ORDINALITY AS x(id, i)`.execute(db);
  // A line for each change, as large as the real table would be. What it names beside the change is not read here.
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`
      INSERT INTO purchase_change_lines (change_id, retailer_id, purchase_credit_id, program_id, inputs_delta,
        quantity_before, quantity_after, outcome)
      SELECT x.id, ${A.id}::uuid, gen_random_uuid(), gen_random_uuid(), '{}'::jsonb, 1, 1, 'unchanged'
        FROM unnest(${changes}::uuid[]) AS x(id)`.execute(trx);
  });
  return changes;
}

describe('pages', () => {
  it('notices of one instant: each once, in one order, whatever the size of the page', async () => {
    const changes = await seedChangeNotices(CUSTOMER_1, 1, 45, 7);
    const customer = await sessionFor(CUSTOMER_1);
    const whole = await notices(customer, 50);
    expect(whole).toHaveLength(45);
    expect(new Set(whole.map(({ change }) => change?.id))).toEqual(new Set(changes));
    for (const limit of [1, 4, 20]) expect(await notices(customer, limit)).toEqual(whole);
  });

  it('3,000 notices of one customer: two queries for a page, whatever its size, and no large table read whole', async () => {
    await seedChangeNotices(CUSTOMER_1, 1, 3_000, 3);
    await seedChangeNotices(CUSTOMER_2, 2, 3_000, 3);
    await sql`ANALYZE`.execute(db);
    const customer = await sessionFor(CUSTOMER_1);
    const sent: CompiledQuery[] = [];
    const counting = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: pool as never }),
      log: (event) => {
        // Not what opens and closes the snapshot both queries share (owner decision 87).
        if (event.level === 'query' && /^\s*(select|with)/i.test(event.query.sql)) sent.push(event.query);
      },
    });
    const wallet = new WalletService(counting, h.clock, c.authz);
    const counts: number[] = [];
    const plans: string[] = [];
    const cost: string[] = [];
    const { nextCursor } = await wallet.notices(customer, { limit: 20 });
    for (const limit of [1, 20, 50]) {
      for (const cursor of [undefined, nextCursor as string]) {
        const times: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          sent.length = 0;
          const started = performance.now();
          await wallet.notices(customer, { limit, ...(cursor ? { cursor } : {}) });
          times.push(performance.now() - started);
        }
        times.sort((a, b) => a - b);
        counts.push(sent.length);
        cost.push(`${limit}${cursor ? ' next' : ''}: ${sent.length} q, ${times[2]?.toFixed(1)} ms`);
        for (const query of sent) {
          const { rows } = await pool.query(`EXPLAIN (ANALYZE, BUFFERS) ${query.sql}`, [...query.parameters]);
          plans.push(rows.map((row: Record<string, string>) => row['QUERY PLAN']).join('\n'));
        }
      }
    }
    console.log(`notices cost, 6,000 stored: ${cost.join('; ')}`);
    console.log(plans[3]);
    // The counters and the page; a next page also looks its place up among the customer's own.
    expect(counts).toEqual([2, 3, 2, 3, 2, 3]);
    for (const plan of plans)
      expect(plan).not.toMatch(/Seq Scan on (customer_notices|purchase_changes|purchase_change_lines)\b/);
  });
});
