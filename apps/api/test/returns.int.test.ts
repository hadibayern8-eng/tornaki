import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { reconcileProgress } from '../src/loyalty/ledger.js';
import {
  A,
  CASHIER_A,
  CASHIER_A2,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  MANAGER_A2,
  MANAGER_B,
  OLIVE,
  OLIVE1,
  PHONE_CUSTOMER,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';

/**
 * Phase 05 returns and corrections on real PostgreSQL with a controlled clock (owner decision 51, D1 to
 * D6; review finding P05-01; docs/decisions/0021, sections 3 and 4). Purchases go through the real
 * checkout; returns through the manager's service; the ledger, progress and rewards are read back.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, balanceOf, collect } = t;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

const christmasRoyal = () =>
  published({
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
  });

async function ledgerOf(programId: string, customerId: string) {
  return db
    .selectFrom('ledger_entries')
    .select(['entry_kind', 'quantity', 'source_kind', 'reverses_entry_id', 'program_version', 'shop_id'])
    .where('program_id', '=', programId)
    .where('customer_id', '=', customerId)
    .orderBy('recorded_at')
    .orderBy('id')
    .execute();
}

describe('LED-01: one shared program across two shops, another brand isolated', () => {
  it('a return at Shop 1 recalculates shared progress exactly once under the original rules', async () => {
    const royal = await christmasRoyal();
    const guerlain = await published({
      brandId: OLIVE,
      shopIds: [OLIVE1],
      name: 'Olive visits',
      earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 2000 },
    });
    // A cashier at Olive Crumb for the isolated purchase (synthetic, this test only).
    await db
      .insertInto('role_assignments')
      .values({
        user_id: CASHIER_A2,
        role: 'cashier',
        retailer_id: A.id,
        shop_id: OLIVE1,
        granted_at: h.clock.now(),
      })
      .execute();
    const layla = await sessionFor(CUSTOMER_1);
    await buy({ customer: layla, programs: [{ programId: royal.id, itemCount: 4 }] });
    await buy({
      customer: layla,
      programs: [{ programId: royal.id, itemCount: 4 }],
      cashierId: CASHIER_A2,
      shopId: CEDAR2,
    });
    const last = await buy({ customer: layla, programs: [{ programId: royal.id, itemCount: 3 }] });
    await buy({
      customer: layla,
      currency: 'USD',
      transactionSpendMinor: 2500,
      cashierId: CASHIER_A2,
      shopId: OLIVE1,
    });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(11);
    expect(await balanceOf(guerlain.id, CUSTOMER_1)).toBe(1);
    expect((await rewardOf(royal.id, CUSTOMER_1))?.status).toBe('earned');

    const manager = await sessionFor(MANAGER_A);
    const returnKey = key();
    const body = {
      reason: 'One cup returned unopened',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    };
    const done = await r.returns.recordReturn(manager, CEDAR1, 'sale', last.saleId, returnKey, body);
    expect(done.replayed).toBe(false);
    expect(done.purchase.programs[0]).toMatchObject({
      original: 3,
      returned: 1,
      remaining: 2,
      creditedQuantity: 2,
    });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(10);
    expect(await balanceOf(guerlain.id, CUSTOMER_1)).toBe(1);
    const entries = await ledgerOf(royal.id, CUSTOMER_1);
    const reversals = entries.filter((entry) => entry.entry_kind === 'reversal');
    expect(reversals).toHaveLength(1);
    expect(reversals[0]).toMatchObject({
      quantity: '-1',
      source_kind: 'return',
      program_version: 1,
      shop_id: CEDAR1,
    });
    const earn = await db
      .selectFrom('sale_credits')
      .select('ledger_entry_id')
      .where('sale_id', '=', last.saleId)
      .executeTakeFirstOrThrow();
    expect(reversals[0]?.reverses_entry_id).toBe(earn.ledger_entry_id);
    expect(await reconcileProgress(db)).toEqual([]);
    // Still at the threshold: the reward is untouched.
    expect((await rewardOf(royal.id, CUSTOMER_1))?.status).toBe('earned');

    // A retry with the same key replays; the same key with another body is refused; nothing more is written.
    expect(
      (await r.returns.recordReturn(manager, CEDAR1, 'sale', last.saleId, returnKey, body)).replayed,
    ).toBe(true);
    expect(
      await code(
        r.returns.recordReturn(manager, CEDAR1, 'sale', last.saleId, returnKey, { ...body, reason: 'Other' }),
      ),
    ).toBe('idempotency_key_reused');
    expect((await ledgerOf(royal.id, CUSTOMER_1)).filter((e) => e.entry_kind === 'reversal')).toHaveLength(1);

    // D2: only a manager of the purchasing shop; another shop or retailer answers like a missing purchase.
    const otherShop = await sessionFor(MANAGER_A2);
    expect(await code(r.returns.recordReturn(otherShop, CEDAR2, 'sale', last.saleId, key(), body))).toBe(
      'purchase_not_found',
    );
    expect(await code(r.returns.recordReturn(otherShop, CEDAR1, 'sale', last.saleId, key(), body))).toBe(
      'forbidden',
    );
    const foreign = await sessionFor(MANAGER_B);
    expect(await code(r.returns.detail(foreign, CEDAR1, 'sale', last.saleId))).toBe('forbidden');
    const cashier = await sessionFor(CASHIER_A);
    expect(await code(r.returns.recordReturn(cashier, CEDAR1, 'sale', last.saleId, key(), body))).toBe(
      'forbidden',
    );
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(10);
  });
});

describe('P05-01: cumulative partial returns from purchase inputs', () => {
  it('remembers both 0.50 returns of a 12.99 spend (1 point per whole dollar)', async () => {
    const target = await published({
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    });
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({
      customer,
      currency: 'USD',
      programs: [{ programId: target.id, eligibleSpendMinor: 1299 }],
    });
    expect(await balanceOf(target.id, CUSTOMER_1)).toBe(12);
    const manager = await sessionFor(MANAGER_A);
    const half = {
      reason: 'Half a dollar back',
      full: false,
      returned: { currency: 'USD' as const, programs: [{ programId: target.id, eligibleSpendMinor: 50 }] },
    };
    const first = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), half);
    expect(first.purchase.programs[0]).toMatchObject({ returned: 50, remaining: 1249, creditedQuantity: 12 });
    expect(first.purchase.changes[0]?.lines[0]).toMatchObject({
      outcome: 'unchanged',
      quantityBefore: 12,
      quantityAfter: 12,
    });
    const second = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), half);
    expect(second.purchase.programs[0]).toMatchObject({
      returned: 100,
      remaining: 1199,
      creditedQuantity: 11,
    });
    expect(await balanceOf(target.id, CUSTOMER_1)).toBe(11);
    // Two genuinely separate equal returns (no receipt reference, different keys) both count.
    expect(second.purchase.changes).toHaveLength(2);
    const full = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Rest returned',
      full: true,
    });
    expect(full.purchase.programs[0]).toMatchObject({ remaining: 0, creditedQuantity: 0 });
    expect(await balanceOf(target.id, CUSTOMER_1)).toBe(0);
    expect(await code(r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), half))).toBe(
      'return_exceeds_purchase',
    );
    expect(await reconcileProgress(db)).toEqual([]);
  });

  it('a correction from 2 to 3 items followed by a full return nets to zero', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 2 }] });
    h.clock.advance(1_000);
    const manager = await sessionFor(MANAGER_A);
    const corrected = await r.returns.recordCorrection(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'The cashier entered 2 cups; the POS shows 3',
      actual: { programs: [{ programId: royal.id, itemCount: 3 }] },
    });
    expect(corrected.purchase.programs[0]).toMatchObject({ original: 2, corrected: 3, creditedQuantity: 3 });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(3);
    h.clock.advance(1_000);
    await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'All returned',
      full: true,
    });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(0);
    const kinds = (await ledgerOf(royal.id, CUSTOMER_1)).map((e) => [
      e.entry_kind,
      e.quantity,
      e.source_kind,
    ]);
    expect(kinds).toEqual([
      ['earn', '2', 'sale'],
      ['adjustment', '1', 'manager_correction'],
      ['reversal', '-3', 'return'],
    ]);
    expect(await reconcileProgress(db)).toEqual([]);
  });

  it('visit minimum, several programs on one purchase, a mistaken return compensated', async () => {
    const visits = await published({
      name: 'Cedar visits',
      sharing: 'sharing',
      earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 2000 },
    });
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({
      customer,
      currency: 'USD',
      transactionSpendMinor: 2500,
      programs: [{ programId: royal.id, itemCount: 3 }],
    });
    expect([await balanceOf(visits.id, CUSTOMER_1), await balanceOf(royal.id, CUSTOMER_1)]).toEqual([1, 3]);
    const manager = await sessionFor(MANAGER_A);
    // 5.00 back keeps 20.00, the inclusive minimum: the visit stays; one cup back.
    const kept = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'One cup returned',
      full: false,
      returned: {
        currency: 'USD',
        transactionSpendMinor: 500,
        programs: [{ programId: royal.id, itemCount: 1 }],
      },
    });
    const byId = new Map(kept.purchase.programs.map((p) => [p.programId, p]));
    expect(byId.get(visits.id)).toMatchObject({ remaining: 2000, creditedQuantity: 1 });
    expect(byId.get(royal.id)).toMatchObject({ remaining: 2, creditedQuantity: 2 });
    expect(await balanceOf(visits.id, CUSTOMER_1)).toBe(1);
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(2);
    // One more cent below the minimum removes the visit.
    const below = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Price adjustment refund',
      full: false,
      returned: { currency: 'USD', transactionSpendMinor: 1, programs: [] },
    });
    expect(await balanceOf(visits.id, CUSTOMER_1)).toBe(0);
    // The second return was a mistake: restate it as nothing taken back; the visit comes back.
    const mistaken = below.changeId;
    await r.returns.correctReturn(manager, CEDAR1, 'sale', sale.saleId, mistaken, key(), {
      reason: 'Recorded on the wrong purchase',
      returned: { currency: 'USD', transactionSpendMinor: 0, programs: [] },
    });
    expect(await balanceOf(visits.id, CUSTOMER_1)).toBe(1);
    // The mistaken return and its correction both stay.
    const changes = await db
      .selectFrom('purchase_changes')
      .select(['kind', 'corrects_change_id'])
      .where('sale_id', '=', sale.saleId)
      .orderBy('recorded_at')
      .execute();
    expect(changes.map((c) => c.kind)).toEqual(['return', 'return', 'return_correction']);
    expect(changes[2]?.corrects_change_id).toBe(mistaken);
    // A currency other than the program's is refused, nothing written.
    expect(
      await code(
        r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
          reason: 'Wrong currency',
          full: false,
          returned: { currency: 'LBP', transactionSpendMinor: 100, programs: [] },
        }),
      ),
    ).toBe('currency_mismatch');
    expect(await reconcileProgress(db)).toEqual([]);
  });
});

describe('D1 and D5: ended programs are recorded, never recalculated; corrections only while open', () => {
  it('a return after the program end records the inputs only', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 3 }] });
    h.clock.set(new Date('2027-07-16T08:00:00.000Z'));
    const manager = await sessionFor(MANAGER_A);
    expect(
      await code(
        r.returns.recordCorrection(manager, CEDAR1, 'sale', sale.saleId, key(), {
          reason: 'Late correction',
          actual: { programs: [{ programId: royal.id, itemCount: 4 }] },
        }),
      ),
    ).toBe('program_ended');
    const done = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Returned after the program ended',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 2 }] },
    });
    expect(done.purchase.changes[0]?.lines[0]).toMatchObject({
      outcome: 'program_ended',
      quantityBefore: 3,
      quantityAfter: 3,
    });
    expect(done.purchase.programs[0]).toMatchObject({
      returned: 2,
      remaining: 1,
      creditedQuantity: 3,
      open: false,
    });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(3);
    expect((await ledgerOf(royal.id, CUSTOMER_1)).map((e) => e.entry_kind)).toEqual(['earn']);
  });
});

describe('D3: return evidence and duplicate POS refunds', () => {
  it('requires a POS reference when the purchase has a receipt, and refuses the same refund under another key', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({
      customer,
      programs: [{ programId: royal.id, itemCount: 4 }],
      receiptReference: 'R-1001',
      tillId: 'T1',
    });
    const manager = await sessionFor(MANAGER_A);
    const body = {
      reason: 'Customer returned a cup',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    };
    expect(await code(r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), body))).toBe(
      'pos_reference_required',
    );
    await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      ...body,
      posReference: 'ret-77',
      posTillId: 'T1',
      posBusinessDate: await t.businessDate(),
    });
    expect(
      await code(
        r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
          ...body,
          posReference: 'RET-77',
          posTillId: 'T1',
          posBusinessDate: await t.businessDate(),
        }),
      ),
    ).toBe('pos_return_already_recorded');
    // Another till may issue the same document number (receipt identity scope).
    await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      ...body,
      posReference: 'RET-77',
      posTillId: 'T2',
      posBusinessDate: await t.businessDate(),
    });
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(2);
    const stored = await db.selectFrom('purchase_changes').select(['pos_reference', 'pos_till_id']).execute();
    expect(stored.map((row) => `${row.pos_reference}/${row.pos_till_id}`).sort()).toEqual([
      'RET-77/T1',
      'RET-77/T2',
    ]);
  });
});

describe('D4: a returned promotional purchase keeps its offer consumed', () => {
  it('links the return to the redemption and restores neither the slot nor the per-number use', async () => {
    const royal = await christmasRoyal();
    const offerId = await t.cappedOffer({ cap: 1 });
    const customer = await sessionFor(PHONE_CUSTOMER);
    const cashier = await t.onShift();
    const created = await t.c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: royal.id, itemCount: 2 }],
      offerId,
    } as never);
    const scanned = await t.c.claims.scan({ qrToken: created.qr?.token as string, ip: '198.51.100.9' });
    await t.c.claims.claim(customer, key(), { pendingToken: scanned.pendingToken });
    const approved = await t.c.sales.read(cashier, created.sale.id);
    await t.c.settlement.confirmPaid(cashier, created.sale.id, key(), {
      expectedVersion: approved.version,
      receiptReference: 'R-2002',
    } as never);
    const manager = await sessionFor(MANAGER_A);
    const done = await r.returns.recordReturn(manager, CEDAR1, 'sale', created.sale.id, key(), {
      reason: 'Everything returned',
      full: true,
      posReference: 'RET-2002',
      posBusinessDate: await t.businessDate(),
    });
    expect(done.purchase.purchase.promotional).toBe(true);
    expect(done.purchase.changes[0]?.redemptionLinked).toBe(true);
    const redemption = await db
      .selectFrom('redemptions')
      .select(['status'])
      .where('sale_id', '=', created.sale.id)
      .executeTakeFirstOrThrow();
    expect(redemption.status).toBe('settled');
    const offer = await db
      .selectFrom('offers')
      .select('global_remaining')
      .where('id', '=', offerId)
      .executeTakeFirstOrThrow();
    expect(offer.global_remaining).toBe(0);
    expect(await balanceOf(royal.id, PHONE_CUSTOMER)).toBe(0);
  });
});

describe('Return policies and returns after collection (I2, D6)', () => {
  it('honor keeps an uncollected reward; pause pauses it, cancels a live hold, and resumes on requalifying', async () => {
    const honor = await christmasRoyal();
    const pause = await published({ name: 'Pause card', returnPolicy: 'pause_until_requalified' });
    const customer = await sessionFor(CUSTOMER_1);
    const a = await buy({ customer, programs: [{ programId: honor.id, itemCount: 10 }] });
    const b = await buy({ customer, programs: [{ programId: pause.id, itemCount: 10 }] });
    const manager = await sessionFor(MANAGER_A);
    const cashier = await sessionFor(CASHIER_A);
    // A live collection hold on the pause card.
    const reward = await rewardOf(pause.id, CUSTOMER_1);
    const shown = await r.collection.issueCode(customer, reward?.id as string, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const one = (programId: string) => ({
      reason: 'One returned',
      full: false,
      returned: { programs: [{ programId, itemCount: 1 }] },
    });
    const honored = await r.returns.recordReturn(manager, CEDAR1, 'sale', a.saleId, key(), one(honor.id));
    expect(honored.purchase.changes[0]?.lines[0]?.rewardEffect).toBe('honored');
    expect((await rewardOf(honor.id, CUSTOMER_1))?.status).toBe('earned');
    const paused = await r.returns.recordReturn(manager, CEDAR1, 'sale', b.saleId, key(), one(pause.id));
    expect(paused.purchase.changes[0]?.lines[0]?.rewardEffect).toBe('paused');
    expect((await rewardOf(pause.id, CUSTOMER_1))?.status).toBe('paused');
    expect((await r.collection.status(cashier, attempt.attemptId)).status).toBe('cancelled');
    expect(await code(r.collection.issueCode(customer, reward?.id as string, key()))).toBe('reward_paused');
    // One more qualifying cup before the end: collectable again, still one reward.
    await buy({ customer, programs: [{ programId: pause.id, itemCount: 1 }] });
    expect((await rewardOf(pause.id, CUSTOMER_1))?.status).toBe('earned');
    expect(
      await db.selectFrom('program_rewards').select('id').where('program_id', '=', pause.id).execute(),
    ).toHaveLength(1);
  });

  it('a return below the threshold after collection opens one review case; the manager records the outcome', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    const reward = await rewardOf(royal.id, CUSTOMER_1);
    await collect({ customer, rewardId: reward?.id as string, cashier: await sessionFor(CASHIER_A) });
    const manager = await sessionFor(MANAGER_A);
    const done = await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Two cups returned after the gift',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 2 }] },
    });
    expect(done.purchase.changes[0]?.lines[0]?.rewardEffect).toBe('review_opened');
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(8);
    expect((await rewardOf(royal.id, CUSTOMER_1))?.status).toBe('collected');
    const open = await r.cases.list(manager, CEDAR1, 'open', { limit: 50 });
    expect(open.cases).toHaveLength(1);
    expect(open.cases[0]).toMatchObject({
      kind: 'post_collection_return',
      purchase: { returnReason: 'Two cups returned after the gift' },
    });
    expect(JSON.stringify(open)).not.toMatch(/Synthetic Customer|\+1202/);
    expect(
      await code(
        r.cases.resolve(manager, CEDAR1, open.cases[0]?.id as string, key(), {
          outcome: 'manager_released',
          reason: 'x',
        }),
      ),
    ).toBe('outcome_not_allowed');
    await r.cases.resolve(manager, CEDAR1, open.cases[0]?.id as string, key(), {
      outcome: 'kept_by_customer',
      reason: 'Gift kept; no further action',
    });
    const seen = await r.wallet.reward(customer, reward?.id as string);
    expect(seen.cases[0]).toMatchObject({
      outcome: 'kept_by_customer',
      reason: 'Gift kept; no further action',
    });
    // No penalty: a further return records normally and opens no second case for that change only.
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(8);
  });
});

describe('Concurrency: purchase-level serialization (P05-01, DB-01)', () => {
  it('two returns racing on one purchase apply serially; an excessive pair leaves one refused and nothing half-written', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 3 }] });
    const manager = await sessionFor(MANAGER_A);
    const two = {
      reason: 'Two returned',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 2 }] },
    };
    const release = await t.hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [sale.saleId]);
    const first = r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), two);
    const second = r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), two);
    await t.blocked(2);
    await release();
    const results = await Promise.allSettled([first, second]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(await code(Promise.reject(failed.reason))).toBe('return_exceeds_purchase');
    expect(await balanceOf(royal.id, CUSTOMER_1)).toBe(1);
    expect(await db.selectFrom('purchase_changes').select('id').execute()).toHaveLength(1);
    const { rows } = await sql<{ n: number }>`SELECT count(*)::int AS n FROM purchase_change_lines`.execute(
      db,
    );
    expect(rows[0]?.n).toBe(1);
    expect(await reconcileProgress(db)).toEqual([]);
  });

  it('a return racing a correction on the same purchase: both apply in order; the total is exact', async () => {
    const royal = await christmasRoyal();
    const customer = await sessionFor(CUSTOMER_2);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 2 }] });
    const manager = await sessionFor(MANAGER_A);
    const release = await t.hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [sale.saleId]);
    const correction = r.returns.recordCorrection(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Three cups in the POS',
      actual: { programs: [{ programId: royal.id, itemCount: 3 }] },
    });
    const ret = r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'One returned',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    });
    await t.blocked(2);
    await release();
    await Promise.all([correction, ret]);
    expect(await balanceOf(royal.id, CUSTOMER_2)).toBe(2);
    expect(await reconcileProgress(db)).toEqual([]);
  });
});
