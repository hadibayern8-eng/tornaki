import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  CognitoIdentityProvider,
  DisabledIdentityProvider,
  FakeIdentityProvider,
  canSignInWith,
  type VerifiedIdentity,
} from '../src/auth/identity-provider.js';
import {
  APPLE,
  CUSTOMER_1,
  FACEBOOK,
  GOOGLE,
  GOOGLE_2,
  PHONE,
  add,
  code,
  createIdentityHarness,
  remove,
} from './support/identity-harness.js';

/**
 * Owner decision 77, Stage C4.3.1: adding and removing sign-in methods, and what happens when it meets a sign-in, a
 * sign-out or another change at the same moment. C43-F01 to F08 and F10 name the findings of decision 76.
 */
const t = createIdentityHarness();
const { h, db, s, now, reset, hold, blocked, credential, confirmed, session, late } = t;
const { linked, methodsOf, idOf, alive, orphans, audits } = t;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;

beforeEach(() => reset());
afterAll(() => db.destroy());

async function signIn(identity: VerifiedIdentity) {
  const outcome = await s.identities.signIn(identity, 'mobile');
  if (!outcome.ok) throw new Error(outcome.code);
  const who = await h.sessions.authenticate(outcome.session.accessToken);
  if (!who.ok) throw new Error(who.code);
  return { ...outcome, who: who.principal };
}
/** Hold one row, so that whatever needs it waits at a known point. */
const holdSession = (id: string) => hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [id]);
const holdMethod = (id: string) => hold('SELECT 1 FROM linked_identities WHERE id = $1 FOR UPDATE', [id]);
const count = (table: 'users' | 'linked_identities' | 'idempotency_records') =>
  db
    .selectFrom(table)
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .executeTakeFirstOrThrow()
    .then(({ n }) => Number(n));

describe('adding', () => {
  it('a repeated request finds the method there: also when its proof was used by the first', async () => {
    const me = await late(CUSTOMER_1);
    await s.proofs.prove(me, { change: add('apple'), credential: credential(GOOGLE) });
    const same = await confirmed(APPLE);
    const first = await s.identities.link(me, same);
    if (!first.ok) throw new Error(first.code);
    expect(await s.identities.link(me, same)).toEqual({ ...first, alreadyLinked: true });
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(2);
    expect(await audits('identity.linked')).toHaveLength(1);
  });

  it('the same request twice at once links once', async () => {
    const me = await session(CUSTOMER_1);
    const same = await confirmed(APPLE);
    const release = await holdSession(me.sessionId);
    const both = Promise.all([s.identities.link(me, same), s.identities.link(me, same)]);
    await blocked(2);
    await release();
    expect((await both).map((outcome) => outcome.ok && outcome.alreadyLinked).sort()).toEqual([false, true]);
  });

  it('a confirmation from before the removal brings nothing back; a new one does (C43-F04)', async () => {
    const me = await session(CUSTOMER_1);
    const same = await confirmed(APPLE);
    const delayed = await confirmed(APPLE, now());
    const first = await s.identities.link(me, same);
    if (!first.ok) throw new Error(first.code);
    h.clock.advance(1_000);
    expect(await s.identities.unlink(me, first.identity.id)).toEqual({ ok: true });
    h.clock.advance(1_000);
    expect(await s.identities.link(me, same)).toEqual({ ok: false, code: 'confirmation_already_used' });
    // Never used, but given before the removal: it was on its way.
    expect(await s.identities.link(me, delayed)).toEqual({ ok: false, code: 'stale_credential' });
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
    expect(await s.identities.link(me, await confirmed(APPLE))).toMatchObject({
      ok: true,
      alreadyLinked: false,
    });
  });

  it('a request that waits behind the removal does not bring it back either', async () => {
    const me = await session(CUSTOMER_1);
    const same = await confirmed(APPLE);
    const first = await s.identities.link(me, same);
    if (!first.ok) throw new Error(first.code);
    const release = await holdMethod(first.identity.id);
    const removal = s.identities.unlink(me, first.identity.id);
    await blocked(1);
    const repeated = s.identities.link(me, same);
    await blocked(2);
    await release();
    expect(await removal).toEqual({ ok: true });
    expect(await repeated).toEqual({ ok: false, code: 'confirmation_already_used' });
  });

  it('no second method of a provider, also not at the same moment (D7)', async () => {
    const me = await session(CUSTOMER_1);
    expect(await s.identities.link(me, await confirmed(GOOGLE_2))).toEqual({
      ok: false,
      code: 'provider_already_linked',
    });
    const [phone, tablet] = [await session(PHONE.userId), await session(PHONE.userId)];
    const own = (await methodsOf(PHONE.userId))[0]?.id ?? '';
    const other = { ...(await confirmed(GOOGLE_2)), subject: 'another-google-account' };
    const release = await holdMethod(own);
    const both = Promise.all([
      s.identities.link(phone, await confirmed(GOOGLE_2)),
      s.identities.link(tablet, other),
    ]);
    await blocked(2);
    await release();
    const answers = await both;
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers).toContainEqual({ ok: false, code: 'provider_already_linked' });
    expect((await methodsOf(PHONE.userId)).map(({ method }) => method).sort()).toEqual(['google', 'phone']);
  });

  it('an account that has two of a provider keeps both, signs in with both, and may remove one (D7)', async () => {
    const second = await linked(CUSTOMER_1, GOOGLE_2);
    const [one, two] = [await signIn(await confirmed(GOOGLE)), await signIn(await confirmed(GOOGLE_2))];
    expect(two.userId).toBe(one.userId);
    // The current one is told by its identifier, not by its provider.
    const current = (await s.identities.me(two.who)).identities.filter((entry) => entry.current);
    expect(current.map(({ id }) => id)).toEqual([second]);
    expect(await s.identities.link(one.who, await confirmed(GOOGLE_2))).toMatchObject({
      alreadyLinked: true,
    });
    expect(await s.identities.unlink(one.who, second)).toEqual({ ok: true });
    expect([await alive(one.who), await alive(two.who)]).toEqual([true, false]);
  });

  it('one identity for two accounts at once: one gets it, and nothing says whose it is', async () => {
    const [one, two] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    const answers = await Promise.all([
      s.identities.link(one, await confirmed(FACEBOOK)),
      s.identities.link(two, await confirmed(FACEBOOK)),
    ]);
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers).toContainEqual({ ok: false, code: 'identity_linked_to_another_account' });
    // Nothing moves later either.
    const loser = answers[0]?.ok ? two : one;
    expect(await s.identities.link(loser, await confirmed(FACEBOOK))).toEqual({
      ok: false,
      code: 'identity_linked_to_another_account',
    });
    expect(await methodsOf(loser.userId)).toHaveLength(1);
  });

  it('WhatsApp is not added, whatever the provider says of the number (C43-F07)', async () => {
    const me = await session(CUSTOMER_1);
    const phone = new FakeIdentityProvider('test', h.clock).phoneIdentity('+12025550150');
    expect(await s.identities.link(me, phone)).toEqual({ ok: false, code: 'sign_in_method_not_addable' });
    expect(
      await db.selectFrom('verified_phones').select('id').where('user_id', '=', CUSTOMER_1).execute(),
    ).toEqual([]);
  });

  it('a failure on the way takes everything back: the proof stands, and the same request then works', async () => {
    const me = await late(CUSTOMER_1);
    await s.proofs.prove(me, { change: add('apple'), credential: credential(GOOGLE) });
    const [same, before, records] = [
      await confirmed(APPLE),
      await t.standing(me),
      await count('idempotency_records'),
    ];
    await t.pool.query(`CREATE FUNCTION fail_0077() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action = 'identity.linked' THEN RAISE EXCEPTION 'staged'; END IF; RETURN NEW; END $$`);
    await t.pool.query(
      'CREATE TRIGGER fail_0077 BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_0077()',
    );
    await expect(s.identities.link(me, same)).rejects.toThrow('staged');
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
    expect(await t.standing(me)).toEqual(before);
    expect(await count('idempotency_records')).toBe(records);
    await t.pool.query('DROP TRIGGER fail_0077 ON audit_events');
    expect(await s.identities.link(me, same)).toMatchObject({ ok: true });
  });
});

describe('removing', () => {
  it('ends every session of that method and no other; the record says how many', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const google = await idOf(CUSTOMER_1, GOOGLE);
    const me = await session(CUSTOMER_1, 0, google);
    const others = [await late(CUSTOMER_1, apple), await session(CUSTOMER_1, 0, apple)];
    const kept = [me, await late(CUSTOMER_1, google), await session(CUSTOMER_2)];
    expect(await s.identities.unlink(me, apple)).toEqual({ ok: true });
    expect(await Promise.all(others.map(alive))).toEqual([false, false]);
    expect(await Promise.all(kept.map(alive))).toEqual([true, true, true]);
    for (const who of others) expect(await h.sessions.refresh(who.refreshToken)).toBeNull();
    expect((await audits('identity.unlinked')).map(({ details }) => details)).toEqual([
      { sessionId: me.sessionId, identityId: apple, method: 'apple', sessionsRevoked: 2, ownSession: false },
    ]);
    // Again: it is gone, which is the answer to a request whose first answer was lost.
    expect(await s.identities.unlink(me, apple)).toEqual({ ok: false, code: 'identity_not_found' });
  });

  it('the method in use ends this session too', async () => {
    await linked(CUSTOMER_1, APPLE);
    const google = await idOf(CUSTOMER_1, GOOGLE);
    const me = await late(CUSTOMER_1, google);
    await s.proofs.prove(me, { change: remove(google), credential: credential(APPLE) });
    expect(await s.identities.unlink(me, google)).toEqual({ ok: true });
    expect(await alive(me)).toBe(false);
    expect(await code(s.identities.me(me))).toBe('unauthenticated');
  });

  it('never WhatsApp, the last usable method, or a method of somebody else', async () => {
    const phone = (await methodsOf(PHONE.userId))[0]?.id ?? '';
    await linked(PHONE.userId, APPLE);
    const me = await session(PHONE.userId);
    expect(await s.identities.unlink(me, phone)).toEqual({ ok: false, code: 'sign_in_method_not_removable' });
    // It still signs in to the same account.
    const again = await signIn(new FakeIdentityProvider('test', h.clock).phoneIdentity(PHONE.e164));
    expect(again).toMatchObject({ userId: PHONE.userId, accountCreated: false });

    // Its verified number is for contact only, and is no way to sign in.
    const other = await session(CUSTOMER_2);
    const [apple] = await methodsOf(CUSTOMER_2);
    expect((await s.identities.me(other)).phone).not.toBeNull();
    expect(await s.identities.unlink(other, apple?.id ?? '')).toEqual({ ok: false, code: 'last_identity' });
    expect(await s.identities.unlink(other, phone)).toEqual({ ok: false, code: 'identity_not_found' });
    expect((await audits('identity.unlink_refused')).map(({ details }) => details)).toMatchObject([
      { reason: 'sign_in_method_not_removable' },
      { reason: 'last_identity' },
      { reason: 'identity_not_found' },
    ]);
  });

  it('a method that nobody can sign in with here does not count as the one that stays (D9)', async () => {
    await reset(({ method }) => method !== 'facebook');
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await session(CUSTOMER_1);
    expect(await s.identities.unlink(me, await idOf(CUSTOMER_1, GOOGLE))).toEqual({
      ok: false,
      code: 'last_identity',
    });
    expect(await s.identities.unlink(me, facebook)).toEqual({ ok: true });
  });

  it('what counts as usable, by configuration', () => {
    const entry = (issuer: string, method: 'google' | 'phone', upstream_provider: string | null = null) => ({
      issuer,
      method,
      upstream_provider,
    });
    const fake = new FakeIdentityProvider('test', h.clock);
    const pool = new CognitoIdentityProvider(
      { region: 'eu-central-1', userPoolId: 'eu-central-1_Synthetic', clientIds: ['c'] },
      h.clock,
    );
    const local = entry(FAKE_IDENTITY_ISSUER, 'google');
    const localPhone = entry(FAKE_IDENTITY_ISSUER, 'phone');
    expect([canSignInWith(fake, 'fake')(local), canSignInWith(fake, 'fake')(localPhone)]).toEqual([
      true,
      true,
    ]);
    expect(canSignInWith(fake, 'disabled')(localPhone)).toBe(false);
    expect(canSignInWith(new DisabledIdentityProvider(), 'disabled')(local)).toBe(false);
    const here = canSignInWith(pool, 'disabled');
    expect([
      here(entry(pool.issuer, 'phone')),
      here(entry('https://earlier-pool', 'google', 'Google')),
      here(entry('https://earlier-pool', 'phone')),
      here(local),
    ]).toEqual([true, true, false, false]);
  });

  it('the last two from two devices at once: one stays', async () => {
    const [google, apple] = [await idOf(CUSTOMER_1, GOOGLE), await linked(CUSTOMER_1, APPLE)];
    // Neither device signed in with what the other removes, so nothing but the rule itself can stop the second.
    const [phone, tablet] = [await session(CUSTOMER_1), await session(CUSTOMER_1)];
    const release = await holdMethod(google);
    const both = Promise.all([s.identities.unlink(phone, google), s.identities.unlink(tablet, apple)]);
    await blocked(2);
    await release();
    expect((await both).map((outcome) => (outcome.ok ? 'ok' : outcome.code)).sort()).toEqual([
      'last_identity',
      'ok',
    ]);
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
  });
});

describe('at the same moment as something else', () => {
  it('a sign-in behind a removal leaves no session of the removed method (C43-F03)', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const me = await session(CUSTOMER_1);
    const release = await holdSession(me.sessionId);
    const removal = s.identities.unlink(me, apple);
    await blocked(1);
    const entry = s.identities.signIn(await confirmed(APPLE), 'mobile');
    await blocked(2);
    await release();
    expect(await removal).toEqual({ ok: true });
    expect(await orphans()).toBe(0);
    // As every sign-in with a method of nobody: an account of its own (D13, unchanged).
    const outcome = await entry;
    expect(outcome).toMatchObject({ ok: true, accountCreated: true });
    expect(outcome.ok && outcome.userId).not.toBe(CUSTOMER_1);
  });

  it('a sign-in before a removal is ended by it (C43-F03)', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const me = await session(CUSTOMER_1);
    // The sign-in holds its method and waits for its account.
    const release = await hold('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [CUSTOMER_1]);
    const entry = s.identities.signIn(await confirmed(APPLE), 'mobile');
    await blocked(1);
    const removal = s.identities.unlink(me, apple);
    await blocked(2);
    await release();
    const outcome = await entry;
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.userId).toBe(CUSTOMER_1);
    expect(await removal).toEqual({ ok: true });
    expect(await h.sessions.stillActive(outcome.session.sessionId)).toBe(false);
    expect(await orphans()).toBe(0);
  });

  it('an account disabled first lets no waiting sign-in through', async () => {
    const release = await hold("UPDATE users SET status = 'disabled', disabled_at = now() WHERE id = $1", [
      CUSTOMER_1,
    ]);
    const entry = s.identities.signIn(await confirmed(GOOGLE), 'mobile');
    await blocked(1);
    await release();
    expect(await entry).toEqual({ ok: false, code: 'account_disabled' });
  });

  it.each(['sign-in', 'proof', 'new identity'] as const)(
    'a %s that passes ten minutes while the change waits counts no longer (C43-F05)',
    async (what) => {
      const facebook = await linked(CUSTOMER_1, FACEBOOK);
      const me = what === 'proof' ? await late(CUSTOMER_1) : await session(CUSTOMER_1);
      if (what === 'proof')
        await s.proofs.prove(me, { change: remove(facebook), credential: credential(GOOGLE) });
      const at = now();
      h.clock.advance(599_000);
      const who = what === 'new identity' ? await session(CUSTOMER_1) : me;
      const release = await holdSession(who.sessionId);
      const work =
        what === 'proof'
          ? s.identities.unlink(who, facebook)
          : s.identities.link(who, await confirmed(APPLE, what === 'new identity' ? at : now()));
      await blocked(1);
      h.clock.advance(2_000);
      await release();
      expect(await work).toEqual({
        ok: false,
        code: what === 'new identity' ? 'stale_credential' : 'reauthentication_required',
      });
      expect(await methodsOf(CUSTOMER_1)).toHaveLength(2);
    },
  );

  it('time that passes while another account gives the identity up counts too (C43-F05)', async () => {
    const me = await session(CUSTOMER_1);
    h.clock.advance(599_000);
    const apple = await confirmed(APPLE);
    const other = await t.pool.connect();
    await other.query('BEGIN');
    await other.query(
      `INSERT INTO linked_identities (user_id, method, issuer, subject, linked_at) VALUES ($1, 'apple', $2, $3, now())`,
      [CUSTOMER_2, FAKE_IDENTITY_ISSUER, APPLE],
    );
    const work = s.identities.link(me, apple);
    await blocked(1);
    h.clock.advance(2_000);
    await other.query('ROLLBACK');
    other.release();
    expect(await work).toEqual({ ok: false, code: 'reauthentication_required' });
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
  });

  it('a sign-out that comes first stops the change, and nothing is left behind', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const me = await session(CUSTOMER_1);
    const release = await holdSession(me.sessionId);
    const signOut = h.sessions.revoke(me.sessionId, me.userId, 'sign_out');
    await blocked(1);
    const changes = [
      code(s.identities.unlink(me, apple)),
      code(s.identities.link(me, await confirmed(FACEBOOK))),
    ];
    await blocked(3);
    await release();
    await signOut;
    expect(await Promise.all(changes)).toEqual(['unauthenticated', 'unauthenticated']);
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(2);
  });

  it('sign out everywhere and a removal wait for each other, in either order, without a deadlock', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const all = [];
    for (let n = 0; n < 4; n += 1) all.push(await session(CUSTOMER_1, 0, apple));
    const sorted = [...all].sort((a, b) => (a.sessionId < b.sessionId ? -1 : 1));
    // The first is held, so both stop there; the acting session is the last, which each needs as well.
    const [first, acting] = [sorted[0], sorted[3]];
    if (!first || !acting) throw new Error('sessions');
    const release = await holdSession(first.sessionId);
    const everywhere = h.sessions.revokeAllForUser(CUSTOMER_1, CUSTOMER_1, 'sign_out_all');
    await blocked(1);
    const removal = code(s.identities.unlink(acting, apple));
    await blocked(2);
    await release();
    expect(await everywhere).toBe(4);
    expect(await removal).toBe('unauthenticated');

    const again = await session(CUSTOMER_1, 0, apple);
    const second = await session(CUSTOMER_1);
    const hold2 = await holdSession(again.sessionId);
    const removal2 = s.identities.unlink(second, apple);
    await blocked(1);
    const everywhere2 = h.sessions.revokeAllForUser(CUSTOMER_1, CUSTOMER_1, 'sign_out_all');
    await blocked(2);
    await hold2();
    expect(await removal2).toEqual({ ok: true });
    expect(await everywhere2).toBe(1);
  });

  it('a renewal of the tokens and a removal: the renewed session of that method ends', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const [me, tablet] = [await session(CUSTOMER_1), await session(CUSTOMER_1, 0, apple)];
    const release = await holdSession(tablet.sessionId);
    const renewal = h.sessions.refresh(tablet.refreshToken);
    await blocked(1);
    const removal = s.identities.unlink(me, apple);
    await blocked(2);
    await release();
    const renewed = await renewal;
    expect(renewed).not.toBeNull();
    expect(await removal).toEqual({ ok: true });
    expect(await h.sessions.authenticate(renewed?.issued.accessToken ?? '')).toEqual({
      ok: false,
      code: 'unauthenticated',
    });
  });
});

describe('the method in use (C43-F10)', () => {
  it('is marked by the session, once, and with nothing more about it', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const [google, viaApple] = [await signIn(await confirmed(GOOGLE)), await signIn(await confirmed(APPLE))];
    const marks = async (who: typeof google.who) =>
      Object.fromEntries((await s.identities.me(who)).identities.map((entry) => [entry.id, entry.current]));
    expect(await marks(google.who)).toEqual({ [google.identityId]: true, [apple]: false });
    expect(await marks(viaApple.who)).toEqual({ [google.identityId]: false, [apple]: true });
    expect(Object.keys((await s.identities.me(google.who)).identities[0] ?? {}).sort()).toEqual([
      'current',
      'id',
      'linkedAt',
      'method',
    ]);
  });

  it('is none for a session that names no method', async () => {
    expect(
      (await s.identities.me(await session(CUSTOMER_1))).identities.map((entry) => entry.current),
    ).toEqual([false]);
  });
});

describe('a rebuilt user pool', () => {
  const inPool = (n: number): VerifiedIdentity => ({
    issuer: `https://pool-${n}`,
    subject: `subject-${n}`,
    method: 'google',
    upstream: { provider: 'Google', subject: 'upstream-1' },
    displayName: null,
    verifiedPhone: null,
    authenticatedAt: h.clock.now(),
    authentication: randomUUID(),
  });

  it('earlier sessions follow the method: it is marked in them, and removing it ends them', async () => {
    const before = await signIn(inPool(1));
    h.clock.advance(1_000);
    const after = await signIn(inPool(2));
    expect(after).toMatchObject({ userId: before.userId, accountCreated: false });
    expect((await s.identities.me(before.who)).identities).toMatchObject([
      { id: after.identityId, current: true },
    ]);
    await s.identities.link(after.who, await confirmed(APPLE));
    const other = await signIn(await confirmed(APPLE));
    expect(await s.identities.unlink(other.who, after.identityId)).toEqual({ ok: true });
    expect([await alive(before.who), await alive(after.who), await alive(other.who)]).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('adding a method the account has under the earlier pool finds it there, and calls it nobody else’s', async () => {
    const me = await signIn(inPool(1));
    expect(await s.identities.link(me.who, inPool(2))).toMatchObject({ ok: true, alreadyLinked: true });
    const [other, users] = [await session(CUSTOMER_2), await count('users')];
    expect(await s.identities.link(other, inPool(2))).toEqual({
      ok: false,
      code: 'identity_linked_to_another_account',
    });
    expect(await count('users')).toBe(users);
  });
});
