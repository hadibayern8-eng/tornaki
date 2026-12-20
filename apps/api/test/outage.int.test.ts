import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { EICAR_TEST_STRING } from '@tornaki/platform';
import { zonedToUtc } from '@tornaki/domain';
import { deliverRewardNotices } from '../../worker/src/checkout.js';
import {
  A,
  BEIRUT,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  SYNTHETIC_PNG,
  code,
  createCheckoutHarness,
  key,
} from './support/checkout-harness.js';

/**
 * OUT-01 and the outage receipt journey on real PostgreSQL with a controlled clock (business flow:
 * Platform outage at the till; owner decision 41, D3 and D4; docs/decisions/0017): a purchase in the
 * final minute of a program during a recorded outage, submitted after restoration, a duplicate
 * submission, a competing claimant, the manager's review, exactly one ordinary credit at the
 * original purchase time, and the seven-day collection window of a reward earned after the program
 * ended. Synthetic evidence only.
 */
const t = createCheckoutHarness();
const { h, db, c, reset, paidRetailerA, published, sessionFor, earn } = t;
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function outage(startedAt: Date, restoredAt: Date) {
  await db
    .insertInto('service_outages')
    .values({
      started_at: startedAt,
      restored_at: restoredAt,
      note: 'Synthetic outage',
      is_synthetic: true,
      created_at: h.clock.now(),
    })
    .execute();
}

const submission = (overrides: Record<string, unknown> = {}) => ({
  shopId: CEDAR1,
  purchasedAt: local('2027-07-15', '21:59').toISOString(),
  receiptReference: 'POS-0777',
  tillId: '3',
  evidence: { contentType: 'image/png' as const, dataBase64: SYNTHETIC_PNG },
  ...overrides,
});

describe('OUT-01: outage receipt recovery', () => {
  it('credits ordinary loyalty once at the original time; a duplicate and a later claimant of the credited receipt are refused; the post-expiry reward gets seven days', async () => {
    // Ends July 15 at 22:00 Beirut; three stamps complete it.
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 3, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    await earn(program.id, CUSTOMER_1, CEDAR1, 'earlier-purchase', { itemCount: 2 });
    await outage(local('2027-07-15', '21:40'), local('2027-07-15', '23:30'));
    h.clock.set(local('2027-07-16', '10:00'));
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const submitted = await c.outage.submit(customer, operation, submission());
    expect(submitted.claim).toMatchObject({
      status: 'pending',
      receiptReference: 'POS-0777',
      tillId: '3',
      evidenceStatus: 'clean',
    });
    expect((await c.outage.submit(customer, operation, submission())).replayed).toBe(true);
    expect(await code(c.outage.submit(customer, key(), submission()))).toBe('outage_claim_duplicate');

    const manager = await sessionFor(MANAGER_A);
    const queue = await c.review.queue(manager, CEDAR1, 'pending', { limit: 20 });
    expect(queue.claims).toHaveLength(1);
    expect(queue.claims[0]).toMatchObject({
      competingClaims: 0,
      blocker: null,
      receiptCredits: [],
      customer: { displayName: 'Synthetic Customer 1' },
    });
    const evidence = await c.review.evidence(manager, CEDAR1, submitted.claim.id);
    expect(evidence.contentType).toBe('image/png');
    const decided = await c.review.decide(manager, CEDAR1, submitted.claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Matched POS receipt 0777, till 3',
      inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
    });
    expect(decided.claim).toMatchObject({ status: 'approved' });
    const entry = await db
      .selectFrom('ledger_entries')
      .selectAll()
      .where('source_kind', '=', 'outage_claim')
      .executeTakeFirstOrThrow();
    expect(entry).toMatchObject({
      source_ref: submitted.claim.id,
      customer_id: CUSTOMER_1,
      actor_user_id: MANAGER_A,
      program_version: 1,
    });
    expect(entry.occurred_at.toISOString()).toBe(local('2027-07-15', '21:59').toISOString());
    expect(entry.recorded_at.toISOString()).toBe(h.clock.now().toISOString());

    // Another customer sends the same receipt after it was credited: refused, then rejected.
    const rival = await c.outage.submit(await sessionFor(CUSTOMER_2), key(), submission());
    expect(
      await code(
        c.review.decide(manager, CEDAR1, rival.claim.id, key(), {
          expectedVersion: 1,
          decision: 'approve',
          reason: 'Same receipt',
          inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
        }),
      ),
    ).toBe('receipt_already_credited');
    await c.review.decide(manager, CEDAR1, rival.claim.id, key(), {
      expectedVersion: 1,
      decision: 'reject',
      reason: 'Receipt already credited',
    });
    expect(
      await db.selectFrom('ledger_entries').select('id').where('source_kind', '=', 'outage_claim').execute(),
    ).toHaveLength(1);
    expect(await db.selectFrom('receipt_credits').select(['source_kind', 'till_id']).execute()).toEqual([
      { source_kind: 'outage_claim', till_id: '3' },
    ]);

    // The purchase completed the program after it ended: the reward is earned once, and its
    // individual collection window starts at the confirmed reward-ready notice.
    const reward = await db.selectFrom('program_rewards').selectAll().executeTakeFirstOrThrow();
    expect(reward.individual_collect_until).toBeNull();
    h.clock.advance(5_000);
    expect(await deliverRewardNotices(db, h.clock)).toBe(1);
    expect(await deliverRewardNotices(db, h.clock)).toBe(0);
    const notice = await db.selectFrom('customer_notices').selectAll().executeTakeFirstOrThrow();
    const after = await db
      .selectFrom('program_rewards')
      .select('individual_collect_until')
      .executeTakeFirstOrThrow();
    expect(after.individual_collect_until?.toISOString()).toBe(
      new Date(notice.delivered_at.getTime() + 7 * 24 * 3600_000).toISOString(),
    );
    // Evidence retention is provisional (D4): set for 90 days after closure, nothing deleted.
    const stored = await db.selectFrom('outage_evidence').select(['retain_until', 'deleted_at']).execute();
    expect(stored.every((row) => row.retain_until !== null && row.deleted_at === null)).toBe(true);
    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'details'])
      .where('action', '=', 'outage_evidence.accessed')
      .execute();
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(SYNTHETIC_PNG);
  });

  it('measures 48 hours from the restoration and accepts only purchases inside a recorded outage', async () => {
    await published();
    await outage(local('2027-06-10', '09:00'), local('2027-06-10', '12:00'));
    const purchase = submission({ purchasedAt: local('2027-06-10', '10:00').toISOString() });
    h.clock.set(new Date(local('2027-06-10', '12:00').getTime() + 48 * 3600_000));
    expect(await code(c.outage.submit(await sessionFor(CUSTOMER_1), key(), purchase))).toBe(
      'outage_window_closed',
    );
    h.clock.set(new Date(local('2027-06-10', '12:00').getTime() + 48 * 3600_000 - 1));
    expect((await c.outage.submit(await sessionFor(CUSTOMER_1), key(), purchase)).claim.status).toBe(
      'pending',
    );
    expect(
      await code(
        c.outage.submit(
          await sessionFor(CUSTOMER_2),
          key(),
          submission({ purchasedAt: local('2027-06-10', '08:59').toISOString() }),
        ),
      ),
    ).toBe('outage_not_recorded');
  });

  it('keeps evidence private: only the same-shop reviewing manager; infected proof is rejected and cannot be approved', async () => {
    const program = await published();
    await outage(local('2027-06-10', '09:00'), local('2027-06-10', '12:00'));
    h.clock.set(local('2027-06-10', '13:00'));
    const purchase = { purchasedAt: local('2027-06-10', '10:00').toISOString() };
    const claim = await c.outage.submit(await sessionFor(CUSTOMER_1), key(), submission(purchase));
    expect(await code(c.review.evidence(await sessionFor(CASHIER_A), CEDAR1, claim.claim.id))).toBe(
      'forbidden',
    );
    const ownerB = await sessionFor(SYNTHETIC_PERSONAS['synthetic-owner-b'].userId, true);
    expect(await code(c.review.evidence(ownerB, CEDAR1, claim.claim.id))).toBe('forbidden');
    expect(await code(c.review.queue(ownerB, CEDAR1, 'pending', { limit: 20 }))).toBe('forbidden');
    const infected = await c.outage.submit(
      await sessionFor(CUSTOMER_2),
      key(),
      submission({
        ...purchase,
        receiptReference: 'POS-0999',
        evidence: {
          contentType: 'application/pdf',
          dataBase64: Buffer.from(`%PDF-1.4\n${EICAR_TEST_STRING}`).toString('base64'),
        },
      }),
    );
    expect(infected.claim.evidenceStatus).toBe('rejected');
    const manager = await sessionFor(MANAGER_A);
    expect(await code(c.review.evidence(manager, CEDAR1, infected.claim.id))).toBe('evidence_unavailable');
    expect(
      await code(
        c.review.decide(manager, CEDAR1, infected.claim.id, key(), {
          expectedVersion: 1,
          decision: 'approve',
          reason: 'x',
          inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
        }),
      ),
    ).toBe('evidence_not_clean');
  });

  it('sends an ambiguous till match or an unresolved historical entitlement to support without credit', async () => {
    const program = await published();
    await outage(local('2027-06-10', '09:00'), local('2027-06-10', '12:00'));
    h.clock.set(local('2027-06-10', '13:00'));
    const manager = await sessionFor(MANAGER_A);
    // The receipt was already credited with till 1; this claim omits the till.
    const first = await c.outage.submit(
      await sessionFor(CUSTOMER_2),
      key(),
      submission({
        purchasedAt: local('2027-06-10', '10:00').toISOString(),
        receiptReference: 'X-1',
        tillId: '1',
      }),
    );
    await c.review.decide(manager, CEDAR1, first.claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'ok',
      inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
    });
    const ambiguous = await c.outage.submit(
      await sessionFor(CUSTOMER_1),
      key(),
      submission({
        purchasedAt: local('2027-06-10', '10:00').toISOString(),
        receiptReference: 'X-1',
        tillId: undefined,
      }),
    );
    const referred = await c.review.decide(manager, CEDAR1, ambiguous.claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Till missing',
      inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
    });
    expect(referred.claim.status).toBe('needs_support');
    // Cedar Cup shop 2 has no recorded activation: its history is unresolved, so no automatic credit.
    await db.updateTable('shops').set({ activated_at: null }).where('id', '=', CEDAR2).execute();
    const unresolved = await c.outage.submit(
      await sessionFor(CUSTOMER_1),
      key(),
      submission({
        shopId: CEDAR2,
        purchasedAt: local('2027-06-10', '10:00').toISOString(),
        receiptReference: 'Y-1',
      }),
    );
    // Manager A reviews only their own shop until assigned to shop 2 as well.
    expect(
      await code(
        c.review.decide(manager, CEDAR2, unresolved.claim.id, key(), {
          expectedVersion: 1,
          decision: 'reject',
          reason: 'x',
        }),
      ),
    ).toBe('forbidden');
    await db
      .insertInto('role_assignments')
      .values({
        user_id: MANAGER_A,
        role: 'manager',
        retailer_id: A.id,
        shop_id: CEDAR2,
        granted_at: h.clock.now(),
      })
      .execute();
    const held = await c.review.decide(manager, CEDAR2, unresolved.claim.id, key(), {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Matched POS',
      inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
    });
    expect(held.claim.status).toBe('needs_support');
    expect(
      await db.selectFrom('ledger_entries').select('id').where('customer_id', '=', CUSTOMER_1).execute(),
    ).toHaveLength(0);
    expect(
      await db
        .selectFrom('receipt_credits')
        .select('receipt_reference')
        .where('receipt_reference', '=', 'Y-1')
        .execute(),
    ).toHaveLength(0);
  });
});

describe('P04-06: recovering a submission', () => {
  const restored = local('2027-06-10', '12:00');
  const deadline = restored.getTime() + 48 * 3600_000;
  const purchase = (overrides: Record<string, unknown> = {}) =>
    submission({ purchasedAt: local('2027-06-10', '10:00').toISOString(), ...overrides });

  it('an identical retry after the deadline returns the claim, without another upload, scan or use of the daily limit', async () => {
    await published();
    await outage(local('2027-06-10', '09:00'), restored);
    h.clock.set(new Date(deadline - 1));
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const put = vi.spyOn(c.store, 'put');
    const scan = vi.spyOn(c.scanner, 'scan');
    const first = await c.outage.submit(customer, operation, purchase());
    h.clock.set(new Date(deadline + 3600_000));
    // More retries than the ten submissions a day allows.
    for (let index = 0; index < 12; index += 1)
      expect(await c.outage.submit(customer, operation, purchase())).toMatchObject({
        replayed: true,
        claim: { id: first.claim.id, status: 'pending' },
      });
    expect([put.mock.calls.length, scan.mock.calls.length]).toEqual([1, 1]);
    // Also once the replay record is gone (30 days): the key is kept on the claim itself.
    await db.deleteFrom('idempotency_records').where('command', '=', 'checkout.outage_submit').execute();
    expect((await c.outage.submit(customer, operation, purchase())).claim.id).toBe(first.claim.id);
    // A new submission is refused, under another key or from another customer with the same key.
    expect(await code(c.outage.submit(customer, key(), purchase({ receiptReference: 'POS-1' })))).toBe(
      'outage_window_closed',
    );
    expect(await code(c.outage.submit(await sessionFor(CUSTOMER_2), operation, purchase()))).toBe(
      'outage_window_closed',
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(await db.selectFrom('outage_claims').select('id').execute()).toHaveLength(1);
  });

  it('the same key with another proof, receipt, till, shop or time is refused, before and after the deadline', async () => {
    await published();
    await outage(local('2027-06-10', '09:00'), restored);
    h.clock.set(new Date(deadline - 1));
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    await c.outage.submit(customer, operation, purchase());
    const otherProof = Buffer.concat([Buffer.from(SYNTHETIC_PNG, 'base64'), Buffer.from('x')]);
    const changed = [
      { evidence: { contentType: 'image/png' as const, dataBase64: otherProof.toString('base64') } },
      { receiptReference: 'POS-777' },
      { tillId: undefined },
      { shopId: CEDAR2 },
      { purchasedAt: local('2027-06-10', '10:01').toISOString() },
    ];
    for (const at of [deadline - 1, deadline]) {
      h.clock.set(new Date(at));
      for (const change of changed)
        expect(await code(c.outage.submit(customer, operation, purchase(change)))).toBe(
          'idempotency_key_reused',
        );
    }
    // The same receipt typed in Arabic-Indic digits is the same request.
    expect(
      (await c.outage.submit(customer, operation, purchase({ receiptReference: ' pos-٠٧٧٧ ', tillId: '٣' })))
        .replayed,
    ).toBe(true);
  });

  it('identical requests at once create one claim and keep one stored proof', async () => {
    await published();
    await outage(local('2027-06-10', '09:00'), restored);
    h.clock.set(new Date(deadline - 1));
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const put = vi.spyOn(c.store, 'put');
    const dropped = vi.spyOn(c.store, 'delete');
    const release = await t.hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [customer.sessionId]);
    const racing = [1, 2, 3].map(() => c.outage.submit(customer, operation, purchase()));
    await t.blocked(3);
    await release();
    const results = await Promise.all(racing);
    expect(results.map((result) => result.replayed).sort()).toEqual([false, true, true]);
    expect(new Set(results.map((result) => result.claim.id)).size).toBe(1);
    const proofs = await db.selectFrom('outage_evidence').select(['object_key', 'scan_status']).execute();
    expect(proofs).toHaveLength(1);
    const kept = put.mock.calls
      .map(([objectKey]) => objectKey)
      .filter((objectKey) => !dropped.mock.calls.some(([gone]) => gone === objectKey));
    expect(kept).toEqual([proofs[0]?.object_key]);
    expect(proofs[0]?.scan_status).toBe('clean');
  });

  it('a signed-out session recovers nothing', async () => {
    await published();
    await outage(local('2027-06-10', '09:00'), restored);
    h.clock.set(new Date(deadline - 1));
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const first = await c.outage.submit(customer, operation, purchase());
    await h.sessions.revoke(customer.sessionId, customer.userId, 'sign_out');
    expect(await code(c.outage.submit(customer, operation, purchase()))).toBe('unauthenticated');
    expect((await c.outage.submit(await sessionFor(CUSTOMER_1), operation, purchase())).claim.id).toBe(
      first.claim.id,
    );
  });
});
