import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Kysely, PostgresDialect, sql, type CompiledQuery } from 'kysely';
import type { Database } from '@tornaki/db';
import { readHistoryPage, readPurchaseRecord, type HistoryRecord, type RecordKind } from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import { WalletService } from '../src/wallet/wallet.service.js';
import {
  A,
  CASHIER_A,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  SYNTHETIC_PNG,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';
import { seedOutagePurchases, seedPurchases, seedReturns } from './support/volume.js';

/**
 * The customer's history and one purchase of it (owner decision 82) on real PostgreSQL. Every answer is also
 * read by the check the app uses (`@tornaki/domain`), so what the API sends is what the app accepts. The cost of
 * the reads is measured on 5,000 synthetic records.
 */
const t = createRewardsHarness();
const { h, db, c, r, pool, reset, paidRetailerA, published, sessionFor, buy } = t;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});
afterAll(async () => {
  await db.destroy();
});

/** The whole history through the app's own reader, page by page. */
async function history(customer: Principal, limit = 50, wallet = r.wallet): Promise<HistoryRecord[]> {
  const all: HistoryRecord[] = [];
  let cursor: string | undefined;
  for (let pages = 0; pages < 200; pages += 1) {
    const page = readHistoryPage(await wallet.history(customer, { limit, ...(cursor ? { cursor } : {}) }));
    if (!page) throw new Error('the app refuses this page');
    all.push(...page.records);
    if (page.nextCursor === null) return all;
    cursor = page.nextCursor;
  }
  throw new Error('the history does not end');
}

async function record(customer: Principal, kind: RecordKind, id: string) {
  const answer = await r.wallet.purchaseRecord(customer, kind, id);
  const read = readPurchaseRecord(answer, { kind, id });
  if (!read) throw new Error(`the app refuses this purchase: ${JSON.stringify(answer)}`);
  return read;
}

const one = (rows: HistoryRecord[], kind: string) => {
  const found = rows.filter((row) => row.kind === kind);
  expect(found, kind).toHaveLength(1);
  return found[0] as HistoryRecord;
};

/** A purchase with an offer, approved and waiting for its payment. */
async function offerPurchase(programId: string, offerId: string) {
  const cashier = await t.onShift();
  const created = await c.sales.create(cashier, CEDAR1, key(), {
    programs: [{ programId, itemCount: 2 }],
    offerId,
  } as never);
  const { pendingToken } = await c.claims.scan({ qrToken: created.qr?.token as string, ip: '198.51.100.9' });
  await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
  const { version } = await c.sales.read(cashier, created.sale.id);
  return { cashier, id: created.sale.id, version };
}

/** An outage purchase made `now`, sent two minutes later and approved three hours after that. */
async function outagePurchase(programId: string, itemCount = 1) {
  const purchasedAt = h.clock.now();
  await db
    .insertInto('service_outages')
    .values({
      started_at: new Date(purchasedAt.getTime() - 60_000),
      restored_at: new Date(purchasedAt.getTime() + 60_000),
      created_at: purchasedAt,
    })
    .execute();
  h.clock.advance(2 * 60_000);
  const { claim } = await c.outage.submit(await sessionFor(CUSTOMER_1), key(), {
    shopId: CEDAR1,
    purchasedAt: purchasedAt.toISOString(),
    receiptReference: 'OUT-1',
    evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
  });
  h.clock.advance(3 * 3_600_000);
  await c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claim.id, key(), {
    expectedVersion: 1,
    decision: 'approve',
    reason: 'Matched POS',
    inputs: { programs: [{ programId, itemCount }] },
  });
  return { id: claim.id, purchasedAt };
}

const returned = async (saleId: string, programId: string, itemCount: number, extra = {}) =>
  r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
    reason: 'One cup returned',
    full: false,
    returned: { programs: [{ programId, itemCount }] },
    ...extra,
  });

describe('the list says what each record is and what it opens', () => {
  it('all eight kinds, each with its zone, its own details and no staff or internal fact', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    const first = await buy({ customer, programs: [{ programId: program.id, itemCount: 9 }] });
    h.clock.advance(1_000);
    const back = await returned(first.saleId, program.id, 1, {
      posReference: 'RF-SECRET',
      posBusinessDate: await t.businessDate(),
    });
    h.clock.advance(1_000);
    await r.returns.correctReturn(manager, CEDAR1, 'sale', first.saleId, back.changeId, key(), {
      reason: 'It was kept',
      returned: { programs: [{ programId: program.id, itemCount: 0 }] },
    });
    h.clock.advance(1_000);
    await r.returns.recordCorrection(manager, CEDAR1, 'sale', first.saleId, key(), {
      reason: 'Ten, not nine',
      actual: { programs: [{ programId: program.id, itemCount: 10 }] },
    });
    const reward = await t.rewardOf(program.id, CUSTOMER_1);
    h.clock.advance(1_000);
    const outage = await outagePurchase(program.id);
    await r.complaints.file(await sessionFor(CUSTOMER_1), reward?.id as string, key(), {
      shopId: CEDAR1,
      description: 'Refused at the till',
    });
    h.clock.advance(1_000);
    await t.collect({
      customer: await sessionFor(CUSTOMER_1),
      rewardId: reward?.id as string,
      cashier: await t.onShift(),
    });

    const raw = await r.wallet.history(await sessionFor(CUSTOMER_1), { limit: 50 });
    const rows = await history(await sessionFor(CUSTOMER_1));
    expect(rows.map((row) => row.kind).sort()).toEqual(
      [
        'complaint',
        'correction',
        'outage_purchase',
        'purchase',
        'return',
        'return_correction',
        'reward_collected',
        'reward_earned',
      ].sort(),
    );
    const sale = { kind: 'sale', id: first.saleId };
    expect(one(rows, 'purchase')).toMatchObject({ state: 'complete', purchase: sale, fullReturn: null });
    expect(one(rows, 'return')).toMatchObject({ purchase: sale, fullReturn: false, state: null });
    expect(one(rows, 'return_correction')).toMatchObject({ purchase: sale, fullReturn: null });
    expect(one(rows, 'correction')).toMatchObject({ purchase: sale, detail: 'Ten, not nine' });
    expect(one(rows, 'outage_purchase')).toMatchObject({
      state: 'complete',
      purchase: { kind: 'outage_claim', id: outage.id },
      purchasedAt: outage.purchasedAt.toISOString(),
    });
    // The collection is known by its attempt; the row opens the reward.
    expect(one(rows, 'reward_collected')).toMatchObject({ rewardId: reward?.id, purchase: null });
    expect(one(rows, 'reward_collected').id).not.toBe(reward?.id);
    expect(one(rows, 'reward_earned')).toMatchObject({ rewardId: reward?.id, shop: null });
    expect(rows.every((row) => row.timeZone === 'Asia/Beirut')).toBe(true);
    // Every field of before is still there, unchanged, for the website and earlier apps.
    for (const item of raw.items)
      expect(Object.keys(item).slice(0, 7)).toEqual([
        'kind',
        'id',
        'at',
        'shop',
        'program',
        'detail',
        'reference',
      ]);

    const answers = JSON.stringify([
      raw,
      await r.wallet.purchaseRecord(await sessionFor(CUSTOMER_1), 'sale', first.saleId),
      await r.wallet.purchaseRecord(await sessionFor(CUSTOMER_1), 'outage_claim', outage.id),
    ]);
    for (const secret of [
      'RF-SECRET',
      MANAGER_A,
      CASHIER_A,
      'token',
      'digest',
      'recorded_by',
      'evidence',
      'till',
    ])
      expect(answers, secret).not.toContain(secret);
  });

  it('waiting for payment, completed and cancelled, as the server holds them, in one row each', async () => {
    const program = await published();
    const offer = await t.cappedOffer({ cap: 5 });
    const paid = await offerPurchase(program.id, offer);
    h.clock.advance(1_000);
    const customer = await sessionFor(CUSTOMER_2);
    expect(one(await history(customer), 'purchase').state).toBe('waiting');
    const waiting = await record(customer, 'sale', paid.id);
    expect(waiting).toMatchObject({
      state: 'waiting',
      settledAt: null,
      cancelledAt: null,
      offer: { title: 'Synthetic first-coffee offer', valueMinor: 500, currency: 'USD' },
      programs: [{ status: 'provisional', quantity: 2, balanceBefore: null, balanceAfter: null }],
    });
    const settledAt = h.clock.now().toISOString();
    await c.settlement.confirmPaid(paid.cashier, paid.id, key(), {
      expectedVersion: paid.version,
      receiptReference: 'R-1',
    });
    expect(one(await history(customer), 'purchase').state).toBe('complete');
    expect(await record(customer, 'sale', paid.id)).toMatchObject({
      state: 'complete',
      settledAt,
      receiptReference: 'R-1',
      programs: [{ status: 'credited', balanceBefore: 0, balanceAfter: 2 }],
    });
  });

  it('a cancelled purchase stays in the history, says when, and never shows a balance', async () => {
    const program = await published();
    const sale = await offerPurchase(program.id, await t.cappedOffer({ cap: 5 }));
    h.clock.advance(60_000);
    await c.settlement.void(sale.cashier, sale.id, key(), {
      expectedVersion: sale.version,
      reason: 'payment_failed',
    });
    const customer = await sessionFor(CUSTOMER_2);
    expect(one(await history(customer), 'purchase').state).toBe('cancelled');
    expect(await record(customer, 'sale', sale.id)).toMatchObject({
      state: 'cancelled',
      cancelledAt: h.clock.now().toISOString(),
      settledAt: null,
      programs: [{ status: 'cancelled', balanceAfter: null, rewardId: null }],
      changes: [],
    });
  });

  it('an ordinary purchase is complete, without any claim that its payment was confirmed', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    expect(await record(customer, 'sale', saleId)).toMatchObject({ state: 'complete', settledAt: null });
  });
});

describe('one purchase', () => {
  it('several programs: the original and today’s count, partial and full returns, a correction of a return', async () => {
    const stamps = await published({ name: 'Royal' });
    const visits = await published({
      name: 'Visits',
      earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 2000 },
    });
    const customer = await sessionFor(CUSTOMER_1);
    const manager = await sessionFor(MANAGER_A);
    await buy({ customer, programs: [{ programId: stamps.id, itemCount: 7 }] });
    const { saleId } = await buy({
      customer,
      currency: 'USD',
      transactionSpendMinor: 2500,
      programs: [{ programId: stamps.id, itemCount: 3 }],
    });
    const fresh = await record(customer, 'sale', saleId);
    expect(fresh.amount).toEqual({ minor: 2500, currency: 'USD' });
    const of = (whole: typeof fresh, id: string) => whole.programs.find((entry) => entry.programId === id);
    expect(of(fresh, stamps.id)).toMatchObject({
      counted: 3,
      quantity: 3,
      balanceBefore: 7,
      balanceAfter: 10,
      completedNow: true,
      countsNow: null,
    });
    expect(of(fresh, visits.id)).toMatchObject({
      counted: 2500,
      quantity: 1,
      balanceBefore: 0,
      balanceAfter: 1,
    });

    h.clock.advance(1_000);
    const partial = await r.returns.recordReturn(manager, CEDAR1, 'sale', saleId, key(), {
      reason: 'One cup returned',
      full: false,
      returned: {
        currency: 'USD',
        transactionSpendMinor: 500,
        programs: [{ programId: stamps.id, itemCount: 1 }],
      },
    });
    h.clock.advance(1_000);
    await r.returns.correctReturn(manager, CEDAR1, 'sale', saleId, partial.changeId, key(), {
      reason: 'It was kept',
      returned: {
        currency: 'USD',
        transactionSpendMinor: 500,
        programs: [{ programId: stamps.id, itemCount: 0 }],
      },
    });
    h.clock.advance(1_000);
    await r.returns.recordReturn(manager, CEDAR1, 'sale', saleId, key(), { reason: 'All of it', full: true });

    const after = await record(customer, 'sale', saleId);
    // What the purchase first counted for stays as it was recorded; what it counts now stands beside it.
    expect(of(after, stamps.id)).toMatchObject({
      quantity: 3,
      balanceBefore: 7,
      balanceAfter: 10,
      countsNow: 0,
    });
    expect(after.changes.map((change) => [change.kind, change.fullReturn])).toEqual([
      ['return', false],
      ['return_correction', null],
      ['return', true],
    ]);
    expect(after.changes[1]?.corrects).toBe(partial.changeId);
    const line = (index: number, id: string) =>
      after.changes[index]?.lines.find((entry) => entry.programId === id);
    expect(line(0, stamps.id)).toMatchObject({
      delta: 1,
      balanceBefore: 10,
      balanceAfter: 9,
      rewardEffect: 'honored',
    });
    // $20.00 still qualifies for the visit: nothing moved, and no balance is claimed.
    expect(line(0, visits.id)).toMatchObject({ delta: 500, outcome: 'unchanged', balanceAfter: null });
    expect(line(1, stamps.id)).toMatchObject({ delta: -1, balanceBefore: 9, balanceAfter: 10 });
    expect(line(2, stamps.id)).toMatchObject({ delta: 3, balanceBefore: 10, balanceAfter: 7 });
    // Balances agree with the ledger's own projection.
    expect(await t.balanceOf(stamps.id, CUSTOMER_1)).toBe(7);
  });

  it('a reward paused, honored, reviewed after its collection, and an ended program left alone', async () => {
    const pause = await published({ name: 'Pause', returnPolicy: 'pause_until_requalified' });
    const customer = await sessionFor(CUSTOMER_1);
    const first = await buy({ customer, programs: [{ programId: pause.id, itemCount: 10 }] });
    const rewardId = (await t.rewardOf(pause.id, CUSTOMER_1))?.id;
    h.clock.advance(1_000);
    await returned(first.saleId, pause.id, 1);
    let line = (await record(customer, 'sale', first.saleId)).changes[0]?.lines[0];
    expect(line).toMatchObject({ rewardEffect: 'paused', rewardId, review: null });

    const collected = await published({ name: 'Collected' });
    const second = await buy({ customer, programs: [{ programId: collected.id, itemCount: 10 }] });
    const earned = (await t.rewardOf(collected.id, CUSTOMER_1))?.id as string;
    await t.collect({ customer, rewardId: earned, cashier: await t.onShift() });
    h.clock.advance(1_000);
    await returned(second.saleId, collected.id, 2);
    line = (await record(customer, 'sale', second.saleId)).changes[0]?.lines[0];
    expect(line).toMatchObject({
      rewardEffect: 'review_opened',
      rewardId: earned,
      review: { status: 'open' },
    });
    const [open] = await db.selectFrom('reward_cases').select('id').execute();
    await r.cases.resolve(await sessionFor(MANAGER_A), CEDAR1, open?.id as string, key(), {
      outcome: 'kept_by_customer',
      reason: 'Nothing to give back',
    });
    line = (await record(customer, 'sale', second.saleId)).changes[0]?.lines[0];
    expect(line?.review).toMatchObject({
      status: 'resolved',
      outcome: 'kept_by_customer',
      reason: 'Nothing to give back',
    });

    const third = await buy({ customer, programs: [{ programId: pause.id, itemCount: 2 }] });
    h.clock.set('2027-07-16T08:00:00Z');
    await returned(third.saleId, pause.id, 1);
    const again = await sessionFor(CUSTOMER_1);
    line = (await record(again, 'sale', third.saleId)).changes[0]?.lines[0];
    expect(line).toMatchObject({
      outcome: 'program_ended',
      delta: 1,
      balanceBefore: null,
      balanceAfter: null,
    });
  });

  it('decision 82C: one return that pauses one reward and opens the review of another, each its own', async () => {
    const pause = await published({ name: 'Pause', returnPolicy: 'pause_until_requalified' });
    const given = await published({ name: 'Collected' });
    const customer = await sessionFor(CUSTOMER_1);
    const both = (itemCount: number) => [pause, given].map(({ id }) => ({ programId: id, itemCount }));
    const { saleId } = await buy({ customer, programs: both(10) });
    const rewards = new Map<string, string>();
    for (const { id } of [pause, given]) rewards.set(id, (await t.rewardOf(id, CUSTOMER_1))?.id as string);
    await t.collect({ customer, rewardId: rewards.get(given.id) as string, cashier: await t.onShift() });
    h.clock.advance(1_000);
    await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
      reason: 'One of each returned',
      full: false,
      returned: { programs: both(1) },
    });
    const { programs, changes } = await record(customer, 'sale', saleId);
    const lineOf = (id: string) => changes[0]?.lines.find(({ programId }) => programId === id);
    expect(lineOf(pause.id)).toMatchObject({ rewardEffect: 'paused', rewardId: rewards.get(pause.id) });
    expect(lineOf(given.id)).toMatchObject({
      rewardEffect: 'review_opened',
      rewardId: rewards.get(given.id),
      review: { status: 'open' },
    });
    expect(new Map(programs.map(({ programId, rewardId }) => [programId, rewardId]))).toEqual(rewards);
    expect(new Set(rewards.values()).size).toBe(2);
  });

  it('an outage purchase: when it was bought, sent and approved are three times', async () => {
    const program = await published();
    const { id, purchasedAt } = await outagePurchase(program.id, 2);
    const customer = await sessionFor(CUSTOMER_1);
    const found = await record(customer, 'outage_claim', id);
    expect(found).toMatchObject({
      shopName: null,
      receiptReference: 'OUT-1',
      amount: null,
      purchasedAt: purchasedAt.toISOString(),
      claimedAt: new Date(purchasedAt.getTime() + 2 * 60_000).toISOString(),
      approvedAt: h.clock.now().toISOString(),
      programs: [{ quantity: 2, counted: 2, balanceBefore: 0, balanceAfter: 2 }],
    });
    // The list stays ordered by the approval, as before; the purchase's own time stands beside it.
    expect(one(await history(customer), 'outage_purchase')).toMatchObject({
      at: found.approvedAt,
      purchasedAt: found.purchasedAt,
    });
  });

  it('bought before midnight and claimed after it: the purchase keeps its own business date', async () => {
    const program = await published();
    h.clock.set('2027-06-10T20:57:00Z'); // 23:57 in Beirut
    const cashier = await t.onShift();
    const created = await c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
    } as never);
    h.clock.advance(60_000);
    const { pendingToken } = await c.claims.scan({
      qrToken: created.qr?.token as string,
      ip: '198.51.100.8',
    });
    h.clock.set('2027-06-10T21:10:00Z'); // 00:10 the next day
    const customer = await sessionFor(CUSTOMER_1);
    await c.claims.claim(customer, key(), { pendingToken });
    const found = await record(customer, 'sale', created.sale.id);
    expect(found).toMatchObject({
      businessDate: '2027-06-10',
      purchasedAt: '2027-06-10T20:57:00.000Z',
      claimedAt: '2027-06-10T21:10:00.000Z',
    });
    expect(one(await history(customer), 'purchase')).toMatchObject({
      at: found.claimedAt,
      purchasedAt: found.purchasedAt,
    });
  });

  it('history keeps what was true then: names, terms, end and shops, beside today’s names', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    const shopBefore = (await record(customer, 'sale', saleId)).currentShopName;
    await db.updateTable('shops').set({ name: 'Cedar Cup Harbor' }).where('id', '=', CEDAR1).execute();
    const owner = await t.as('synthetic-owner-a');
    await h.programs.correct(owner, A.id, program.id, { name: 'Royal renamed', reason: 'Typo' } as never);
    await h.programs.extend(owner, A.id, program.id, '2027-08-31');
    h.clock.advance(1_000);
    const later = await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });

    const old = await record(customer, 'sale', saleId);
    expect(old).toMatchObject({ shopName: shopBefore, currentShopName: 'Cedar Cup Harbor' });
    expect(old.programs[0]).toMatchObject({
      name: 'Christmas Royal',
      currentName: 'Royal renamed',
      version: 1,
      terms: {
        earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
        rewardTerms: { kind: 'item', description: 'Free coffee', percent: null },
        returnPolicy: 'honor_until_deadline',
        endsAt: '2027-07-15T19:00:00.000Z',
        shopCount: 2,
      },
    });
    const now = await record(customer, 'sale', later.saleId);
    expect(now).toMatchObject({ shopName: 'Cedar Cup Harbor' });
    expect(now.programs[0]).toMatchObject({
      name: 'Royal renamed',
      version: 3,
      terms: { endsAt: '2027-08-31T19:00:00.000Z' },
    });
    // The list names the shop as it is called today.
    expect((await history(customer)).filter((row) => row.kind === 'purchase').map((row) => row.shop)).toEqual(
      ['Cedar Cup Harbor', 'Cedar Cup Harbor'],
    );
  });

  it('belongs to its customer: foreign, missing, of the other kind and unapproved answer alike', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const other = await sessionFor(CUSTOMER_2);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    const outage = await outagePurchase(program.id);
    const missing = '00000000-0000-4000-8000-000000000000';
    const refusals = await Promise.all([
      code(r.wallet.purchaseRecord(other, 'sale', saleId)),
      code(r.wallet.purchaseRecord(other, 'outage_claim', outage.id)),
      code(r.wallet.purchaseRecord(customer, 'sale', missing)),
      code(r.wallet.purchaseRecord(customer, 'outage_claim', saleId)),
      code(r.wallet.purchaseRecord(customer, 'sale', outage.id)),
      code(r.wallet.purchaseRecord(await sessionFor(MANAGER_A), 'sale', saleId)),
    ]);
    expect(new Set(refusals)).toEqual(new Set(['purchase_not_found']));
    expect(await history(other)).toEqual([]);
  });
});

const volume = (count: number, extra: Partial<Parameters<typeof seedPurchases>[1]> = {}) =>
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

describe('a return is called partial or full only when that is known', () => {
  it('some of it still counts, nothing that counted is left, and the whole purchase by the shop’s word', async () => {
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 2 }] });
    const other = await buy({ customer, programs: [{ programId: program.id, itemCount: 2 }] });
    h.clock.advance(1_000);
    await returned(saleId, program.id, 1);
    h.clock.advance(1_000);
    await returned(saleId, program.id, 1);
    await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', other.saleId, key(), {
      reason: 'All of it',
      full: true,
    });
    const told = async (id: string) =>
      (await record(customer, 'sale', id)).changes.map(({ id: change, fullReturn }) => [change, fullReturn]);
    const changes = [...(await told(saleId)), ...(await told(other.saleId))];
    expect(changes.map(([, full]) => full)).toEqual([false, null, true]);
    const { items } = await r.wallet.history(customer, { limit: 50 });
    const listed = new Map(items.map(({ id, fullReturn }) => [id, fullReturn]));
    for (const [id, full] of changes) expect(listed.get(id as string)).toBe(full);
  });
});

describe('pages', () => {
  it('records of one instant and one ID under different kinds are each reached once, at every page size', async () => {
    // Nine purchases at one instant; each also has a change and an outage purchase of the same time and ID.
    const at = h.clock.now();
    const ids = await volume(9, { sameTime: 9 });
    await sql`INSERT INTO purchase_changes (id, retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason,
                requested_inputs, request_digest, operation_key, recorded_by, recorded_at)
              SELECT id, retailer_id, shop_id, 'sale', id, customer_id, 'return', 'Same ID', '{}'::jsonb,
                     encode(sha256(id::text::bytea), 'hex'), 'same-id-' || id, ${MANAGER_A}, ${at}
                FROM sales WHERE id = ANY (${ids}::uuid[])`.execute(db);
    await seedOutagePurchases(db, {
      tag: 3,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId: CUSTOMER_1,
      managerId: MANAGER_A,
      count: 1,
      at,
    });
    await sql`INSERT INTO outage_claims (id, retailer_id, shop_id, customer_id, outage_id, submit_key, purchased_at,
                business_date, receipt_reference, status, submitted_at, inputs, credited, decided_at, decided_by, closed_at)
              SELECT x.id, o.retailer_id, o.shop_id, o.customer_id, o.outage_id, 'same-id-' || x.id, o.purchased_at,
                     o.business_date, 'SAME-' || x.n, 'approved', o.submitted_at, o.inputs, o.credited, ${at}, o.decided_by, ${at}
                FROM outage_claims o, unnest(${ids}::uuid[]) WITH ORDINALITY AS x(id, n)`.execute(db);
    const customer = await sessionFor(CUSTOMER_1);
    for (const limit of [1, 2, 4, 5, 50]) {
      const rows = await history(customer, limit);
      expect(rows, `pages of ${limit}`).toHaveLength(28);
      expect(new Set(rows.map((row) => row.identity)).size).toBe(28);
    }
  });

  it('a purchase that settles and one that arrives between two pages: nothing twice, nothing lost', async () => {
    const program = await published();
    const offer = await t.cappedOffer({ cap: 5 });
    const paid = await offerPurchase(program.id, offer);
    const customer = await sessionFor(CUSTOMER_2);
    await volume(6, { customerId: CUSTOMER_2, at: new Date(h.clock.now().getTime() - 60_000) });
    const first = await r.wallet.history(customer, { limit: 1 });
    expect(first.items[0]).toMatchObject({ id: paid.id, state: 'waiting' });
    h.clock.advance(1_000);
    await c.settlement.confirmPaid(paid.cashier, paid.id, key(), {
      expectedVersion: paid.version,
      receiptReference: 'R-2',
    });
    await volume(1, { tag: 8, customerId: CUSTOMER_2, at: h.clock.now() });
    const rest = await r.wallet.history(customer, { limit: 50, cursor: first.nextCursor as string });
    expect(rest.items).toHaveLength(6);
    expect(rest.items.some((row) => row.id === paid.id)).toBe(false);
    // Settled, it keeps its place: by the time it was claimed.
    expect((await history(customer))[1]).toMatchObject({ id: paid.id, state: 'complete' });
  });
});

describe('the cost of the reads', () => {
  it('5,000 records: a fixed number of queries, and no table read whole', async () => {
    const sales = await volume(3_000, { sameTime: 3 });
    await volume(3_000, { tag: 2, customerId: CUSTOMER_2 });
    await seedReturns(db, { saleIds: sales.slice(0, 1_000), managerId: MANAGER_A, at: h.clock.now() });
    await seedOutagePurchases(db, {
      tag: 1,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId: CUSTOMER_1,
      managerId: MANAGER_A,
      count: 1_000,
      at: h.clock.now(),
    });
    // Most outage purchases are other customers', as in a real table.
    await seedOutagePurchases(db, {
      tag: 2,
      retailerId: A.id,
      shopId: CEDAR1,
      customerId: CUSTOMER_2,
      managerId: MANAGER_A,
      count: 9_000,
      at: h.clock.now(),
    });
    const program = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 6 }] });
    for (let i = 0; i < 5; i += 1) await returned(saleId, program.id, 1);
    await sql`ANALYZE`.execute(db);

    const sent: CompiledQuery[] = [];
    const counting = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: pool as never }),
      log: (event) => {
        if (event.level === 'query') sent.push(event.query);
      },
    });
    const wallet = new WalletService(counting, h.clock, c.authz);
    const measure = async <T>(read: () => Promise<T>) => {
      const times: number[] = [];
      let answer = await read();
      for (let i = 0; i < 15; i += 1) {
        sent.length = 0;
        const started = performance.now();
        answer = await read();
        times.push(performance.now() - started);
      }
      times.sort((a, b) => a - b);
      const reads = sent.filter((query) => /^\s*select/i.test(query.sql));
      const plans: string[] = [];
      for (const query of reads) {
        const { rows } = await pool.query(`EXPLAIN (ANALYZE, BUFFERS) ${query.sql}`, [...query.parameters]);
        plans.push(rows.map((row: Record<string, string>) => row['QUERY PLAN']).join('\n'));
      }
      return { answer, queries: reads.length, median: times[7] as number, plans };
    };
    const first = await measure(() => wallet.history(customer, { limit: 20 }));
    const next = await measure(() =>
      wallet.history(customer, { limit: 20, cursor: first.answer.nextCursor as string }),
    );
    const plain = await measure(() => wallet.purchaseRecord(customer, 'sale', sales[2_000] as string));
    const changed = await measure(() => wallet.purchaseRecord(customer, 'sale', saleId));
    console.log(
      `history cost, 5,006 records: first page ${first.queries} query ${first.median.toFixed(1)} ms; ` +
        `next page ${next.queries} queries ${next.median.toFixed(1)} ms; ` +
        `purchase ${plain.queries} queries ${plain.median.toFixed(1)} ms; ` +
        `with 5 returns ${changed.queries} queries ${changed.median.toFixed(1)} ms`,
    );
    expect([first.queries, next.queries, plain.queries, changed.queries]).toEqual([1, 2, 3, 4]);
    expect(changed.answer.changes).toHaveLength(5);
    // The large tables are reached by their indexes, whatever the number of records.
    for (const { plans } of [first, next, plain, changed])
      for (const plan of plans)
        expect(plan).not.toMatch(/Seq Scan on (claims|sales|purchase_changes|outage_claims)\b/);
  });
});
