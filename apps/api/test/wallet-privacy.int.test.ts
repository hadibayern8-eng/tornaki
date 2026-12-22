import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { SESSION_POLICY } from '../src/auth/session.service.js';
import { deliverPhase05Notices, tidyCollectionAttempts } from '../../worker/src/rewards.js';
import {
  CASHIER_A,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  MANAGER_B,
  SYNTHETIC_PNG,
  code,
  createRewardsHarness,
  key,
  tokenOf,
} from './support/rewards-harness.js';

/**
 * Phase 05 read models, deletion intake and audit integrity (owner decision 51, D12, D14 to D16; AUD-01
 * to AUD-03), account separation during pending operations, worker repeatability, and a return of an
 * outage-approved purchase.
 */
const t = createRewardsHarness();
const { h, db, c, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, collect } = t;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

describe('customer wallet and history; the manager sees the same facts in their shop (WAL-01 to WAL-05)', () => {
  it('shows progress, rewards by state, purchases, returns, collection and complaints, newest first, in pages', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    h.clock.advance(60_000);
    const manager = await sessionFor(MANAGER_A);
    await r.returns.recordReturn(manager, CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'Returned one',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    });
    h.clock.advance(60_000);
    await buy({ customer, programs: [{ programId: royal.id, itemCount: 1 }] });
    h.clock.advance(60_000);
    const rewardId = (await rewardOf(royal.id, CUSTOMER_1))?.id as string;
    await collect({ customer, rewardId, cashier: await sessionFor(CASHIER_A) });
    const wallet = await r.wallet.wallet(customer, { limit: 50 });
    expect(wallet.programs[0]).toMatchObject({
      name: 'Christmas Royal',
      balance: 10,
      threshold: 10,
      completed: true,
      status: 'active',
    });
    expect(wallet.rewards[0]).toMatchObject({ state: 'collected', description: 'Free coffee' });
    expect(JSON.stringify(wallet)).not.toMatch(/storedValue|cashValue|walletBalance/i);
    const first = await r.wallet.history(customer, { limit: 2 });
    expect(first.items.map((item) => item.kind)).toEqual(['reward_collected', 'purchase']);
    const rest = await r.wallet.history(customer, { limit: 10, cursor: first.nextCursor as string });
    // The first purchase and the reward it completed share one instant: ordered by id between them.
    expect(rest.items.map((item) => item.kind)[0]).toBe('return');
    expect(rest.items.map((item) => item.kind).sort()).toEqual(['purchase', 'return', 'reward_earned']);
    expect(rest.nextCursor).toBeNull();
    // Another customer sees nothing of it.
    expect((await r.wallet.history(await sessionFor(CUSTOMER_2), { limit: 10 })).items).toEqual([]);
    expect(await code(r.wallet.reward(await sessionFor(CUSTOMER_2), rewardId))).toBe('reward_not_found');
    // The shop's history: the same purchases, the return and the collection, without the customer.
    const shop = await r.wallet.shopHistory(manager, CEDAR1, { limit: 20 });
    expect(shop.items.map((item) => item.kind).sort()).toEqual([
      'purchase',
      'purchase',
      'return',
      'reward_collected',
    ]);
    expect(JSON.stringify(shop)).not.toMatch(/Synthetic Customer|customer/i);
    expect(await code(r.wallet.shopHistory(await sessionFor(MANAGER_B), CEDAR1, { limit: 5 }))).toBe(
      'forbidden',
    );
  });
});

describe('a return of an outage-approved purchase (P05-01)', () => {
  it('uses the approved inputs and the outage claim as the purchase; the POS reference is required', async () => {
    const royal = await published();
    await db
      .insertInto('service_outages')
      .values({
        started_at: new Date(h.clock.now().getTime() - 60_000),
        restored_at: new Date(h.clock.now().getTime() + 60_000),
        created_at: h.clock.now(),
      })
      .execute();
    const purchasedAt = h.clock.now();
    h.clock.advance(2 * 60_000);
    const submitted = await c.outage.submit(await sessionFor(CUSTOMER_1), key(), {
      shopId: CEDAR1,
      purchasedAt: purchasedAt.toISOString(),
      receiptReference: 'OUT-1',
      evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
    });
    await c.review.decide(await sessionFor(MANAGER_A), CEDAR1, submitted.claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Matched POS',
      inputs: { programs: [{ programId: royal.id, itemCount: 3 }] },
    });
    const manager = await sessionFor(MANAGER_A);
    const found = await r.returns.lookup(manager, CEDAR1, {
      receipt: 'out-1',
      date: submitted.claim.businessDate,
    });
    expect(found.purchases).toEqual([
      expect.objectContaining({ kind: 'outage_claim', id: submitted.claim.id }),
    ]);
    const body = {
      reason: 'Returned one',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    };
    expect(
      await code(r.returns.recordReturn(manager, CEDAR1, 'outage_claim', submitted.claim.id, key(), body)),
    ).toBe('pos_reference_required');
    const done = await r.returns.recordReturn(manager, CEDAR1, 'outage_claim', submitted.claim.id, key(), {
      ...body,
      posReference: 'RET-OUT-1',
      posBusinessDate: await t.businessDate(),
    });
    expect(done.purchase.programs[0]).toMatchObject({ original: 3, remaining: 2, creditedQuantity: 2 });
    expect(
      Number((await db.selectFrom('program_progress').select('balance').executeTakeFirstOrThrow()).balance),
    ).toBe(2);
  });
});

describe('deletion intake (D15, D16)', () => {
  it('needs a recent sign-in, shows what is pending, records one request, and changes nothing else', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    await buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    const rewardId = (await rewardOf(royal.id, CUSTOMER_1))?.id as string;
    await r.complaints.file(customer, rewardId, key(), { shopId: CEDAR1, description: 'Refused' });
    h.clock.advance(SESSION_POLICY.recentAuthMs + 1_000);
    expect(await code(r.deletion.request(customer, key(), { channel: 'app' }))).toBe(
      'reauthentication_required',
    );
    const fresh = await sessionFor(CUSTOMER_1);
    const before = await r.deletion.status(fresh);
    expect(before).toMatchObject({ request: null, pending: { pendingRewards: 1, openComplaints: 1 } });
    const requestKey = key();
    const done = await r.deletion.request(fresh, requestKey, { channel: 'app' });
    expect(done.request).toMatchObject({
      status: 'received',
      channel: 'app',
      pendingAtRequest: { pendingRewards: 1, openComplaints: 1 },
    });
    expect(done.processing).toBe('awaiting_retention_rules');
    // Repeating returns the same request; another channel too.
    expect((await r.deletion.request(fresh, requestKey, { channel: 'app' })).request?.reference).toBe(
      done.request?.reference,
    );
    expect((await r.deletion.request(fresh, key(), { channel: 'web' })).request?.reference).toBe(
      done.request?.reference,
    );
    expect(await db.selectFrom('deletion_requests').select('id').execute()).toHaveLength(1);
    // Nothing deleted, disabled or signed out: the session works, the reward and complaint stay usable.
    expect(
      (
        await h.sessions.authenticate(
          (
            await h.sessions.issue({
              userId: CUSTOMER_1,
              identityId: null,
              clientKind: 'mobile',
              authenticatedAt: h.clock.now(),
            })
          ).accessToken,
        )
      ).ok,
    ).toBe(true);
    expect(
      (await db.selectFrom('users').select('status').where('id', '=', CUSTOMER_1).executeTakeFirstOrThrow())
        .status,
    ).toBe('active');
    expect((await r.wallet.reward(fresh, rewardId)).state).toBe('available');
    const code1 = await r.collection.issueCode(fresh, rewardId, key());
    expect(code1.code).toMatch(/^[A-Z2-9]{6}$/);
    await deliverPhase05Notices(db, h.clock);
    expect((await r.wallet.notices(fresh, { limit: 50 })).notices.map((n) => n.kind)).toContain(
      'deletion_received',
    );
  });
});

describe('audit integrity and privileged reads (AUD-01, AUD-02)', () => {
  it('refuses update, delete and truncate of audit events', async () => {
    const royal = await published();
    await buy({ customer: await sessionFor(CUSTOMER_1), programs: [{ programId: royal.id, itemCount: 1 }] });
    await expect(sql`UPDATE audit_events SET action = 'x.y'`.execute(db)).rejects.toMatchObject({
      constraint: 'audit_events_append_only',
    });
    await expect(sql`DELETE FROM audit_events`.execute(db)).rejects.toMatchObject({
      constraint: 'audit_events_append_only',
    });
    await expect(sql`TRUNCATE audit_events`.execute(db)).rejects.toMatchObject({
      constraint: 'audit_events_append_only',
    });
    expect(
      Number((await sql<{ n: string }>`SELECT count(*) AS n FROM audit_events`.execute(db)).rows[0]?.n),
    ).toBeGreaterThan(0);
  });

  it('every staff read of customer-linked records writes one event without content', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 2 }] });
    const manager = await sessionFor(MANAGER_A);
    await r.returns.lookup(manager, CEDAR1, { reference: sale.reference });
    await r.returns.detail(manager, CEDAR1, 'sale', sale.saleId);
    await r.wallet.shopHistory(manager, CEDAR1, { limit: 5 });
    await r.cases.list(manager, CEDAR1, 'open', { limit: 50 });
    await r.complaints.listForShop(manager, CEDAR1, 'actionable', { limit: 50 });
    const events = await db
      .selectFrom('audit_events')
      .select(['action', 'actor_user_id', 'shop_id', 'subject_user_id', 'details'])
      .where('action', 'like', 'staff\\_read.%')
      .orderBy('id')
      .execute();
    expect(events.map((e) => e.action)).toEqual([
      'staff_read.purchase_lookup',
      'staff_read.purchase_detail',
      'staff_read.shop_history',
      'staff_read.case_list',
      'staff_read.complaint_list',
    ]);
    expect(events.every((e) => e.actor_user_id === MANAGER_A && e.shop_id === CEDAR1)).toBe(true);
    expect(events[1]).toMatchObject({ subject_user_id: CUSTOMER_1, details: { recordId: sale.saleId } });
    for (const event of events)
      expect(Object.keys(event.details as object).sort()).toEqual(expect.arrayContaining(['recordId']));
  });
});

describe('account separation and worker repeatability', () => {
  it('a collection link opened under another account is refused; the right account still confirms', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    await buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    const rewardId = (await rewardOf(royal.id, CUSTOMER_1))?.id as string;
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    const token = tokenOf(issued.qr?.url as string);
    // The phone's browser is signed in as someone else: nothing is shown or confirmed for them.
    const other = await sessionFor(CUSTOMER_2);
    expect(await code(r.collection.preview(other, token))).toBe('collection_code_invalid');
    expect(await code(r.collection.confirm(other, key(), token))).toBe('collection_code_invalid');
    expect((await r.collection.confirm(customer, key(), token)).state).toBe('confirmed');
  });

  it('delayed and concurrent workers deliver each notice once and end lapsed holds once', async () => {
    const royal = await published({ returnPolicy: 'pause_until_requalified' });
    const customer = await sessionFor(CUSTOMER_1);
    const sale = await buy({ customer, programs: [{ programId: royal.id, itemCount: 10 }] });
    const rewardId = (await rewardOf(royal.id, CUSTOMER_1))?.id as string;
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const cashier = await sessionFor(CASHIER_A);
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', sale.saleId, key(), {
      reason: 'One returned',
      full: false,
      returned: { programs: [{ programId: royal.id, itemCount: 1 }] },
    });
    // The worker was down for a day; two of them start at once.
    h.clock.advance(24 * 3_600_000);
    await Promise.all([deliverPhase05Notices(db, h.clock), deliverPhase05Notices(db, h.clock)]);
    const kinds = (await r.wallet.notices(customer, { limit: 50 })).notices.map((n) => n.kind).sort();
    expect(kinds).toEqual(['return_recorded', 'reward_paused']);
    // The hold was already cancelled by the pause; nothing more for the tidy sweep.
    expect(await tidyCollectionAttempts(db, h.clock)).toBe(0);
    expect((await r.collection.status(cashier, attempt.attemptId)).status).toBe('cancelled');
  });
});
