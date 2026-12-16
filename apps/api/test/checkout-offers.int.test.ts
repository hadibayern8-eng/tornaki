import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PHONE_FAILURES, SYNTHETIC_PHONES, createListenerClient } from '@tornaki/db';
import { SaleStatusListener } from '../src/checkout/status-listener.js';
import { SaleStatusService } from '../src/checkout/status.service.js';
import { expireParkedSales, expirePendingClaims, expireQrTokens } from '../../worker/src/checkout.js';
import { testDatabaseUrl, waitFor } from '../../../tests/support/integration.js';
import {
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  PHONE_CUSTOMER,
  code,
  createCheckoutHarness,
  errorBody,
  key,
} from './support/checkout-harness.js';

/**
 * Phase 04 promotional checkout on real PostgreSQL (docs/decisions/0017): verified identity, atomic
 * allocation of synthetic capped offers (decision D1), provisional credit until Confirm paid,
 * settlement exactly once, void releasing a slot exactly once, parking and its sweep, receipt
 * requirements (decision D5), PRV-01 with the fake WhatsApp failure numbers, and the long-poll
 * wake-up through LISTEN/NOTIFY. Races are staged with row locks held in another connection and
 * observed in pg_stat_activity, never with sleeps.
 */
const t = createCheckoutHarness(20);
const { h, db, c, pool, reset, paidRetailerA, published, sessionFor, onShift, cappedOffer } = t;
const ip = '198.51.100.41';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function stampCard() {
  return published({
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
  });
}

/** Hold a row lock in another connection until released (staging a race deterministically). */
async function hold(sqlText: string, params: unknown[]) {
  const client = await pool.connect();
  await client.query('BEGIN');
  await client.query(sqlText, params);
  return async () => {
    await client.query('COMMIT');
    client.release();
  };
}

/** Wait until `count` sessions of this database are blocked on a lock. */
async function blocked(count: number) {
  await waitFor(
    async () => {
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return Number(rows[0]?.n) >= count ? true : undefined;
    },
    { what: `${count} blocked sessions`, intervalMs: 25 },
  );
}

async function promotionalSale(programId: string, offerId: string, options: { posCanPark?: boolean } = {}) {
  const cashier = await onShift();
  const created = await c.sales.create(cashier, CEDAR1, key(), {
    programs: [{ programId, itemCount: 2 }],
    offerId,
    posCanPark: options.posCanPark ?? false,
  } as never);
  const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
  return { cashier, sale: created.sale, pendingToken: scanned.pendingToken };
}

const stock = async (offerId: string) => {
  const offer = await db
    .selectFrom('offers')
    .select('global_remaining')
    .where('id', '=', offerId)
    .executeTakeFirstOrThrow();
  const branch = await db
    .selectFrom('offer_branch_allocations')
    .select('remaining')
    .where('offer_id', '=', offerId)
    .where('shop_id', '=', CEDAR1)
    .executeTakeFirstOrThrow();
  return { global: offer.global_remaining, branch: branch.remaining };
};

describe('verified identity before any stock', () => {
  it('an anonymous scan allocates nothing; an unverified shopper and the retailer staff are refused without a slot', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 3 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
    expect(await stock(offer)).toEqual({ global: 3, branch: 3 });
    expect((await c.sales.read(cashier, sale.id)).releasesCashier).toBe(false);
    expect(await code(c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken }))).toBe(
      'phone_verification_required',
    );
    expect(await stock(offer)).toEqual({ global: 3, branch: 3 });
    expect((await c.sales.read(cashier, sale.id)).offerRefusal).toBe('phone_verification_required');
    await db
      .insertInto('verified_phones')
      .values({
        user_id: MANAGER_A,
        e164: '+12025550120',
        verified_via: 'whatsapp_code',
        verified_at: h.clock.now(),
      })
      .execute();
    const staff = await promotionalSale(program.id, offer);
    expect(
      await code(c.claims.claim(await sessionFor(MANAGER_A), key(), { pendingToken: staff.pendingToken })),
    ).toBe('staff_excluded');
    expect(await db.selectFrom('redemptions').select('id').execute()).toHaveLength(0);
  });

  it('once per verified number, even after the number moves to another account', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 5 });
    const first = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: first.pendingToken });
    const second = await promotionalSale(program.id, offer);
    expect(
      await code(c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: second.pendingToken })),
    ).toBe('already_redeemed');
    // Customer 2 releases the number; Customer 1 verifies the same number.
    await db
      .updateTable('verified_phones')
      .set({ status: 'released', released_at: h.clock.now(), release_reason: 'user_released' })
      .where('user_id', '=', CUSTOMER_2)
      .execute();
    await db
      .insertInto('verified_phones')
      .values({
        user_id: CUSTOMER_1,
        e164: SYNTHETIC_PHONES.customer2.e164,
        verified_via: 'whatsapp_code',
        verified_at: h.clock.now(),
      })
      .execute();
    expect(
      await code(c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: second.pendingToken })),
    ).toBe('already_redeemed');
    expect(await stock(offer)).toEqual({ global: 4, branch: 4 });
  });
});

describe('QR-01: two verified shoppers race for the last slot', () => {
  it('exactly one allocation, one exhausted answer, no negative stock; the losing sale finishes without the offer', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const one = await promotionalSale(program.id, offer);
    const two = await promotionalSale(program.id, offer);
    const shopperA = await sessionFor(CUSTOMER_2);
    const shopperB = await sessionFor(PHONE_CUSTOMER);
    // Hold the offer row so both approvals reach the inventory lock, then let them race.
    const release = await hold('SELECT id FROM offers WHERE id = $1 FOR UPDATE', [offer]);
    const racing = [
      c.claims.claim(shopperA, key(), { pendingToken: one.pendingToken }).then(
        () => 'approved',
        (error) => code(Promise.reject(error)),
      ),
      c.claims.claim(shopperB, key(), { pendingToken: two.pendingToken }).then(
        () => 'approved',
        (error) => code(Promise.reject(error)),
      ),
    ];
    await blocked(2);
    await release();
    const outcomes = (await Promise.all(racing)).sort();
    expect(outcomes).toEqual(['approved', 'out_of_stock']);
    expect(await stock(offer)).toEqual({ global: 0, branch: 0 });
    const redemptions = await db.selectFrom('redemptions').select(['status', 'sale_id']).execute();
    expect(redemptions).toHaveLength(1);
    const loser = redemptions[0]?.sale_id === one.sale.id ? two : one;
    const loserCustomer = loser === one ? shopperA : shopperB;
    const view = await c.sales.read(loser.cashier, loser.sale.id);
    expect(view).toMatchObject({ status: 'scanned', offerRefusal: 'out_of_stock', releasesCashier: false });
    // The cashier completes the bill without the discount; the shopper's claim earns ordinary loyalty.
    const finished = await c.sales.finishWithoutOffer(loser.cashier, loser.sale.id, key(), {
      expectedVersion: view.version,
    });
    expect(finished.sale).toMatchObject({ offerStatus: 'closed_without_offer', releasesCashier: true });
    const ordinary = await c.claims.claim(loserCustomer, key(), { pendingToken: loser.pendingToken });
    expect(ordinary.receipt).toMatchObject({
      kind: 'ordinary',
      credits: [{ quantity: 2, status: 'credited' }],
    });
    expect(await stock(offer)).toEqual({ global: 0, branch: 0 });
  });

  it('the branch allocation limits a shop even when the global ceiling has room', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 10, allocations: { [CEDAR1]: 1, [CEDAR2]: 5 } });
    const one = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: one.pendingToken });
    const two = await promotionalSale(program.id, offer);
    expect(
      await code(c.claims.claim(await sessionFor(PHONE_CUSTOMER), key(), { pendingToken: two.pendingToken })),
    ).toBe('out_of_stock');
    const offerRow = await db
      .selectFrom('offers')
      .select('global_remaining')
      .where('id', '=', offer)
      .executeTakeFirstOrThrow();
    expect(offerRow.global_remaining).toBe(9);
  });
});

describe('QR-02: approval, lost settlement acknowledgement and a competing void', () => {
  it('approval holds the slot with provisional credit only; Confirm paid settles once and releases usable credit', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 2 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
    const claimed = await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    expect(claimed.receipt).toMatchObject({
      kind: 'promotional',
      credits: [{ status: 'provisional', balance: null }],
    });
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(0);
    expect(await db.selectFrom('program_progress').select('balance').execute()).toHaveLength(0);
    const approved = await c.sales.read(cashier, sale.id);
    expect(approved).toMatchObject({
      status: 'approved',
      offerStatus: 'approved',
      receiptRequired: true,
      releasesCashier: false,
    });
    expect(await stock(offer)).toEqual({ global: 1, branch: 1 });

    // A capped offer needs the receipt (D5).
    expect(
      await code(c.settlement.confirmPaid(cashier, sale.id, key(), { expectedVersion: approved.version })),
    ).toBe('receipt_required');
    const operation = key();
    const body = { expectedVersion: approved.version, receiptReference: 'R-0001', tillId: '1' };
    const settled = await c.settlement.confirmPaid(cashier, sale.id, operation, body);
    expect(settled.sale).toMatchObject({ status: 'settled', releasesCashier: true });
    // The acknowledgement was lost: the cashier reads the committed state, then retries the same operation.
    expect((await c.sales.read(cashier, sale.id)).status).toBe('settled');
    const retried = await c.settlement.confirmPaid(cashier, sale.id, operation, body);
    expect(retried).toMatchObject({
      replayed: true,
      sale: { status: 'settled', version: settled.sale.version },
    });
    const entries = await db.selectFrom('ledger_entries').select(['quantity', 'customer_id']).execute();
    expect(entries).toEqual([{ quantity: '2', customer_id: CUSTOMER_2 }]);
    expect(await db.selectFrom('redemptions').select('status').execute()).toEqual([{ status: 'settled' }]);
    // A settled sale is final for void (returns are phase 05); a stale view is told the current state.
    expect(
      await code(
        c.settlement.void(cashier, sale.id, key(), {
          expectedVersion: settled.sale.version,
          reason: 'payment_failed',
        }),
      ),
    ).toBe('sale_final');
    expect(
      await code(
        c.settlement.void(cashier, sale.id, key(), {
          expectedVersion: approved.version,
          reason: 'payment_failed',
        }),
      ),
    ).toBe('sale_version_conflict');
    const purchase = await c.claims.purchase(await sessionFor(CUSTOMER_2), sale.id);
    expect(purchase).toMatchObject({ settlement: 'settled', credits: [{ status: 'credited', balance: 2 }] });
  });

  it('confirm and void racing on one approved sale: exactly one final outcome, and stock, redemption and credit reconcile', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    const version = (await c.sales.read(cashier, sale.id)).version;
    const manager = await sessionFor(MANAGER_A);
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [sale.id]);
    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error) => code(Promise.reject(error)),
      );
    const racing = [
      outcome(
        c.settlement.confirmPaid(cashier, sale.id, key(), {
          expectedVersion: version,
          receiptReference: 'R-9',
        }),
      ),
      outcome(
        c.settlement.void(manager, sale.id, key(), { expectedVersion: version, reason: 'payment_failed' }),
      ),
    ];
    await blocked(2);
    await release();
    const [confirm, voided] = await Promise.all(racing);
    expect([confirm, voided].sort()).toEqual(['ok', 'sale_version_conflict']);
    const final = await db.selectFrom('sales').select('status').executeTakeFirstOrThrow();
    const redemption = await db.selectFrom('redemptions').select('status').executeTakeFirstOrThrow();
    const entries = await db.selectFrom('ledger_entries').select('id').execute();
    if (confirm === 'ok') {
      expect(final.status).toBe('settled');
      expect(redemption.status).toBe('settled');
      expect(entries).toHaveLength(1);
      expect(await stock(offer)).toEqual({ global: 0, branch: 0 });
    } else {
      expect(final.status).toBe('voided');
      expect(redemption.status).toBe('voided');
      expect(entries).toHaveLength(0);
      expect(await stock(offer)).toEqual({ global: 1, branch: 1 });
    }
  });

  it('a void releases the slot exactly once and cancels provisional credit; repeating it changes nothing', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    const version = (await c.sales.read(cashier, sale.id)).version;
    const operation = key();
    await c.settlement.void(cashier, sale.id, operation, {
      expectedVersion: version,
      reason: 'payment_failed',
    });
    await c.settlement.void(cashier, sale.id, operation, {
      expectedVersion: version,
      reason: 'payment_failed',
    });
    expect(await stock(offer)).toEqual({ global: 1, branch: 1 });
    expect(await db.selectFrom('sale_credits').select('status').execute()).toEqual([{ status: 'cancelled' }]);
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(0);
    const purchase = await c.claims.purchase(await sessionFor(CUSTOMER_2), sale.id);
    expect(purchase.settlement).toBe('voided');
  });
});

describe('parking, expiry sweeps and finish without offer', () => {
  it('parks only where the POS can suspend the bill, for ten minutes; expiry closes the attempt without slot or credit', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const noPark = await promotionalSale(program.id, offer);
    expect(await code(c.sales.park(noPark.cashier, noPark.sale.id, key(), { expectedVersion: 2 }))).toBe(
      'parking_unavailable',
    );
    const { cashier, sale } = await promotionalSale(program.id, offer, { posCanPark: true });
    const parked = await c.sales.park(cashier, sale.id, key(), { expectedVersion: 2 });
    expect(parked.sale).toMatchObject({ status: 'parked', releasesCashier: true });
    expect(parked.sale.parkExpiresAt).toBe(new Date(h.clock.now().getTime() + 10 * 60_000).toISOString());
    h.clock.advance(10 * 60_000 - 1);
    expect(await expireParkedSales(db, h.clock)).toBe(0);
    const resumed = await c.sales.resume(cashier, sale.id, key(), { expectedVersion: parked.sale.version });
    expect(resumed.sale.status).toBe('scanned');
    const again = await c.sales.park(cashier, sale.id, key(), { expectedVersion: resumed.sale.version });
    h.clock.advance(10 * 60_000);
    expect(await expireParkedSales(db, h.clock)).toBe(1);
    expect(await expireParkedSales(db, h.clock)).toBe(0);
    const expired = await c.sales.read(cashier, sale.id);
    expect(expired).toMatchObject({
      status: 'expired',
      offerStatus: 'lapsed',
      version: again.sale.version + 1,
    });
    expect(await stock(offer)).toEqual({ global: 1, branch: 1 });
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(0);
  });

  it('an approved sale awaiting payment is never voided by the parking timer or any sweep', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer, { posCanPark: true });
    await c.sales.park(cashier, sale.id, key(), { expectedVersion: 2 });
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
    h.clock.advance(48 * 3600_000);
    expect(await expireParkedSales(db, h.clock)).toBe(0);
    expect(await expirePendingClaims(db, h.clock)).toBe(0);
    expect(await expireQrTokens(db, h.clock)).toBe(0);
    expect((await c.sales.read(cashier, sale.id)).status).toBe('approved');
    expect(await stock(offer)).toEqual({ global: 0, branch: 0 });
  });

  it('the parking deadline is the offer end when that comes first; sweeps expire unscanned QRs and lapsed claims once', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 2, endsAt: new Date(h.clock.now().getTime() + 3 * 60_000) });
    const { cashier, sale } = await promotionalSale(program.id, offer, { posCanPark: true });
    const parked = await c.sales.park(cashier, sale.id, key(), { expectedVersion: 2 });
    expect(parked.sale.parkExpiresAt).toBe(new Date(h.clock.now().getTime() + 3 * 60_000).toISOString());

    const unscanned = await c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
      posCanPark: false,
    } as never);
    const scannedOnly = await c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
      posCanPark: false,
    } as never);
    await c.claims.scan({ qrToken: scannedOnly.qr?.token as string, ip });
    h.clock.advance(5 * 60_000);
    expect(await expireQrTokens(db, h.clock)).toBe(1);
    expect((await c.sales.read(cashier, unscanned.sale.id)).status).toBe('qr_expired');
    h.clock.advance(24 * 3600_000);
    // The scanned-only sale's claim and the parked sale's claim both lapse; only the scanned-only
    // sale changes status here (the parked one is closed by the parking sweep).
    expect(await expirePendingClaims(db, h.clock)).toBe(2);
    expect(await expirePendingClaims(db, h.clock)).toBe(0);
    expect((await c.sales.read(cashier, scannedOnly.sale.id)).status).toBe('expired');
  });
});

describe('receipt requirement (decision D5) and customer-specific offers', () => {
  it('requires a receipt for LBP offers and offers of US$25 or more, not for a smaller USD customer-specific offer', async () => {
    const program = await stampCard();
    const settleWith = async (options: Parameters<typeof cappedOffer>[0]) => {
      const offer = await cappedOffer(options);
      if (options?.kind === 'customer_specific') {
        await db
          .insertInto('offer_recipients')
          .values({
            offer_id: offer,
            retailer_id: (
              await db
                .selectFrom('offers')
                .select('retailer_id')
                .where('id', '=', offer)
                .executeTakeFirstOrThrow()
            ).retailer_id,
            customer_id: CUSTOMER_2,
          })
          .execute();
      }
      const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
      await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
      const view = await c.sales.read(cashier, sale.id);
      return {
        view,
        attempt: c.settlement.confirmPaid(cashier, sale.id, key(), { expectedVersion: view.version }),
      };
    };
    const small = await settleWith({
      kind: 'customer_specific',
      cap: null,
      valueMinor: 2499,
      currency: 'USD',
    });
    expect(small.view.receiptRequired).toBe(false);
    expect((await small.attempt).sale.status).toBe('settled');
    const large = await settleWith({
      kind: 'customer_specific',
      cap: null,
      valueMinor: 2500,
      currency: 'USD',
      oncePerNumber: false,
    });
    expect(await code(large.attempt)).toBe('receipt_required');
    const lbp = await settleWith({
      kind: 'customer_specific',
      cap: null,
      valueMinor: 100,
      currency: 'LBP',
      oncePerNumber: false,
    });
    expect(await code(lbp.attempt)).toBe('receipt_required');
  });

  it('a customer-specific offer is refused to anyone who is not a named recipient', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ kind: 'customer_specific', cap: null });
    const { pendingToken } = await promotionalSale(program.id, offer);
    expect(await code(c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken }))).toBe(
      'not_a_recipient',
    );
  });
});

describe('PRV-01: WhatsApp verification degraded during a capped offer', () => {
  it('no slot without a verified number; already-verified shoppers redeem; the ordinary path continues', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 5 });
    const outcomes = [];
    for (const phone of Object.values(SYNTHETIC_PHONE_FAILURES)) {
      outcomes.push(
        await c.phones.start({
          purpose: 'verify',
          phone,
          locale: 'en',
          userId: CUSTOMER_1,
          ip: '198.51.100.90',
        }),
      );
    }
    // Failed or uncertain sends never verify the number: there is no fallback verification.
    expect(outcomes.map((outcome) => (outcome.ok ? 'started' : outcome.code)).sort()).toEqual(
      expect.arrayContaining(['whatsapp_unreachable']),
    );
    expect(
      await db.selectFrom('verified_phones').select('id').where('user_id', '=', CUSTOMER_1).execute(),
    ).toHaveLength(0);
    const unverified = await promotionalSale(program.id, offer);
    expect(
      await code(
        c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: unverified.pendingToken }),
      ),
    ).toBe('phone_verification_required');
    expect(await stock(offer)).toEqual({ global: 5, branch: 5 });
    const verified = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: verified.pendingToken });
    expect(await stock(offer)).toEqual({ global: 4, branch: 4 });
    const view = await c.sales.read(unverified.cashier, unverified.sale.id);
    await c.sales.finishWithoutOffer(unverified.cashier, unverified.sale.id, key(), {
      expectedVersion: view.version,
    });
    const ordinary = await c.claims.claim(await sessionFor(CUSTOMER_1), key(), {
      pendingToken: unverified.pendingToken,
    });
    expect(ordinary.receipt.kind).toBe('ordinary');
  });
});

describe('long poll: NOTIFY after commit and committed-state re-read', () => {
  it('wakes on a committed change, not on a rolled-back one, and recovers on timeout', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 1 });
    const { cashier, sale, pendingToken } = await promotionalSale(program.id, offer);
    const listener = new SaleStatusListener(() =>
      createListenerClient(testDatabaseUrl(), 'tornaki-tests-listen'),
    );
    await listener.start();
    try {
      expect(listener.connected).toBe(true);
      const polls = new SaleStatusService(c.sales, listener, h.sessions, 4_000);
      const version = (await c.sales.read(cashier, sale.id)).version;
      // Already advanced: answered at once.
      expect((await polls.poll(cashier, sale.id, version - 1)).version).toBe(version);
      // A rolled-back change wakes nobody; the poll times out with the same version.
      const started = Date.now();
      const rolledBack = polls.poll(cashier, sale.id, version);
      await waitFor(async () => (listener.waiting > 0 ? true : undefined), { intervalMs: 10 });
      await db
        .transaction()
        .execute(async (trx) => {
          await trx
            .updateTable('sales')
            .set({ version: version + 1, updated_at: h.clock.now() })
            .where('id', '=', sale.id)
            .execute();
          throw new Error('roll back');
        })
        .catch(() => undefined);
      expect((await rolledBack).version).toBe(version);
      expect(Date.now() - started).toBeGreaterThanOrEqual(3_900);
      // A committed change (the shopper's approval) wakes the poll promptly.
      const waiting = polls.poll(cashier, sale.id, version);
      await waitFor(async () => (listener.waiting > 0 ? true : undefined), { intervalMs: 10 });
      const woke = Date.now();
      await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken });
      const after = await waiting;
      expect(after).toMatchObject({ status: 'approved', version: version + 1 });
      expect(Date.now() - woke).toBeLessThan(3_000);
      // Authorization is rechecked on every answer.
      await h.sessions.revoke(cashier.sessionId, cashier.userId, 'sign_out');
      expect(await code(polls.poll(cashier, sale.id, 0))).toBe('unauthenticated');
    } finally {
      await listener.stop();
    }
  });
});

describe('cashier limit', () => {
  it('stops one cashier at the offer limit without consuming stock', async () => {
    const program = await stampCard();
    const offer = await cappedOffer({ cap: 5, cashierLimit: 1 });
    const one = await promotionalSale(program.id, offer);
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: one.pendingToken });
    const two = await promotionalSale(program.id, offer);
    const refused = await errorBody(
      c.claims.claim(await sessionFor(PHONE_CUSTOMER), key(), { pendingToken: two.pendingToken }),
    );
    expect(refused.code).toBe('cashier_limit_reached');
    expect(await stock(offer)).toEqual({ global: 4, branch: 4 });
  });
});
