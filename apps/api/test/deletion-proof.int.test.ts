import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS, SYNTHETIC_PHONES } from '@tornaki/db';
import { isDeletionStatus, maskPhone } from '@tornaki/domain';
import { FakeIdentityProvider, type IdentityProvider } from '../src/auth/identity-provider.js';
import { SESSION_POLICY, type Principal } from '../src/auth/session.service.js';
import { DeletionProofService } from '../src/identity/deletion-proof.service.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { DeletionService } from '../src/privacy/deletion.service.js';
import { CUSTOMER_1, code, createRewardsHarness, key } from './support/rewards-harness.js';

/**
 * Owner decision 75, Stage C4.2: the proof of identity for a deletion request, on a real database with a fake clock.
 * What counts is the state afterwards: requests, audit records, outbox messages, sessions, methods. Races are
 * staged with real row locks. Synthetic people only.
 */
const t = createRewardsHarness();
const { h, db, c, r, reset, sessionFor, hold, blocked } = t;
const LATE = SESSION_POLICY.recentAuthMs + 1_000;
const PHONE = SYNTHETIC_PHONES.phoneCustomer;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const APP = { channel: 'app' } as const;
const IP = '192.0.2.7';

/** `persona@<epoch ms>`: a provider that says when it last authenticated the customer, as a real one must. */
const dated: IdentityProvider = {
  mode: 'cognito',
  async verify(credential) {
    const [persona = '', at = ''] = credential.split('@');
    const known = await new FakeIdentityProvider('test', h.clock).verify(`fake-${persona}`);
    return known.ok
      ? {
          ok: true,
          identity: { ...known.identity, authenticatedAt: new Date(Number(at)), authentication: at },
        }
      : known;
  },
};
let proofs: DeletionProofService;
let deletion: DeletionService;
let identities: IdentityService;

beforeEach(async () => {
  await reset();
  proofs = new DeletionProofService(db, h.clock, h.sessions, dated, c.phones, c.limiter);
  deletion = new DeletionService(db, h.clock, c.limiter, proofs);
  identities = new IdentityService(db, h.clock, h.sessions);
});
afterAll(() => db.destroy());

const now = () => h.clock.now().getTime();
const google = (at = now()) => `synthetic-customer-1@${at}`;
/** Signed in long ago: only a proof can allow a request. */
async function late(userId: string, identityId: string | null = null) {
  const issued = await h.sessions.issue({
    userId,
    identityId,
    clientKind: 'mobile',
    authenticatedAt: new Date(now() - LATE),
  });
  const who = await h.sessions.authenticate(issued.accessToken);
  if (!who.ok) throw new Error(who.code);
  return { ...who.principal, refreshToken: issued.refreshToken };
}
const provedUntil = async (who: Principal) => (await deletion.status(who)).verification.provedUntil;
const methodsOf = (userId: string) =>
  db
    .selectFrom('linked_identities')
    .select(['id', 'method'])
    .where('user_id', '=', userId)
    .where('unlinked_at', 'is', null)
    .orderBy('linked_at')
    .orderBy('id')
    .execute();
async function link(userId: string, persona: keyof typeof SYNTHETIC_PERSONAS) {
  const row = await db
    .insertInto('linked_identities')
    .values({
      user_id: userId,
      method: SYNTHETIC_PERSONAS[persona].method,
      issuer: FAKE_IDENTITY_ISSUER,
      subject: persona,
      linked_at: h.clock.now(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}
async function sendCode(who: Principal) {
  const sent = await proofs.startPhone(who, { locale: 'en', ip: IP });
  if (!sent.ok) throw new Error(sent.code);
  return { challengeId: sent.challengeId, code: c.sender.delivered.at(-1)?.code ?? '', ip: IP };
}
/** What a request leaves behind, once however often it was sent. */
async function effects() {
  const of = async (table: 'deletion_requests' | 'users' | 'linked_identities') =>
    (await db.selectFrom(table).select('id').execute()).length;
  const audit = await db
    .selectFrom('audit_events')
    .select('details')
    .where('action', '=', 'privacy.deletion_requested')
    .execute();
  const outbox = await db
    .selectFrom('outbox')
    .select('id')
    .where('topic', '=', 'privacy.deletion_received')
    .execute();
  return { requests: await of('deletion_requests'), audit: audit.length, outbox: outbox.length };
}
const ONE = { requests: 1, audit: 1, outbox: 1 };
const NONE = { requests: 0, audit: 0, outbox: 0 };
const outcomes = (settled: PromiseSettledResult<{ request: { reference: string } | null }>[]) =>
  settled.map((entry) => (entry.status === 'fulfilled' ? entry.value.request?.reference : 'refused'));

describe('which methods can confirm', () => {
  it('that of this sign-in first, then the order of the app; a contact number is not among them', async () => {
    await link(CUSTOMER_1, 'synthetic-spare-apple');
    const facebook = await link(CUSTOMER_1, 'synthetic-spare-facebook');
    const status = await deletion.status(await late(CUSTOMER_1, facebook));
    expect(isDeletionStatus(status)).toBe(true);
    expect(status.verification).toEqual({
      methods: [{ method: 'facebook' }, { method: 'google' }, { method: 'apple' }],
      provedUntil: null,
    });
    const second = await late(CUSTOMER_2);
    expect((await deletion.status(second)).verification.methods).toEqual([{ method: 'apple' }]);
    expect(await proofs.startPhone(second, { locale: 'en', ip: IP })).toEqual({
      ok: false,
      code: 'identity_not_linked',
    });
    expect(c.sender.delivered).toEqual([]);
  });

  it('WhatsApp: the number is the linked one, masked in every answer', async () => {
    const me = await late(PHONE.userId);
    const status = await deletion.status(me);
    expect(status.verification.methods).toEqual([{ method: 'phone', maskedPhone: maskPhone(PHONE.e164) }]);
    const sent = await proofs.startPhone(me, { locale: 'ar', ip: IP });
    expect(JSON.stringify([status, sent])).not.toContain(PHONE.e164.slice(4, 10));
    expect(c.sender.delivered).toMatchObject([
      { e164: PHONE.e164, purpose: 'deletion_request', locale: 'ar' },
    ]);
  });
});

describe('a proof allows one request', () => {
  it('WhatsApp: old sign-in refused, code confirmed, nothing sent by it, then one request; the proof is used up', async () => {
    const me = await late(PHONE.userId);
    expect(await code(deletion.request(me, key(), APP))).toBe('reauthentication_required');
    const users = await db.selectFrom('users').select('id').execute();
    const answer = await proofs.confirmPhone(me, await sendCode(me));
    const until = new Date(now() + 600_000).toISOString();
    expect(answer).toEqual({ ok: true, proof: { method: 'phone', provedUntil: until } });
    expect(await provedUntil(me)).toBe(until);
    expect(await effects()).toEqual(NONE);
    const done = await deletion.request(me, key(), APP);
    expect(done.request).toMatchObject({ status: 'received', channel: 'app' });
    expect(done.verification.provedUntil).toBeNull();
    expect(await effects()).toEqual(ONE);
    const event = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'privacy.deletion_requested')
      .executeTakeFirstOrThrow();
    expect(event.details).toMatchObject({ proof: 'phone' });
    // No account, session or method came of it, and the sign-in is as old as before.
    expect(await db.selectFrom('users').select('id').execute()).toEqual(users);
    const session = await db.selectFrom('sessions').selectAll().where('user_id', '=', me.userId).execute();
    expect(session).toHaveLength(1);
    expect(session[0]?.authenticated_at.getTime()).toBe(me.authenticatedAt.getTime());
  });

  it.each([
    ['google', 'synthetic-customer-1'],
    ['apple', 'synthetic-spare-apple'],
    ['facebook', 'synthetic-spare-facebook'],
  ] as const)('%s', async (method, persona) => {
    if (method !== 'google') await link(CUSTOMER_1, persona);
    const me = await late(CUSTOMER_1);
    expect(await proofs.prove(me, `${persona}@${now()}`)).toMatchObject({ ok: true, proof: { method } });
    expect((await deletion.request(me, key(), APP)).request).not.toBeNull();
    expect(await effects()).toEqual(ONE);
  });

  it('an ordinary recent sign-in needs none, and a proof that stood is used up with it', async () => {
    const me = await sessionFor(CUSTOMER_1);
    await proofs.prove(me, google());
    expect((await deletion.request(me, key(), APP)).verification.provedUntil).toBeNull();
    expect(await effects()).toEqual(ONE);
  });
});

describe('how long it counts', () => {
  it('until its tenth minute, by the server, judged when the request arrives', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    h.clock.advance(600_000);
    expect(await provedUntil(me)).not.toBeNull();
    h.clock.advance(1);
    expect(await provedUntil(me)).toBeNull();
    expect(await code(deletion.request(me, key(), APP))).toBe('reauthentication_required');
    expect(await effects()).toEqual(NONE);
  });

  it('from the authentication, not from when it was shown; the same one again extends nothing', async () => {
    const me = await late(CUSTOMER_1);
    const at = now();
    h.clock.advance(240_000);
    const until = new Date(at + 600_000).toISOString();
    expect(await proofs.prove(me, google(at))).toMatchObject({ ok: true, proof: { provedUntil: until } });
    h.clock.advance(240_000);
    expect(await proofs.prove(me, google(at))).toMatchObject({ ok: true, proof: { provedUntil: until } });
    h.clock.advance(120_001);
    expect(await proofs.prove(me, google(at))).toMatchObject({ code: 'stale_credential' });
    expect(await provedUntil(me)).toBeNull();
  });

  it('an old, missing or future time of authentication is refused; a clock a little ahead is not', async () => {
    const me = await late(CUSTOMER_1);
    for (const at of [now() - 600_001, Number.NaN, now() + 30_001])
      expect(await proofs.prove(me, google(at))).toMatchObject({ ok: false, code: 'stale_credential' });
    expect(await provedUntil(me)).toBeNull();
    expect(await proofs.prove(me, google(now() + 5_000))).toMatchObject({
      proof: { provedUntil: new Date(now() + 600_000).toISOString() },
    });
  });

  it('renewing the tokens keeps the proof and does not extend it', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const until = await provedUntil(me);
    h.clock.advance(300_000);
    const renewed = await h.sessions.refresh(me.refreshToken);
    const who = await h.sessions.authenticate(renewed?.issued.accessToken ?? '');
    if (!who.ok) throw new Error(who.code);
    expect(who.principal.sessionId).toBe(me.sessionId);
    expect(await provedUntil(who.principal)).toBe(until);
    h.clock.advance(300_001);
    expect(await provedUntil(who.principal)).toBeNull();
  });
});

describe('repeated and late confirmations (C4.2-R01)', () => {
  it('a used proof does not come back by the same confirmation, nor by an older one', async () => {
    await link(CUSTOMER_1, 'synthetic-spare-apple');
    const me = await late(CUSTOMER_1);
    const at = now();
    h.clock.advance(1_000);
    await proofs.prove(me, google(at));
    await deletion.request(me, key(), APP);
    expect(await proofs.prove(me, google(at))).toMatchObject({ code: 'stale_credential' });
    expect(await proofs.prove(me, `synthetic-spare-apple@${at - 1}`)).toMatchObject({
      code: 'stale_credential',
    });
    expect(await provedUntil(me)).toBeNull();
    expect(await effects()).toEqual(ONE);
  });

  it('an older confirmation that arrives late does not replace a newer one', async () => {
    await link(CUSTOMER_1, 'synthetic-spare-apple');
    const me = await late(CUSTOMER_1);
    const older = now();
    h.clock.advance(60_000);
    const newest = await proofs.prove(me, google());
    expect(await proofs.prove(me, `synthetic-spare-apple@${older}`)).toEqual(newest);
    const session = await db
      .selectFrom('sessions')
      .selectAll()
      .where('id', '=', me.sessionId)
      .executeTakeFirstOrThrow();
    expect(session.deletion_proved_at?.getTime()).toBe(older + 60_000);
  });

  it('a code is used once: again it is ended, also after its proof was used', async () => {
    const me = await late(PHONE.userId);
    const sent = await sendCode(me);
    expect((await proofs.confirmPhone(me, sent)).ok).toBe(true);
    expect(await proofs.confirmPhone(me, sent)).toMatchObject({ code: 'challenge_expired' });
    await deletion.request(me, key(), APP);
    expect(await proofs.confirmPhone(me, sent)).toMatchObject({ code: 'challenge_expired' });
    expect(await provedUntil(me)).toBeNull();
  });

  it('the same code twice at once gives one proof', async () => {
    const me = await late(PHONE.userId);
    const sent = await sendCode(me);
    const release = await hold('SELECT 1 FROM phone_challenges WHERE id = $1 FOR UPDATE', [sent.challengeId]);
    const both = Promise.all([proofs.confirmPhone(me, sent), proofs.confirmPhone(me, sent)]);
    await blocked(2);
    await release();
    expect((await both).map((entry) => entry.ok).sort()).toEqual([false, true]);
    const given = await db
      .selectFrom('audit_events')
      .select('id')
      .where('action', '=', 'privacy.deletion_proof_given')
      .execute();
    expect(given).toHaveLength(1);
  });

  it('the same provider confirmation twice at once: one proof, the same answer', async () => {
    const me = await late(CUSTOMER_1);
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const both = Promise.all([proofs.prove(me, google()), proofs.prove(me, google())]);
    await blocked(2);
    await release();
    const [first, second] = await both;
    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
  });

  it('a newer code ends the one before it, only in its own session', async () => {
    const [me, other] = [await late(PHONE.userId), await late(PHONE.userId)];
    const first = await sendCode(me);
    h.clock.advance(60_000);
    const elsewhere = await sendCode(other);
    h.clock.advance(60_000);
    const second = await sendCode(me);
    expect(await proofs.confirmPhone(me, first)).toMatchObject({ code: 'challenge_expired' });
    expect((await proofs.confirmPhone(me, second)).ok).toBe(true);
    expect((await proofs.confirmPhone(other, elsewhere)).ok).toBe(true);
  });
});

/**
 * C4.2-01 (owner decision 75C): one confirmation at a provider is one authentication, however often it is presented.
 * Here with the local fake, whose credential carries no time: the server decides when it was given. `dated` stands
 * for a provider whose signed answer names its time.
 */
describe('one confirmation is one authentication (C4.2-01)', () => {
  const ONCE = 'fake-synthetic-customer-1';
  /** The next time the customer confirms there. */
  const anew = () => `${ONCE}.${randomUUID()}`;
  const given = async () =>
    (
      await db
        .selectFrom('audit_events')
        .select('id')
        .where('action', '=', 'privacy.deletion_proof_given')
        .execute()
    ).length;
  const STALE = { ok: false, code: 'stale_credential' };

  it('presented again before its end it extends nothing', async () => {
    const me = await late(CUSTOMER_1);
    const first = await r.proofs.prove(me, ONCE);
    expect(first).toMatchObject({ ok: true });
    h.clock.advance(300_000);
    expect(await r.proofs.prove(me, ONCE)).toEqual(first);
    expect(await given()).toBe(1);
    h.clock.advance(300_001);
    expect(await provedUntil(me)).toBeNull();
    // What is kept of it: a digest, which names neither the person nor the credential.
    const kept = await db
      .selectFrom('idempotency_records')
      .select(['idempotency_key', 'response_body'])
      .where('command', '=', 'privacy.deletion_proof')
      .execute();
    expect(kept).toEqual([
      {
        idempotency_key: expect.stringMatching(/^[0-9a-f]{64}$/),
        response_body: { sessionId: me.sessionId },
      },
    ]);
  });

  it('in a session that has ended it proves nothing, and is not used up', async () => {
    const [ended, me] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    await h.sessions.revoke(ended.sessionId, ended.userId, 'sign_out');
    expect(await code(r.proofs.prove(ended, ONCE))).toBe('unauthenticated');
    expect(await given()).toBe(0);
    expect(await r.proofs.prove(me, ONCE)).toMatchObject({ ok: true });
  });

  it('presented again after its end it brings nothing back; confirming anew does', async () => {
    const me = await late(CUSTOMER_1);
    await r.proofs.prove(me, ONCE);
    h.clock.advance(600_001);
    expect(await r.proofs.prove(me, ONCE)).toEqual(STALE);
    expect(await code(deletion.request(me, key(), APP))).toBe('reauthentication_required');
    const again = anew();
    expect(await r.proofs.prove(me, again)).toMatchObject({
      proof: { provedUntil: new Date(now() + 600_000).toISOString() },
    });
    expect(await given()).toBe(2);
    expect((await deletion.request(me, key(), APP)).request).not.toBeNull();
    expect(await r.proofs.prove(me, again)).toEqual(STALE);
  });

  it('presented again after its proof was used it allows nothing', async () => {
    const me = await late(CUSTOMER_1);
    await r.proofs.prove(me, ONCE);
    await deletion.request(me, key(), APP);
    h.clock.advance(1_000);
    expect(await r.proofs.prove(me, ONCE)).toEqual(STALE);
    expect(await provedUntil(me)).toBeNull();
    expect(await given()).toBe(1);
    expect(await effects()).toEqual(ONE);
  });

  it('twice at once, with time passing in between: one proof, one record, one answer', async () => {
    const me = await late(CUSTOMER_1);
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const first = r.proofs.prove(me, ONCE);
    await blocked(1);
    h.clock.advance(2_000);
    const second = r.proofs.prove(me, ONCE);
    await blocked(2);
    await release();
    expect(await second).toEqual(await first);
    expect(await given()).toBe(1);
  });

  it('late, after a newer one, it leaves the newer one as it is', async () => {
    const me = await late(CUSTOMER_1);
    await r.proofs.prove(me, ONCE);
    h.clock.advance(60_000);
    const newer = await r.proofs.prove(me, anew());
    h.clock.advance(60_000);
    expect(await r.proofs.prove(me, ONCE)).toEqual(newer);
    expect(await given()).toBe(2);
  });

  it.each([
    ['the local fake', () => ONCE, () => r.proofs],
    ['a provider that names its time', () => google(), () => proofs],
  ])(
    'in another session of the account it proves nothing (%s), also at the same moment',
    async (_, of, by) => {
      const [phone, tablet, third] = [await late(CUSTOMER_1), await late(CUSTOMER_1), await late(CUSTOMER_1)];
      const credential = of();
      const release = await hold('SELECT 1 FROM sessions WHERE user_id = $1 FOR UPDATE', [CUSTOMER_1]);
      const both = Promise.all([phone, tablet].map((who) => by().prove(who, credential)));
      await blocked(2);
      await release();
      const answers = await both;
      expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
      expect(answers).toContainEqual(STALE);
      expect(await by().prove(third, credential)).toEqual(STALE);
      expect(await provedUntil(third)).toBeNull();
      expect(await given()).toBe(1);
    },
  );

  it('after its method was removed and linked again it proves nothing', async () => {
    const apple = await link(CUSTOMER_1, 'synthetic-spare-apple');
    const me = await late(CUSTOMER_1);
    const recent = await sessionFor(CUSTOMER_1);
    expect(await r.proofs.prove(me, 'fake-synthetic-spare-apple')).toMatchObject({ ok: true });
    expect((await identities.unlink(recent, apple)).ok).toBe(true);
    expect(await r.proofs.prove(me, 'fake-synthetic-spare-apple')).toMatchObject({
      code: 'identity_not_linked',
    });
    await link(CUSTOMER_1, 'synthetic-spare-apple');
    h.clock.advance(1_000);
    expect(await r.proofs.prove(me, 'fake-synthetic-spare-apple')).toEqual(STALE);
    expect(await provedUntil(me)).toBeNull();
  });
});

describe('what it belongs to', () => {
  it('one session: another device of the same account needs its own', async () => {
    const [phone, tablet] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    await proofs.prove(phone, google());
    expect(await provedUntil(tablet)).toBeNull();
    expect(await code(deletion.request(tablet, key(), APP))).toBe('reauthentication_required');
  });

  it('a code of another session, account or purpose proves nothing, and its own code nothing elsewhere', async () => {
    const [me, tablet] = [await late(PHONE.userId), await late(PHONE.userId)];
    const mine = await sendCode(me);
    for (const who of [tablet, await late(CUSTOMER_1)])
      expect(await proofs.confirmPhone(who, mine)).toEqual({ ok: false, code: 'challenge_not_found' });
    for (const purpose of ['sign_in', 'verify'] as const)
      expect(
        await c.phones.confirm({ ...mine, purpose, userId: me.userId, sessionId: me.sessionId }),
      ).toEqual({ ok: false, code: 'challenge_not_found' });
    h.clock.advance(60_000);
    const signIn = await c.phones.start({
      purpose: 'sign_in',
      phone: PHONE.e164,
      locale: 'en',
      userId: null,
      ip: IP,
    });
    if (!signIn.ok) throw new Error(signIn.code);
    const codeOf = { challengeId: signIn.challengeId, code: c.sender.delivered.at(-1)?.code ?? '', ip: IP };
    expect(await proofs.confirmPhone(me, codeOf)).toEqual({ ok: false, code: 'challenge_not_found' });
    // The sign-in code left the open deletion code alone, and the reverse.
    expect((await proofs.confirmPhone(me, mine)).ok).toBe(true);
    expect(
      (await c.phones.confirm({ ...codeOf, purpose: 'sign_in', userId: null, sessionId: null })).ok,
    ).toBe(true);
  });

  it('a method of another account, or of nobody: one answer, nothing linked, created or signed in', async () => {
    const me = await late(CUSTOMER_1);
    const before = await db.selectFrom('sessions').select('id').execute();
    const answers = [
      await proofs.prove(me, `synthetic-customer-2@${now()}`),
      await proofs.prove(me, `synthetic-spare-apple@${now()}`),
    ];
    expect(answers).toEqual([
      { ok: false, code: 'identity_not_linked' },
      { ok: false, code: 'identity_not_linked' },
    ]);
    expect(await proofs.prove(me, 'nobody@1')).toEqual({ ok: false, code: 'invalid_credential' });
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
    expect(await db.selectFrom('sessions').select('id').execute()).toEqual(before);
    const refused = await db
      .selectFrom('audit_events')
      .select(['subject_user_id', 'details'])
      .where('action', '=', 'privacy.deletion_proof_refused')
      .execute();
    expect(refused).toHaveLength(2);
    // The record names the customer who tried, and nobody else.
    for (const event of refused) expect(event.subject_user_id).toBe(CUSTOMER_1);
    expect(JSON.stringify(refused)).not.toContain(CUSTOMER_2);
  });

  it('it opens no other sensitive change (P06)', async () => {
    const spare = await link(CUSTOMER_1, 'synthetic-spare-apple');
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const facebook = await dated.verify(`synthetic-spare-facebook@${now()}`);
    if (!facebook.ok) throw new Error('persona');
    for (const outcome of [
      await identities.link(me, facebook.identity),
      await identities.unlink(me, spare),
      await identities.releasePhone(me),
    ])
      expect(outcome).toEqual({ ok: false, code: 'reauthentication_required' });
    const session = await db
      .selectFrom('sessions')
      .selectAll()
      .where('id', '=', me.sessionId)
      .executeTakeFirstOrThrow();
    expect(session.authenticated_at.getTime()).toBe(me.authenticatedAt.getTime());
    expect(session.mfa_verified_at).toBeNull();
  });

  it('it ends when its method is removed, and stays when another one is', async () => {
    const apple = await link(CUSTOMER_1, 'synthetic-spare-apple');
    const facebook = await link(CUSTOMER_1, 'synthetic-spare-facebook');
    const me = await late(CUSTOMER_1);
    const recent = await sessionFor(CUSTOMER_1);
    await proofs.prove(me, `synthetic-spare-apple@${now()}`);
    expect((await identities.unlink(recent, facebook)).ok).toBe(true);
    expect(await provedUntil(me)).not.toBeNull();
    expect((await identities.unlink(recent, apple)).ok).toBe(true);
    expect(await provedUntil(me)).toBeNull();
    expect(await code(deletion.request(me, key(), APP))).toBe('reauthentication_required');
    // Linked again it is another method: the earlier proof stays gone.
    await link(CUSTOMER_1, 'synthetic-spare-apple');
    expect(await provedUntil(me)).toBeNull();
  });
});

describe('limits', () => {
  it('five attempts for a code, then it is locked; a code ends after ten minutes', async () => {
    const me = await late(PHONE.userId);
    const sent = await sendCode(me);
    const wrong = { ...sent, code: sent.code === '000000' ? '111111' : '000000' };
    for (const attemptsRemaining of [4, 3, 2, 1])
      expect(await proofs.confirmPhone(me, wrong)).toMatchObject({ code: 'invalid_code', attemptsRemaining });
    expect(await proofs.confirmPhone(me, wrong)).toMatchObject({ code: 'challenge_locked' });
    expect(await proofs.confirmPhone(me, sent)).toMatchObject({ code: 'challenge_locked' });
    h.clock.advance(60_000);
    const next = await sendCode(me);
    h.clock.advance(600_000);
    expect(await proofs.confirmPhone(me, next)).toMatchObject({ code: 'challenge_expired' });
    expect(await provedUntil(me)).toBeNull();
  });

  it('another code only after a minute; ten provider confirmations in ten minutes', async () => {
    const me = await late(PHONE.userId);
    await sendCode(me);
    expect(await proofs.startPhone(me, { locale: 'en', ip: IP })).toMatchObject({ code: 'rate_limited' });
    const customer = await late(CUSTOMER_1);
    for (let n = 0; n < 10; n += 1) await proofs.prove(customer, 'nobody@1');
    expect(await proofs.prove(customer, google())).toMatchObject({ code: 'rate_limited' });
  });

  it('the daily limit of requests counts repeats, and hides nothing from the status', async () => {
    const me = await sessionFor(CUSTOMER_1);
    const same = key();
    for (let n = 0; n < 10; n += 1) await deletion.request(me, same, APP);
    expect(await code(deletion.request(me, same, APP))).toBe('rate_limited');
    expect((await deletion.status(me)).request).not.toBeNull();
    expect(await effects()).toEqual(ONE);
  });
});

describe('recording it at the same moment as something else', () => {
  it('one key twice, and different keys, with one proof: one request, one receipt for all', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const same = key();
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const all = Promise.allSettled([same, same, key(), key()].map((k) => deletion.request(me, k, APP)));
    await blocked(4);
    await release();
    const answers = outcomes(await all);
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).not.toBe('refused');
    expect(await effects()).toEqual(ONE);
  });

  it('two devices, each with its own proof: one request', async () => {
    const devices = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    for (const [n, who] of devices.entries()) await proofs.prove(who, google(now() - n));
    const release = await hold('SELECT 1 FROM linked_identities WHERE user_id = $1 FOR UPDATE', [CUSTOMER_1]);
    const both = Promise.allSettled(devices.map((who) => deletion.request(who, key(), APP)));
    await blocked(2);
    await release();
    expect(new Set(outcomes(await both)).size).toBe(1);
    expect(await effects()).toEqual(ONE);
  });

  it('eight sessions at once (P02)', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, () => sessionFor(CUSTOMER_1)));
    const answers = await Promise.allSettled(all.map((who) => deletion.request(who, key(), APP)));
    expect(new Set(outcomes(answers)).size).toBe(1);
    expect(await effects()).toEqual(ONE);
  });

  it('a sign-out that comes first stops it, and nothing is left behind (P03)', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const signOut = h.sessions.revoke(me.sessionId, me.userId, 'sign_out');
    await blocked(1);
    const request = code(deletion.request(me, key(), APP));
    await blocked(2);
    await release();
    await signOut;
    expect(await request).toBe('unauthenticated');
    expect(await effects()).toEqual(NONE);
    const claims = await db
      .selectFrom('idempotency_records')
      .select('command')
      .where('command', '=', 'privacy.deletion_request')
      .execute();
    expect(claims).toEqual([]);
  });

  it('removing its method first stops it; the request first lets the removal follow', async () => {
    const apple = await link(CUSTOMER_1, 'synthetic-spare-apple');
    const recent = await sessionFor(CUSTOMER_1);
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, `synthetic-spare-apple@${now()}`);
    let release = await hold('SELECT 1 FROM linked_identities WHERE id = $1 FOR UPDATE', [apple]);
    const removal = identities.unlink(recent, apple);
    await blocked(1);
    const request = code(deletion.request(me, key(), APP));
    await blocked(2);
    await release();
    expect(await removal).toEqual({ ok: true });
    expect(await request).toBe('reauthentication_required');
    expect(await effects()).toEqual(NONE);

    const again = await link(CUSTOMER_1, 'synthetic-spare-apple');
    h.clock.advance(1);
    await proofs.prove(me, `synthetic-spare-apple@${now()}`);
    release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const first = deletion.request(me, key(), APP);
    await blocked(1);
    const after = identities.unlink(recent, again);
    await blocked(2);
    await release();
    expect((await first).request).not.toBeNull();
    expect(await after).toEqual({ ok: true });
    expect(await effects()).toEqual(ONE);
  });

  it('a renewal of the session: both succeed', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const renewal = h.sessions.refresh(me.refreshToken);
    await blocked(1);
    const request = deletion.request(me, key(), APP);
    await blocked(2);
    await release();
    expect(await renewal).not.toBeNull();
    expect((await request).request).not.toBeNull();
    expect(await effects()).toEqual(ONE);
  });

  it('a proof that ends while the request waits is refused when it is recorded', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    h.clock.advance(599_000);
    const release = await hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [me.sessionId]);
    const request = code(deletion.request(me, key(), APP));
    await blocked(1);
    h.clock.advance(2_000);
    await release();
    expect(await request).toBe('reauthentication_required');
    expect(await effects()).toEqual(NONE);
  });

  it('a failure after the proof was judged takes everything back: the proof stands, the same request then works', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const until = await provedUntil(me);
    const same = key();
    await t.pool.query(`CREATE FUNCTION fail_0075() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.topic = 'privacy.deletion_received' THEN RAISE EXCEPTION 'staged'; END IF; RETURN NEW; END $$`);
    await t.pool.query(
      'CREATE TRIGGER fail_0075 BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION fail_0075()',
    );
    await expect(deletion.request(me, same, APP)).rejects.toThrow('staged');
    expect(await effects()).toEqual(NONE);
    expect(await provedUntil(me)).toBe(until);
    await t.pool.query('DROP TRIGGER fail_0075 ON outbox');
    expect((await deletion.request(me, same, APP)).request).not.toBeNull();
    expect(await effects()).toEqual(ONE);
  });
});

describe('a recorded request stays recorded (C4.2-R02)', () => {
  it('long after the sign-in the status shows it, and the same or another key gets its receipt, never a second one', async () => {
    const me = await late(CUSTOMER_1);
    await proofs.prove(me, google());
    const same = key();
    const { request } = await deletion.request(me, same, APP);
    h.clock.advance(3_600_000);
    expect((await deletion.status(me)).request).toEqual(request);
    expect((await deletion.request(me, same, APP)).request).toEqual(request);
    expect((await deletion.request(await late(CUSTOMER_1), key(), { channel: 'web' })).request).toEqual(
      request,
    );
    expect(await effects()).toEqual(ONE);
    // Nothing was ended by it.
    expect((await r.wallet.wallet(me, { limit: 50 })).programs).toEqual([]);
  });
});
