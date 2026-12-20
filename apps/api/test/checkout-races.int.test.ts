import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createListenerClient } from '@tornaki/db';
import { SaleStatusListener } from '../src/checkout/status-listener.js';
import { SaleStatusService } from '../src/checkout/status.service.js';
import { expireParkedSales, expireQrTokens } from '../../worker/src/checkout.js';
import { testDatabaseUrl, waitFor } from '../../../tests/support/integration.js';
import {
  CASHIER_A,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  SYNTHETIC_PNG,
  code,
  createCheckoutHarness,
  key,
} from './support/checkout-harness.js';

/**
 * Checkout races and revocations on real PostgreSQL (docs/decisions/0017, lock order). Each race is
 * staged by holding a row in another connection until both operations are seen waiting in
 * pg_stat_activity, then releasing it. Whatever the winner, the committed rows must reconcile.
 */
const t = createCheckoutHarness(20);
const {
  h,
  db,
  c,
  pool,
  reset,
  paidRetailerA,
  published,
  sessionFor,
  onShift,
  cappedOffer,
  posParking,
  hold,
  blocked,
} = t;
const ip = '198.51.100.42';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error) => code(Promise.reject(error)),
  );

async function sale(options: { offerId?: string; posCanPark?: boolean; receiptReference?: string } = {}) {
  const program = await published();
  if (options.posCanPark) await posParking('supported');
  const cashier = await onShift();
  const created = await c.sales.create(cashier, CEDAR1, key(), {
    programs: [{ programId: program.id, itemCount: 1 }],
    ...(options.offerId ? { offerId: options.offerId } : {}),
    ...(options.receiptReference ? { receiptReference: options.receiptReference } : {}),
  } as never);
  return { program, cashier, id: created.sale.id, qrToken: created.qr?.token as string };
}
const scan = async (qrToken: string) => (await c.claims.scan({ qrToken, ip })).pendingToken;
const entries = async () => (await db.selectFrom('ledger_entries').select('id').execute()).length;
const remaining = async () =>
  (await db.selectFrom('offers').select('global_remaining').executeTakeFirstOrThrow()).global_remaining;

describe('scans and claims', () => {
  it('two simultaneous scans of one QR register one first scan', async () => {
    const one = await sale();
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [one.id]);
    const racing = [settle(scan(one.qrToken)), settle(scan(one.qrToken))];
    await blocked(2);
    await release();
    expect((await Promise.all(racing)).sort()).toEqual(['already_processed', 'ok']);
    expect(await db.selectFrom('pending_claims').select('id').execute()).toHaveLength(1);
  });

  it('two customers completing one pending claim: one credit, the other learns nothing', async () => {
    const one = await sale();
    const pendingToken = await scan(one.qrToken);
    const [a, b] = [await sessionFor(CUSTOMER_1), await sessionFor(CUSTOMER_2)];
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [one.id]);
    const racing = [
      settle(c.claims.claim(a, key(), { pendingToken })),
      settle(c.claims.claim(b, key(), { pendingToken })),
    ];
    await blocked(2);
    await release();
    expect((await Promise.all(racing)).sort()).toEqual(['already_processed', 'ok']);
    expect(await entries()).toBe(1);
  });

  it('the same operation sent twice at once waits and replays: one claim, one credit, one receipt', async () => {
    const one = await sale();
    const pendingToken = await scan(one.qrToken);
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [one.id]);
    const racing = [
      c.claims.claim(customer, operation, { pendingToken }),
      c.claims.claim(customer, operation, { pendingToken }),
    ];
    await blocked(2);
    await release();
    const [first, second] = await Promise.all(racing);
    expect(second?.receipt).toEqual(first?.receipt);
    expect([first?.replayed, second?.replayed].sort()).toEqual([false, true]);
    expect(await entries()).toBe(1);
  });
});

describe('approval against the other ways a sale can go', () => {
  it('approval racing finish-without-offer: only one commits, and stock and credit agree with it', async () => {
    const offerId = await cappedOffer({ cap: 1 });
    const one = await sale({ offerId });
    const pendingToken = await scan(one.qrToken);
    const customer = await sessionFor(CUSTOMER_2);
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [one.id]);
    const claim = c.claims.claim(customer, key(), { pendingToken });
    const finish = settle(c.sales.finishWithoutOffer(one.cashier, one.id, key(), { expectedVersion: 2 }));
    await blocked(2);
    await release();
    const [claimed, finished] = await Promise.all([claim, finish]);
    if (finished === 'ok') {
      expect(claimed.receipt.kind).toBe('ordinary');
      expect([await remaining(), await entries()]).toEqual([1, 1]);
    } else {
      expect(finished).toBe('sale_version_conflict');
      expect(claimed.receipt.kind).toBe('promotional');
      expect([await remaining(), await entries()]).toEqual([0, 0]);
    }
  });

  it('a parked attempt closes at its deadline by server time, before any sweep runs', async () => {
    const offerId = await cappedOffer({ cap: 1 });
    const one = await sale({ offerId, posCanPark: true });
    const pendingToken = await scan(one.qrToken);
    const parked = await c.sales.park(one.cashier, one.id, key(), { expectedVersion: 2 });
    h.clock.advance(10 * 60_000);
    const customer = await sessionFor(CUSTOMER_2);
    expect(await code(c.claims.claim(customer, key(), { pendingToken }))).toBe('claim_expired');
    expect(
      await code(c.sales.resume(one.cashier, one.id, key(), { expectedVersion: parked.sale.version })),
    ).toBe('sale_state_conflict');
    expect((await c.sales.read(one.cashier, one.id)).status).toBe('expired');
    expect(await remaining()).toBe(1);
    expect(await expireParkedSales(db, h.clock)).toBe(1);
  });

  it('several workers sweeping at once expire each QR once', async () => {
    await sale();
    h.clock.advance(5 * 60_000);
    const counts = await Promise.all([1, 2, 3].map(() => expireQrTokens(db, h.clock)));
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect((await db.selectFrom('sales').select('version').executeTakeFirstOrThrow()).version).toBe(2);
  });
});

describe('authorization and sessions ending during Confirm paid', () => {
  async function approved() {
    const offerId = await cappedOffer({ cap: 1 });
    const one = await sale({ offerId });
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: await scan(one.qrToken) });
    return one;
  }
  const body = { expectedVersion: 3, receiptReference: 'R-1' };

  it.each([
    [
      'a revoked assignment',
      `UPDATE role_assignments SET status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = 'left'
       WHERE user_id = $1 AND status = 'active'`,
      'forbidden',
    ],
    [
      'a revoked session',
      `UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE user_id = $1 AND $2::uuid IS NOT NULL`,
      'unauthenticated',
    ],
  ])('%s that commits first stops it, with nothing recorded', async (_name, statement, refusal) => {
    const one = await approved();
    const release = await hold(statement, [CASHIER_A, MANAGER_A]);
    const confirm = settle(c.settlement.confirmPaid(one.cashier, one.id, key(), body));
    await blocked(1);
    await release();
    expect(await confirm).toBe(refusal);
    expect((await db.selectFrom('sales').select('status').executeTakeFirstOrThrow()).status).toBe('approved');
    expect(await entries()).toBe(0);
    expect(
      await db
        .selectFrom('idempotency_records')
        .select('command')
        .where('command', '=', 'checkout.confirm_paid')
        .execute(),
    ).toHaveLength(0);
  });

  it('a token refresh during Confirm paid waits and both succeed (no deadlock)', async () => {
    const one = await approved();
    const issued = await h.sessions.issue({
      userId: CASHIER_A,
      identityId: null,
      clientKind: 'mobile',
      authenticatedAt: h.clock.now(),
    });
    const auth = await h.sessions.authenticate(issued.accessToken);
    if (!auth.ok) throw new Error(auth.code);
    const release = await hold('SELECT id FROM sales WHERE id = $1 FOR UPDATE', [one.id]);
    const confirm = settle(c.settlement.confirmPaid(auth.principal, one.id, key(), body));
    await blocked(1);
    const refresh = h.sessions.refresh(issued.refreshToken);
    await blocked(2);
    await release();
    expect(await confirm).toBe('ok');
    expect(await refresh).not.toBeNull();
  });

  it('a refused attempt records nothing, so the same operation can be corrected and succeed once', async () => {
    const one = await approved();
    const operation = key();
    expect(await code(c.settlement.confirmPaid(one.cashier, one.id, operation, { expectedVersion: 3 }))).toBe(
      'receipt_required',
    );
    expect(await settle(c.settlement.confirmPaid(one.cashier, one.id, operation, body))).toBe('ok');
    expect(await entries()).toBe(1);
  });

  it('shift-close reconciliation lists the unsettled sale to the manager, not to a cashier', async () => {
    const one = await approved();
    const list = await c.sales.open(await sessionFor(MANAGER_A), CEDAR1, 'reconciliation', { limit: 20 });
    expect(list.sales).toMatchObject([{ id: one.id, status: 'approved', receiptRequired: true }]);
    expect(await code(c.sales.open(one.cashier, CEDAR1, 'reconciliation', { limit: 20 }))).toBe('forbidden');
  });
});

describe('outage receipts', () => {
  async function outageClaims(programStart: () => Promise<unknown>) {
    await programStart();
    const purchasedAt = h.clock.now();
    h.clock.advance(60 * 60_000);
    await db
      .insertInto('service_outages')
      .values({
        started_at: new Date(purchasedAt.getTime() - 1_000),
        restored_at: new Date(purchasedAt.getTime() + 60_000),
        created_at: h.clock.now(),
      })
      .execute();
    const submit = async (customer: string) =>
      (
        await c.outage.submit(await sessionFor(customer), key(), {
          shopId: CEDAR1,
          purchasedAt: purchasedAt.toISOString(),
          receiptReference: 'OUT-1',
          evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
        })
      ).claim.id;
    return submit;
  }
  const approve = async (claimId: string, programId: string) =>
    settle(
      c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claimId, key(), {
        expectedVersion: 1,
        decision: 'approve',
        reason: 'Matched POS',
        inputs: { programs: [{ programId, itemCount: 1 }] },
      }),
    );

  it('two managers approving competing claims at once credit nobody: both go to support', async () => {
    let programId = '';
    const submit = await outageClaims(async () => (programId = (await published()).id));
    const ids = [await submit(CUSTOMER_1), await submit(CUSTOMER_2)];
    const release = await hold('SELECT id FROM outage_claims WHERE id = ANY($1::uuid[]) FOR UPDATE', [ids]);
    const racing = ids.map((id) => approve(id, programId));
    await blocked(2);
    await release();
    expect(await Promise.all(racing)).toEqual(['ok', 'ok']);
    const claims = await db.selectFrom('outage_claims').select('status').execute();
    expect(claims).toEqual([{ status: 'needs_support' }, { status: 'needs_support' }]);
    expect(await entries()).toBe(0);
    expect(await db.selectFrom('receipt_credits').select('id').execute()).toHaveLength(0);
  });

  it('a receipt credited online cannot be credited again through an outage claim', async () => {
    const one = await sale({ receiptReference: 'OUT-1' });
    await c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: await scan(one.qrToken) });
    const submit = await outageClaims(async () => undefined);
    expect(await approve(await submit(CUSTOMER_2), one.program.id)).toBe('receipt_already_credited');
    expect(await entries()).toBe(1);
  });
});

describe('listener reconnect', () => {
  it('a lost LISTEN connection wakes the poll, reconnects, and later changes still arrive', async () => {
    const one = await sale();
    const listener = new SaleStatusListener(() =>
      createListenerClient(testDatabaseUrl(), 'tornaki-races-listen'),
    );
    await listener.start();
    try {
      const polls = new SaleStatusService(c.sales, listener, h.sessions, 20_000);
      const waiting = polls.poll(one.cashier, one.id, 1);
      await waitFor(async () => (listener.waiting > 0 ? true : undefined), { intervalMs: 10 });
      await pool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'tornaki-races-listen'`,
      );
      // Woken by the lost connection, it re-reads the unchanged committed state.
      expect((await waiting).version).toBe(1);
      await waitFor(async () => (listener.connected ? true : undefined), {
        intervalMs: 20,
        what: 'reconnect',
      });
      const next = polls.poll(one.cashier, one.id, 1);
      await waitFor(async () => (listener.waiting > 0 ? true : undefined), { intervalMs: 10 });
      await scan(one.qrToken);
      expect(await next).toMatchObject({ status: 'scanned', version: 2 });
    } finally {
      await listener.stop();
    }
  });
});
