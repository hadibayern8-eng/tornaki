import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  CognitoIdentityProvider,
  type IdentityProvider,
  type VerifiedIdentity,
} from '../src/auth/identity-provider.js';
import { DeletionProofService } from '../src/identity/deletion-proof.service.js';
import { IdentityProofService } from '../src/identity/identity-proof.service.js';
import { CUSTOMER_1, add, createIdentityHarness, remove } from './support/identity-harness.js';

/**
 * Owner decision 77A, C43.1-03: what an earlier confirmation at a provider is worth after its identity legitimately
 * went from one account to another. Local stand-ins and synthetically signed tokens only: they show what the server
 * does with the time and the name of an authentication, not that a real provider states them truthfully.
 */
const t = createIdentityHarness();
const { h, db, c, r, s, now, reset, session, late, blocked, methodsOf, audits } = t;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const CUSTOMER_3 = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
const FACEBOOK = 'synthetic-spare-facebook';
const STALE = { ok: false, code: 'stale_credential' };
const USED = { ok: false, code: 'confirmation_already_used' };
type Who = Awaited<ReturnType<typeof session>>;

beforeEach(() => reset());
afterAll(() => db.destroy());

/** One authentication at Facebook's stand-in: when, and which. */
const at = (time: number, authentication: string = randomUUID()): VerifiedIdentity => ({
  issuer: FAKE_IDENTITY_ISSUER,
  subject: FACEBOOK,
  method: 'facebook',
  upstream: null,
  displayName: null,
  verifiedPhone: null,
  authenticatedAt: new Date(time),
  authentication,
});
const linkOf = async (who: Who, identity: VerifiedIdentity) => {
  const outcome = await s.identities.link(who, identity);
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome.identity.id;
};
/** Both proofs, with a provider that answers exactly this. */
const proofsBy = (identity: VerifiedIdentity) => {
  const provider: IdentityProvider = { mode: 'cognito', verify: async () => ({ ok: true, identity }) };
  return {
    change: new IdentityProofService(db, h.clock, h.sessions, provider, c.phones, c.limiter, () => true),
    deletion: new DeletionProofService(db, h.clock, h.sessions, provider, c.phones, c.limiter),
  };
};
/** For adding a provider that the account does not have. */
const forChange = (who: Who, identity: VerifiedIdentity) =>
  proofsBy(identity).change.prove(who, {
    change: add(who.userId === CUSTOMER_1 ? 'apple' : 'google'),
    credential: 'x',
  });
const forDeletion = (who: Who, identity: VerifiedIdentity) => proofsBy(identity).deletion.prove(who, 'x');

/**
 * Facebook goes from the first customer to the second: added, removed, and added there with a new confirmation. The
 * provider's clock may be a little ahead, so times are given from the removal.
 */
async function moved() {
  const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
  const adding = at(now());
  const id = await linkOf(first, adding);
  h.clock.advance(1_000);
  const proving = at(now());
  expect(
    await proofsBy(proving).change.prove(first, { change: add('apple'), credential: 'x' }),
  ).toMatchObject({ ok: true });
  h.clock.advance(1_000);
  const deleting = at(now());
  expect(await forDeletion(first, deleting)).toMatchObject({ ok: true });
  const unused = at(now());
  h.clock.advance(1_000);
  expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
  h.clock.advance(1_000);
  return { first, second, used: [adding, proving, deleting], unused };
}

describe('taking the identity to another account (C43.1-03)', () => {
  it('nothing from before the removal adds it there, whatever it was used for, or for nothing', async () => {
    const { second, used, unused } = await moved();
    for (const old of [...used, unused]) expect((await s.identities.link(second, old)).ok).toBe(false);
    expect(await methodsOf(CUSTOMER_2)).toHaveLength(1);
    expect(await audits('identity.linked')).toHaveLength(1);
    expect(await s.identities.link(second, at(now()))).toMatchObject({ ok: true, alreadyLinked: false });
  });

  it('one that was used stays used when the clock of the provider ran ahead of the removal', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    const ahead = at(now() + 20_000);
    const id = await linkOf(first, ahead);
    h.clock.advance(5_000);
    expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
    expect(await s.identities.link(first, ahead)).toEqual(USED);
    expect(await s.identities.link(second, ahead)).toEqual(USED);
    expect(await methodsOf(CUSTOMER_2)).toHaveLength(1);
  });

  it('one that was used stays used at a stand-in that dates it when it is presented', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    const attempt = randomUUID();
    const id = await linkOf(first, at(now(), attempt));
    h.clock.advance(1_000);
    expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
    h.clock.advance(1_000);
    expect(await s.identities.link(second, at(now(), attempt))).toEqual(USED);
  });

  it('one dated exactly at the removal cannot be told from an earlier one: refused; a millisecond later it counts', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    const id = await linkOf(first, at(now()));
    h.clock.advance(1_000);
    const same = at(now());
    expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
    expect(await s.identities.link(second, same)).toEqual(STALE);
    expect(await s.identities.link(first, same)).toEqual(STALE);
    h.clock.advance(1);
    expect(await s.identities.link(second, at(now()))).toMatchObject({ ok: true });
  });

  it('a removal that ends while the other account waits for the identity counts too', async () => {
    const second = await session(CUSTOMER_2);
    const early = at(now());
    h.clock.advance(1_000);
    const other = await t.pool.connect();
    await other.query('BEGIN');
    const { rows } = await other.query<{ id: string }>(
      `INSERT INTO linked_identities (user_id, method, issuer, subject, linked_at)
       VALUES ($1, 'facebook', $2, $3, $4) RETURNING id`,
      [CUSTOMER_1, FAKE_IDENTITY_ISSUER, FACEBOOK, new Date(now())],
    );
    const answer = s.identities.link(second, early);
    await blocked(1);
    await other.query('UPDATE linked_identities SET unlinked_at = $2 WHERE id = $1', [
      rows[0]?.id,
      new Date(now()),
    ]);
    await other.query('COMMIT');
    other.release();
    expect(await answer).toEqual(STALE);
    expect(await methodsOf(CUSTOMER_2)).toHaveLength(1);
    expect(await audits('identity.linked')).toEqual([]);
  });

  it('two accounts with a new confirmation each, at the same moment after the removal: one gets it', async () => {
    const { second, first } = await moved();
    const third = await session(CUSTOMER_3);
    const answers = await Promise.all([first, second, third].map((who) => s.identities.link(who, at(now()))));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(
      answers.filter((answer) => !answer.ok && answer.code === 'identity_linked_to_another_account'),
    ).toHaveLength(2);
  });
});

describe('proving with it in its new account', () => {
  it('nothing from its time in the earlier account proves anything, for a change or for a deletion', async () => {
    const { second, used, unused } = await moved();
    await linkOf(second, at(now()));
    const old = await late(CUSTOMER_2);
    for (const earlier of [...used, unused]) {
      expect(await forChange(old, earlier)).toEqual(STALE);
      expect(await forDeletion(old, earlier)).toEqual(STALE);
    }
    expect(await t.standing(old)).toBeNull();
    expect((await r.deletion.status(old)).verification.provedUntil).toBeNull();
    expect((await audits('identity.change_proof_given')).map((row) => row.actor_user_id)).toEqual([
      CUSTOMER_1,
    ]);
  });

  it('nor when the clock of the provider ran ahead, once it was used', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    await linkOf(first, at(now()));
    const ahead = at(now() + 20_000);
    expect(await forDeletion(first, ahead)).toMatchObject({ ok: true });
    const id = (await methodsOf(CUSTOMER_1)).find(({ method }) => method === 'facebook')?.id ?? '';
    h.clock.advance(5_000);
    expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
    h.clock.advance(1_000);
    await linkOf(second, at(now()));
    expect(await forChange(second, ahead)).toEqual(STALE);
    expect(await forDeletion(second, ahead)).toEqual(STALE);
  });

  it('a new one proves one thing, in one session, there and nowhere else', async () => {
    const { first, second } = await moved();
    await linkOf(second, at(now()));
    const [me, tablet] = [await late(CUSTOMER_2), await late(CUSTOMER_2)];
    h.clock.advance(1_000);
    const fresh = at(now());
    expect(await forChange(first, fresh)).toEqual({ ok: false, code: 'identity_not_linked' });
    expect(await forChange(me, fresh)).toMatchObject({ ok: true, proof: { change: add('google') } });
    expect(await forDeletion(me, fresh)).toEqual(STALE);
    expect(await forChange(tablet, fresh)).toEqual(STALE);
    // For another provider, and for removing, it says nothing.
    expect(await s.identities.link(me, { ...at(now()), subject: 'x', method: 'apple' })).toEqual({
      ok: false,
      code: 'reauthentication_required',
    });
    const [apple] = await methodsOf(CUSTOMER_2);
    expect(await s.identities.unlink(me, apple?.id ?? '')).toEqual({
      ok: false,
      code: 'reauthentication_required',
    });
    h.clock.advance(1_000);
    expect(await forDeletion(me, at(now()))).toMatchObject({ ok: true });
    expect(await t.standing(me)).toMatchObject({ change: add('google') });
  });

  it('back in its first account, too, only a confirmation from after the removal counts', async () => {
    const { first, used, unused } = await moved();
    const id = await linkOf(first, at(now()));
    const old = await late(CUSTOMER_1);
    for (const earlier of [...used, unused])
      expect(await proofsBy(earlier).change.prove(old, { change: remove(id), credential: 'x' })).toEqual(
        STALE,
      );
    h.clock.advance(1_000);
    expect(
      await proofsBy(at(now())).change.prove(old, { change: remove(id), credential: 'x' }),
    ).toMatchObject({ ok: true });
    expect(await s.identities.unlink(old, id)).toEqual({ ok: true });
  });

  it('a rebuilt user pool is no removal: a confirmation from just before the move still proves', async () => {
    const inPool = (n: number, time: number): VerifiedIdentity => ({
      ...at(time),
      issuer: `https://pool-${n}`,
      subject: `subject-${n}`,
      upstream: { provider: 'Facebook', subject: 'upstream-1' },
    });
    const opened = await s.identities.signIn(inPool(1, now()), 'mobile');
    if (!opened.ok) throw new Error(opened.code);
    h.clock.advance(1_000);
    const waiting = inPool(2, now());
    h.clock.advance(1_000);
    expect(await s.identities.signIn(inPool(2, now()), 'mobile')).toMatchObject({ userId: opened.userId });
    const me = await late(opened.userId);
    expect(await forChange(me, waiting)).toMatchObject({ ok: true });
  });
});

/**
 * Owner decision 77B, C43.1-04: what tells a move to another user pool from a removal, when times are equal. Nothing in
 * the database keeps a method from being linked and removed at one instant.
 */
describe('a removal, or a move to another user pool (C43.1-04)', () => {
  /** The same Facebook account as a user pool names it. */
  const inPool = (pool: number, time = now()): VerifiedIdentity => ({
    ...at(time),
    issuer: `https://pool-${pool}`,
    subject: `subject-${pool}`,
    upstream: { provider: 'Facebook', subject: 'upstream-1' },
  });
  const move = async (pool: number) =>
    expect(await s.identities.signIn(inPool(pool), 'mobile')).toMatchObject({ ok: true, userId: CUSTOMER_1 });
  const facebookOf = async (userId: string) =>
    (await methodsOf(userId)).find(({ method }) => method === 'facebook')?.id ?? '';
  const removeFrom = async (who: Who) =>
    expect(await s.identities.unlink(who, await facebookOf(who.userId))).toEqual({ ok: true });
  /** An unused confirmation proves nothing in this account, for a change or for a deletion. */
  async function provesNothing(userId: string, old: VerifiedIdentity) {
    const who = await late(userId);
    expect(await forChange(who, old)).toEqual(STALE);
    expect(await forDeletion(who, old)).toEqual(STALE);
  }

  it.each([
    ['with', (time?: number) => inPool(1, time)],
    ['without', (time?: number) => at(time ?? now())],
  ])('linked and removed at one instant, %s a social account behind it: a removal', async (_, identity) => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    await linkOf(first, identity());
    const unused = identity();
    await removeFrom(first);
    const row = await db
      .selectFrom('linked_identities')
      .select(['linked_at', 'unlinked_at'])
      .where('unlinked_at', 'is not', null)
      .executeTakeFirstOrThrow();
    expect(row.unlinked_at).toEqual(row.linked_at);
    for (const who of [first, second]) expect(await s.identities.link(who, unused)).toEqual(STALE);
    h.clock.advance(1);
    await linkOf(second, identity());
    await provesNothing(CUSTOMER_2, unused);
    h.clock.advance(1);
    expect(await forChange(await late(CUSTOMER_2), identity())).toMatchObject({ ok: true });
  });

  it('removed and linked again at one instant, with a provider a little ahead: a removal', async () => {
    const first = await session(CUSTOMER_1);
    await linkOf(first, inPool(1));
    h.clock.advance(1_000);
    const unused = inPool(1);
    await removeFrom(first);
    await linkOf(first, inPool(1, now() + 1));
    await provesNothing(CUSTOMER_1, unused);
    h.clock.advance(1_000);
    expect(await forChange(await late(CUSTOMER_1), inPool(1))).toMatchObject({ ok: true });
  });

  it('removed here and linked by another customer at one instant, in another pool: a removal', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    await linkOf(first, inPool(1));
    h.clock.advance(1_000);
    await removeFrom(first);
    await linkOf(second, inPool(2, now() + 1));
    await provesNothing(CUSTOMER_2, inPool(2));
  });

  it('several moves, also at one instant and back to an earlier pool: none is a removal', async () => {
    const first = await session(CUSTOMER_1);
    await linkOf(first, inPool(1));
    h.clock.advance(1_000);
    const before = [inPool(3), inPool(1)];
    await move(2);
    await move(3);
    expect(await forChange(await late(CUSTOMER_1), before[0] as VerifiedIdentity)).toMatchObject({
      ok: true,
    });
    h.clock.advance(1_000);
    await move(1);
    expect(await forDeletion(await late(CUSTOMER_1), before[1] as VerifiedIdentity)).toMatchObject({
      ok: true,
    });
  });

  it('moved and removed at one instant, among several earlier rows: a removal; a new confirmation counts', async () => {
    const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
    await linkOf(first, inPool(1));
    h.clock.advance(1_000);
    await move(2);
    h.clock.advance(1_000);
    const unused = inPool(3);
    await move(3);
    await removeFrom(first);
    for (const who of [first, second]) expect(await s.identities.link(who, unused)).toEqual(STALE);
    h.clock.advance(1);
    await linkOf(second, inPool(3));
    await provesNothing(CUSTOMER_2, unused);
  });
});

it('signing in with a removed method is as before: an account of its own, and no merging (D13)', async () => {
  const { first, second } = await moved();
  const outcome = await s.identities.signIn(at(now()), 'mobile');
  expect(outcome).toMatchObject({ ok: true, accountCreated: true });
  expect(await s.identities.link(second, at(now()))).toEqual({
    ok: false,
    code: 'identity_linked_to_another_account',
  });
  expect(await methodsOf(first.userId)).toHaveLength(1);
});

it('with the signed time of a user pool, in whole seconds: refreshed tokens are the same confirmation', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const settings = { region: 'eu-central-1', userPoolId: 'eu-central-1_Synthetic', clientIds: ['client'] };
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' };
  const provider = new CognitoIdentityProvider(settings, h.clock, (async () => ({ keys: [jwk] })) as never);
  const token = async (authTime: number) => {
    const seconds = Math.floor(now() / 1000);
    const body = [
      { alg: 'RS256', kid: 'k', typ: 'JWT' },
      {
        iss: provider.issuer,
        aud: 'client',
        sub: 'synthetic-sub',
        token_use: 'id',
        iat: seconds,
        exp: seconds + 3600,
        auth_time: authTime,
        identities: [{ providerName: 'Facebook', userId: 'synthetic-upstream' }],
      },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
      .join('.');
    const signed = `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
    const verified = await provider.verify(signed);
    if (!verified.ok) throw new Error(verified.reason);
    return verified.identity;
  };
  const [first, second] = [await session(CUSTOMER_1), await session(CUSTOMER_2)];
  const start = Math.floor(now() / 1000);
  const id = await linkOf(first, await token(start));
  h.clock.advance(5_400);
  const sameSecond = await token(start + 5);
  expect(await s.identities.unlink(first, id)).toEqual({ ok: true });
  h.clock.advance(400);
  // Issued anew after the removal, for the authentication from before it.
  for (const old of [await token(start), sameSecond, await token(start + 5)])
    expect((await s.identities.link(second, old)).ok).toBe(false);
  h.clock.advance(200);
  expect(await s.identities.link(second, await token(start + 6))).toMatchObject({ ok: true });
});
