import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CUSTOMER_1, CUSTOMER_2, code } from '../../api/test/support/checkout-harness.js';
import { SESSION_POLICY, type Principal } from '../../api/src/auth/session.service.js';
import { RETENTION, runHousekeeping } from '../../worker/src/housekeeping.js';
import { FakeNotificationAdapter } from '../src/notifications';
import { createDeviceHarness, gate, settle, type Body, type Phone } from './support/device-harness';

/**
 * Owner decision 62A, P06-13: a push token's owner only moves forward in the order of sign-ins, across
 * installations and after the newer owner let the token go (sign-out, removal, rotation, lost permission).
 * The app's own registration, the real services, housekeeping and PostgreSQL; fake clock, synthetic tokens.
 *
 * Nothing here says what a push provider does with a replaced or reused token: the tests give Tornaki the
 * worst case, a provider that keeps honouring the old value.
 */
const { t, db, h, reset, phone, app, bindings, owner, detachments, signIn, register, remove } =
  createDeviceHarness();
const DAY = 24 * 3_600_000;
const T = 'synthetic-token-T';
const U = 'synthetic-token-U';

beforeEach(reset);
afterAll(async () => {
  await t.pool.end();
});

const request = (on: Phone, registrationSequence: number, pushToken: string | null): Body => ({
  installationId: on.installationId,
  registrationSequence,
  platform: 'android',
  osPermission: pushToken ? 'granted' : 'denied',
  appVersion: '1.0.0',
  pushToken,
});
const holders = (token: string) =>
  db
    .selectFrom('device_bindings')
    .select(['customer_id', 'session_id'])
    .where('push_token', '=', token)
    .where('detached_at', 'is', null)
    .execute();
const superseded = { stale: true, staleReason: 'superseded', binding: null };

/** A's registration with T is on its way from I1 while B, who signed in later, uses T on I2. */
async function delayedWhileNewerUses() {
  const [i1, i2] = [phone(), phone()];
  const a = await signIn(CUSTOMER_1);
  const adapter = new FakeNotificationAdapter('granted', T);
  const travel = gate();
  const appA = app(a, i1, { adapter, wires: [{}, { beforeServer: travel.until }] });
  expect(await appA.registration.report('start')).toBe('sent');
  h.clock.advance(DAY); // the daily registration, still with T
  const late = appA.registration.report('resume');
  await settle();
  const b = await signIn(CUSTOMER_2);
  expect(await app(b, i2, { token: T }).registration.report('start')).toBe('sent');
  expect(await owner(i1.installationId)).toBeNull();
  expect(await detachments()).toEqual([[CUSTOMER_1, 'token_moved']]);
  return { i1, i2, a, b, appA, travel, late };
}

describe('the retained token after the newer owner let it go (P06-13)', () => {
  it('B signs out of I2: A, delayed on I1, does not get T back, on its own or by retrying', async () => {
    const s = await delayedWhileNewerUses();
    await h.sessions.revoke(s.b.sessionId, CUSTOMER_2, 'sign_out');
    expect(await holders(T)).toEqual([]);

    s.travel.open();
    expect(await s.late).toBe('superseded');
    expect(s.appA.answers.at(-1)).toEqual({
      installationId: s.i1.installationId,
      ...superseded,
      registrationSequence: 2, // its own number: nothing about B
      zone: 'ignored',
    });
    expect(await holders(T)).toEqual([]);
    expect(await bindings(s.i1.installationId)).toHaveLength(1); // the detached one, unchanged
    // No later automatic attempt, and no higher number, changes it.
    expect(await s.appA.registration.report('resume')).toBe('superseded');
    expect(s.appA.sent).toEqual([1, 2]);
    for (const sequence of [3, 900, Number.MAX_SAFE_INTEGER])
      expect(await register(s.a, request(s.i1, sequence, T))).toMatchObject(superseded);
    expect(await detachments()).toEqual([
      [CUSTOMER_1, 'token_moved'],
      [CUSTOMER_2, 'sign_out'],
    ]);
  });

  const lettingGo: [string, (b: Principal, i2: Phone) => Promise<unknown>][] = [
    ['removes the device', (b, i2) => remove(b, i2.installationId)],
    ['has every session revoked', () => h.sessions.revokeAllForUser(CUSTOMER_2, CUSTOMER_2, 'sign_out_all')],
    ['rotates T to U', (b, i2) => register(b, request(i2, 2, U))],
    ['loses the notification permission', (b, i2) => register(b, request(i2, 2, null))],
    [
      'rotates T to U and signs out',
      async (b, i2) => {
        await register(b, request(i2, 2, U));
        await h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out');
      },
    ],
  ];
  for (const [name, letGo] of lettingGo)
    it(`B ${name}: A does not get T back; a newer sign-in does`, async () => {
      const s = await delayedWhileNewerUses();
      await letGo(s.b, s.i2);
      s.travel.open();
      expect(await s.late).toBe('superseded');
      expect((await holders(T)).filter((row) => row.customer_id === CUSTOMER_1)).toEqual([]);
      expect(await owner(s.i1.installationId)).toBeNull();
      // Never a blacklist: whoever signs in next may register the same token, on either phone.
      const again = await signIn(CUSTOMER_1);
      expect(await app(again, s.i1, { token: T }).registration.report('start')).toBe('sent');
      expect(await holders(T)).toEqual([{ customer_id: CUSTOMER_1, session_id: again.sessionId }]);
    });

  it('several owners in turn: only a session newer than every one of them registers the token', async () => {
    const phones = [phone(), phone(), phone(), phone()] as const;
    const sessions: Principal[] = [];
    for (const [index, on] of phones.entries()) {
      const who = await signIn(index % 2 ? CUSTOMER_2 : CUSTOMER_1);
      sessions.push(who);
      expect(await app(who, on, { token: T }).registration.report('start')).toBe('sent');
      expect(await holders(T)).toEqual([{ customer_id: who.userId, session_id: who.sessionId }]);
    }
    const last = sessions[3] as Principal;
    await h.sessions.revoke(last.sessionId, last.userId, 'sign_out');
    for (const [index, on] of phones.slice(0, 3).entries())
      expect(await register(sessions[index] as Principal, request(on, 50, T))).toMatchObject(superseded);
    expect(await holders(T)).toEqual([]);
  });

  it('an owner takes its own earlier token back, and the generation only rises', async () => {
    const on = phone();
    const a = await signIn(CUSTOMER_1);
    const generations: unknown[] = [];
    for (const [index, token] of [T, U, T, null, T].entries())
      generations.push((await register(a, request(on, index + 1, token))).binding?.tokenGeneration);
    expect(generations).toEqual([1, 2, 3, 4, 5]);
    expect(await register(a, request(on, 2, U))).toMatchObject({
      stale: true,
      staleReason: 'sequence_behind',
    });
  });
});

describe('devices that share nothing are not affected', () => {
  it('one customer on two phones: signing out of one leaves the other, and an older session keeps its own token', async () => {
    const [i1, i2] = [phone(), phone()];
    const a1 = await signIn(CUSTOMER_1);
    await register(a1, request(i1, 1, T));
    const a2 = await signIn(CUSTOMER_1);
    await register(a2, request(i2, 1, U));
    await h.sessions.revoke(a2.sessionId, CUSTOMER_1, 'sign_out');
    expect(await register(a1, request(i1, 2, T))).toMatchObject({ stale: false });
    expect(await register(a1, request(i1, 3, 'synthetic-token-V'))).toMatchObject({ stale: false });
    expect(await owner(i1.installationId)).toMatchObject({ session: a1.sessionId, seq: 3 });
  });

  it('two customers who signed in in the same millisecond: whoever held the token first keeps it, also after letting go', async () => {
    const [i1, i2] = [phone(), phone()];
    const a = await signIn(CUSTOMER_1);
    const b = await t.sessionFor(CUSTOMER_2); // the fake clock has not moved
    await register(b, request(i2, 1, T));
    expect(await register(a, request(i1, 1, T))).toMatchObject(superseded);
    await register(b, request(i2, 2, U));
    expect(await register(a, request(i1, 2, T))).toMatchObject(superseded);
    await h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out');
    for (const token of [T, U]) expect(await register(a, request(i1, 3, token))).toMatchObject(superseded);
    // Its own phone and token are its own.
    expect(await register(a, request(i1, 4, 'synthetic-token-V'))).toMatchObject({ stale: false });
  });
});

describe('races between installations that share a token', () => {
  const outcomes = async (work: Promise<unknown>[]) => {
    const settled = await Promise.allSettled(work);
    for (const one of settled) if (one.status === 'rejected') throw one.reason;
  };

  it('A registers T on I1 while B registers T on I2 and signs out: A never holds T afterwards', async () => {
    for (let round = 0; round < 12; round += 1) {
      const token = `synthetic-race-sign-out-${round}`;
      const [i1, i2] = [phone(), phone()];
      const a = await signIn(CUSTOMER_1);
      const b = await signIn(CUSTOMER_2);
      const newer = async () => {
        await register(b, request(i2, 1, token));
        await h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out');
      };
      await outcomes(
        round % 2
          ? [register(a, request(i1, 1, token)), newer()]
          : [newer(), register(a, request(i1, 1, token))],
      );
      expect(await holders(token)).toEqual([]);
    }
  });

  it('A registers T on I1 while B, holding T, rotates to U: A never holds T afterwards', async () => {
    for (let round = 0; round < 12; round += 1) {
      const token = `synthetic-race-rotation-${round}`;
      const [i1, i2] = [phone(), phone()];
      const a = await signIn(CUSTOMER_1);
      const b = await signIn(CUSTOMER_2);
      await register(b, request(i2, 1, token));
      await outcomes([
        register(b, request(i2, 2, `${token}-next`)),
        register(a, request(i1, 1, token)),
        register(a, request(i1, 2, token)),
      ]);
      expect(await holders(token)).toEqual([]);
      expect(await holders(`${token}-next`)).toHaveLength(1);
    }
  });

  it('A waits inside its registration of T while B registers T on I2 and signs out: A does not attach', async () => {
    const [i1, i2] = [phone(), phone()];
    const a = await signIn(CUSTOMER_1);
    const b = await signIn(CUSTOMER_2);
    await db
      .insertInto('customer_messaging_profiles')
      .values({ customer_id: CUSTOMER_1, created_at: h.clock.now(), updated_at: h.clock.now() })
      .execute();
    const release = await t.hold(
      'SELECT 1 FROM customer_messaging_profiles WHERE customer_id = $1 FOR NO KEY UPDATE',
      [CUSTOMER_1],
    );
    const late = register(a, request(i1, 1, T)); // has read the token's holders: none
    await t.blocked(1);
    const newer = register(b, request(i2, 1, T)).then(() =>
      h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out'),
    );
    await settle();
    await release();
    await Promise.all([late, newer]);
    expect(await holders(T)).toEqual([]);
    expect(await register(a, request(i1, 2, T))).toMatchObject(superseded);
  });
});

describe('retention of the evidence (decision 62A, D5)', () => {
  const digest = createHash('sha256').update(T).digest('hex');
  const evidence = async () =>
    (await t.pool.query('SELECT 1 FROM device_token_history WHERE token_digest = $1', [digest])).rowCount;

  it('a rotated token: refused to the last moment of the older session; deleted when nobody older is left', async () => {
    const [i1, i2] = [phone(), phone()];
    const a = await signIn(CUSTOMER_1);
    const aEnds = h.clock.now().getTime() + SESSION_POLICY.absoluteMs;
    h.clock.advance(1); // the closest possible newer sign-in
    const b = await t.sessionFor(CUSTOMER_2);
    await register(b, request(i2, 1, T));
    await register(b, request(i2, 2, U));
    expect(await evidence()).toBe(1);
    h.clock.set(new Date(aEnds - 1));
    await runHousekeeping(db, h.clock);
    expect(await register(a, request(i1, 1, T))).toMatchObject(superseded);
    // B's own absolute end, the boundary: kept; one millisecond later: gone. A ended before both.
    h.clock.set(new Date(aEnds + 1));
    expect((await runHousekeeping(db, h.clock)).replacedDeviceTokens).toBe(0);
    expect(await code(register(a, request(i1, 2, T)))).toBe('unauthenticated');
    h.clock.advance(1);
    expect((await runHousekeeping(db, h.clock)).replacedDeviceTokens).toBe(1);
    expect(await evidence()).toBe(0);
    expect(await code(register(a, request(i1, 3, T)))).toBe('unauthenticated');
    const next = await t.sessionFor(CUSTOMER_1);
    expect(await register(next, request(i1, 4, T))).toMatchObject({ stale: false });
  });

  it('a detached binding with T protects it as long as an older session lives', async () => {
    const [i1, i2] = [phone(), phone()];
    const a = await signIn(CUSTOMER_1);
    const aEnds = h.clock.now().getTime() + SESSION_POLICY.absoluteMs;
    h.clock.advance(1);
    const b = await t.sessionFor(CUSTOMER_2);
    await register(b, request(i2, 1, T));
    await remove(b, i2.installationId);
    h.clock.set(new Date(aEnds - 1));
    await runHousekeeping(db, h.clock);
    expect(await register(a, request(i1, 1, T))).toMatchObject(superseded);
    h.clock.set(new Date(aEnds + 1 + (RETENTION.detachedDeviceBindingsMs - SESSION_POLICY.absoluteMs) + 1));
    expect((await runHousekeeping(db, h.clock)).deviceBindings).toBe(1);
    expect(await code(register(a, request(i1, 2, T)))).toBe('unauthenticated');
  });

  it('a registration that waited past its session’s end, while housekeeping ran, stores nothing', async () => {
    const [i1, i2] = [phone(), phone()];
    const a = await signIn(CUSTOMER_1);
    const aEnds = h.clock.now().getTime() + SESSION_POLICY.absoluteMs;
    const b = await signIn(CUSTOMER_2);
    await register(b, request(i2, 1, T));
    await register(b, request(i2, 2, U));
    await db
      .insertInto('customer_messaging_profiles')
      .values({ customer_id: CUSTOMER_1, created_at: h.clock.now(), updated_at: h.clock.now() })
      .execute();
    const release = await t.hold(
      'SELECT 1 FROM customer_messaging_profiles WHERE customer_id = $1 FOR NO KEY UPDATE',
      [CUSTOMER_1],
    );
    h.clock.set(new Date(aEnds - 1));
    const late = code(register(a, request(i1, 1, T)));
    await t.blocked(1);
    h.clock.advance(2 * 60_000);
    await runHousekeeping(db, h.clock);
    await release();
    expect(await late).toBe('unauthenticated');
    expect(await bindings(i1.installationId)).toEqual([]);
  });

  it('the raw token is not kept after a rotation, and never audited', async () => {
    const on = phone();
    const a = await signIn(CUSTOMER_1);
    await register(a, request(on, 1, T));
    await register(a, request(on, 2, U));
    const stored = await t.pool.query<{ row: string }>(
      'SELECT to_jsonb(d)::text AS row FROM device_token_history d',
    );
    const audited = await db.selectFrom('audit_events').select('details').execute();
    for (const text of [...stored.rows.map((r) => r.row), JSON.stringify(audited)]) {
      expect(text).not.toContain(T);
      expect(text).not.toContain(U);
    }
    expect(JSON.stringify(await bindings(on.installationId))).not.toContain(T);
  });
});
