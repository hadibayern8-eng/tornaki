import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { zonedToUtc } from '@tornaki/domain';
import {
  A,
  BEIRUT,
  CASHIER_A,
  CASHIER_A2,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  HARBOR1,
  MANAGER_A,
  OLIVE1,
  code,
  createRewardsHarness,
  key,
  tokenOf,
} from './support/rewards-harness.js';

/**
 * Phase 05 collection (owner decision 51, D7 and D8; review finding P05-02; docs/decisions/0021,
 * section 5) on real PostgreSQL with a controlled clock: short codes, one active hold per reward,
 * single-use QRs bounded by the deadline, confirmation by the customer only, handover reports.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, collect } = t;
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function earned(customerId = CUSTOMER_1, overrides: Record<string, unknown> = {}) {
  const program = await published(overrides);
  const customer = await sessionFor(customerId);
  await buy({ customer, programs: [{ programId: program.id, itemCount: 10 }] });
  const reward = await rewardOf(program.id, customerId);
  return { program, customer, rewardId: reward?.id as string };
}

describe('the full collection and its integrity', () => {
  it('code, reservation, QR, confirmation: one collection, recorded only by the customer', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    expect(shown.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    // Only the digest is stored.
    const stored = await db.selectFrom('reward_codes').selectAll().execute();
    expect(JSON.stringify(stored)).not.toContain(shown.code);
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), {
      code: (shown.code as string).toLowerCase(),
    });
    expect(attempt).toMatchObject({
      status: 'reserved',
      reward: { description: 'Free coffee', programName: 'Christmas Royal' },
    });
    expect(JSON.stringify(attempt)).not.toMatch(/Synthetic Customer|customer/i);
    // The code is single-use: a second cashier cannot reuse it, and gets no hint why.
    const other = await sessionFor(CASHIER_A2);
    expect(await code(r.collection.verify(other, CEDAR2, key(), { code: shown.code as string }))).toBe(
      'reward_code_invalid',
    );
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect(issued.qr?.url).toMatch(/^http:\/\/localhost:3001\/r\/#t=tc_[A-Za-z0-9_-]{43}$/);
    const token = tokenOf(issued.qr?.url as string);
    expect(JSON.stringify(await db.selectFrom('reward_collection_qrs').selectAll().execute())).not.toContain(
      token,
    );
    // The cashier cannot confirm; another customer gets the same answer as an unknown code.
    expect(await code(r.collection.confirm(cashier, key(), token))).toBe('collection_code_invalid');
    expect(await code(r.collection.confirm(await sessionFor(CUSTOMER_2), key(), token))).toBe(
      'collection_code_invalid',
    );
    expect((await r.collection.preview(customer, token)).state).toBe('ready');
    const confirmKey = key();
    const confirmed = await r.collection.confirm(customer, confirmKey, token);
    expect(confirmed).toMatchObject({
      state: 'confirmed',
      replayed: false,
      shop: { name: 'Cedar Cup · Shop 1' },
    });
    // A lost answer: the same key, or another one, returns the committed collection.
    expect((await r.collection.confirm(customer, confirmKey, token)).replayed).toBe(true);
    expect((await r.collection.confirm(customer, key(), token)).replayed).toBe(true);
    expect((await r.collection.status(cashier, attempt.attemptId)).status).toBe('confirmed');
    const reward = await db
      .selectFrom('program_rewards')
      .selectAll()
      .where('id', '=', rewardId)
      .executeTakeFirstOrThrow();
    expect(reward).toMatchObject({
      status: 'collected',
      collected_shop_id: CEDAR1,
      collected_attempt_id: attempt.attemptId,
    });
    expect(await code(r.collection.issueCode(customer, rewardId, key()))).toBe('reward_already_collected');
    // A collected reward is final in the database too.
    await expect(
      db.updateTable('program_rewards').set({ status: 'earned' }).where('id', '=', rewardId).execute(),
    ).rejects.toMatchObject({ constraint: 'program_rewards_collected_final' });
  });

  it('two cashiers in two shops race for one reward: one hold, then one collection', async () => {
    const { customer, rewardId } = await earned();
    const first = await sessionFor(CASHIER_A);
    const second = await sessionFor(CASHIER_A2);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const release = await t.hold('SELECT id FROM program_rewards WHERE id = $1 FOR UPDATE', [rewardId]);
    const a = r.collection.verify(first, CEDAR1, key(), { code: shown.code as string });
    const b = r.collection.verify(second, CEDAR2, key(), { code: shown.code as string });
    await t.blocked(2);
    await release();
    const results = await Promise.allSettled([a, b]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    // A fresh code for the other cashier is refused while the first one holds the reward.
    const again = await r.collection.issueCode(customer, rewardId, key());
    expect(await code(r.collection.verify(second, CEDAR2, key(), { code: again.code as string }))).toMatch(
      /reward_reserved|reward_code_invalid/,
    );
    expect(
      await db
        .selectFrom('reward_collection_attempts')
        .select('id')
        .where('status', 'in', ['reserved', 'qr_issued'])
        .execute(),
    ).toHaveLength(1);
  });

  it('participating shops only (I6): another brand or retailer answers like a wrong code; freeze keeps collection', async () => {
    const { customer, rewardId } = await earned();
    const shown = await r.collection.issueCode(customer, rewardId, key());
    await db
      .insertInto('role_assignments')
      .values({
        user_id: CASHIER_A2,
        role: 'cashier',
        retailer_id: A.id,
        shop_id: OLIVE1,
        granted_at: h.clock.now(),
      })
      .execute();
    expect(
      await code(
        r.collection.verify(await sessionFor(CASHIER_A2), OLIVE1, key(), { code: shown.code as string }),
      ),
    ).toBe('reward_code_invalid');
    const harbor = await sessionFor(SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId);
    expect(await code(r.collection.verify(harbor, HARBOR1, key(), { code: shown.code as string }))).toBe(
      'reward_code_invalid',
    );
    expect(await code(r.collection.verify(harbor, CEDAR1, key(), { code: shown.code as string }))).toBe(
      'forbidden',
    );
    // A frozen subscription keeps collection-only access.
    await t.subscription({ kind: 'frozen' });
    const cashier = await sessionFor(CASHIER_A);
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect((await r.collection.confirm(customer, key(), tokenOf(issued.qr?.url as string))).state).toBe(
      'confirmed',
    );
  });

  it('a wrong or expired code is refused; verification attempts are rate limited', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    h.clock.advance(10 * 60_000);
    expect(await code(r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string }))).toBe(
      'reward_code_invalid',
    );
    let limited = '';
    for (let attempt = 0; attempt < 25 && !limited; attempt += 1) {
      const outcome = await code(r.collection.verify(cashier, CEDAR1, key(), { code: 'ZZZZZZ' }));
      if (outcome === 'rate_limited') limited = outcome;
    }
    expect(limited).toBe('rate_limited');
  });
});

describe('D8: the QR deadline and reissue (RWD-01, first part)', () => {
  it('a QR issued at 23:57 before a 23:59 deadline lives two minutes; reissue after expiry; none after the deadline', async () => {
    // The program ends July 15 at 23:59 Beirut.
    const { rewardId } = await earned(CUSTOMER_1, {
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    h.clock.set(local('2027-07-15', '23:40'));
    const customer = await sessionFor(CUSTOMER_1);
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(await sessionFor(CASHIER_A), CEDAR1, key(), {
      code: shown.code as string,
    });
    const early = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect(early.qrExpiresAt).toBe(local('2027-07-15', '23:45').toISOString());
    // The QR expires unscanned: the old link is dead, the reservation released, a fresh QR allowed.
    h.clock.set(local('2027-07-15', '23:45'));
    expect(await code(r.collection.confirm(customer, key(), tokenOf(early.qr?.url as string)))).toBe(
      'collection_code_expired',
    );
    expect((await r.collection.status(cashier, attempt.attemptId)).status).toBe('expired');
    h.clock.set(local('2027-07-15', '23:57'));
    const late = await r.collection.issueQr(cashier, attempt.attemptId, key());
    expect(late.qrExpiresAt).toBe(local('2027-07-15', '23:59').toISOString());
    expect(new Date(late.qrExpiresAt as string).getTime() - new Date(late.serverTime).getTime()).toBe(
      120_000,
    );
    // The commit instant decides: one millisecond before the deadline counts.
    h.clock.set(new Date(local('2027-07-15', '23:59').getTime() - 1));
    expect((await r.collection.confirm(customer, key(), tokenOf(late.qr?.url as string))).state).toBe(
      'confirmed',
    );
  });

  it('confirmation at the deadline instant is refused, and no QR is issued from then on', async () => {
    const { rewardId } = await earned(CUSTOMER_1, {
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '23:59' },
    });
    h.clock.set(local('2027-07-15', '23:57'));
    const customer = await sessionFor(CUSTOMER_1);
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    h.clock.set(local('2027-07-15', '23:59'));
    expect(await code(r.collection.confirm(customer, key(), tokenOf(issued.qr?.url as string)))).toMatch(
      /collection_code_expired|reward_expired/,
    );
    expect(await code(r.collection.issueQr(cashier, attempt.attemptId, key()))).toBe('reward_expired');
    expect(
      (
        await rewardOf(
          (await db.selectFrom('program_rewards').select('program_id').executeTakeFirstOrThrow()).program_id,
          CUSTOMER_1,
        )
      )?.status,
    ).toBe('earned');
  });

  it('a reissue racing the confirmation of the old QR: exactly one outcome commits', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    const release = await t.hold('SELECT id FROM program_rewards WHERE id = $1 FOR UPDATE', [rewardId]);
    const confirm = r.collection.confirm(customer, key(), tokenOf(issued.qr?.url as string));
    const reissue = r.collection.issueQr(cashier, attempt.attemptId, key());
    await t.blocked(2);
    await release();
    const [confirmed, reissued] = await Promise.allSettled([confirm, reissue]);
    const collected = (
      await db
        .selectFrom('program_rewards')
        .select('status')
        .where('id', '=', rewardId)
        .executeTakeFirstOrThrow()
    ).status;
    if (confirmed.status === 'fulfilled') {
      expect(collected).toBe('collected');
      // The reissue then found it collected and showed no new QR.
      expect(reissued.status === 'rejected' || (reissued.value as { qr: unknown }).qr === null).toBe(true);
    } else {
      expect(collected).toBe('earned');
      expect(reissued.status).toBe('fulfilled');
    }
    expect(
      await db
        .selectFrom('reward_collection_qrs')
        .select('id')
        .where('consumed_at', 'is not', null)
        .execute(),
    ).toHaveLength(collected === 'collected' ? 1 : 0);
  });
});

describe('D7: a handover the customer never confirmed', () => {
  it('opens a review, blocks other attempts, never collects by itself; the customer decides', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    await r.collection.issueQr(cashier, attempt.attemptId, key());
    h.clock.advance(6 * 60_000); // the customer left; the QR lapsed
    const reported = await r.collection.reportHandover(cashier, attempt.attemptId, key(), {
      note: 'Left before scanning',
    });
    expect(reported.status).toBe('handover_review');
    expect(
      (
        await db
          .selectFrom('program_rewards')
          .select('status')
          .where('id', '=', rewardId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('earned');
    // Another cashier cannot start a second handover meanwhile.
    const again = await r.collection.issueCode(customer, rewardId, key());
    expect(
      await code(
        r.collection.verify(await sessionFor(CASHIER_A2), CEDAR2, key(), { code: again.code as string }),
      ),
    ).toBe('reward_under_review');
    expect((await r.wallet.reward(customer, rewardId)).handoverPending).toBe(true);
    // The customer answers "not received": the hold ends, the reward stays, the case says so.
    const released = await r.collection.answerHandover(customer, rewardId, key(), {
      reviewId: await t.reviewOf(customer, rewardId),
      answer: 'not_received',
    });
    expect(released.state).toBe('released');
    const manager = await sessionFor(MANAGER_A);
    expect((await r.cases.list(manager, CEDAR1, 'resolved', { limit: 50 })).cases[0]).toMatchObject({
      kind: 'unconfirmed_handover',
      outcome: 'customer_denied',
    });
    const fresh = await r.collection.issueCode(customer, rewardId, key());
    const next = await r.collection.verify(await sessionFor(CASHIER_A2), CEDAR2, key(), {
      code: fresh.code as string,
    });
    expect(next.status).toBe('reserved');
  });

  it('the customer confirms receipt from the app; or the manager releases the hold with a reason', async () => {
    const { customer, rewardId } = await earned();
    const cashier = await sessionFor(CASHIER_A);
    const report = async () => {
      const shown = await r.collection.issueCode(customer, rewardId, key());
      const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
      await r.collection.issueQr(cashier, attempt.attemptId, key());
      return r.collection.reportHandover(cashier, attempt.attemptId, key(), {});
    };
    await report();
    const manager = await sessionFor(MANAGER_A);
    const open = await r.cases.list(manager, CEDAR1, 'open', { limit: 50 });
    expect(
      await code(
        r.cases.resolve(manager, CEDAR1, open.cases[0]?.id as string, key(), {
          outcome: 'kept_by_customer',
          reason: 'x',
        }),
      ),
    ).toBe('outcome_not_allowed');
    await r.cases.resolve(manager, CEDAR1, open.cases[0]?.id as string, key(), {
      outcome: 'manager_released',
      reason: 'CCTV shows the gift was not handed over',
    });
    await report();
    const collected = await r.collection.answerHandover(customer, rewardId, key(), {
      reviewId: await t.reviewOf(customer, rewardId),
      answer: 'received',
    });
    expect(collected).toMatchObject({ state: 'confirmed' });
    const reward = await db
      .selectFrom('program_rewards')
      .selectAll()
      .where('id', '=', rewardId)
      .executeTakeFirstOrThrow();
    expect(reward.status).toBe('collected');
  });
});

describe('races with returns and complaints', () => {
  it('a return pausing the reward ends a live QR; a complaint closes when the reward is collected', async () => {
    const { program, customer, rewardId } = await earned(CUSTOMER_1, {
      returnPolicy: 'pause_until_requalified',
    });
    const cashier = await sessionFor(CASHIER_A);
    const shown = await r.collection.issueCode(customer, rewardId, key());
    const attempt = await r.collection.verify(cashier, CEDAR1, key(), { code: shown.code as string });
    const issued = await r.collection.issueQr(cashier, attempt.attemptId, key());
    const sale = await db
      .selectFrom('sales')
      .select('id')
      .where('customer_id', '=', CUSTOMER_1)
      .executeTakeFirstOrThrow();
    await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', sale.id, key(), {
      reason: 'One returned',
      full: false,
      returned: { programs: [{ programId: program.id, itemCount: 1 }] },
    });
    expect(await code(r.collection.confirm(customer, key(), tokenOf(issued.qr?.url as string)))).toBe(
      'collection_code_expired',
    );
    // Requalify, complain about a refusal, then collect: the complaint closes by itself.
    await buy({ customer, programs: [{ programId: program.id, itemCount: 1 }] });
    const complaint = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR2,
      description: 'Refused at Shop 2',
    });
    await collect({ customer, rewardId, cashier });
    const after = await r.complaints.one(customer, complaint.id);
    expect(after).toMatchObject({ status: 'closed', outcome: 'collected' });
    expect(
      await code(r.complaints.file(customer, rewardId, key(), { shopId: CEDAR1, description: 'Again' })),
    ).toBe('complaint_not_allowed');
  });
});
