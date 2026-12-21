import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { expireQrTokens } from '../../worker/src/checkout.js';
import {
  B,
  CASHIER_A,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  HARBOR1,
  PHONE_CUSTOMER,
  createOutageHarness,
  errorBody,
  key,
  outcome,
} from './support/outage-harness.js';

/**
 * One purchase, one credit, on real PostgreSQL (owner decision 43, P04-07; docs/decisions/0019): an
 * online purchase reconciled by an outage approval stays closed whatever is edited, reissued or
 * raced, while corrections made before it, other tills, shops and tenants are untouched.
 */
const t = createOutageHarness();
const { h, db, pool, c, reset, paidRetailerA, published, sessionFor, onShift, cappedOffer, hold, blocked } =
  t;
const { outage, submit, approve, onlineSale, entries, row } = t;
const ip = '198.51.100.44';
const GROUP = 'SELECT 1 FROM receipt_groups WHERE receipt_reference = $1 FOR UPDATE';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

const scan = async (qrToken: string) => (await c.claims.scan({ qrToken, ip })).pendingToken;
const balances = async () =>
  (await db.selectFrom('program_progress').select('balance').execute()).map((entry) => entry.balance);
const version = async (saleId: string) => (await row(saleId)).version;

/** An online purchase with an expired, unscanned QR, and a claim for its receipt after the outage. */
async function expiredSaleAndClaim(options: Parameters<typeof onlineSale>[0] = {}) {
  const online = await onlineSale({ receipt: '0042', till: '1', ...options });
  await outage();
  h.clock.advance(5 * 60_000);
  const claim = await submit(CUSTOMER_1, '0042', '1');
  return { ...online, claim };
}

describe('P04-07: a purchase credited through an outage claim', () => {
  const corrections: [string, { receiptReference?: string; tillId?: string } | null][] = [
    ['an unchanged QR', null],
    ['the receipt removed', {}],
    ['the receipt replaced', { receiptReference: '0043', tillId: '1' }],
    ['the till removed', { receiptReference: '0042' }],
    ['the till replaced', { receiptReference: '0042', tillId: '2' }],
  ];
  for (const from of ['qr_expired', 'editing'] as const) {
    it(`from ${from}: cannot be edited, reissued with any receipt, or voided`, async () => {
      const { cashier, sale, qrToken, programs, claim } = await expiredSaleAndClaim();
      if (from === 'editing') await c.sales.edit(cashier, sale.id, key(), { expectedVersion: 1 });
      expect(await outcome(approve(claim, programs))).toBe('ok');
      const before = await row(sale.id);
      expect(before).toMatchObject({ outage_claim_id: claim, receipt_reference: '0042', till_id: '1' });
      expect(await c.sales.read(cashier, sale.id)).toMatchObject({
        status: from,
        reconciledByOutage: true,
        releasesCashier: true,
      });
      const expectedVersion = before.version;
      const refused = await errorBody(c.sales.edit(cashier, sale.id, key(), { expectedVersion }));
      expect(refused).toMatchObject({
        code: 'sale_reconciled_by_outage',
        details: { sale: { reconciledByOutage: true } },
      });
      for (const [label, receipt] of corrections) {
        const inputs = receipt && {
          programs: [{ programId: programs[0] as string, itemCount: 1 }],
          ...receipt,
        };
        const body = { expectedVersion, ...(inputs ? { inputs } : {}) };
        expect(await outcome(c.sales.issueQr(cashier, sale.id, key(), body)), label).toBe(
          'sale_reconciled_by_outage',
        );
      }
      // The purchase was paid: no void reason is recorded for it.
      const reason = 'bill_cancelled' as const;
      expect(await outcome(c.settlement.void(cashier, sale.id, key(), { expectedVersion, reason }))).toBe(
        'sale_reconciled_by_outage',
      );
      expect(await outcome(scan(qrToken))).toBe('already_processed');
      expect(await row(sale.id)).toEqual(before);
      // Not even a client that bypasses the service can reopen it or cut it loose.
      for (const change of [
        `status = 'issued'`,
        `receipt_reference = NULL, till_id = NULL`,
        `outage_claim_id = NULL`,
      ])
        await expect(
          pool.query(`UPDATE sales SET ${change}, version = version + 1 WHERE id = $1`, [sale.id]),
        ).rejects.toMatchObject({ constraint: 'sales_outage_reconciled' });
      expect([await entries(), await balances()]).toEqual([1, ['1']]);
    });
  }

  it('is linked and audited, keeps its purchase time, and the expiry sweep still runs over it', async () => {
    const { sale, programs, claim } = await expiredSaleAndClaim();
    await approve(claim, programs);
    expect((await row(sale.id)).status).toBe('issued');
    expect(await expireQrTokens(db, h.clock)).toBe(1);
    const after = await row(sale.id);
    expect(after).toMatchObject({ status: 'qr_expired', outage_claim_id: claim });
    expect(after.purchased_at.toISOString()).toBe(sale.purchasedAt);
    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'details'])
      .where('action', 'in', ['sale.outage_reconciled', 'outage_claim.decided'])
      .orderBy('id')
      .execute();
    expect(audit).toMatchObject([
      { action: 'sale.outage_reconciled', details: { saleId: sale.id, outageClaimId: claim } },
      { action: 'outage_claim.decided', details: { reconciledSales: sale.reference } },
    ]);
  });

  it('credits each eligible program once, and repeated or lost answers change nothing', async () => {
    const programs = [(await published({ name: 'Coffee' })).id, (await published({ name: 'Tea' })).id];
    const { cashier, sale, claim } = await expiredSaleAndClaim({ programs });
    // The cashier's Edit committed but its answer was lost.
    const editKey = key();
    await c.sales.edit(cashier, sale.id, editKey, { expectedVersion: 1 });
    const operation = key();
    await approve(claim, programs, operation);
    expect((await approve(claim, programs, operation)).replayed).toBe(true);
    expect(await outcome(approve(claim, programs))).toBe('outage_claim_version_conflict');
    const retried = await c.sales.edit(cashier, sale.id, editKey, { expectedVersion: 1 });
    expect(retried).toMatchObject({ replayed: true, sale: { reconciledByOutage: true } });
    const ledger = await db.selectFrom('ledger_entries').select(['program_id', 'source_kind']).execute();
    expect(ledger.map((entry) => entry.program_id).sort()).toEqual([...programs].sort());
    expect(new Set(ledger.map((entry) => entry.source_kind))).toEqual(new Set(['outage_claim']));
    expect(await balances()).toEqual(['1', '1']);
  });

  it('with an offer attached: no slot, redemption or provisional credit can follow', async () => {
    const offerId = await cappedOffer({ cap: 1 });
    const { cashier, sale, programs, claim } = await expiredSaleAndClaim({ offerId });
    await approve(claim, programs);
    const body = { expectedVersion: await version(sale.id) };
    for (const command of [
      c.sales.issueQr(cashier, sale.id, key(), body),
      c.sales.finishWithoutOffer(cashier, sale.id, key(), body),
      c.settlement.confirmPaid(cashier, sale.id, key(), { ...body, receiptReference: 'OTHER' }),
    ])
      expect(await outcome(command)).toBe('sale_reconciled_by_outage');
    const offer = await db.selectFrom('offers').select('global_remaining').executeTakeFirstOrThrow();
    expect(offer.global_remaining).toBe(1);
    for (const table of ['redemptions', 'sale_credits'] as const)
      expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
    expect(await entries()).toBe(1);
  });
});

describe('P04-07: what stays possible', () => {
  it('a correction before the approval frees the old receipt; both purchases are credited', async () => {
    const online = await onlineSale({ receipt: '0042', till: '1' });
    await c.sales.edit(online.cashier, online.sale.id, key(), { expectedVersion: 1 });
    const fresh = await c.sales.issueQr(online.cashier, online.sale.id, key(), {
      expectedVersion: 2,
      inputs: {
        programs: [{ programId: online.programs[0] as string, itemCount: 1 }],
        receiptReference: '0043',
        tillId: '1',
      },
    });
    const pendingToken = await scan(fresh.qr?.token as string);
    await outage();
    expect(await outcome(approve(await submit(CUSTOMER_1, '0042', '1'), online.programs))).toBe('ok');
    expect((await row(online.sale.id)).outage_claim_id).toBeNull();
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    expect([await entries(), await balances()]).toEqual([2, ['1', '1']]);
  });

  it('another till, leading zeros, another shop and another retailer are other receipts; a missing till is this one', async () => {
    const program = (await published()).id;
    const programs = [program];
    const otherTill = await onlineSale({ receipt: '0042', till: '2', programs });
    const zeros = await onlineSale({ receipt: '042', till: '1', programs });
    const noTill = await onlineSale({ receipt: '0042', programs });
    const otherShop = await onlineSale({ receipt: '0042', till: '1', shopId: CEDAR2, programs });
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date,
                          inputs, selection, receipt_reference, till_id, created_at, updated_at)
       SELECT $1, $2, 'BBBBBBBB', issued_by, 'retailer-b-sale', 'qr_expired', purchased_at, business_date,
              inputs, selection, '0042', '1', created_at, updated_at
       FROM sales WHERE id = $3 RETURNING id`,
      [B.id, HARBOR1, otherTill.sale.id],
    );
    await outage();
    h.clock.advance(5 * 60_000);
    const claim = await submit(CUSTOMER_1, '0042', '1');
    expect(await outcome(approve(claim, programs))).toBe('ok');
    expect((await row(noTill.sale.id)).outage_claim_id).toBe(claim);
    for (const id of [otherTill.sale.id, zeros.sale.id, otherShop.sale.id, rows[0]?.id as string])
      expect((await row(id)).outage_claim_id).toBeNull();
    // They are still issued and credited normally.
    for (const [online, customer] of [
      [otherTill, CUSTOMER_2],
      [zeros, PHONE_CUSTOMER],
    ] as const) {
      const again = await c.sales.issueQr(await onShift(CASHIER_A), online.sale.id, key(), {
        expectedVersion: 1,
      });
      const pendingToken = await scan(again.qr?.token as string);
      await c.claims.claim(await sessionFor(customer), key(), { pendingToken });
    }
    expect(await entries()).toBe(3);
  });

  it('no purchase can take a receipt an outage claim credited; the cashier can still type the right one', async () => {
    const program = (await published()).id;
    const typo = await onlineSale({ programs: [program] });
    await c.sales.edit(typo.cashier, typo.sale.id, key(), { expectedVersion: 1 });
    await outage();
    await approve(await submit(CUSTOMER_1, '0042', '1'), [program]);
    const cashier = await onShift(CASHIER_A);
    const inputs = { programs: [{ programId: program, itemCount: 1 }] };
    const create = (receiptReference?: string, tillId?: string) =>
      outcome(
        c.sales.create(cashier, typo.sale.shopId, key(), {
          ...inputs,
          ...(receiptReference ? { receiptReference } : {}),
          ...(tillId ? { tillId } : {}),
        }),
      );
    expect(await create('0042', '1')).toBe('receipt_already_credited');
    expect(await create('0042')).toBe('receipt_till_ambiguous');
    // Still optional, and still free for another till or reference.
    expect([await create(), await create('0042', '2'), await create('042', '1')]).toEqual(['ok', 'ok', 'ok']);
    const correct = (receiptReference: string) =>
      outcome(
        c.sales.issueQr(cashier, typo.sale.id, key(), {
          expectedVersion: 2,
          inputs: { ...inputs, receiptReference, tillId: '1' },
        }),
      );
    expect(await correct('0042')).toBe('receipt_already_credited');
    expect(await row(typo.sale.id)).toMatchObject({ status: 'editing', version: 2 });
    expect(await correct('0044')).toBe('ok');
  });
});

describe('P04-07: races', () => {
  it.each(['edit', 'reissue', 'reissue without the receipt'] as const)(
    '%s racing the approval: one of them wins, never both',
    async (kind) => {
      const { cashier, sale, programs, claim } = await expiredSaleAndClaim();
      if (kind === 'reissue without the receipt')
        await c.sales.edit(cashier, sale.id, key(), { expectedVersion: 1 });
      const expectedVersion = await version(sale.id);
      const change = () =>
        kind === 'edit'
          ? c.sales.edit(cashier, sale.id, key(), { expectedVersion })
          : c.sales.issueQr(cashier, sale.id, key(), {
              expectedVersion,
              ...(kind === 'reissue'
                ? {}
                : { inputs: { programs: [{ programId: programs[0] as string, itemCount: 1 }] } }),
            });
      // The sale is held by an unfinished command: the approval refuses at once instead of waiting.
      let release = await hold('SELECT 1 FROM sales WHERE id = $1 FOR UPDATE', [sale.id]);
      expect(await outcome(approve(claim, programs))).toBe('online_transaction_unresolved');
      await release();
      // The approval holds the sale and waits at the ledger; the command queues behind it.
      release = await hold('SELECT 1 FROM programs WHERE id = $1 FOR UPDATE', [programs[0]]);
      const deciding = outcome(approve(claim, programs));
      await blocked(1);
      const changing = outcome(change());
      await blocked(2);
      await release();
      expect([await deciding, await changing]).toEqual(['ok', 'sale_version_conflict']);
      expect(await outcome(c.sales.read(cashier, sale.id))).toBe('ok');
      expect((await row(sale.id)).outage_claim_id).toBe(claim);
      expect(await entries()).toBe(1);
    },
  );

  it('a reissue that is first at the receipt makes the approval refuse; one that is second blocks it without a deadlock', async () => {
    for (const first of ['reissue', 'approval'] as const) {
      const receipt = `R-${first}`.toUpperCase();
      const online = await onlineSale({ receipt, till: '1' });
      await outage();
      h.clock.advance(5 * 60_000);
      const claim = await submit(CUSTOMER_1, receipt, '1');
      const reissue = () =>
        outcome(c.sales.issueQr(online.cashier, online.sale.id, key(), { expectedVersion: 1 }));
      const release = await hold(GROUP, [receipt]);
      const one = first === 'reissue' ? reissue() : outcome(approve(claim, online.programs));
      await blocked(1);
      const two = first === 'reissue' ? outcome(approve(claim, online.programs)) : reissue();
      await blocked(2);
      await release();
      expect([await one, await two]).toEqual(
        first === 'reissue'
          ? ['ok', 'online_transaction_unresolved']
          : ['online_transaction_unresolved', 'ok'],
      );
    }
    expect(await entries()).toBe(0);
  });

  it.each(['approval first', 'correction first'])(
    'a purchase being corrected to the claimed receipt never escapes the approval (%s)',
    async (order) => {
      const program = (await published()).id;
      const online = await onlineSale({ programs: [program] });
      await c.sales.edit(online.cashier, online.sale.id, key(), { expectedVersion: 1 });
      await outage();
      const claim = await submit(CUSTOMER_1, 'C-9', '1');
      const correct = () =>
        outcome(
          c.sales.issueQr(online.cashier, online.sale.id, key(), {
            expectedVersion: 2,
            inputs: {
              programs: [{ programId: program, itemCount: 1 }],
              receiptReference: 'C-9',
              tillId: '1',
            },
          }),
        );
      const release = await hold(GROUP, ['C-9']);
      const one = order === 'approval first' ? outcome(approve(claim, [program])) : correct();
      await blocked(1);
      const two = order === 'approval first' ? correct() : outcome(approve(claim, [program]));
      await blocked(2);
      await release();
      expect([await one, await two]).toEqual(
        order === 'approval first'
          ? ['ok', 'receipt_already_credited']
          : ['ok', 'online_transaction_unresolved'],
      );
      expect(await entries()).toBe(order === 'approval first' ? 1 : 0);
    },
  );

  it('an online claim holding its sale makes the approval refuse, then credits once', async () => {
    const online = await onlineSale({ receipt: 'D-2', till: '1' });
    const pendingToken = await scan(online.qrToken);
    await outage();
    const claim = await submit(CUSTOMER_2, 'D-2', '1');
    const release = await hold(GROUP, ['D-2']);
    const deciding = outcome(approve(claim, online.programs));
    await blocked(1);
    const claiming = outcome(c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken }));
    await blocked(2);
    await release();
    expect([await deciding, await claiming]).toEqual(['online_transaction_unresolved', 'ok']);
    expect(await outcome(approve(claim, online.programs))).toBe('receipt_already_credited');
    expect([await entries(), await balances()]).toEqual([1, ['1']]);
  });

  it.each([false, true])(
    'a claim that began just before its deadline cannot credit after the approval (offer: %s)',
    async (promotional) => {
      const offerId = promotional ? await cappedOffer({ cap: 1 }) : undefined;
      const online = await onlineSale({ receipt: 'L-1', till: '1', ...(offerId ? { offerId } : {}) });
      const pendingToken = await scan(online.qrToken);
      await outage();
      const claim = await submit(CUSTOMER_1, 'L-1', '1');
      h.clock.advance(24 * 3600_000 - 3 * 60_000);
      const customer = await sessionFor(CUSTOMER_2);
      // The claim read the time, then waits; the deadline passes and the manager approves meanwhile.
      const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [customer.sessionId]);
      const claiming = outcome(c.claims.claim(customer, key(), { pendingToken }));
      await blocked(1);
      h.clock.advance(3 * 60_000);
      expect(await outcome(approve(claim, online.programs))).toBe('ok');
      await release();
      expect(await claiming).toBe('already_processed');
      expect(await db.selectFrom('redemptions').selectAll().execute()).toEqual([]);
      expect([await entries(), await balances()]).toEqual([1, ['1']]);
    },
  );
});
