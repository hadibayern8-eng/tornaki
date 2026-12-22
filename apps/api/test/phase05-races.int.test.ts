import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { zonedToUtc } from '@tornaki/domain';
import { deliverPhase05Notices } from '../../worker/src/rewards.js';
import type { Principal } from '../src/auth/session.service.js';
import {
  BEIRUT,
  CASHIER_A,
  CEDAR1,
  CUSTOMER_1,
  MANAGER_A,
  createRewardsHarness,
  key,
  tokenOf,
} from './support/rewards-harness.js';

/**
 * Staged transaction races and deadlines under contention (owner decision 52, P05-06 and P05-R03) on
 * real PostgreSQL. A test connection holds the row both commands need; the commands are started in a
 * chosen order and queue on it (observed in pg_stat_activity, no sleeps); the controlled clock moves
 * while they wait; the lock is released and the stored outcome is checked: reward, progress, ledger,
 * attempts, cases, complaints, audit and outbox. Each race runs in both lock orders.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, balanceOf } = t;
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);
const REWARD_LOCK = 'SELECT id FROM program_rewards WHERE id = $1 FOR UPDATE';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function earned(overrides: Record<string, unknown> = {}) {
  const program = await published(overrides);
  const customer = await sessionFor(CUSTOMER_1);
  const sale = await buy({ customer, programs: [{ programId: program.id, itemCount: 10 }] });
  const reward = await rewardOf(program.id, CUSTOMER_1);
  return { program, customer, rewardId: reward?.id as string, saleId: sale.saleId };
}

/** Code, verification and QR: a live collection link. */
async function liveQr(customer: Principal, rewardId: string) {
  const cashier = await sessionFor(CASHIER_A);
  const shown = await r.collection.issueCode(customer, rewardId, key());
  const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
  const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
  return { cashier, attemptId: attempt.attemptId, token: tokenOf(issued.qr?.url as string), issued };
}

async function reported(customer: Principal, rewardId: string) {
  const live = await liveQr(customer, rewardId);
  await r.collection.reportHandover(live.cashier, live.attemptId, key(), {});
  return { ...live, reviewId: await t.reviewOf(customer, rewardId) };
}

/**
 * Start `first`, wait until it waits for the held lock, start `second`, wait until both wait, run
 * `meanwhile` (for example move the clock), then release: PostgreSQL grants the lock in queue order.
 */
async function staged(
  lock: { sql: string; params: unknown[] },
  first: () => Promise<unknown>,
  second: (() => Promise<unknown>) | null,
  meanwhile: () => void = () => undefined,
) {
  const release = await t.hold(lock.sql, lock.params);
  const a = first();
  a.catch(() => undefined);
  await t.blocked(1);
  const b = second ? second() : Promise.resolve(null);
  b.catch(() => undefined);
  if (second) await t.blocked(2);
  meanwhile();
  await release();
  return Promise.allSettled([a, b]);
}

const outcome = (result: PromiseSettledResult<unknown>) =>
  result.status === 'fulfilled'
    ? 'committed'
    : ((result.reason as { getResponse?: () => { code?: string } }).getResponse?.().code ?? 'error');

const returnOne = (programId: string, saleId: string) => async () =>
  r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
    reason: 'One cup returned',
    full: false,
    returned: { programs: [{ programId, itemCount: 1 }] },
  });

const ledgerKinds = async (programId: string) =>
  (
    await db
      .selectFrom('ledger_entries')
      .select(['entry_kind', 'quantity'])
      .where('program_id', '=', programId)
      .orderBy('recorded_at')
      .execute()
  )
    .map((row) => `${row.entry_kind}:${row.quantity}`)
    .sort();

describe('P05-06: deadlines are decided after the locks, at the protected transition', () => {
  it('a confirmation that waits past the QR expiry does not collect; one committed before expiry replays after it', async () => {
    const { customer, rewardId } = await earned();
    const live = await liveQr(customer, rewardId);
    const expiresAt = new Date(live.issued.qrExpiresAt as string);
    h.clock.set(new Date(expiresAt.getTime() - 1000)); // 23:58:59 for a 23:59:00 expiry
    const [late] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.confirm(customer, key(), live.token),
      null,
      () => h.clock.set(new Date(expiresAt.getTime() + 1000)),
    );
    expect(outcome(late as PromiseSettledResult<unknown>)).toBe('collection_code_expired');
    expect(
      (
        await db
          .selectFrom('program_rewards')
          .select('status')
          .where('id', '=', rewardId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('earned');
    expect(
      await db
        .selectFrom('reward_collection_qrs')
        .select('id')
        .where('consumed_at', 'is not', null)
        .execute(),
    ).toHaveLength(0);
    // A fresh QR, confirmed in time, then replayed after it expired: the committed collection.
    const again = await r.collection.issueQr(live.cashier, live.attemptId, key());
    const confirmKey = key();
    const done = await r.collection.confirm(customer, confirmKey, tokenOf(again.qr?.url as string));
    expect(done.replayed).toBe(false);
    h.clock.advance(60 * 60_000);
    expect(
      (await r.collection.confirm(customer, confirmKey, tokenOf(again.qr?.url as string))).replayed,
    ).toBe(true);
    expect((await r.collection.confirm(customer, key(), tokenOf(again.qr?.url as string))).replayed).toBe(
      true,
    );
    expect(
      await db.selectFrom('audit_events').select('id').where('action', '=', 'reward.collected').execute(),
    ).toHaveLength(1);
  });

  it('a short code that expires while its verification waits is refused', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const cashier = await sessionFor(CASHIER_A);
    const [result] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string }),
      null,
      () => h.clock.advance(10 * 60_000 + 1),
    );
    expect(outcome(result as PromiseSettledResult<unknown>)).toBe('reward_code_invalid');
    expect(await db.selectFrom('reward_collection_attempts').select('id').execute()).toHaveLength(0);
  });

  it('QR issuance and a "received" answer that wait past the reward deadline are refused', async () => {
    const { rewardId } = await earned({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    const second = await earned({
      name: 'Second card',
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-16', endCutoff: '23:59' },
    });
    h.clock.set(local('2027-07-15', '23:50'));
    const fresh = await sessionFor(CUSTOMER_1);
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(fresh, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const past = () => h.clock.set(local('2027-07-15', '23:59'));
    const [qr] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.issueQr(cashier, attempt.attemptId, key()),
      null,
      past,
    );
    expect(outcome(qr as PromiseSettledResult<unknown>)).toBe('reward_expired');
    expect(await db.selectFrom('reward_collection_qrs').select('id').execute()).toHaveLength(0);

    // A review reported before the deadline; the answer waits past it.
    h.clock.set(local('2027-07-16', '23:50'));
    const customer = await sessionFor(CUSTOMER_1);
    const review = await reported(customer, second.rewardId);
    const [answer] = await staged(
      { sql: REWARD_LOCK, params: [second.rewardId] },
      () =>
        r.collection.answerHandover(customer, second.rewardId, key(), {
          reviewId: review.reviewId,
          answer: 'received',
        }),
      null,
      () => h.clock.set(local('2027-07-16', '23:59')),
    );
    expect(outcome(answer as PromiseSettledResult<unknown>)).toBe('reward_expired');
    expect((await rewardOf(second.program.id, CUSTOMER_1))?.status).toBe('earned');
  });

  it('a complaint filing that waits past the reward deadline is refused; a manager response that waits past the 24 hours too', async () => {
    const { rewardId } = await earned({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    const other = await earned({
      name: 'Other card',
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    h.clock.set(local('2027-07-14', '10:00'));
    const filedBefore = await r.complaints.file(await sessionFor(CUSTOMER_1), rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused on Wednesday',
    });
    // The manager's response starts at 09:59:59 the next day and waits past 10:00:00.
    h.clock.set(new Date(local('2027-07-15', '10:00').getTime() - 1000));
    const manager = await sessionFor(MANAGER_A);
    const [response] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.complaints.respond(manager, CEDAR1, filedBefore.id, key(), { message: 'Checking the till' }),
      null,
      () => h.clock.set(local('2027-07-15', '10:00')),
    );
    expect(outcome(response as PromiseSettledResult<unknown>)).toBe('complaint_with_support');
    expect(
      (
        await db
          .selectFrom('reward_complaints')
          .select('first_responded_at')
          .where('id', '=', filedBefore.id)
          .executeTakeFirstOrThrow()
      ).first_responded_at,
    ).toBeNull();

    // A filing for another reward waits past that reward's deadline.
    h.clock.set(local('2027-07-15', '23:58'));
    const late = await sessionFor(CUSTOMER_1);
    const [filing] = await staged(
      { sql: REWARD_LOCK, params: [other.rewardId] },
      () =>
        r.complaints.file(late, other.rewardId, key(), { shopId: CEDAR1, description: 'Refused just now' }),
      null,
      () => h.clock.set(local('2027-07-15', '23:59')),
    );
    expect(outcome(filing as PromiseSettledResult<unknown>)).toBe('complaint_not_allowed');
    expect(
      await db.selectFrom('reward_complaints').select('id').where('reward_id', '=', other.rewardId).execute(),
    ).toHaveLength(0);
  });

  it('a manager decision that waits past the retailer coverage end is refused (support takes over)', async () => {
    const { customer, rewardId } = await earned();
    const filed = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    const end = new Date(h.clock.now().getTime() + 60_000);
    await t.subscription({ kind: 'cancelling', paidThrough: end });
    const manager = await sessionFor(MANAGER_A);
    const [decision] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () =>
        r.complaints.decideAsManager(manager, CEDAR1, filed.id, key(), {
          outcome: 'rejected',
          reason: 'No refusal',
        }),
      null,
      () => h.clock.set(end),
    );
    expect(outcome(decision as PromiseSettledResult<unknown>)).toBe('complaint_with_support');
    expect(
      (
        await db
          .selectFrom('reward_complaints')
          .select('status')
          .where('id', '=', filed.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('open');
  });

  it('an escalation after a rejection that waits past its window is refused', async () => {
    const { customer, rewardId } = await earned({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-01', endCutoff: '22:00' },
    });
    h.clock.set(local('2027-06-20', '10:00'));
    const filed = await r.complaints.file(await sessionFor(CUSTOMER_1), rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    await r.complaints.decideAsManager(await sessionFor(MANAGER_A), CEDAR1, filed.id, key(), {
      outcome: 'rejected',
      reason: 'Not refused',
    });
    await deliverPhase05Notices(db, h.clock);
    const until = (
      await db
        .selectFrom('reward_complaints')
        .select('escalation_allowed_until')
        .where('id', '=', filed.id)
        .executeTakeFirstOrThrow()
    ).escalation_allowed_until as Date;
    expect(until).toEqual(local('2027-07-01', '22:00'));
    h.clock.set(new Date(until.getTime() - 1000));
    const late = await sessionFor(CUSTOMER_1);
    const [escalation] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.complaints.escalate(late, filed.id, key()),
      null,
      () => h.clock.set(until),
    );
    expect(outcome(escalation as PromiseSettledResult<unknown>)).toBe('escalation_closed');
    void customer;
  });

  it('a return that waits on the purchase past the program end records the inputs only (D1)', async () => {
    const { program, saleId } = await earned({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    h.clock.set(new Date(local('2027-07-15', '23:59').getTime() - 1000));
    const [result] = await staged(
      { sql: 'SELECT id FROM sales WHERE id = $1 FOR UPDATE', params: [saleId] },
      returnOne(program.id, saleId),
      null,
      () => h.clock.set(local('2027-07-15', '23:59')),
    );
    expect(outcome(result as PromiseSettledResult<unknown>)).toBe('committed');
    const line = await db.selectFrom('purchase_change_lines').selectAll().executeTakeFirstOrThrow();
    expect(line).toMatchObject({ outcome: 'program_ended', ledger_entry_id: null });
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(10);
  });

  it('a pickup notice that waits for the reward is dated when it is delivered, and its window runs from then', async () => {
    const { customer, rewardId } = await earned({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-01', endCutoff: '22:00' },
    });
    h.clock.set(local('2027-06-29', '10:00'));
    const filed = await r.complaints.file(await sessionFor(CUSTOMER_1), rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    await r.complaints.decideAsManager(await sessionFor(MANAGER_A), CEDAR1, filed.id, key(), {
      outcome: 'upheld',
      reason: 'Refused in error',
    });
    const [delivery] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => deliverPhase05Notices(db, h.clock),
      null,
      () => h.clock.set(local('2027-06-29', '10:05')),
    );
    expect(outcome(delivery as PromiseSettledResult<unknown>)).toBe('committed');
    const notice = await db
      .selectFrom('customer_notices')
      .selectAll()
      .where('kind', '=', 'pickup_available')
      .executeTakeFirstOrThrow();
    expect(notice.delivered_at).toEqual(local('2027-06-29', '10:05'));
    const reward = await db
      .selectFrom('program_rewards')
      .selectAll()
      .where('id', '=', rewardId)
      .executeTakeFirstOrThrow();
    expect(reward.individual_collect_until).toEqual(local('2027-07-06', '10:05'));
    void customer;
  });
});

describe('P05-R03: staged races in both lock orders', () => {
  it('a return against an ordinary QR confirmation (pause policy): confirmation first', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const live = await liveQr(customer, rewardId);
    const [confirm, ret] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.confirm(customer, key(), live.token),
      returnOne(program.id, saleId),
    );
    expect([
      outcome(confirm as PromiseSettledResult<unknown>),
      outcome(ret as PromiseSettledResult<unknown>),
    ]).toEqual(['committed', 'committed']);
    // Collection stands; the return opens one post-collection review; the balance goes down by one.
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('collected');
    expect(await db.selectFrom('reward_cases').select(['kind', 'status']).execute()).toEqual([
      { kind: 'post_collection_return', status: 'open' },
    ]);
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(9);
    expect(await ledgerKinds(program.id)).toEqual(['earn:10', 'reversal:-1']);
  });

  it('a return against an ordinary QR confirmation (pause policy): return first', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const live = await liveQr(customer, rewardId);
    const [ret, confirm] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      returnOne(program.id, saleId),
      () => r.collection.confirm(customer, key(), live.token),
    );
    expect(outcome(ret as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(confirm as PromiseSettledResult<unknown>)).toBe('collection_code_expired');
    expect(await rewardOf(program.id, CUSTOMER_1)).toMatchObject({ status: 'paused', collected_at: null });
    expect(
      await db.selectFrom('reward_collection_attempts').select(['status', 'end_reason']).execute(),
    ).toEqual([{ status: 'cancelled', end_reason: 'reward_paused' }]);
    expect(await db.selectFrom('reward_cases').select('id').execute()).toHaveLength(0);
  });

  it('a return against an exceptional confirmation, in both orders', async () => {
    // Customer first: collected; the return opens a post-collection review.
    const a = await earned({ returnPolicy: 'pause_until_requalified' });
    const ra = await reported(a.customer, a.rewardId);
    const [answerFirst, returnSecond] = await staged(
      { sql: REWARD_LOCK, params: [a.rewardId] },
      () =>
        r.collection.answerHandover(a.customer, a.rewardId, key(), {
          reviewId: ra.reviewId,
          answer: 'received',
        }),
      returnOne(a.program.id, a.saleId),
    );
    expect([
      outcome(answerFirst as PromiseSettledResult<unknown>),
      outcome(returnSecond as PromiseSettledResult<unknown>),
    ]).toEqual(['committed', 'committed']);
    expect((await rewardOf(a.program.id, CUSTOMER_1))?.status).toBe('collected');
    expect(
      await db
        .selectFrom('reward_cases')
        .select(['kind', 'status', 'outcome'])
        .where('reward_id', '=', a.rewardId)
        .orderBy('opened_at')
        .execute(),
    ).toEqual([
      { kind: 'unconfirmed_handover', status: 'resolved', outcome: 'customer_confirmed' },
      { kind: 'post_collection_return', status: 'open', outcome: null },
    ]);

    // Return first: paused, the review ended; the customer's answer is refused.
    const b = await earned({ name: 'Second card', returnPolicy: 'pause_until_requalified' });
    const rb = await reported(b.customer, b.rewardId);
    const [returnFirst, answerSecond] = await staged(
      { sql: REWARD_LOCK, params: [b.rewardId] },
      returnOne(b.program.id, b.saleId),
      () =>
        r.collection.answerHandover(b.customer, b.rewardId, key(), {
          reviewId: rb.reviewId,
          answer: 'received',
        }),
    );
    expect(outcome(returnFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(answerSecond as PromiseSettledResult<unknown>)).toBe('handover_review_closed');
    expect((await rewardOf(b.program.id, CUSTOMER_1))?.status).toBe('paused');
    expect(
      await db
        .selectFrom('reward_cases')
        .select(['status', 'outcome'])
        .where('id', '=', rb.reviewId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      status: 'resolved',
      outcome: 'reward_paused',
    });
    expect(await balanceOf(b.program.id, CUSTOMER_1)).toBe(9);
  });

  it('a correction against a collection, in both orders', async () => {
    const correctTo9 = (programId: string, saleId: string) => async () =>
      r.returns.recordCorrection(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
        reason: 'Nine cups, not ten',
        actual: { programs: [{ programId, itemCount: 9 }] },
      });
    const a = await earned({ returnPolicy: 'pause_until_requalified' });
    const la = await liveQr(a.customer, a.rewardId);
    const [confirmFirst, correctionSecond] = await staged(
      { sql: REWARD_LOCK, params: [a.rewardId] },
      () => r.collection.confirm(a.customer, key(), la.token),
      correctTo9(a.program.id, a.saleId),
    );
    expect([
      outcome(confirmFirst as PromiseSettledResult<unknown>),
      outcome(correctionSecond as PromiseSettledResult<unknown>),
    ]).toEqual(['committed', 'committed']);
    expect((await rewardOf(a.program.id, CUSTOMER_1))?.status).toBe('collected');
    expect(await ledgerKinds(a.program.id)).toEqual(['earn:10', 'reversal:-1']);

    const b = await earned({ name: 'Second card', returnPolicy: 'pause_until_requalified' });
    const lb = await liveQr(b.customer, b.rewardId);
    const [correctionFirst, confirmSecond] = await staged(
      { sql: REWARD_LOCK, params: [b.rewardId] },
      correctTo9(b.program.id, b.saleId),
      () => r.collection.confirm(b.customer, key(), lb.token),
    );
    expect(outcome(correctionFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(confirmSecond as PromiseSettledResult<unknown>)).toBe('collection_code_expired');
    expect((await rewardOf(b.program.id, CUSTOMER_1))?.status).toBe('paused');
  });

  it('a complaint filing against a collection, in both orders', async () => {
    const a = await earned();
    const la = await liveQr(a.customer, a.rewardId);
    const [fileFirst, confirmSecond] = await staged(
      { sql: REWARD_LOCK, params: [a.rewardId] },
      () =>
        r.complaints.file(a.customer, a.rewardId, key(), { shopId: CEDAR1, description: 'Refused earlier' }),
      () => r.collection.confirm(a.customer, key(), la.token),
    );
    expect([
      outcome(fileFirst as PromiseSettledResult<unknown>),
      outcome(confirmSecond as PromiseSettledResult<unknown>),
    ]).toEqual(['committed', 'committed']);
    // The collection settles the complaint, visibly.
    expect(
      await db
        .selectFrom('reward_complaints')
        .select(['status', 'decided_by_role'])
        .where('reward_id', '=', a.rewardId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      status: 'closed',
      decided_by_role: 'system',
    });

    const b = await earned({ name: 'Second card' });
    const lb = await liveQr(b.customer, b.rewardId);
    const [confirmFirst, fileSecond] = await staged(
      { sql: REWARD_LOCK, params: [b.rewardId] },
      () => r.collection.confirm(b.customer, key(), lb.token),
      () => r.complaints.file(b.customer, b.rewardId, key(), { shopId: CEDAR1, description: 'Too late' }),
    );
    expect(outcome(confirmFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(fileSecond as PromiseSettledResult<unknown>)).toBe('complaint_not_allowed');
    expect(
      await db.selectFrom('reward_complaints').select('id').where('reward_id', '=', b.rewardId).execute(),
    ).toHaveLength(0);
  });

  it('a handover report against a confirmation, in both orders', async () => {
    const a = await earned();
    const la = await liveQr(a.customer, a.rewardId);
    const [reportFirst, confirmSecond] = await staged(
      { sql: REWARD_LOCK, params: [a.rewardId] },
      () => r.collection.reportHandover(la.cashier, la.attemptId, key(), {}),
      () => r.collection.confirm(a.customer, key(), la.token),
    );
    expect(outcome(reportFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(confirmSecond as PromiseSettledResult<unknown>)).toBe('collection_code_expired');
    expect((await rewardOf(a.program.id, CUSTOMER_1))?.status).toBe('earned');
    expect((await r.wallet.reward(a.customer, a.rewardId)).handoverPending).toBe(true);

    const b = await earned({ name: 'Second card' });
    const lb = await liveQr(b.customer, b.rewardId);
    const [confirmFirst, reportSecond] = await staged(
      { sql: REWARD_LOCK, params: [b.rewardId] },
      () => r.collection.confirm(b.customer, key(), lb.token),
      () => r.collection.reportHandover(lb.cashier, lb.attemptId, key(), {}),
    );
    expect(outcome(confirmFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(reportSecond as PromiseSettledResult<unknown>)).toBe('collection_confirmed');
    expect(
      await db.selectFrom('reward_cases').select('id').where('reward_id', '=', b.rewardId).execute(),
    ).toHaveLength(0);
  });

  it('a manager release against the customer answer, in both orders', async () => {
    const release = (reviewId: string) => async () =>
      r.cases.resolve(await sessionFor(MANAGER_A), CEDAR1, reviewId, key(), {
        outcome: 'manager_released',
        reason: 'Not handed over on CCTV',
      });
    const a = await earned();
    const ra = await reported(a.customer, a.rewardId);
    const [releaseFirst, answerSecond] = await staged(
      { sql: REWARD_LOCK, params: [a.rewardId] },
      release(ra.reviewId),
      () =>
        r.collection.answerHandover(a.customer, a.rewardId, key(), {
          reviewId: ra.reviewId,
          answer: 'received',
        }),
    );
    expect(outcome(releaseFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(answerSecond as PromiseSettledResult<unknown>)).toBe('handover_review_closed');
    expect((await rewardOf(a.program.id, CUSTOMER_1))?.status).toBe('earned');

    const b = await earned({ name: 'Second card' });
    const rb = await reported(b.customer, b.rewardId);
    const [answerFirst, releaseSecond] = await staged(
      { sql: REWARD_LOCK, params: [b.rewardId] },
      () =>
        r.collection.answerHandover(b.customer, b.rewardId, key(), {
          reviewId: rb.reviewId,
          answer: 'received',
        }),
      release(rb.reviewId),
    );
    expect(outcome(answerFirst as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(releaseSecond as PromiseSettledResult<unknown>)).toBe('case_resolved');
    expect((await rewardOf(b.program.id, CUSTOMER_1))?.status).toBe('collected');
    expect(
      await db
        .selectFrom('reward_cases')
        .select(['outcome', 'resolved_by'])
        .where('id', '=', rb.reviewId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      outcome: 'customer_confirmed',
      resolved_by: null,
    });
  });

  it('two answers sent at once: the same answer commits once; a different one meets a closed review', async () => {
    const { program, customer, rewardId } = await earned();
    const review = await reported(customer, rewardId);
    const [one, two] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () =>
        r.collection.answerHandover(customer, rewardId, key(), {
          reviewId: review.reviewId,
          answer: 'not_received',
        }),
      () =>
        r.collection.answerHandover(customer, rewardId, key(), {
          reviewId: review.reviewId,
          answer: 'not_received',
        }),
    );
    expect((one as PromiseFulfilledResult<{ replayed: boolean }>).value.replayed).toBe(false);
    expect((two as PromiseFulfilledResult<{ replayed: boolean }>).value.replayed).toBe(true);
    expect(
      await db
        .selectFrom('audit_events')
        .select('id')
        .where('action', '=', 'reward.handover_answered')
        .execute(),
    ).toHaveLength(1);

    const other = await reported(customer, rewardId);
    const [denied, received] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () =>
        r.collection.answerHandover(customer, rewardId, key(), {
          reviewId: other.reviewId,
          answer: 'not_received',
        }),
      () =>
        r.collection.answerHandover(customer, rewardId, key(), {
          reviewId: other.reviewId,
          answer: 'received',
        }),
    );
    expect(outcome(denied as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(received as PromiseSettledResult<unknown>)).toBe('handover_review_closed');
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('earned');
  });

  it('a short-code replacement against the verification of the old code, in both orders', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const first = await r.collection.issueCode(customer, rewardId, key());
    const [replaced, stale] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.issueCode(customer, rewardId, key()),
      () => r.collection.verify(cashier, CEDAR1, key(), { code: first.code as string }),
    );
    expect(outcome(replaced as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(stale as PromiseSettledResult<unknown>)).toBe('reward_code_invalid');
    expect(await db.selectFrom('reward_collection_attempts').select('id').execute()).toHaveLength(0);

    const current = (replaced as PromiseFulfilledResult<{ code: string }>).value.code;
    const [verified, replacement] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.verify(cashier, CEDAR1, key(), { code: current }),
      () => r.collection.issueCode(customer, rewardId, key()),
    );
    expect(outcome(verified as PromiseSettledResult<unknown>)).toBe('committed');
    expect(outcome(replacement as PromiseSettledResult<unknown>)).toBe('committed');
    // The verified code was spent once; one reservation exists; one code is live.
    expect(await db.selectFrom('reward_collection_attempts').select('status').execute()).toEqual([
      { status: 'reserved' },
    ]);
    expect(
      await db.selectFrom('reward_codes').select('id').where('superseded_at', 'is', null).execute(),
    ).toHaveLength(1);
  });
});

/**
 * Owner decision 53, P05-17: a verification decides the code's expiry only after every lock it waits for,
 * the code row included. Another transaction holds the live code's row; the test sees the verification
 * wait for that row (pg_stat_activity names the query), moves the controlled clock, and releases it.
 */
describe('P05-17: short-code expiry is decided after the last lock', () => {
  const CODE_LOCK = 'SELECT id FROM reward_codes WHERE id = $1 FOR UPDATE';
  const liveCode = async (rewardId: string) =>
    db
      .selectFrom('reward_codes')
      .select(['id', 'expires_at'])
      .where('reward_id', '=', rewardId)
      .where('superseded_at', 'is', null)
      .executeTakeFirstOrThrow();
  /** Wait until `count` sessions wait for a lock while running a query that contains `fragment`. */
  const waitingIn = async (fragment: string, count = 1) => {
    for (let i = 0; i < 400; i += 1) {
      const { rows } = await t.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`,
        [`%${fragment}%`],
      );
      if ((rows[0]?.n ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`no session waits in ${fragment}`);
  };
  const CODE_ROW_WAIT = 'from "reward_codes" where "id" = $1 for update';
  const attempts = () => db.selectFrom('reward_collection_attempts').select(['status']).execute();

  async function verifyWhileCodeRowHeld(moveClock: (expiresAt: Date) => void) {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const code = await liveCode(rewardId);
    const cashier = await sessionFor(CASHIER_A);
    const release = await t.hold(CODE_LOCK, [code.id]);
    const verifying = r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    verifying.catch(() => undefined);
    // The verification holds the reward and waits for the code row itself.
    await waitingIn(CODE_ROW_WAIT);
    moveClock(code.expires_at);
    await release();
    const [result] = await Promise.allSettled([verifying]);
    return { result: result as PromiseSettledResult<unknown>, rewardId, codeId: code.id, customer, cashier };
  }

  it('waiting on the code row past the expiry: refused, no reservation, the code not spent', async () => {
    const { result, codeId } = await verifyWhileCodeRowHeld((expiresAt) =>
      h.clock.set(new Date(expiresAt.getTime() + 1)),
    );
    expect(outcome(result)).toBe('reward_code_invalid');
    expect(await attempts()).toHaveLength(0);
    expect(
      (
        await db
          .selectFrom('reward_codes')
          .select('superseded_at')
          .where('id', '=', codeId)
          .executeTakeFirstOrThrow()
      ).superseded_at,
    ).toBeNull();
    expect(
      await db.selectFrom('audit_events').select('id').where('action', '=', 'reward.verified').execute(),
    ).toHaveLength(0);
  });

  it('exactly at the expiry is expired; one millisecond before is in time', async () => {
    const atExpiry = await verifyWhileCodeRowHeld((expiresAt) => h.clock.set(expiresAt));
    expect(outcome(atExpiry.result)).toBe('reward_code_invalid');
    expect(await attempts()).toHaveLength(0);
    await reset();
    await paidRetailerA();
    const inTime = await verifyWhileCodeRowHeld((expiresAt) =>
      h.clock.set(new Date(expiresAt.getTime() - 1)),
    );
    expect(outcome(inTime.result)).toBe('committed');
    expect(await attempts()).toEqual([{ status: 'reserved' }]);
  });

  it('waiting on the reward row past the expiry is refused too', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const code = await liveCode(rewardId);
    const cashier = await sessionFor(CASHIER_A);
    const [result] = await staged(
      { sql: REWARD_LOCK, params: [rewardId] },
      () => r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string }),
      null,
      () => h.clock.set(code.expires_at),
    );
    expect(outcome(result as PromiseSettledResult<unknown>)).toBe('reward_code_invalid');
    expect(await attempts()).toHaveLength(0);
  });

  it('a replacement queued behind a verification waiting on the code row: the old code verifies once, then the new code is live', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const code = await liveCode(rewardId);
    const cashier = await sessionFor(CASHIER_A);
    const release = await t.hold(CODE_LOCK, [code.id]);
    const verifying = r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    verifying.catch(() => undefined);
    await waitingIn(CODE_ROW_WAIT);
    // The replacement waits for the reward the verification holds.
    const replacing = r.collection.issueCode(customer, rewardId, key());
    replacing.catch(() => undefined);
    await t.blocked(2);
    await release();
    const [verified, replaced] = await Promise.allSettled([verifying, replacing]);
    expect(outcome(verified)).toBe('committed');
    expect(outcome(replaced)).toBe('committed');
    expect(await attempts()).toEqual([{ status: 'reserved' }]);
    const live = await db
      .selectFrom('reward_codes')
      .select('id')
      .where('reward_id', '=', rewardId)
      .where('superseded_at', 'is', null)
      .execute();
    expect(live).toHaveLength(1);
    expect(live[0]?.id).not.toBe(code.id);
  });

  it('a replacement that commits while a verification waits on the code row: the old code is refused', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const code = await liveCode(rewardId);
    const cashier = await sessionFor(CASHIER_A);
    // The replacement holds the reward and waits for the code row (to supersede it); the verification
    // waits for the reward behind it.
    const release = await t.hold(CODE_LOCK, [code.id]);
    const replacing = r.collection.issueCode(customer, rewardId, key());
    replacing.catch(() => undefined);
    await waitingIn('update "reward_codes"');
    const verifying = r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    verifying.catch(() => undefined);
    await t.blocked(2);
    await release();
    const [replaced, verified] = await Promise.allSettled([replacing, verifying]);
    expect(outcome(replaced)).toBe('committed');
    expect(outcome(verified)).toBe('reward_code_invalid');
    expect(await attempts()).toHaveLength(0);
  });

  it('a verification committed before the expiry replays after it, even while the code row is held', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const code = await liveCode(rewardId);
    const cashier = await sessionFor(CASHIER_A);
    const verifyKey = key();
    const first = await r.collection.verify(cashier, CEDAR1, verifyKey, { code: shown.code as string });
    h.clock.set(new Date(code.expires_at.getTime() + 60 * 60_000));
    const release = await t.hold(CODE_LOCK, [code.id]);
    try {
      const again = await r.collection.verify(cashier, CEDAR1, verifyKey, { code: shown.code as string });
      expect(again.attemptId).toBe(first.attemptId);
    } finally {
      await release();
    }
    expect(await attempts()).toHaveLength(1);
    expect(
      await db.selectFrom('audit_events').select('id').where('action', '=', 'reward.verified').execute(),
    ).toHaveLength(1);
    void customer;
  });
});
