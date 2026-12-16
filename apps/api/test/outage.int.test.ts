import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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
  it('credits ordinary loyalty once at the original time; duplicate and competing claims are refused; the post-expiry reward gets seven days', async () => {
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
    // A competing claimant may submit; only one can ever be credited.
    const rival = await c.outage.submit(await sessionFor(CUSTOMER_2), key(), submission());
    expect(rival.claim.status).toBe('pending');

    const manager = await sessionFor(MANAGER_A);
    const queue = await c.outage.queue(manager, CEDAR1);
    expect(queue.claims).toHaveLength(2);
    expect(queue.claims[0]).toMatchObject({
      competingClaims: 1,
      receiptCredits: [],
      customer: { displayName: 'Synthetic Customer 1' },
    });
    const evidence = await c.outage.evidence(manager, CEDAR1, submitted.claim.id);
    expect(evidence.contentType).toBe('image/png');
    const decided = await c.outage.decide(manager, CEDAR1, submitted.claim.id, key(), {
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

    expect(
      await code(
        c.outage.decide(manager, CEDAR1, rival.claim.id, key(), {
          expectedVersion: 1,
          decision: 'approve',
          reason: 'Same receipt',
          inputs: { programs: [{ programId: program.id, itemCount: 1 }] },
        }),
      ),
    ).toBe('receipt_already_credited');
    await c.outage.decide(manager, CEDAR1, rival.claim.id, key(), {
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
    expect(await code(c.outage.evidence(await sessionFor(CASHIER_A), CEDAR1, claim.claim.id))).toBe(
      'forbidden',
    );
    const ownerB = await sessionFor(SYNTHETIC_PERSONAS['synthetic-owner-b'].userId, true);
    expect(await code(c.outage.evidence(ownerB, CEDAR1, claim.claim.id))).toBe('forbidden');
    expect(await code(c.outage.queue(ownerB, CEDAR1))).toBe('forbidden');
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
    expect(await code(c.outage.evidence(manager, CEDAR1, infected.claim.id))).toBe('evidence_unavailable');
    expect(
      await code(
        c.outage.decide(manager, CEDAR1, infected.claim.id, key(), {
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
    await c.outage.decide(manager, CEDAR1, first.claim.id, key(), {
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
    const referred = await c.outage.decide(manager, CEDAR1, ambiguous.claim.id, key(), {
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
        c.outage.decide(manager, CEDAR2, unresolved.claim.id, key(), {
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
    const held = await c.outage.decide(manager, CEDAR2, unresolved.claim.id, key(), {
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
