import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  A,
  B,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  HARBOR1,
  MANAGER_A,
  createOutageHarness,
  key,
  outcome,
} from './support/outage-harness.js';

/**
 * Potentially related purchases (owner decision 44, D3; business flow R20; docs/decisions/0020) on real
 * PostgreSQL: which unscanned online purchases a manager sees beside an outage claim, who may see them,
 * and that seeing them changes nothing. Synthetic data only.
 */
const t = createOutageHarness();
const { h, db, pool, c, reset, paidRetailerA, sessionFor, onlineSale, outage, submit, approve } = t;
const ip = '198.51.100.45';
const MINUTE = 60_000;
const MANAGER_B = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;

afterAll(async () => {
  await db.destroy();
});

const manager = () => sessionFor(MANAGER_A);
const related = async (claimId: string, query: { limit?: number; cursor?: string } = {}) =>
  c.review.relatedPurchases(await manager(), CEDAR1, claimId, { limit: 20, ...query });
const references = async (claimId: string) =>
  (await related(claimId)).purchases.map((purchase) => purchase.reference);

let counter = 0;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const nextReference = () => {
  counter += 1;
  return `RP${[3, 2, 1, 0].map((power) => ALPHABET[Math.floor(counter / 24 ** power) % 24]).join('')}22`;
};
const beirutDate = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(at);

/** An online purchase placed at an exact instant, which the real commands cannot do. */
async function saleAt(at: Date, extra: Record<string, unknown> = {}) {
  const columns = {
    retailer_id: A.id,
    shop_id: CEDAR1,
    reference: nextReference(),
    issued_by: CASHIER_A,
    create_key: `related-${randomUUID()}`,
    status: 'qr_expired',
    purchased_at: at,
    business_date: beirutDate(at),
    inputs: '{"programs":[]}',
    selection: '{}',
    created_at: at,
    updated_at: at,
    ...extra,
  };
  const names = Object.keys(columns);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO sales (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    Object.values(columns),
  );
  return { id: rows[0]?.id as string, reference: columns.reference };
}

/** A pending claim for a purchase at an exact instant. */
async function claimAt(at: Date, receipt = '0042', till: string | null = '1') {
  const { rows } = await pool.query<{ id: string }>(
    `WITH o AS (INSERT INTO service_outages (started_at, restored_at, created_at)
       VALUES ($3::timestamptz - interval '1 hour', $3::timestamptz + interval '1 hour', $3) RETURNING id)
     INSERT INTO outage_claims (retailer_id, shop_id, customer_id, outage_id, submit_key, purchased_at, business_date,
                                receipt_reference, till_id, status, submitted_at)
     SELECT $1, $2, $4, o.id, $5, $3, $6, $7, $8, 'pending', $3::timestamptz + interval '2 hours' FROM o RETURNING id`,
    [A.id, CEDAR1, at, CUSTOMER_1, `related-${randomUUID()}`, beirutDate(at), receipt, till],
  );
  return rows[0]?.id as string;
}
const shifted = (at: Date, ms: number) => new Date(at.getTime() + ms);

describe('P04-12: the window, by instants', () => {
  beforeEach(() => reset());

  it('includes exactly 15 minutes before and after, and nothing one millisecond beyond', async () => {
    const at = h.clock.now();
    const claim = await claimAt(at);
    const [before, same, after] = [
      await saleAt(shifted(at, -15 * MINUTE)),
      await saleAt(at),
      await saleAt(shifted(at, 15 * MINUTE)),
    ];
    await saleAt(shifted(at, -15 * MINUTE - 1));
    await saleAt(shifted(at, 15 * MINUTE + 1));
    expect(await references(claim)).toEqual([before.reference, same.reference, after.reference]);
  });

  it.each([
    ['an ordinary midnight', '2027-06-10T20:55:00.000Z'],
    ['the hour skipped by daylight saving', '2027-03-27T21:55:00.000Z'],
    ['the hour repeated by daylight saving', '2027-10-30T20:55:00.000Z'],
  ])('compares instants, not local dates or clocks: %s', async (_, instant) => {
    const at = new Date(instant);
    const claim = await claimAt(at);
    const next = await saleAt(shifted(at, 14 * MINUTE));
    const hourLater = await saleAt(shifted(at, 74 * MINUTE));
    expect(await references(claim)).toEqual([next.reference]);
    expect(await references(claim)).not.toContain(hourLater.reference);
  });

  it('uses the purchase time, not when the purchase was recorded or the claim sent', async () => {
    const at = h.clock.now();
    const claim = await claimAt(at);
    const early = await saleAt(at, { created_at: shifted(at, 3 * 60 * MINUTE) });
    await saleAt(shifted(at, 120 * MINUTE), { created_at: at });
    expect(await references(claim)).toEqual([early.reference]);
  });
});

describe('P04-12: which purchases', () => {
  beforeEach(() => reset());

  it('leaves out what the receipt matching already shows, and keeps other references, dates and tills', async () => {
    // 23:55 in Beirut: the receipt of the next local day is another receipt.
    const at = new Date('2027-06-10T20:55:00.000Z');
    const claim = await claimAt(at, '0042', '1');
    const receipt = (receipt_reference: string | null, till_id: string | null = null) => ({
      receipt_reference,
      till_id,
    });
    await saleAt(at, receipt('0042', '1'));
    await saleAt(at, receipt('0042'));
    const shown = [
      await saleAt(shifted(at, 1), receipt(null)),
      await saleAt(shifted(at, 2), receipt('42', '1')),
      await saleAt(shifted(at, 3), receipt('0042', '01')),
      await saleAt(shifted(at, 10 * MINUTE), receipt('0042', '1')),
    ];
    const { purchases } = await related(claim);
    expect(purchases.map((purchase) => purchase.reference)).toEqual(shown.map((sale) => sale.reference));
    // Identifiers stay as recorded, leading zeros included.
    expect(purchases.map((purchase) => [purchase.receiptReference, purchase.tillId])).toEqual([
      [null, null],
      ['42', '1'],
      ['0042', '01'],
      ['0042', '1'],
    ]);
    // A claim without a till matches the reference at every till, so none of those is listed again.
    const tillless = await claimAt(at, '0042', null);
    expect(await references(tillless)).toEqual([0, 1, 3].map((index) => shown[index]?.reference));
  });

  it('shows the recorded transaction total only, never a program amount, and only the listed fields', async () => {
    const at = h.clock.now();
    const claim = await claimAt(at);
    const inputs = (value: unknown) => ({ inputs: JSON.stringify(value) });
    const programId = randomUUID();
    await saleAt(at, inputs({ currency: 'LBP', transactionSpendMinor: 450_000, programs: [] }));
    await saleAt(
      shifted(at, 1),
      inputs({ currency: 'USD', programs: [{ programId, eligibleSpendMinor: 700 }] }),
    );
    await saleAt(shifted(at, 2), inputs({ programs: [{ programId, itemCount: 3 }] }));
    const { purchases } = await related(claim);
    expect(purchases.map((purchase) => purchase.total)).toEqual([
      { amountMinor: 450_000, currency: 'LBP' },
      null,
      null,
    ]);
    for (const purchase of purchases)
      expect(Object.keys(purchase).sort()).toEqual([
        'id',
        'purchasedAt',
        'receiptReference',
        'reference',
        'status',
        'tillId',
        'total',
      ]);
  });

  it('pages every candidate once in a fixed order, and refuses foreign, distant and unknown cursors', async () => {
    const at = h.clock.now();
    const claim = await claimAt(at);
    const expected: string[] = [];
    // Pairs share an instant, so the ID decides.
    for (let index = 0; index < 23; index += 1)
      expected.push((await saleAt(shifted(at, Math.floor(index / 2) * 1_000))).id);
    const foreign = await saleAt(at, { retailer_id: B.id, shop_id: HARBOR1 });
    const branch = await saleAt(at, { shop_id: CEDAR2 });
    const distant = await saleAt(shifted(at, 60 * MINUTE));
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | undefined;
    do {
      const page = await related(claim, { limit: 10, ...(cursor ? { cursor } : {}) });
      sizes.push(page.purchases.length);
      seen.push(...page.purchases.map((purchase) => purchase.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(sizes).toEqual([10, 10, 3]);
    expect([...seen].sort()).toEqual([...expected].sort());
    for (const id of [foreign.id, branch.id, distant.id, randomUUID()])
      expect(await outcome(related(claim, { cursor: id }))).toBe('invalid_request');
  });

  it('only a manager of the claim’s own shop sees them', async () => {
    const claim = await claimAt(h.clock.now());
    await saleAt(h.clock.now());
    const read = async (userId: string, shopId: string = CEDAR1, claimId = claim) =>
      outcome(c.review.relatedPurchases(await sessionFor(userId), shopId, claimId, { limit: 20 }));
    expect(await read(MANAGER_A)).toBe('ok');
    for (const userId of [CASHIER_A, MANAGER_B, CUSTOMER_1]) expect(await read(userId)).toBe('forbidden');
    expect(await read(MANAGER_A, CEDAR2)).toBe('forbidden');
    expect(await read(MANAGER_B, HARBOR1)).toBe('forbidden');
    expect(await read(MANAGER_A, CEDAR1, randomUUID())).toBe('forbidden');
  });
});

describe('P04-12: real purchase histories', () => {
  beforeEach(async () => {
    await reset();
    await paidRetailerA();
  });

  it('lists what was never scanned, whatever happened to its receipt, and nothing scanned, final or reconciled', async () => {
    const first = await onlineSale({ receipt: '0042', till: '1' });
    const { programs, cashier } = first;
    const make = async (receipt?: string) =>
      onlineSale({ programs, ...(receipt ? { receipt, till: '1' } : {}) });
    const removed = await make('0042');
    await c.sales.edit(cashier, removed.sale.id, key(), { expectedVersion: 1 });
    const inputs = { programs: [{ programId: programs[0] as string, itemCount: 1 }] };
    await c.sales.issueQr(cashier, removed.sale.id, key(), { expectedVersion: 2, inputs });
    const corrected = await make('0042');
    await c.sales.edit(cashier, corrected.sale.id, key(), { expectedVersion: 1 });
    await c.sales.issueQr(cashier, corrected.sale.id, key(), {
      expectedVersion: 2,
      inputs: { ...inputs, receiptReference: '0043', tillId: '1' },
    });
    const editing = await make();
    await c.sales.edit(cashier, editing.sale.id, key(), { expectedVersion: 1 });
    const never = await make();
    const scanned = await make();
    await c.claims.scan({ qrToken: scanned.qrToken, ip });
    const claimed = await make();
    const { pendingToken } = await c.claims.scan({ qrToken: claimed.qrToken, ip });
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    const voided = await make();
    await c.settlement.void(cashier, voided.sale.id, key(), { expectedVersion: 1, reason: 'bill_cancelled' });
    await outage();
    const claim = await submit(CUSTOMER_1, '0042', '1');
    const statuses = async () =>
      Object.fromEntries((await related(claim)).purchases.map((sale) => [sale.reference, sale.status]));
    // Two minutes on, the QR codes are still live.
    expect(await statuses()).toEqual({
      [removed.sale.reference]: 'issued',
      [corrected.sale.reference]: 'issued',
      [editing.sale.reference]: 'editing',
      [never.sale.reference]: 'issued',
    });
    // Past the scan window they read as expired before any sweep; the scanned one never appears.
    h.clock.advance(5 * MINUTE);
    expect(await statuses()).toEqual({
      [removed.sale.reference]: 'qr_expired',
      [corrected.sale.reference]: 'qr_expired',
      [editing.sale.reference]: 'editing',
      [never.sale.reference]: 'qr_expired',
    });
    h.clock.advance(24 * 60 * MINUTE);
    expect(Object.keys(await statuses())).not.toContain(scanned.sale.reference);

    // Viewing wrote nothing at all.
    const tables = ['sales', 'qr_tokens', 'outage_claims', 'ledger_entries', 'receipt_credits', 'offers'];
    tables.push('receipt_groups', 'program_progress', 'audit_events');
    const facts = async () => {
      const { rows } = await pool.query(
        `SELECT ${tables.map((name) => `(SELECT json_agg(x ORDER BY x::text) FROM ${name} x) AS ${name}`).join(', ')}`,
      );
      return rows;
    };
    const principal = await manager();
    const before = await facts();
    await c.review.relatedPurchases(principal, CEDAR1, claim, { limit: 20 });
    expect(await facts()).toEqual(before);

    // They block nothing and are not touched: the approval closes its own receipt's purchase only.
    const queue = await c.review.queue(principal, CEDAR1, 'pending', { limit: 20 });
    expect(queue.claims[0]).toMatchObject({ blocker: null });
    expect(queue.claims[0]?.onlineSales.map((sale) => sale.reference)).toEqual([first.sale.reference]);
    expect(queue.claims[0]).not.toHaveProperty('relatedPurchases');
    const untouched = await Promise.all(
      [removed, corrected, editing, never].map(({ sale }) => t.row(sale.id)),
    );
    expect(await outcome(approve(claim, programs))).toBe('ok');
    expect(await Promise.all(untouched.map((sale) => t.row(sale.id)))).toEqual(untouched);
    expect((await t.row(first.sale.id)).outage_claim_id).toBe(claim);

    // A later claim near the same time is not shown the purchase that approval closed, and can be rejected.
    const other = await submit(CUSTOMER_2, '0999', '1').catch(() => null);
    expect(other).not.toBeNull();
    expect(await references(other as string)).not.toContain(first.sale.reference);
    const rejected = await c.review.decide(await manager(), CEDAR1, other as string, key(), {
      expectedVersion: 1,
      decision: 'reject',
      reason: 'Not in the POS',
    });
    expect(rejected.claim.status).toBe('rejected');
    expect(await Promise.all(untouched.map((sale) => t.row(sale.id)))).toEqual(untouched);
  });
});
