import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { zonedToUtc } from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import {
  CASHIER_A,
  CASHIER_A2,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  code,
  createRewardsHarness,
  errorBody,
  key,
  tokenOf,
} from './support/rewards-harness.js';

/**
 * Owner decision 52 on real PostgreSQL with a controlled clock: a paused reward is never collected
 * (P05-05), only the customer confirms a collection (D4), a handover answer resolves the review it names
 * and nothing else (P05-07), and short-code issuance is an operation with a stable identity (P05-11).
 * Each case states the stored outcome: reward, attempts, cases, audit, outbox and operation records.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, balanceOf } = t;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function earned(overrides: Record<string, unknown> = {}, customerId: string = CUSTOMER_1) {
  const program = await published(overrides);
  const customer = await sessionFor(customerId);
  const sale = await buy({ customer, programs: [{ programId: program.id, itemCount: 10 }] });
  const reward = await rewardOf(program.id, customerId);
  return { program, customer, rewardId: reward?.id as string, saleId: sale.saleId };
}

/** Code, verification, QR and the cashier's "handed over, not confirmed" report. */
async function reported(
  customer: Principal,
  rewardId: string,
  cashierId: string = CASHIER_A,
  shopId: string = CEDAR1,
) {
  const cashier = await sessionFor(cashierId);
  const shown = await r.collection.issueCode(customer, rewardId, key());
  const attempt = await r.collection.verify(cashier, shopId, key(), { code: shown.code as string });
  const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
  await r.collection.reportHandover(cashier, attempt.attemptId, key(), {});
  const reviewId = await t.reviewOf(customer, rewardId);
  return { attemptId: attempt.attemptId, reviewId, token: tokenOf(issued.qr?.url as string) };
}

async function returnOne(programId: string, saleId: string, operation = key()) {
  return r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, operation, {
    reason: 'One cup returned',
    full: false,
    returned: { programs: [{ programId, itemCount: 1 }] },
  });
}

const attemptRow = (id: string) =>
  db.selectFrom('reward_collection_attempts').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const caseRow = (id: string) =>
  db.selectFrom('reward_cases').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const audit = (action: string) =>
  db.selectFrom('audit_events').select(['details']).where('action', '=', action).execute();
const topics = async (topic: string) =>
  (await db.selectFrom('outbox').select('payload').where('topic', '=', topic).execute()).map(
    (row) => row.payload as Record<string, string>,
  );

describe('P05-05: a paused reward is never collected', () => {
  it('a return that pauses the reward ends the exceptional review; the customer cannot confirm it', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const { attemptId, reviewId, token } = await reported(customer, rewardId);
    const done = await returnOne(program.id, saleId);
    expect(done.purchase.changes[0]?.lines[0]?.rewardEffect).toBe('paused');
    // The hold ended with its reason; the attempt, report and case stay as evidence.
    expect(await attemptRow(attemptId)).toMatchObject({
      status: 'review_closed',
      end_reason: 'reward_paused',
    });
    expect(await caseRow(reviewId)).toMatchObject({
      status: 'resolved',
      outcome: 'reward_paused',
      resolved_by: null,
      kind: 'unconfirmed_handover',
      attempt_id: attemptId,
    });
    expect((await audit('reward.handover_review_ended'))[0]?.details).toMatchObject({
      rewardId,
      attemptId,
      caseId: reviewId,
      reason: 'reward_paused',
    });
    expect((await audit('reward.handover_reported')).length).toBe(1);
    expect(await topics('loyalty.review_resolved')).toContainEqual(
      expect.objectContaining({ caseId: reviewId, rewardId }),
    );
    // The customer's answer is refused with the reason; nothing is collected.
    expect(
      await errorBody(
        r.collection.answerHandover(customer, rewardId, key(), { reviewId, answer: 'received' }),
      ),
    ).toMatchObject({ code: 'handover_review_closed', details: { outcome: 'reward_paused' } });
    expect(await code(r.collection.confirm(customer, key(), token))).toBe('collection_code_expired');
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('paused');
    const shown = await r.wallet.reward(customer, rewardId);
    expect(shown).toMatchObject({ state: 'paused', handoverPending: false, handover: null });
    // The customer can still report a refusal of a paused reward.
    expect(
      (await r.complaints.file(customer, rewardId, key(), { shopId: CEDAR1, description: 'Refused' })).status,
    ).toBe('open');
  });

  it('requalification never revives the old review or QR; a new collection works within the dates', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const old = await reported(customer, rewardId);
    await returnOne(program.id, saleId);
    await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('earned');
    // The obsolete review stays closed, its QR dead.
    expect(await attemptRow(old.attemptId)).toMatchObject({ status: 'review_closed' });
    expect(
      await code(
        r.collection.answerHandover(customer, rewardId, key(), {
          reviewId: old.reviewId,
          answer: 'received',
        }),
      ),
    ).toBe('handover_review_closed');
    expect(await code(r.collection.confirm(customer, key(), old.token))).toBe('collection_code_expired');
    // A legitimate new attempt at another shop and cashier collects once.
    const cashier = await sessionFor(CASHIER_A2);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR2, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect((await r.collection.confirm(customer, key(), tokenOf(issued.qr?.url as string))).state).toBe(
      'confirmed',
    );
    expect(await rewardOf(program.id, CUSTOMER_1)).toMatchObject({
      status: 'collected',
      collected_attempt_id: attempt.attemptId,
      collected_shop_id: CEDAR2,
    });
  });

  it('under honor_until_deadline the reward stays available and the customer may still confirm the review', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'honor_until_deadline' });
    const { attemptId, reviewId } = await reported(customer, rewardId);
    const done = await returnOne(program.id, saleId);
    expect(done.purchase.changes[0]?.lines[0]?.rewardEffect).toBe('honored');
    expect(await attemptRow(attemptId)).toMatchObject({ status: 'handover_review' });
    expect(await caseRow(reviewId)).toMatchObject({ status: 'open' });
    const collected = await r.collection.answerHandover(customer, rewardId, key(), {
      reviewId,
      answer: 'received',
    });
    expect(collected).toMatchObject({ state: 'confirmed', reviewId, replayed: false });
    expect(await caseRow(reviewId)).toMatchObject({ status: 'resolved', outcome: 'customer_confirmed' });
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('collected');
    expect(await balanceOf(program.id, CUSTOMER_1)).toBe(9);
  });

  it('a correction that lowers the purchase below the threshold pauses and ends the review the same way', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const { attemptId } = await reported(customer, rewardId);
    await r.returns.recordCorrection(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
      reason: 'Nine cups were sold, not ten',
      actual: { programs: [{ programId: program.id, itemCount: 9 }] },
    });
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('paused');
    expect(await attemptRow(attemptId)).toMatchObject({
      status: 'review_closed',
      end_reason: 'reward_paused',
    });
  });
});

describe('D4: only the customer confirms a collection', () => {
  it('no staff command records a collection; the database refuses every other path', async () => {
    const { program, customer, rewardId } = await earned();
    const { attemptId, reviewId } = await reported(customer, rewardId);
    const manager = await sessionFor(MANAGER_A);
    // A manager can only release the hold, with a reason.
    for (const outcome of ['kept_by_customer', 'settled_at_till', 'other'] as const)
      expect(
        await code(r.cases.resolve(manager, CEDAR1, reviewId, key(), { outcome, reason: 'Handed over' })),
      ).toBe('outcome_not_allowed');
    // The cashier cannot confirm through the customer's command either (another account's reward).
    expect(
      await code(
        r.collection.answerHandover(await sessionFor(CASHIER_A), rewardId, key(), {
          reviewId,
          answer: 'received',
        }),
      ),
    ).toBe('reward_not_found');
    // Direct writes: an attempt confirmed by the cashier, a reward collected without its customer.
    await expect(
      db
        .updateTable('reward_collection_attempts')
        .set({
          status: 'confirmed',
          confirmed_by: CASHIER_A,
          confirmed_at: h.clock.now(),
          ended_at: h.clock.now(),
        })
        .where('id', '=', attemptId)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'reward_collection_customer_only' });
    await expect(
      db
        .updateTable('program_rewards')
        .set({
          status: 'collected',
          collected_at: h.clock.now(),
          collected_shop_id: CEDAR1,
          collected_attempt_id: attemptId,
        })
        .where('id', '=', rewardId)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'program_rewards_customer_confirmation' });
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('earned');
  });

  it('a paused reward is refused by the database even through a confirmed attempt', async () => {
    const { program, customer, rewardId, saleId } = await earned({ returnPolicy: 'pause_until_requalified' });
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    await returnOne(program.id, saleId);
    await sql`UPDATE reward_collection_attempts SET status = 'confirmed', confirmed_by = ${CUSTOMER_1},
                confirmed_at = now(), ended_at = now(), end_reason = 'customer_confirmed'
              WHERE id = ${attempt.attemptId}`.execute(db);
    await expect(
      sql`UPDATE program_rewards SET status = 'collected', paused_at = NULL, collected_at = now(),
            collected_shop_id = ${CEDAR1}, collected_attempt_id = ${attempt.attemptId} WHERE id = ${rewardId}`.execute(
        db,
      ),
    ).rejects.toMatchObject({ constraint: 'program_rewards_customer_confirmation' });
  });
});

describe('P05-07: a handover answer resolves the review it names, and nothing else', () => {
  it('a lost "not received" retried after a new review B leaves B completely unchanged', async () => {
    const { customer, rewardId } = await earned();
    const a = await reported(customer, rewardId);
    const answerKey = key();
    const first = await r.collection.answerHandover(customer, rewardId, answerKey, {
      reviewId: a.reviewId,
      answer: 'not_received',
    });
    expect(first).toMatchObject({ state: 'released', reviewId: a.reviewId, replayed: false });
    // The answer was lost; a new collection opens review B at another shop.
    const b = await reported(customer, rewardId, CASHIER_A2, CEDAR2);
    const before = {
      attempt: await attemptRow(b.attemptId),
      review: await caseRow(b.reviewId),
      audits: (await audit('reward.handover_answered')).length,
      records: await db.selectFrom('idempotency_records').selectAll().execute(),
    };
    // The retry, same key and same review: the committed result, unchanged.
    const retried = await r.collection.answerHandover(customer, rewardId, answerKey, {
      reviewId: a.reviewId,
      answer: 'not_received',
    });
    expect(retried).toMatchObject({ state: 'released', reviewId: a.reviewId, replayed: true });
    // A retry under a fresh key: the same.
    expect(
      await r.collection.answerHandover(customer, rewardId, key(), {
        reviewId: a.reviewId,
        answer: 'not_received',
      }),
    ).toMatchObject({ replayed: true, reviewId: a.reviewId });
    expect(await attemptRow(b.attemptId)).toEqual(before.attempt);
    expect(await caseRow(b.reviewId)).toEqual(before.review);
    expect((await audit('reward.handover_answered')).length).toBe(before.audits);
    expect((await db.selectFrom('idempotency_records').selectAll().execute()).length).toBe(
      before.records.length + 1,
    );
    expect((await r.wallet.reward(customer, rewardId)).handover?.reviewId).toBe(b.reviewId);
  });

  it('a changed answer under a used key, a changed answer to a closed review and a foreign review are refused', async () => {
    const { customer, rewardId } = await earned();
    const a = await reported(customer, rewardId);
    const answerKey = key();
    await r.collection.answerHandover(customer, rewardId, answerKey, {
      reviewId: a.reviewId,
      answer: 'not_received',
    });
    expect(
      await code(
        r.collection.answerHandover(customer, rewardId, answerKey, {
          reviewId: a.reviewId,
          answer: 'received',
        }),
      ),
    ).toBe('idempotency_key_reused');
    expect(
      await errorBody(
        r.collection.answerHandover(customer, rewardId, key(), { reviewId: a.reviewId, answer: 'received' }),
      ),
    ).toMatchObject({ code: 'handover_review_closed', details: { outcome: 'customer_denied' } });
    // Another customer, their own reward, naming this review: no such review for them.
    const other = await earned({ name: 'Another card' }, CUSTOMER_2);
    expect(
      await code(
        r.collection.answerHandover(other.customer, other.rewardId, key(), {
          reviewId: a.reviewId,
          answer: 'received',
        }),
      ),
    ).toBe('handover_review_not_found');
    // Another customer naming this reward: no such reward for them.
    expect(
      await code(
        r.collection.answerHandover(other.customer, rewardId, key(), {
          reviewId: a.reviewId,
          answer: 'received',
        }),
      ),
    ).toBe('reward_not_found');
    expect(await caseRow(a.reviewId)).toMatchObject({ outcome: 'customer_denied' });
  });

  it('a confirmation replays after the reward is collected; a release by the manager closes the review for the customer', async () => {
    const { customer, rewardId } = await earned();
    const a = await reported(customer, rewardId);
    const confirmKey = key();
    const confirmed = await r.collection.answerHandover(customer, rewardId, confirmKey, {
      reviewId: a.reviewId,
      answer: 'received',
    });
    expect(confirmed).toMatchObject({ state: 'confirmed', replayed: false });
    expect(
      await r.collection.answerHandover(customer, rewardId, confirmKey, {
        reviewId: a.reviewId,
        answer: 'received',
      }),
    ).toMatchObject({ state: 'confirmed', replayed: true });
    expect((await audit('reward.collected')).length).toBe(1);

    const second = await earned({ name: 'Second card' });
    const b = await reported(second.customer, second.rewardId);
    const manager = await sessionFor(MANAGER_A);
    const releaseKey = key();
    await r.cases.resolve(manager, CEDAR1, b.reviewId, releaseKey, {
      outcome: 'manager_released',
      reason: 'CCTV shows nothing was handed over',
    });
    // The manager's retry replays; the customer's answer meets a closed review.
    expect(
      (
        await r.cases.resolve(manager, CEDAR1, b.reviewId, releaseKey, {
          outcome: 'manager_released',
          reason: 'CCTV shows nothing was handed over',
        })
      ).outcome,
    ).toBe('manager_released');
    expect(
      await errorBody(
        r.collection.answerHandover(second.customer, second.rewardId, key(), {
          reviewId: b.reviewId,
          answer: 'received',
        }),
      ),
    ).toMatchObject({ code: 'handover_review_closed', details: { outcome: 'manager_released' } });
    expect((await rewardOf(second.program.id, CUSTOMER_1))?.status).toBe('earned');
  });

  it('an expired review: "received" is refused; the worker or the clock never collects it', async () => {
    const { program, customer, rewardId } = await earned({
      schedule: {
        timeZone: 'Asia/Beirut',
        startDate: '2027-06-01',
        endDate: '2027-07-15',
        endCutoff: '23:59',
      },
    });
    const a = await reported(customer, rewardId);
    h.clock.set(zonedToUtc('2027-07-15', '23:59', 'Asia/Beirut'));
    const after = await sessionFor(CUSTOMER_1);
    expect(
      await code(
        r.collection.answerHandover(after, rewardId, key(), { reviewId: a.reviewId, answer: 'received' }),
      ),
    ).toBe('reward_expired');
    expect((await rewardOf(program.id, CUSTOMER_1))?.status).toBe('earned');
  });
});

describe('P05-11: short-code issuance is one operation per deliberate request', () => {
  it('a lost answer retried with its key replaces nothing and shows no code; a new key replaces deliberately', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const first = await r.collection.issueCode(customer, rewardId, key());
    const lostKey = key();
    const lost = await r.collection.issueCode(customer, rewardId, lostKey);
    expect(lost).toMatchObject({ recovered: false, active: true });
    // Retry of the lost request: the same key. The newest code stays the live one.
    const retried = await r.collection.issueCode(customer, rewardId, lostKey);
    expect(retried).toMatchObject({ code: null, recovered: true, active: true, expiresAt: lost.expiresAt });
    expect(
      await db.selectFrom('reward_codes').select('id').where('superseded_at', 'is', null).execute(),
    ).toHaveLength(1);
    expect(await code(r.collection.verify(cashier, CEDAR1, key(), { code: first.code as string }))).toBe(
      'reward_code_invalid',
    );
    // The intentional replacement.
    const fresh = await r.collection.issueCode(customer, rewardId, key());
    expect(await code(r.collection.verify(cashier, CEDAR1, key(), { code: lost.code as string }))).toBe(
      'reward_code_invalid',
    );
    expect((await r.collection.issueCode(customer, rewardId, lostKey)).active).toBe(false);
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: fresh.code as string });
    expect(attempt.status).toBe('reserved');
    // A verified code is spent once.
    expect(
      await code(
        r.collection.verify(await sessionFor(CASHIER_A2), CEDAR2, key(), { code: fresh.code as string }),
      ),
    ).toBe('reward_code_invalid');
    // No plaintext code anywhere it could persist.
    const stored = JSON.stringify([
      await db.selectFrom('reward_codes').selectAll().execute(),
      await db.selectFrom('idempotency_records').selectAll().execute(),
      await db.selectFrom('audit_events').selectAll().execute(),
    ]);
    for (const shown of [first.code, lost.code, fresh.code]) expect(stored).not.toContain(shown);
  });

  it('another account cannot issue a code for the reward, and its keys are its own', async () => {
    const { rewardId } = await earned();
    const stranger = await sessionFor(CUSTOMER_2);
    expect(await code(r.collection.issueCode(stranger, rewardId, key()))).toBe('reward_not_found');
  });

  it('a code expires after ten minutes', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    h.clock.advance(10 * 60_000);
    expect(
      await code(
        r.collection.verify(await sessionFor(CASHIER_A), CEDAR1, key(), { code: shown.code as string }),
      ),
    ).toBe('reward_code_invalid');
  });
});
