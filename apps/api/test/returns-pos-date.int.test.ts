import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { returnRequest } from '@tornaki/contracts';
import { localDateOf, zonedToUtc } from '@tornaki/domain';
import {
  A,
  BEIRUT,
  CASHIER_A2,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  MANAGER_A,
  MANAGER_A2,
  code,
  createRewardsHarness,
  errorBody,
  key,
} from './support/rewards-harness.js';

/**
 * The actual POS refund business date (owner decision 52, D5; P05-13) on real PostgreSQL. A POS refund
 * is one refund within the retailer, the purchasing shop, its own business date, its till and its
 * normalized reference, whichever day Tornaki records it and under whichever key. The form's default
 * is the shop's business date now; an earlier legitimate date is accepted; no maximum return period.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, balanceOf } = t;
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

const card = () =>
  published({
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
  });

async function receiptPurchase(
  input: { receipt?: string; till?: string; shopId?: string; cashierId?: string; at?: Date } = {},
) {
  const program = await card();
  if (input.at) h.clock.set(input.at);
  const customer = await sessionFor(CUSTOMER_1);
  const sale = await buy({
    customer,
    programs: [{ programId: program.id, itemCount: 6 }],
    receiptReference: input.receipt ?? 'R-0042',
    tillId: input.till ?? 'T1',
    shopId: input.shopId,
    cashierId: input.cashierId,
  });
  return { program, saleId: sale.saleId };
}

const oneCup = (programId: string, extra: Record<string, unknown>) => ({
  reason: 'One cup refunded at the till',
  full: false,
  returned: { programs: [{ programId, itemCount: 1 }] },
  ...extra,
});

const stored = () =>
  db
    .selectFrom('purchase_changes')
    .select(['pos_reference', 'pos_till_id', 'pos_business_date', 'pos_date_basis', 'recorded_at'])
    .orderBy('recorded_at')
    .execute();

describe('P05-13: one POS refund is recorded once, by its own business date', () => {
  it('the same refund entered on a later recording day, or under another key, is refused', async () => {
    const { program, saleId } = await receiptPurchase();
    const manager = await sessionFor(MANAGER_A);
    const refundDay = await t.businessDate();
    const first = await r.returns.recordReturn(
      manager,
      CEDAR1,
      'sale',
      saleId,
      key(),
      oneCup(program.id, { posReference: 'RF-0007', posTillId: 'T1', posBusinessDate: refundDay }),
    );
    expect(first.purchase.changes[0]).toMatchObject({
      posReference: 'RF-0007',
      posBusinessDate: refundDay,
      posDateBasis: 'pos_refund',
    });
    // The same day under another key.
    expect(
      await code(
        r.returns.recordReturn(
          manager,
          CEDAR1,
          'sale',
          saleId,
          key(),
          oneCup(program.id, { posReference: 'rf-0007', posTillId: 't1', posBusinessDate: refundDay }),
        ),
      ),
    ).toBe('pos_return_already_recorded');
    // Two days later, entered again with its real refund date.
    h.clock.advance(2 * 24 * 60 * 60_000);
    const later = await sessionFor(MANAGER_A);
    expect(
      await code(
        r.returns.recordReturn(
          later,
          CEDAR1,
          'sale',
          saleId,
          key(),
          oneCup(program.id, { posReference: 'RF-0007', posTillId: 'T1', posBusinessDate: refundDay }),
        ),
      ),
    ).toBe('pos_return_already_recorded');
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(5);
    const rows = await stored();
    expect(rows).toHaveLength(1);
    // The recording timestamp is kept separately from the refund's business date.
    expect(localDateOf(rows[0]?.recorded_at as Date, BEIRUT)).toBe(refundDay);
  });

  it('an earlier legitimate refund date is accepted; a future date or one before the purchase is refused', async () => {
    const { program, saleId } = await receiptPurchase({ at: local('2027-06-10', '12:00') });
    h.clock.set(local('2027-06-14', '09:00'));
    const manager = await sessionFor(MANAGER_A);
    const detail = await r.returns.detail(manager, CEDAR1, 'sale', saleId);
    expect(detail.purchase).toMatchObject({ businessDate: '2027-06-10', shopBusinessDate: '2027-06-14' });
    for (const [date, reason] of [
      ['2027-06-15', 'future'],
      ['2027-06-09', 'before_purchase'],
    ] as const)
      expect(
        await errorBody(
          r.returns.recordReturn(
            manager,
            CEDAR1,
            'sale',
            saleId,
            key(),
            oneCup(program.id, { posReference: 'RF-1', posTillId: 'T1', posBusinessDate: date }),
          ),
        ),
      ).toMatchObject({ code: 'pos_business_date_invalid', details: { reason } });
    // Required with a reference; never alone.
    expect(
      await code(
        r.returns.recordReturn(
          manager,
          CEDAR1,
          'sale',
          saleId,
          key(),
          oneCup(program.id, { posReference: 'RF-1' }),
        ),
      ),
    ).toBe('pos_business_date_required');
    // The refund really happened on June 11 and is entered on June 14.
    const done = await r.returns.recordReturn(
      manager,
      CEDAR1,
      'sale',
      saleId,
      key(),
      oneCup(program.id, { posReference: 'RF-1', posTillId: 'T1', posBusinessDate: '2027-06-11' }),
    );
    expect(done.purchase.changes[0]?.posBusinessDate).toBe('2027-06-11');
    // An impossible calendar date never reaches the service.
    expect(
      returnRequest.safeParse(oneCup(program.id, { posReference: 'RF-2', posBusinessDate: '2027-02-30' }))
        .success,
    ).toBe(false);
  });

  it('the shop zone decides "today": 00:10 Beirut is the new business date even while UTC is still the day before', async () => {
    const { program, saleId } = await receiptPurchase({ at: local('2027-06-10', '12:00') });
    // 23:50 Beirut on June 14 (20:50 UTC): June 15 is still the future.
    h.clock.set(local('2027-06-14', '23:50'));
    const manager = await sessionFor(MANAGER_A);
    expect(
      await code(
        r.returns.recordReturn(
          manager,
          CEDAR1,
          'sale',
          saleId,
          key(),
          oneCup(program.id, { posReference: 'RF-9', posTillId: 'T1', posBusinessDate: '2027-06-15' }),
        ),
      ),
    ).toBe('pos_business_date_invalid');
    // 00:10 Beirut on June 15 is 21:10 UTC on June 14: June 15 is today at the shop.
    h.clock.set(local('2027-06-15', '00:10'));
    expect(h.clock.now().toISOString().slice(0, 10)).toBe('2027-06-14');
    const done = await r.returns.recordReturn(
      await sessionFor(MANAGER_A),
      CEDAR1,
      'sale',
      saleId,
      key(),
      oneCup(program.id, { posReference: 'RF-9', posTillId: 'T1', posBusinessDate: '2027-06-15' }),
    );
    expect(done.purchase.changes[0]?.posBusinessDate).toBe('2027-06-15');
  });

  it('a reference genuinely reused on another business date, another till or at another shop is another refund', async () => {
    const { program, saleId } = await receiptPurchase({ receipt: 'R-100', at: local('2027-06-10', '12:00') });
    h.clock.set(local('2027-06-12', '12:00'));
    const manager = await sessionFor(MANAGER_A);
    const entries = [
      { posReference: '00017', posTillId: 'T1', posBusinessDate: '2027-06-11' },
      { posReference: '00017', posTillId: 'T1', posBusinessDate: '2027-06-12' },
      { posReference: '00017', posTillId: 'T2', posBusinessDate: '2027-06-12' },
      // Leading zeros are significant: 0017 is another document.
      { posReference: '0017', posTillId: 'T1', posBusinessDate: '2027-06-12' },
    ];
    for (const entry of entries)
      await r.returns.recordReturn(manager, CEDAR1, 'sale', saleId, key(), oneCup(program.id, entry));
    // At shop 2, by its own manager, the same reference, till and date: another shop's refund.
    const other = await buy({
      customer: await sessionFor(CUSTOMER_1),
      programs: [{ programId: program.id, itemCount: 6 }],
      receiptReference: 'R-100',
      tillId: 'T1',
      shopId: CEDAR2,
      cashierId: CASHIER_A2,
    });
    await r.returns.recordReturn(
      await sessionFor(MANAGER_A2),
      CEDAR2,
      'sale',
      other.saleId,
      key(),
      oneCup(program.id, { posReference: '00017', posTillId: 'T1', posBusinessDate: '2027-06-12' }),
    );
    expect((await stored()).map((row) => `${row.pos_reference}/${row.pos_till_id}`)).toEqual([
      '00017/T1',
      '00017/T1',
      '00017/T2',
      '0017/T1',
      '00017/T1',
    ]);
    // The identity is scoped by retailer as well (another retailer's equal refund never collides).
    const { rows } = await sql<{ def: string }>`
      SELECT pg_get_indexdef('purchase_changes_pos_reference_idx'::regclass) AS def`.execute(db);
    expect(rows[0]?.def).toMatch(/\(retailer_id, shop_id, pos_business_date, pos_reference, pos_till_id\)/);
  });

  it('two managers submitting the same refund at once: one is recorded', async () => {
    const { program, saleId } = await receiptPurchase();
    await db
      .insertInto('role_assignments')
      .values({
        user_id: MANAGER_A2,
        role: 'manager',
        retailer_id: A.id,
        shop_id: CEDAR1,
        granted_at: h.clock.now(),
      })
      .execute();
    const day = await t.businessDate();
    const body = oneCup(program.id, { posReference: 'RF-77', posTillId: 'T1', posBusinessDate: day });
    const release = await t.hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [saleId]);
    const one = r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), body);
    const two = r.returns.recordReturn(await sessionFor(MANAGER_A2), CEDAR1, 'sale', saleId, key(), body);
    one.catch(() => undefined);
    two.catch(() => undefined);
    await t.blocked(2);
    await release();
    const results = await Promise.allSettled([one, two]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect((refused.reason as { getResponse: () => { code: string } }).getResponse().code).toBe(
      'pos_return_already_recorded',
    );
    expect(await stored()).toHaveLength(1);
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(5);
  });

  it('several partial returns with their own references are all recorded', async () => {
    const { program, saleId } = await receiptPurchase();
    const manager = await sessionFor(MANAGER_A);
    const day = await t.businessDate();
    for (const reference of ['RF-A', 'RF-B', 'RF-C'])
      await r.returns.recordReturn(
        manager,
        CEDAR1,
        'sale',
        saleId,
        key(),
        oneCup(program.id, { posReference: reference, posTillId: 'T1', posBusinessDate: day }),
      );
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(3);
    expect(await stored()).toHaveLength(3);
  });

  it('without a receipt on the purchase the reference stays optional; a date alone is refused', async () => {
    const program = await card();
    const sale = await buy({
      customer: await sessionFor(CUSTOMER_1),
      programs: [{ programId: program.id, itemCount: 6 }],
    });
    const manager = await sessionFor(MANAGER_A);
    await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), oneCup(program.id, {}));
    expect(
      await code(
        r.returns.recordReturn(
          manager,
          CEDAR1,
          'sale',
          sale.saleId,
          key(),
          oneCup(program.id, { posBusinessDate: await t.businessDate() }),
        ),
      ),
    ).toBe('pos_reference_required');
    expect((await stored())[0]).toMatchObject({
      pos_reference: null,
      pos_business_date: null,
      pos_date_basis: null,
    });
  });

  it('a refund recorded under 0013 keeps its stored date and identity; it is shown as the recording date', async () => {
    const { program, saleId } = await receiptPurchase();
    const manager = await sessionFor(MANAGER_A);
    const day = await t.businessDate();
    // As the 0013 release recorded it: the recording date, no basis.
    const first = await r.returns.recordReturn(
      manager,
      CEDAR1,
      'sale',
      saleId,
      key(),
      oneCup(program.id, { posReference: 'RF-OLD', posTillId: 'T1', posBusinessDate: day }),
    );
    await sql`ALTER TABLE purchase_changes DISABLE TRIGGER purchase_changes_append_only`.execute(db);
    await sql`UPDATE purchase_changes SET pos_date_basis = NULL WHERE id = ${first.changeId}`.execute(db);
    await sql`ALTER TABLE purchase_changes ENABLE TRIGGER purchase_changes_append_only`.execute(db);
    const shown = await r.returns.detail(manager, CEDAR1, 'sale', saleId);
    expect(shown.changes[0]).toMatchObject({ posBusinessDate: day, posDateBasis: 'recording_date' });
    // The same reference, till and date is still a duplicate of it.
    expect(
      await code(
        r.returns.recordReturn(
          manager,
          CEDAR1,
          'sale',
          saleId,
          key(),
          oneCup(program.id, { posReference: 'RF-OLD', posTillId: 'T1', posBusinessDate: day }),
        ),
      ),
    ).toBe('pos_return_already_recorded');
  });
});
