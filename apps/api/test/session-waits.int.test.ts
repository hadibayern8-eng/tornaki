import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_POLICY } from '../src/auth/session.service.js';
import { CHALLENGE_POLICY } from '../src/identity/phone.service.js';
import { CASHIER_A, CEDAR1, key } from './support/rewards-harness.js';
import { CUSTOMER_1, IP, PHONE, add, code, createIdentityHarness } from './support/identity-harness.js';

/**
 * Owner decision 77B: other decisions that rest on a time and may wait for a lock before they are made. Protected
 * writes (`lockActive`), the renewal of tokens, and the ten minutes of a WhatsApp code. The clock is the test's, and
 * the waits are real locks of PostgreSQL.
 */
const t = createIdentityHarness();
const { h, db, c, r, s, now, reset, hold, blocked, session, late, endsIn, state, audits } = t;
type Who = Awaited<ReturnType<typeof session>>;
const FREE_NUMBER = '+12025550147';

beforeEach(() => reset());
afterAll(() => db.destroy());

const behindSession = (who: { sessionId: string }) =>
  hold('SELECT 1 FROM sessions WHERE id = $1 FOR NO KEY UPDATE', [who.sessionId]);
const behindUser = (who: { userId: string }) =>
  hold('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [who.userId]);
const behindAdvisory = (name: string) =>
  hold('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [name]);

/** Start it, let it wait behind the lock for `ms`, and give its answer, or the code of its refusal. */
async function after<T>(ms: number, lock: Promise<() => Promise<void>>, run: () => Promise<T>) {
  const release = await lock;
  const answer = run().catch((error: unknown) => code(Promise.reject(error)));
  await blocked(1);
  h.clock.advance(ms);
  await release();
  return answer;
}

describe('a protected write whose session reaches its absolute end while waiting for it', () => {
  it.each([
    ['session', behindSession],
    ['account', behindUser],
  ])('behind the %s: usable until a millisecond before, not at the end', async (_, lock) => {
    const lockActive = (who: Who) => () =>
      db.transaction().execute((trx) => h.sessions.lockActive(trx, who.sessionId));
    for (const [ms, usable] of [
      [999, true],
      [1_000, false],
    ] as const) {
      const me = await session(CUSTOMER_1);
      await endsIn(me, 1_000);
      expect(await after(ms, lock(me), lockActive(me))).toBe(usable);
    }
  });

  it('a purchase is not created, and leaves no record of its key; an ended access token does not stop it', async () => {
    await t.paidRetailerA();
    const program = await t.published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    const cashier = await t.onShift(CASHIER_A);
    const create = () =>
      c.sales.create(cashier, CEDAR1, key(), {
        programs: [{ programId: program.id, itemCount: 1 }],
      } as never);
    const sales = async () => (await db.selectFrom('sales').select('id').execute()).length;
    await db
      .updateTable('sessions')
      .set({ expires_at: new Date(now() + 20 * 60_000), idle_expires_at: new Date(now() + 20 * 60_000) })
      .where('id', '=', cashier.sessionId)
      .execute();
    expect(await after(SESSION_POLICY.accessTtlMs, behindSession(cashier), create)).toHaveProperty('sale');
    expect(await sales()).toBe(1);
    const before = await state();
    expect(await after(5 * 60_000, behindSession(cashier), create)).toBe('unauthenticated');
    expect(await sales()).toBe(1);
    expect(await state()).toEqual(before);
  });
});

describe('giving up a number', () => {
  const number = async (who: Who) =>
    (
      await db
        .insertInto('verified_phones')
        .values({
          user_id: who.userId,
          e164: FREE_NUMBER,
          verified_via: 'whatsapp_code',
          verified_at: h.clock.now(),
        })
        .returning('e164')
        .executeTakeFirstOrThrow()
    ).e164;
  it.each([
    ['number', 1_000, { ok: true, released: true }],
    ['number', 1_001, { ok: false, code: 'reauthentication_required' }],
    ['session', 1_000, { ok: true, released: true }],
    ['session', 1_001, { ok: false, code: 'reauthentication_required' }],
  ] as const)(
    'behind the %s, after %i of the last 1000 ms of a recent sign-in',
    async (what, ms, expected) => {
      const me = await session(CUSTOMER_1, SESSION_POLICY.recentAuthMs - 1_000);
      const lock =
        what === 'session' ? () => behindSession(me) : () => behindAdvisory(`phone:${FREE_NUMBER}`);
      await number(me);
      const before = await state();
      expect(await after(ms, lock(), () => s.identities.releasePhone(me))).toEqual(expected);
      if (!expected.ok) expect(await state()).toEqual(before);
    },
  );
});

describe('the renewal of tokens behind another request of the session', () => {
  const row = (who: Who) =>
    db.selectFrom('sessions').selectAll().where('id', '=', who.sessionId).executeTakeFirstOrThrow();
  const retired = async () =>
    (await db.selectFrom('retired_refresh_tokens').select('session_id').execute()).length;

  it.each(['the absolute end', 'the end of the idle week'])(
    '%s, reached while waiting: nothing is renewed; a millisecond before, it is',
    async (what) => {
      const me = await session(CUSTOMER_1);
      const end = new Date(now() + 1_000);
      await db
        .updateTable('sessions')
        .set({ idle_expires_at: end, ...(what === 'the absolute end' && { expires_at: end }) })
        .where('id', '=', me.sessionId)
        .execute();
      const before = await state();
      expect(await after(1_000, behindSession(me), () => h.sessions.refresh(me.refreshToken))).toBeNull();
      expect(await state()).toEqual(before);
      expect(await retired()).toBe(0);

      const other = await session(CUSTOMER_1);
      await endsIn(other, 1_000);
      const renewed = await after(999, behindUser(other), () => h.sessions.refresh(other.refreshToken));
      expect(renewed).toMatchObject({
        issued: { sessionId: other.sessionId, expiresAt: new Date(now() + 1) },
      });
    },
  );

  it('the new times count from after the wait, and the absolute end stays', async () => {
    const me = await session(CUSTOMER_1);
    const { expires_at: end } = await row(me);
    expect(await after(60_000, behindSession(me), () => h.sessions.refresh(me.refreshToken))).toMatchObject({
      issued: { accessExpiresAt: new Date(now() + SESSION_POLICY.accessTtlMs), expiresAt: end },
    });
    expect(await row(me)).toMatchObject({
      idle_expires_at: new Date(now() + SESSION_POLICY.idleMs),
      expires_at: end,
      refresh_count: 1,
    });
  });

  it('a session ended meanwhile is not renewed, and another account is untouched', async () => {
    const [me, stranger] = [await session(CUSTOMER_1), await session(PHONE.userId)];
    const lock = hold(`UPDATE sessions SET revoked_at = $2, revoke_reason = 'sign_out' WHERE id = $1`, [
      me.sessionId,
      h.clock.now(),
    ]);
    expect(await after(1, lock, () => h.sessions.refresh(me.refreshToken))).toBeNull();
    expect(await row(me)).toMatchObject({ revoke_reason: 'sign_out' });
    expect(await h.sessions.refresh(stranger.refreshToken)).not.toBeNull();
  });

  it('the same token twice, both waiting: one renewal, then the session is ended', async () => {
    const me = await session(CUSTOMER_1);
    const release = await behindSession(me);
    const answers = [h.sessions.refresh(me.refreshToken), h.sessions.refresh(me.refreshToken)];
    await blocked(2);
    h.clock.advance(1_000);
    await release();
    expect((await Promise.all(answers)).filter((answer) => answer !== null)).toHaveLength(1);
    expect(await row(me)).toMatchObject({ revoke_reason: 'refresh_reuse', revoked_at: h.clock.now() });
    expect(await audits('session.refresh_reuse')).toHaveLength(1);
  });

  it('an old token presented again ends the session, with the time after the wait; an ended session is left as it ended', async () => {
    const me = await session(CUSTOMER_1);
    await h.sessions.refresh(me.refreshToken);
    await endsIn(me, 1_000);
    const before = await state();
    expect(await after(1_000, behindSession(me), () => h.sessions.refresh(me.refreshToken))).toBeNull();
    expect(await state()).toEqual(before);

    const other = await session(CUSTOMER_1);
    await h.sessions.refresh(other.refreshToken);
    await endsIn(other, 1_000);
    expect(await after(999, behindSession(other), () => h.sessions.refresh(other.refreshToken))).toBeNull();
    expect(await row(other)).toMatchObject({ revoke_reason: 'refresh_reuse', revoked_at: h.clock.now() });
    expect(await audits('session.refresh_reuse')).toHaveLength(1);
  });
});

describe('the ten minutes of a WhatsApp code', () => {
  /** Each purpose, with a code that has a second left. */
  const purposes = {
    'signing in': async () => {
      const code = await sent({ purpose: 'sign_in', phone: PHONE.e164, userId: null });
      return {
        me: null,
        run: () => c.phones.confirm({ purpose: 'sign_in', userId: null, sessionId: null, ...code }),
        code,
      };
    },
    'verifying a number': async () => {
      const me = await session(CUSTOMER_1);
      const code = await sent({ purpose: 'verify', phone: FREE_NUMBER, userId: me.userId });
      const { userId, sessionId } = me;
      return { me, run: () => c.phones.confirm({ purpose: 'verify', userId, sessionId, ...code }), code };
    },
    'a deletion proof': async () => {
      const me = await late(PHONE.userId);
      const code = await answered(r.proofs.startPhone(me, { locale: 'en', ip: IP }));
      return { me, run: () => r.proofs.confirmPhone(me, code), code };
    },
    'a proof for a change': async () => {
      const me = await late(PHONE.userId);
      const code = await answered(s.proofs.startPhone(me, { change: add('google'), locale: 'en', ip: IP }));
      return { me, run: () => s.proofs.confirmPhone(me, code), code };
    },
  } as const;
  type Purpose = keyof typeof purposes;
  async function answered(start: ReturnType<typeof s.proofs.startPhone>) {
    const outcome = await start;
    if (!outcome.ok) throw new Error(outcome.code);
    h.clock.advance(CHALLENGE_POLICY.codeTtlMs - 1_000);
    return { challengeId: outcome.challengeId, code: c.sender.delivered.at(-1)?.code ?? '', ip: IP };
  }
  const sent = (input: { purpose: 'sign_in' | 'verify'; phone: string; userId: string | null }) =>
    answered(c.phones.start({ ...input, locale: 'en', ip: IP }));
  const EXPIRED = { ok: false, code: 'challenge_expired' };

  /** Behind the code itself, and behind what each purpose locks after it. */
  const waits: [Purpose, 'code' | 'user' | 'number' | 'session'][] = [
    ['signing in', 'code'],
    ['verifying a number', 'code'],
    ['verifying a number', 'user'],
    ['verifying a number', 'number'],
    ['verifying a number', 'session'],
    ['a deletion proof', 'code'],
    ['a deletion proof', 'session'],
    ['a proof for a change', 'code'],
    ['a proof for a change', 'session'],
  ];
  const lockOf = (what: (typeof waits)[number][1], me: Who | null, challengeId: string) =>
    what === 'code'
      ? hold('SELECT 1 FROM phone_challenges WHERE id = $1 FOR UPDATE', [challengeId])
      : what === 'session'
        ? behindSession(me as Who)
        : behindAdvisory(what === 'user' ? `user-phone:${me?.userId}` : `phone:${FREE_NUMBER}`);

  it.each(waits)(
    '%s, behind the %s: over at the tenth minute, and nothing is left of it',
    async (purpose, what) => {
      const { me, run, code: given } = await purposes[purpose]();
      const before = await state();
      expect(await after<unknown>(1_000, lockOf(what, me, given.challengeId), run)).toEqual(EXPIRED);
      expect(await state()).toEqual(before);
    },
  );

  it.each(waits)('%s, behind the %s: a millisecond before it counts, once', async (purpose, what) => {
    const { me, run, code: given } = await purposes[purpose]();
    expect(await after<unknown>(999, lockOf(what, me, given.challengeId), run)).toMatchObject({ ok: true });
    expect(await run()).toEqual(EXPIRED);
  });

  it('a wrong code still costs an attempt after a wait, and none once the time is over', async () => {
    const { run, code: given } = await purposes['signing in']();
    const wrong = { ...given, code: given.code === '000000' ? '000001' : '000000' };
    const attempt = () => c.phones.confirm({ purpose: 'sign_in', userId: null, sessionId: null, ...wrong });
    const lock = () => lockOf('code', null, given.challengeId);
    expect(await after(500, lock(), attempt)).toMatchObject({ code: 'invalid_code', attemptsRemaining: 4 });
    expect(await after(500, lock(), attempt)).toEqual(EXPIRED);
    const [{ attempts } = { attempts: 0 }] = (await state()).codes;
    expect(attempts).toBe(1);
    expect(await run()).toEqual(EXPIRED);
  });

  it('a newer code sent while the older one waits ends the older one', async () => {
    const { run, code: given } = await purposes['signing in']();
    const lock = hold('UPDATE phone_challenges SET superseded_at = $2 WHERE id = $1', [
      given.challengeId,
      h.clock.now(),
    ]);
    expect(await after(1, lock, run)).toEqual(EXPIRED);
  });
});
