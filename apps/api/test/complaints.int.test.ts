import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { zonedToUtc } from '@tornaki/domain';
import {
  deliverPhase05Notices,
  escalateOverdueComplaints,
  runRewardSweeps,
  takeOverExpiredRetailers,
} from '../../worker/src/rewards.js';
import {
  A,
  BEIRUT,
  CASHIER_A,
  CASHIER_A2,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  MANAGER_A,
  MANAGER_A2,
  PHONE_CUSTOMER,
  SUPPORT,
  code,
  createRewardsHarness,
  key,
  tokenOf,
} from './support/rewards-harness.js';

/**
 * Phase 05 complaints (owner decision 51, D9 to D13; I3 to I5; docs/decisions/0021, section 6) with the
 * worker's sweeps on the same fake clock. RWD-01 runs end to end here.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, subscription } = t;
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

/** A reward of Christmas Royal ending Sunday July 18, 2027 at 22:00 Beirut. */
async function earnedReward(customerId: string = CUSTOMER_1) {
  const program = await published({
    schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-18', endCutoff: '22:00' },
  });
  await buy({ customer: await sessionFor(customerId), programs: [{ programId: program.id, itemCount: 10 }] });
  return { program, rewardId: (await rewardOf(program.id, customerId))?.id as string };
}

const support = () => sessionFor(SUPPORT, true);

describe('RWD-01', () => {
  it('expired QR and reissue, a refusal near expiry, a missed weekend response, escalation, uphold and seven calendar days', async () => {
    const { rewardId } = await earnedReward();
    // Thursday: a collection QR expires unscanned; a fresh one is issued before the deadline.
    h.clock.set(local('2027-07-15', '12:00'));
    let customer = await sessionFor(CUSTOMER_1);
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const first = await r.collection.issueQr(cashier, attempt.attemptId, key());
    h.clock.advance(5 * 60_000);
    expect(await code(r.collection.confirm(customer, key(), tokenOf(first.qr?.url as string)))).toBe(
      'collection_code_expired',
    );
    const second = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect(second.status).toBe('qr_issued');
    await r.collection.cancel(cashier, attempt.attemptId, key());

    // Friday 18:00 the shop refuses; the customer reports it at 18:05, before the Sunday 22:00 end.
    h.clock.set(local('2027-07-16', '18:05'));
    customer = await sessionFor(CUSTOMER_1);
    const filed = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'The cashier refused my free coffee.',
    });
    expect(filed).toMatchObject({
      handledBy: 'retailer',
      firstResponseDueAt: local('2027-07-17', '18:05').toISOString(),
    });
    // A repeated report returns the same open case.
    expect(
      (await r.complaints.file(customer, rewardId, key(), { shopId: CEDAR1, description: 'Again' })).id,
    ).toBe(filed.id);

    // Saturday: the manager stays silent. One millisecond before the due instant it is still the shop's.
    h.clock.set(new Date(local('2027-07-17', '18:05').getTime() - 1));
    expect((await r.complaints.one(customer, filed.id)).handledBy).toBe('retailer');
    h.clock.set(local('2027-07-17', '18:05'));
    // Exactly 24 elapsed hours later support owns it by the clock, before any worker ran.
    expect((await r.complaints.one(customer, filed.id)).escalation).toMatchObject({
      cause: 'first_response_missed',
      recorded: false,
    });
    const manager = await sessionFor(MANAGER_A);
    expect(await code(r.complaints.respond(manager, CEDAR1, filed.id, key(), { message: 'Checking' }))).toBe(
      'complaint_with_support',
    );
    // The worker runs late (18:07) and records both the due time and its own time, once.
    h.clock.set(local('2027-07-17', '18:07'));
    expect(await escalateOverdueComplaints(db, h.clock)).toBe(1);
    expect(await escalateOverdueComplaints(db, h.clock)).toBe(0);
    const row = await db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', filed.id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      escalation_cause: 'first_response_missed',
      escalation_due_at: local('2027-07-17', '18:05'),
      escalated_at: local('2027-07-17', '18:07'),
    });
    const agent = await support();
    expect(
      (await r.complaints.supportQueue(agent, 'open', { limit: 50 })).complaints.map((c) => c.id),
    ).toEqual([filed.id]);

    // The program ends Sunday 22:00: the reward reads expired for collection meanwhile.
    h.clock.set(local('2027-07-19', '09:00'));
    customer = await sessionFor(CUSTOMER_1);
    expect((await r.wallet.reward(customer, rewardId)).state).toBe('expired');
    const agentMonday = await support();
    await r.complaints.supportNote(agentMonday, filed.id, key(), {
      kind: 'note',
      message: 'POS log shows a refusal',
    });
    const upheld = await r.complaints.supportDecide(agentMonday, filed.id, key(), {
      outcome: 'upheld',
      reason: 'Earned before the end and refused in error',
    });
    expect(upheld.status).toBe('upheld');
    // The pickup notice is delivered at 09:30:15; seven calendar days run from it in the program's zone.
    h.clock.set(new Date(local('2027-07-19', '09:30').getTime() + 15_000));
    expect(await deliverPhase05Notices(db, h.clock)).toBeGreaterThanOrEqual(1);
    const reward = await db
      .selectFrom('program_rewards')
      .selectAll()
      .where('id', '=', rewardId)
      .executeTakeFirstOrThrow();
    const until = new Date(local('2027-07-26', '09:30').getTime() + 15_000);
    expect(reward.individual_collect_until).toEqual(until);
    const notices = await r.wallet.notices(customer, { limit: 50 });
    expect(notices.notices.find((n) => n.kind === 'pickup_available')).toMatchObject({
      pickupUntil: until.toISOString(),
    });

    // Collection inside the window (at another participating shop), and nothing after it.
    h.clock.set(new Date(until.getTime() - 60_000));
    customer = await sessionFor(CUSTOMER_1);
    const other = await sessionFor(CASHIER_A2);
    const code2 = await r.collection.issueCode(customer, rewardId, key());
    const attempt2 = await r.collection.verify(other, CEDAR2, key(), { code: code2.code as string });
    const qr = await r.collection.issueQr(other, attempt2.attemptId, key());
    expect(qr.qrExpiresAt).toBe(until.toISOString());
    h.clock.set(until);
    expect(await code(r.collection.confirm(customer, key(), tokenOf(qr.qr?.url as string)))).toMatch(
      /collection_code_expired|reward_expired/,
    );
    h.clock.set(new Date(until.getTime() - 1));
    const lastQr = await r.collection.issueQr(other, attempt2.attemptId, key());
    expect(
      (await r.collection.confirm(await sessionFor(CUSTOMER_1), key(), tokenOf(lastQr.qr?.url as string)))
        .state,
    ).toBe('confirmed');
  });
});

describe('ownership, takeover and freeze (I3, CMP-05, CMP-06)', () => {
  it('takeover at the actual coverage end inside the 24 hours, even with a stale stored status', async () => {
    const { rewardId } = await earnedReward();
    h.clock.set(local('2027-07-10', '10:00'));
    const customer = await sessionFor(CUSTOMER_1);
    const complaint = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    const manager = await sessionFor(MANAGER_A);
    await r.complaints.respond(manager, CEDAR1, complaint.id, key(), {
      message: 'We are checking the POS log.',
    });
    // The owner cancelled; coverage ends at 13:00 today; the worker never wrote `ended`.
    const end = local('2027-07-10', '13:00');
    await subscription({ kind: 'cancelling', paidThrough: end });
    h.clock.set(new Date(end.getTime() - 1));
    expect((await r.complaints.one(customer, complaint.id)).handledBy).toBe('retailer');
    h.clock.set(end);
    const now = await r.complaints.one(customer, complaint.id);
    expect(now.escalation).toMatchObject({ cause: 'subscription_expired', dueAt: end.toISOString() });
    expect(
      await code(
        r.complaints.decideAsManager(await sessionFor(MANAGER_A), CEDAR1, complaint.id, key(), {
          outcome: 'upheld',
          reason: 'x',
        }),
      ),
    ).toBe('complaint_with_support');
    expect(await takeOverExpiredRetailers(db, h.clock)).toBe(1);
    const actions = (await r.complaints.supportCase(await support(), complaint.id)).actions.map(
      (a) => a.kind,
    );
    expect(actions).toContain('taken_over');
  });

  it('a freeze keeps the complaint with the manager and its 24-hour timer unchanged; collection-only stays', async () => {
    const { rewardId } = await earnedReward();
    h.clock.set(local('2027-07-10', '10:00'));
    const customer = await sessionFor(CUSTOMER_1);
    const complaint = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    await subscription({ kind: 'frozen' });
    h.clock.advance(23 * 3_600_000);
    expect((await r.complaints.one(customer, complaint.id)).handledBy).toBe('retailer');
    h.clock.advance(3_600_000);
    expect(await escalateOverdueComplaints(db, h.clock)).toBe(1);
    expect((await r.complaints.one(await sessionFor(CUSTOMER_1), complaint.id)).escalation?.cause).toBe(
      'first_response_missed',
    );
    expect(await takeOverExpiredRetailers(db, h.clock)).toBe(0);
  });

  it('a rejected complaint can be escalated until the later of notice + 7 days and the deadline; support is final', async () => {
    const { rewardId } = await earnedReward();
    h.clock.set(local('2027-07-17', '10:00'));
    let customer = await sessionFor(CUSTOMER_1);
    const complaint = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    const manager = await sessionFor(MANAGER_A);
    const rejected = await r.complaints.decideAsManager(manager, CEDAR1, complaint.id, key(), {
      outcome: 'rejected',
      reason: 'The POS shows the gift was already given',
    });
    expect(rejected).toMatchObject({
      status: 'rejected',
      outcome: 'rejected',
      firstRespondedAt: expect.any(String),
    });
    h.clock.set(local('2027-07-17', '10:01'));
    await deliverPhase05Notices(db, h.clock);
    const row = await db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', complaint.id)
      .executeTakeFirstOrThrow();
    // Notice + 7 days (July 24) is later than the July 18 deadline.
    expect(row.escalation_allowed_until).toEqual(local('2027-07-24', '10:01'));
    h.clock.set(local('2027-07-23', '10:00'));
    customer = await sessionFor(CUSTOMER_1);
    const escalated = await r.complaints.escalate(customer, complaint.id, key());
    expect(escalated).toMatchObject({
      status: 'open',
      handledBy: 'support',
      escalation: { cause: 'customer' },
    });
    const agent = await support();
    const closed = await r.complaints.supportDecide(agent, complaint.id, key(), {
      outcome: 'rejected',
      reason: 'Confirmed by CCTV',
    });
    expect(closed).toMatchObject({ status: 'closed', outcome: 'rejected_final' });
    expect(await code(r.complaints.escalate(customer, complaint.id, key()))).toBe('complaint_resolved');
  });

  it('escalation after the rejection window has closed is refused', async () => {
    const { rewardId } = await earnedReward();
    h.clock.set(local('2027-07-17', '10:00'));
    const complaint = await r.complaints.file(await sessionFor(CUSTOMER_1), rewardId, key(), {
      shopId: CEDAR1,
      description: 'x',
    });
    await r.complaints.decideAsManager(await sessionFor(MANAGER_A), CEDAR1, complaint.id, key(), {
      outcome: 'rejected',
      reason: 'Not refused',
    });
    await runRewardSweeps(db, h.clock);
    h.clock.set(local('2027-07-24', '10:00'));
    expect(await code(r.complaints.escalate(await sessionFor(CUSTOMER_1), complaint.id, key()))).toBe(
      'escalation_closed',
    );
  });
});

describe('support authorization and minimal disclosure (D12, D13, AUD-01, AUD-03)', () => {
  it('support needs its role and MFA; staff never see who the customer is; support sees a masked phone', async () => {
    const { rewardId } = await earnedReward(PHONE_CUSTOMER);
    h.clock.set(local('2027-07-10', '10:00'));
    const customer = await sessionFor(PHONE_CUSTOMER);
    const complaint = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    const manager = await sessionFor(MANAGER_A);
    const view = await r.complaints.forShop(manager, CEDAR1, complaint.id);
    expect(JSON.stringify(view)).not.toMatch(/Phone Customer|\+12025550101|0101/);
    expect(await code(r.complaints.forShop(await sessionFor(MANAGER_A2), CEDAR2, complaint.id))).toBe(
      'complaint_not_found',
    );
    expect(
      await code(r.complaints.supportQueue(await sessionFor(SUPPORT, false), 'open', { limit: 50 })),
    ).toBe('mfa_required');
    expect(
      await code(r.complaints.supportQueue(await sessionFor(MANAGER_A, true), 'open', { limit: 50 })),
    ).toBe('forbidden');
    h.clock.advance(24 * 3_600_000);
    const agent = await support();
    const supportView = await r.complaints.supportCase(agent, complaint.id);
    expect(supportView.customer.maskedPhone).toMatch(/^\+120•+01$/);
    expect(JSON.stringify(supportView)).not.toContain('+12025550101');
    // Every staff read is audited with identifiers only.
    const reads = await db
      .selectFrom('audit_events')
      .select(['action', 'actor_user_id', 'subject_user_id', 'details'])
      .where('action', 'like', 'staff\\_read.%')
      .execute();
    expect(reads.map((e) => e.action)).toEqual(
      expect.arrayContaining(['staff_read.complaint_detail', 'staff_read.support_case']),
    );
    for (const read of reads) expect(JSON.stringify(read.details)).not.toMatch(/Refused|\+1202|description/);
    // Conflict of interest: a support agent holding a role at this retailer is refused.
    await db
      .insertInto('role_assignments')
      .values({
        user_id: SUPPORT,
        role: 'cashier',
        retailer_id: A.id,
        shop_id: CEDAR1,
        granted_at: h.clock.now(),
      })
      .execute();
    expect(await code(r.complaints.supportCase(await support(), complaint.id))).toBe('conflict_of_interest');
  });
});
