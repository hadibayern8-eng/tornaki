import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { maskPhone } from '@tornaki/domain';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  APPLE,
  CUSTOMER_1,
  FACEBOOK,
  GOOGLE,
  IP,
  PHONE,
  add,
  code,
  createIdentityHarness,
  key,
  remove,
} from './support/identity-harness.js';

/**
 * Owner decision 77, Stage C4.3.1: the confirmation for one named change of the sign-in methods. What it belongs to,
 * how long it counts, that it is used once and that it opens nothing else.
 */
const t = createIdentityHarness();
const { h, db, c, r, s, now, reset, credential, confirmed, session, late, linked, idOf, sendCode, standing } =
  t;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const REAUTH = { ok: false, code: 'reauthentication_required' };
const STALE = { ok: false, code: 'stale_credential' };
const TEN_MINUTES = 600_000;

beforeEach(() => reset());
afterAll(() => db.destroy());

const prove = (who: Awaited<ReturnType<typeof late>>, change = add('apple'), by = credential(GOOGLE)) =>
  s.proofs.prove(who, { change, credential: by });

describe('one confirmation, one named change (D3)', () => {
  it('an old session adds what it confirmed; the sign-in stays as old, and the proof is used up', async () => {
    const me = await late(CUSTOMER_1);
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
    const until = new Date(now() + TEN_MINUTES).toISOString();
    const proof = { method: 'google', change: add('apple'), provedUntil: until };
    expect(await prove(me)).toEqual({ ok: true, proof });
    expect(await s.proofs.describe(me)).toEqual({
      methods: [{ method: 'google' }],
      recentlyAuthenticated: false,
      proof,
    });
    expect(await s.identities.link(me, await confirmed(APPLE))).toMatchObject({
      ok: true,
      alreadyLinked: false,
    });
    expect(await standing(me)).toBeNull();
    const row = await db
      .selectFrom('sessions')
      .selectAll()
      .where('id', '=', me.sessionId)
      .executeTakeFirstOrThrow();
    expect(row.authenticated_at.getTime()).toBe(me.authenticatedAt.getTime());
    expect([row.deletion_proved_at, row.mfa_verified_at]).toEqual([null, null]);
    // Used up: the next change needs another confirmation.
    expect(await s.identities.link(me, await confirmed(FACEBOOK))).toEqual(REAUTH);
  });

  it('for adding one provider it adds no other, and removes nothing', async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await late(CUSTOMER_1);
    await prove(me, add('apple'));
    expect(await s.identities.unlink(me, facebook)).toEqual(REAUTH);
    const customer = await late(CUSTOMER_2);
    await prove(customer, add('google'), credential('synthetic-customer-2'));
    expect(await s.identities.link(customer, await confirmed(FACEBOOK))).toEqual({ ...REAUTH });
    // Neither attempt used it up.
    expect(await standing(me)).toMatchObject({ change: add('apple') });
    expect(await standing(customer)).toMatchObject({ change: add('google') });
  });

  it('for removing one method it removes no other, and adds nothing', async () => {
    const [apple, facebook] = [await linked(CUSTOMER_1, APPLE), await linked(CUSTOMER_1, FACEBOOK)];
    const me = await late(CUSTOMER_1);
    await prove(me, remove(apple));
    expect(await s.identities.unlink(me, facebook)).toEqual(REAUTH);
    expect(await s.identities.unlink(me, apple)).toEqual({ ok: true });
    expect(await s.identities.unlink(me, facebook)).toEqual(REAUTH);
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
  });

  it('it counts in its own session and account only', async () => {
    const [me, tablet, other] = [await late(CUSTOMER_1), await late(CUSTOMER_1), await late(CUSTOMER_2)];
    await prove(me, add('facebook'));
    for (const who of [tablet, other])
      expect(await s.identities.link(who, await confirmed(FACEBOOK))).toEqual(REAUTH);
    expect(await standing(tablet)).toBeNull();
  });

  it('a newer one replaces it, whatever change it named', async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await late(CUSTOMER_1);
    await prove(me, add('apple'));
    h.clock.advance(1_000);
    await prove(me, remove(facebook));
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
    expect(await s.identities.unlink(me, facebook)).toEqual({ ok: true });
  });

  it('a recent sign-in needs none, up to its tenth minute', async () => {
    const at = await session(CUSTOMER_1, TEN_MINUTES);
    expect(await s.identities.link(at, await confirmed(APPLE))).toMatchObject({ ok: true });
    const after = await session(CUSTOMER_1, TEN_MINUTES + 1);
    expect(await s.identities.link(after, await confirmed(FACEBOOK))).toEqual(REAUTH);
  });
});

describe('how long it counts, and once', () => {
  it('until its tenth minute, by the server', async () => {
    const me = await late(CUSTOMER_1);
    await prove(me);
    h.clock.advance(TEN_MINUTES);
    expect(await standing(me)).not.toBeNull();
    h.clock.advance(1);
    expect(await standing(me)).toBeNull();
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
  });

  it('from the authentication; the same one again extends nothing and is never moved to another change', async () => {
    const me = await late(CUSTOMER_1);
    const at = now();
    const give = (change = add('apple')) => s.dated.prove(me, { change, credential: `${GOOGLE}@${at}` });
    h.clock.advance(240_000);
    const first = await give();
    expect(first).toMatchObject({ proof: { provedUntil: new Date(at + TEN_MINUTES).toISOString() } });
    h.clock.advance(240_000);
    expect(await give()).toEqual(first);
    expect(await give(add('facebook'))).toEqual(STALE);
    expect(await standing(me)).toMatchObject({ change: add('apple') });
    h.clock.advance(120_001);
    expect(await give()).toEqual(STALE);
  });

  it('too old, without a time or from the future: refused; the tenth minute itself is not', async () => {
    const me = await late(CUSTOMER_1);
    const give = (at: number) => s.dated.prove(me, { change: add('apple'), credential: `${GOOGLE}@${at}` });
    for (const at of [now() - TEN_MINUTES - 1, Number.NaN, now() + 30_001])
      expect(await give(at)).toEqual(STALE);
    expect(await give(now() - TEN_MINUTES)).toMatchObject({ ok: true });
  });

  it('a used one does not come back, in this session or another; confirming anew works', async () => {
    const [me, tablet] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    const same = credential(GOOGLE);
    await prove(me, add('apple'), same);
    await s.identities.link(me, await confirmed(APPLE));
    h.clock.advance(1_000);
    expect(await prove(me, add('facebook'), same)).toEqual(STALE);
    expect(await prove(tablet, add('facebook'), same)).toEqual(STALE);
    expect(await prove(me, add('facebook'))).toMatchObject({ ok: true });
  });

  it('renewing the tokens keeps it and does not extend it', async () => {
    const me = await late(CUSTOMER_1);
    await prove(me);
    const before = await standing(me);
    h.clock.advance(300_000);
    expect(await h.sessions.refresh(me.refreshToken)).not.toBeNull();
    expect(await standing(me)).toEqual(before);
    h.clock.advance(300_001);
    expect(await standing(me)).toBeNull();
  });

  it('the same confirmation twice at once: one proof, one record, the same answer', async () => {
    const me = await late(CUSTOMER_1);
    const same = credential(GOOGLE);
    const release = await t.hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const both = Promise.all([prove(me, add('apple'), same), prove(me, add('apple'), same)]);
    await t.blocked(2);
    await release();
    const [first, second] = await both;
    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
    expect(await t.audits('identity.change_proof_given')).toHaveLength(1);
  });

  it('a session that ends while it waits gets none, and the confirmation is not used up', async () => {
    const [me, tablet] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    const same = credential(GOOGLE);
    const release = await t.hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const ending = h.sessions.revoke(me.sessionId, me.userId, 'sign_out');
    await t.blocked(1);
    const given = code(prove(me, add('apple'), same));
    await t.blocked(2);
    await release();
    await ending;
    expect(await given).toBe('unauthenticated');
    expect(await prove(tablet, add('apple'), same)).toMatchObject({ ok: true });
  });

  it('it ends when the method that gave it is removed, and codes and proofs go with their session', async () => {
    const apple = await linked(CUSTOMER_1, APPLE);
    const [me, recent] = [await late(CUSTOMER_1), await session(CUSTOMER_1)];
    await prove(me, add('facebook'), credential(APPLE));
    expect(await s.identities.unlink(recent, apple)).toEqual({ ok: true });
    expect(await standing(me)).toBeNull();
    expect(await s.identities.link(me, await confirmed(FACEBOOK))).toEqual(REAUTH);
    await db.deleteFrom('sessions').where('id', '=', me.sessionId).execute();
    expect(await db.selectFrom('identity_change_proofs').selectAll().execute()).toEqual([]);
  });
});

describe('who can confirm', () => {
  it('only a method of this account: one answer for nobody and somebody else, and nothing follows', async () => {
    const me = await late(CUSTOMER_1);
    for (const persona of ['synthetic-customer-2', APPLE] as const)
      expect(await prove(me, add('apple'), credential(persona))).toEqual({
        ok: false,
        code: 'identity_not_linked',
      });
    expect(await prove(me, add('apple'), 'nobody')).toEqual({ ok: false, code: 'invalid_credential' });
    const refused = await t.audits('identity.change_proof_refused');
    expect(refused).toHaveLength(2);
    expect(JSON.stringify(refused)).not.toContain(CUSTOMER_2);
    expect(await t.methodsOf(CUSTOMER_1)).toHaveLength(1);
  });

  it('a change that cannot be made is refused before anything is confirmed or sent', async () => {
    const me = await late(PHONE.userId);
    const own = (await t.methodsOf(PHONE.userId))[0]?.id ?? '';
    const start = (change: Parameters<typeof prove>[1]) =>
      s.proofs.startPhone(me, { change: change ?? add('apple'), locale: 'en', ip: IP });
    expect(await start(remove(own))).toEqual({ ok: false, code: 'sign_in_method_not_removable' });
    expect(await start(remove(await idOf(CUSTOMER_1, GOOGLE)))).toEqual({
      ok: false,
      code: 'identity_not_found',
    });
    expect(c.sender.delivered).toEqual([]);
    const customer = await late(CUSTOMER_1);
    expect(await prove(customer, add('google'))).toEqual({ ok: false, code: 'provider_already_linked' });
    expect(await prove(customer, remove(await idOf(CUSTOMER_1, GOOGLE)))).toEqual({
      ok: false,
      code: 'last_identity',
    });
  });

  it('a number kept only as a contact confirms nothing', async () => {
    const me = await late(CUSTOMER_2);
    expect((await s.proofs.describe(me)).methods).toEqual([{ method: 'apple' }]);
    expect(await s.proofs.startPhone(me, { change: add('google'), locale: 'en', ip: IP })).toEqual({
      ok: false,
      code: 'identity_not_linked',
    });
    expect(c.sender.delivered).toEqual([]);
  });

  it('ten provider confirmations in ten minutes', async () => {
    const me = await late(CUSTOMER_1);
    for (let n = 0; n < 10; n += 1) await prove(me, add('apple'), 'nobody');
    expect(await prove(me)).toMatchObject({ code: 'rate_limited' });
  });
});

describe('by a WhatsApp code', () => {
  it('to the linked number, masked; it proves the change it was asked for, once', async () => {
    const me = await late(PHONE.userId);
    expect((await s.proofs.describe(me)).methods).toEqual([
      { method: 'phone', maskedPhone: maskPhone(PHONE.e164) },
    ]);
    const sent = await sendCode(me, add('google'));
    expect(c.sender.delivered).toMatchObject([{ e164: PHONE.e164, purpose: 'identity_change' }]);
    expect(await s.proofs.confirmPhone(me, sent)).toMatchObject({
      ok: true,
      proof: { method: 'phone', change: add('google') },
    });
    expect(await s.proofs.confirmPhone(me, sent)).toMatchObject({ code: 'challenge_expired' });
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
    expect(await s.identities.link(me, await confirmed('synthetic-newcomer-1'))).toMatchObject({ ok: true });
  });

  it('a newer code ends the one before it, with the change that one named', async () => {
    const me = await late(PHONE.userId);
    const first = await sendCode(me, add('google'));
    h.clock.advance(60_000);
    const second = await sendCode(me, add('apple'));
    expect(await s.proofs.confirmPhone(me, first)).toMatchObject({ code: 'challenge_expired' });
    expect(await s.proofs.confirmPhone(me, second)).toMatchObject({ proof: { change: add('apple') } });
  });

  it('of another session, account or purpose it proves nothing, and its own nothing elsewhere', async () => {
    const [me, tablet] = [await late(PHONE.userId), await late(PHONE.userId)];
    const mine = await sendCode(me, add('google'));
    const NOT_FOUND = { ok: false, code: 'challenge_not_found' };
    for (const who of [tablet, await late(CUSTOMER_1)])
      expect(await s.proofs.confirmPhone(who, mine)).toEqual(NOT_FOUND);
    for (const purpose of ['sign_in', 'verify'] as const)
      expect(
        await c.phones.confirm({ ...mine, purpose, userId: me.userId, sessionId: me.sessionId }),
      ).toEqual(NOT_FOUND);
    expect(await r.proofs.confirmPhone(me, mine)).toEqual(NOT_FOUND);
    h.clock.advance(60_000);
    const deletion = await r.proofs.startPhone(me, { locale: 'en', ip: IP });
    if (!deletion.ok) throw new Error(deletion.code);
    const theirs = {
      challengeId: deletion.challengeId,
      code: c.sender.delivered.at(-1)?.code ?? '',
      ip: IP,
    };
    expect(await s.proofs.confirmPhone(me, theirs)).toEqual(NOT_FOUND);
    // Asking for one left the other open.
    expect(await s.proofs.confirmPhone(me, mine)).toMatchObject({ ok: true });
    expect(await r.proofs.confirmPhone(me, theirs)).toMatchObject({ ok: true });
  });

  it('five attempts, then it is locked', async () => {
    const me = await late(PHONE.userId);
    const sent = await sendCode(me, add('google'));
    const wrong = { ...sent, code: sent.code === '000000' ? '111111' : '000000' };
    for (const attemptsRemaining of [4, 3, 2, 1])
      expect(await s.proofs.confirmPhone(me, wrong)).toMatchObject({
        code: 'invalid_code',
        attemptsRemaining,
      });
    expect(await s.proofs.confirmPhone(me, wrong)).toMatchObject({ code: 'challenge_locked' });
    expect(await s.proofs.confirmPhone(me, sent)).toMatchObject({ code: 'challenge_locked' });
  });
});

describe('it is no proof for anything else, and nothing else is one for it (D10)', () => {
  const request = (who: Parameters<typeof r.deletion.request>[0]) =>
    code(r.deletion.request(who, key(), { channel: 'app' }));

  it('it allows no deletion request and gives up no number', async () => {
    const me = await late(CUSTOMER_1);
    await prove(me);
    expect(await request(me)).toBe('reauthentication_required');
    expect((await r.deletion.status(me)).verification.provedUntil).toBeNull();
    expect(await s.identities.releasePhone(me)).toEqual(REAUTH);
  });

  it('a deletion proof allows no change, and stays for its own request', async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await late(CUSTOMER_1);
    expect(await r.proofs.prove(me, credential(GOOGLE))).toMatchObject({ ok: true });
    expect(await s.identities.link(me, await confirmed(APPLE))).toEqual(REAUTH);
    expect(await s.identities.unlink(me, facebook)).toEqual(REAUTH);
    expect((await r.deletion.request(me, key(), { channel: 'app' })).request).not.toBeNull();
  });

  it('one confirmation at a provider serves one of them, whichever comes first, also in another session', async () => {
    const [me, tablet] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    const [first, second] = [credential(GOOGLE), credential(GOOGLE)];
    expect(await prove(me, add('apple'), first)).toMatchObject({ ok: true });
    for (const who of [me, tablet]) expect(await r.proofs.prove(who, first)).toEqual(STALE);
    expect(await r.proofs.prove(me, second)).toMatchObject({ ok: true });
    h.clock.advance(1_000);
    expect(await prove(tablet, add('apple'), second)).toEqual(STALE);
    // The proof that the first one gave stands as it was.
    expect(await standing(me)).toMatchObject({ change: add('apple') });
  });

  it('the confirmation that added a method proves nothing afterwards', async () => {
    const me = await late(CUSTOMER_1);
    await prove(me);
    const attempt = 'attempt-of-the-new-one';
    const { FakeIdentityProvider } = await import('../src/auth/identity-provider.js');
    const added = await new FakeIdentityProvider('test', h.clock).verify(credential(APPLE, attempt));
    if (!added.ok) throw new Error(added.reason);
    expect(await s.identities.link(me, added.identity)).toMatchObject({ ok: true });
    h.clock.advance(1_000);
    expect(await prove(me, add('facebook'), credential(APPLE, attempt))).toEqual(STALE);
    expect(await r.proofs.prove(me, credential(APPLE, attempt))).toEqual(STALE);
  });
});
