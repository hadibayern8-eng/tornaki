import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { expireParkedSales, expirePendingClaims } from '../../worker/src/checkout.js';
import {
  A,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  CUSTOMER_2,
  MANAGER_A,
  code,
  createCheckoutHarness,
  key,
} from './support/checkout-harness.js';

/**
 * Shift-close reconciliation (P04-04) and shop-level POS parking (owner decision 42) on real
 * PostgreSQL (docs/decisions/0018). Reading the list changes nothing; the manager acts through the
 * existing commands. The shop's setting decides new sales only. Synthetic data only.
 */
const t = createCheckoutHarness();
const { h, db, pool, c, reset, paidRetailerA, published, sessionFor, onShift, cappedOffer, posParking } = t;
const ip = '198.51.100.44';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function scannedOffer(programId: string, offerId: string) {
  const cashier = await onShift();
  const created = await c.sales.create(cashier, CEDAR1, key(), {
    programs: [{ programId, itemCount: 1 }],
    offerId,
  });
  const { pendingToken } = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
  return { cashier, id: created.sale.id, pendingToken };
}
const entries = async () => (await db.selectFrom('ledger_entries').select('id').execute()).length;

describe('P04-04: shift-close reconciliation', () => {
  it('lists scanned, parked and approved sales to the manager, who settles and voids them; nothing happens by itself', async () => {
    await posParking('supported');
    const program = await published();
    const offer = await cappedOffer({ cap: 3 });
    const scanned = await scannedOffer(program.id, offer);
    const parked = await scannedOffer(program.id, offer);
    await c.sales.park(parked.cashier, parked.id, key(), { expectedVersion: 2 });
    const approved = await scannedOffer(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: approved.pendingToken });
    const manager = await sessionFor(MANAGER_A);
    const read = () => c.sales.open(manager, CEDAR1, 'reconciliation', { limit: 20 });
    const list = await read();
    expect(list.nextCursor).toBeNull();
    expect(Object.fromEntries(list.sales.map((sale) => [sale.id, sale.status]))).toEqual({
      [scanned.id]: 'scanned',
      [parked.id]: 'parked',
      [approved.id]: 'approved',
    });
    expect(
      list.sales.every((sale) => sale.reference && sale.purchasedAt && sale.receiptReference === null),
    ).toBe(true);
    // Reading changed nothing: the hold and the missing credit are as they were.
    const left = () =>
      db.selectFrom('offers').select('global_remaining').where('id', '=', offer).executeTakeFirstOrThrow();
    expect([(await left()).global_remaining, await entries()]).toEqual([2, 0]);
    expect((await read()).sales.map((sale) => sale.version)).toEqual(list.sales.map((sale) => sale.version));

    // A lost answer: the manager reads the committed sale, then the same operation replays once.
    const version = list.sales.find((sale) => sale.id === approved.id)?.version as number;
    const operation = key();
    const body = { expectedVersion: version, receiptReference: 'SC-1', tillId: '1' };
    await c.settlement.confirmPaid(manager, approved.id, operation, body);
    expect((await c.sales.read(manager, approved.id)).status).toBe('settled');
    expect((await c.settlement.confirmPaid(manager, approved.id, operation, body)).replayed).toBe(true);
    expect(await entries()).toBe(1);
    await c.settlement.void(manager, scanned.id, key(), { expectedVersion: 2, reason: 'bill_cancelled' });
    expect((await read()).sales.map((sale) => sale.id)).toEqual([parked.id]);
    // Sweeps close what lapsed; an approved sale would have stayed (checkout-offers.int.test.ts).
    h.clock.advance(10 * 60_000);
    expect(await expireParkedSales(db, h.clock)).toBe(1);
    expect((await read()).sales).toEqual([]);
  });

  it('reaches all of 130 unresolved sales in bounded, stable pages, for this shop only', async () => {
    const seed = (shopId: string, letter: string, count: number) =>
      pool.query(
        `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date,
                            inputs, selection, created_at, updated_at)
         SELECT $1, $2, $3 || translate(lpad(i::text, 7, '0'), '0123456789', 'ABCDEFGHJK'), $4, $3 || '-reconcile-' || i,
                'scanned', $5, '2027-06-01', '{}', '{"options":[],"excluded":[]}',
                $5::timestamptz + (i / 4 || ' seconds')::interval, $5
         FROM generate_series(1, $6::int) AS i`,
        [A.id, shopId, letter, CASHIER_A, h.clock.now(), count],
      );
    await seed(CEDAR1, 'M', 130);
    await seed(CEDAR2, 'N', 5);
    const manager = await sessionFor(MANAGER_A);
    const walk = async (limit: number) => {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await c.sales.open(manager, CEDAR1, 'reconciliation', {
          limit,
          ...(cursor ? { cursor } : {}),
        });
        expect(page.sales.length).toBeLessThanOrEqual(limit);
        seen.push(...page.sales.map((sale) => sale.reference));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return seen;
    };
    const all = await walk(50);
    expect(new Set(all).size).toBe(130);
    expect(all.every((reference) => reference.startsWith('M'))).toBe(true);
    expect(await walk(9)).toEqual(all);
    const other = await db
      .selectFrom('sales')
      .select('id')
      .where('shop_id', '=', CEDAR2)
      .limit(1)
      .executeTakeFirstOrThrow();
    expect(await code(c.sales.open(manager, CEDAR1, 'reconciliation', { limit: 20, cursor: other.id }))).toBe(
      'invalid_request',
    );
    expect(await code(c.sales.open(manager, CEDAR2, 'reconciliation', { limit: 20 }))).toBe('forbidden');
    const cashier = await sessionFor(CASHIER_A);
    expect(await code(c.sales.open(cashier, CEDAR1, 'reconciliation', { limit: 20 }))).toBe('forbidden');
  });
});

describe('POS parking follows the shop (owner decision 42)', () => {
  it.each(['unknown', 'unsupported'] as const)(
    'a shop set to %s refuses parking, whatever the request says; waiting and finishing without the offer remain',
    async (setting) => {
      await posParking(setting);
      const program = await published();
      const offer = await cappedOffer({ cap: 2 });
      const cashier = await onShift();
      const created = await c.sales.create(cashier, CEDAR1, key(), {
        programs: [{ programId: program.id, itemCount: 1 }],
        offerId: offer,
        posCanPark: true,
      } as never);
      expect(created.sale.posCanPark).toBe(false);
      const { pendingToken } = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
      expect(await code(c.sales.park(cashier, created.sale.id, key(), { expectedVersion: 2 }))).toBe(
        'parking_unavailable',
      );
      const finished = await c.sales.finishWithoutOffer(cashier, created.sale.id, key(), {
        expectedVersion: 2,
      });
      expect(finished.sale).toMatchObject({ status: 'scanned', offerStatus: 'closed_without_offer' });
      await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
      expect(await entries()).toBe(1);
    },
  );

  it('changing the setting decides new sales only: existing ones keep theirs, with the same deadline and settlement', async () => {
    await posParking('supported');
    const program = await published();
    const offer = await cappedOffer({ cap: 3, oncePerNumber: false });
    const before = await scannedOffer(program.id, offer);
    await posParking('unsupported');
    const after = await scannedOffer(program.id, offer);
    expect(await code(c.sales.park(after.cashier, after.id, key(), { expectedVersion: 2 }))).toBe(
      'parking_unavailable',
    );
    const parked = await c.sales.park(before.cashier, before.id, key(), { expectedVersion: 2 });
    expect(parked.sale).toMatchObject({
      status: 'parked',
      posCanPark: true,
      parkExpiresAt: new Date(h.clock.now().getTime() + 10 * 60_000).toISOString(),
    });
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: before.pendingToken });
    h.clock.advance(48 * 3600_000);
    expect([await expireParkedSales(db, h.clock), await expirePendingClaims(db, h.clock)]).toEqual([0, 1]);
    const approved = await c.sales.read(before.cashier, before.id);
    const settled = await c.settlement.confirmPaid(before.cashier, before.id, key(), {
      expectedVersion: approved.version,
      receiptReference: 'PK-1',
    });
    expect(settled.sale.status).toBe('settled');
    // And the other way: enabling it later does not open parking on a sale created before.
    const late = await scannedOffer(program.id, offer);
    await posParking('supported');
    expect(await code(c.sales.park(late.cashier, late.id, key(), { expectedVersion: 2 }))).toBe(
      'parking_unavailable',
    );
  });
});
