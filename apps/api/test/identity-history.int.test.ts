import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate, seed } from '@tornaki/db';
import type { VerifiedIdentity } from '../src/auth/identity-provider.js';
import { dropSchema, MIGRATIONS_DIR, SEEDS_DIR } from '../../../tests/support/integration.js';
import { CUSTOMER_1, createIdentityHarness } from './support/identity-harness.js';

/**
 * Owner decision 77A, C43.1-01: sessions that the 0019 release left under the earlier row of a method when a rebuilt
 * user pool gave it a new subject. A populated 0019 database is upgraded, and the services of today work on it.
 */
const t = createIdentityHarness();
const { h, db, r, s, reset, blocked, alive, methodsOf, audits, session } = t;

afterAll(() => db.destroy());

/** `account` is who it is at the social provider; `pool` is the user pool that vouches for it. */
const social = (
  account: string,
  pool: number,
  [provider, method]: ['Google', 'google'] | ['Facebook', 'facebook'] = ['Google', 'google'],
): VerifiedIdentity => ({
  issuer: `https://pool-${pool}`,
  subject: `${account}-in-pool-${pool}`,
  method,
  upstream: { provider, subject: account },
  displayName: null,
  verifiedPhone: null,
  authenticatedAt: h.clock.now(),
  authentication: randomUUID(),
});
const FACEBOOK = ['Facebook', 'facebook'] as ['Facebook', 'facebook'];

async function signIn(identity: VerifiedIdentity) {
  const outcome = await s.identities.signIn(identity, 'mobile');
  if (!outcome.ok) throw new Error(outcome.code);
  const who = await h.sessions.authenticate(outcome.session.accessToken);
  if (!who.ok) throw new Error(who.code);
  return { ...who.principal, refreshToken: outcome.session.refreshToken, identityId: outcome.identityId };
}

async function at0019() {
  const dir = await mkdtemp(join(tmpdir(), 'tornaki-0019-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < '0020') await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await dropSchema(t.pool);
  await migrate(t.pool, dir);
  await seed(t.pool, SEEDS_DIR, 'test');
}
const upgrade = async () =>
  expect((await migrate(t.pool, MIGRATIONS_DIR)).applied).toEqual([
    '0020_identity_change_proof',
    '0021_notice_counters',
  ]);

/** What the 0019 release wrote when it met a new subject: another row for the method, and its sessions left behind. */
async function movedBy0019(from: VerifiedIdentity, to: VerifiedIdentity) {
  const now = h.clock.now();
  const old = await db
    .updateTable('linked_identities')
    .set({ unlinked_at: now })
    .where('issuer', '=', from.issuer)
    .where('subject', '=', from.subject)
    .where('unlinked_at', 'is', null)
    .returning('user_id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('linked_identities')
    .values({
      user_id: old.user_id,
      method: to.method,
      issuer: to.issuer,
      subject: to.subject,
      upstream_provider: to.upstream?.provider ?? null,
      upstream_subject: to.upstream?.subject ?? null,
      linked_at: now,
    })
    .execute();
}
/** A second method written as linked to an account. */
const linkedTo = (userId: string, { method, issuer, subject, upstream }: VerifiedIdentity) =>
  db
    .insertInto('linked_identities')
    .values({
      user_id: userId,
      method,
      issuer,
      subject,
      upstream_provider: upstream?.provider ?? null,
      upstream_subject: upstream?.subject ?? null,
      linked_at: h.clock.now(),
    })
    .execute();
const marked = async (who: { userId: string; sessionId: string }) =>
  (await s.identities.me(who)).identities.filter(({ current }) => current).map(({ id }) => id);

/**
 * One customer with two Google accounts and a Facebook one, and a stranger. The first Google account and the
 * stranger's were moved from pool 1 to pool 2 by the 0019 release, with sessions of pool 1 still open.
 */
async function populated() {
  const phone = await signIn(social('ana', 1));
  const tablet = await signIn(social('ana', 1));
  const stranger = await signIn(social('bilal', 1));
  await linkedTo(phone.userId, social('ana-work', 1));
  await linkedTo(phone.userId, social('ana-fb', 1, FACEBOOK));
  const work = await signIn(social('ana-work', 1));
  const facebook = await signIn(social('ana-fb', 1, FACEBOOK));
  const nameless = await session(phone.userId);
  h.clock.advance(1_000);
  await movedBy0019(social('ana', 1), social('ana', 2));
  await movedBy0019(social('bilal', 1), social('bilal', 2));
  const after = await signIn(social('ana', 2));
  const strangerAfter = await signIn(social('bilal', 2));
  return { phone, tablet, stranger, work, facebook, nameless, after, strangerAfter };
}

describe('sessions from before the upgrade (C43.1-01)', () => {
  let was: Awaited<ReturnType<typeof populated>>;
  beforeEach(async () => {
    await reset();
    await at0019();
    was = await populated();
    await upgrade();
  });

  it('the upgrade itself ends and moves none of them', async () => {
    expect(await Promise.all(Object.values(was).map(alive))).toEqual(Object.values(was).map(() => true));
  });

  it('the method in use is found by the social account behind it, never by the provider alone', async () => {
    const google = was.after.identityId;
    for (const who of [was.phone, was.tablet, was.after]) expect(await marked(who)).toEqual([google]);
    expect(await marked(was.work)).toEqual([was.work.identityId]);
    expect(await marked(was.facebook)).toEqual([was.facebook.identityId]);
    expect(await marked(was.stranger)).toEqual([was.strangerAfter.identityId]);
    // The same is offered first when it is asked to confirm, for a change and for a deletion.
    await linkedTo(was.phone.userId, { ...social('ana-apple', 1), method: 'apple', upstream: null });
    const moved = await signIn(social('ana-fb', 2, FACEBOOK));
    await db
      .updateTable('sessions')
      .set({ identity_id: was.facebook.identityId })
      .where('id', '=', was.facebook.sessionId)
      .execute();
    expect(await marked(was.facebook)).toEqual([moved.identityId]);
    expect((await s.proofs.describe(was.facebook)).methods[0]).toEqual({ method: 'facebook' });
    expect((await r.proofs.describe(was.facebook)).methods[0]).toEqual({ method: 'facebook' });
    // This one never named a method, and nothing is guessed about it.
    expect(await marked(was.nameless)).toEqual([]);
  });

  it('removing the method ends them too, for good, and no session of anything else', async () => {
    expect(await s.identities.unlink(was.facebook, was.after.identityId)).toEqual({ ok: true });
    const ended = [was.phone, was.tablet, was.after];
    const kept = [was.work, was.facebook, was.nameless, was.stranger, was.strangerAfter];
    expect(await Promise.all(ended.map(alive))).toEqual([false, false, false]);
    expect(await Promise.all(kept.map(alive))).toEqual(kept.map(() => true));
    for (const who of ended) expect(await h.sessions.refresh(who.refreshToken)).toBeNull();
    for (const who of kept) expect(await h.sessions.refresh(who.refreshToken)).not.toBeNull();
    expect((await audits('identity.unlinked')).map(({ details }) => details)).toMatchObject([
      { identityId: was.after.identityId, sessionsRevoked: 3, ownSession: false },
    ]);
    expect((await methodsOf(was.phone.userId)).map(({ subject }) => subject).sort()).toEqual([
      'ana-fb-in-pool-1',
      'ana-work-in-pool-1',
    ]);
  });

  it('removing the other account of the same provider leaves them', async () => {
    expect(await s.identities.unlink(was.phone, was.work.identityId)).toEqual({ ok: true });
    expect(await Promise.all([was.phone, was.tablet, was.after, was.work].map(alive))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it('one of them can remove the method it was opened with, and then ends itself', async () => {
    expect(await s.identities.unlink(was.phone, was.after.identityId)).toEqual({ ok: true });
    expect(await alive(was.phone)).toBe(false);
    expect((await audits('identity.unlinked')).map(({ details }) => details)).toMatchObject([
      { sessionsRevoked: 3, ownSession: true },
    ]);
  });

  it('a pool rebuilt once more after the upgrade: all generations end with the method', async () => {
    h.clock.advance(1_000);
    const third = await signIn(social('ana', 3));
    expect(await marked(was.phone)).toEqual([third.identityId]);
    expect(await marked(was.after)).toEqual([third.identityId]);
    expect(await s.identities.unlink(was.facebook, third.identityId)).toEqual({ ok: true });
    expect(await Promise.all([was.phone, was.after, third].map(alive))).toEqual([false, false, false]);
    expect(await alive(was.work)).toBe(true);
  });

  it('a renewal of one of them at the moment of the removal does not save it', async () => {
    const release = await t.hold('SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE', [was.phone.sessionId]);
    const renewal = h.sessions.refresh(was.phone.refreshToken);
    await blocked(1);
    const removal = s.identities.unlink(was.facebook, was.after.identityId);
    await blocked(2);
    await release();
    expect(await renewal).not.toBeNull();
    expect(await removal).toEqual({ ok: true });
    expect(await alive(was.phone)).toBe(false);
  });

  it('the same social account at somebody else later is another method: only its own sessions end', async () => {
    expect(await s.identities.unlink(was.facebook, was.after.identityId)).toEqual({ ok: true });
    // As if one of the earlier account had outlived its method, under an earlier release.
    await db
      .updateTable('sessions')
      .set({ revoked_at: null, revoke_reason: null })
      .where('id', '=', was.phone.sessionId)
      .execute();
    h.clock.advance(1_000);
    const own = await signIn(social('ana', 2));
    expect(own.userId).not.toBe(was.phone.userId);
    expect(await marked(was.phone)).toEqual([]);
    await linkedTo(own.userId, social('own-fb', 2, FACEBOOK));
    expect(await s.identities.unlink(own, own.identityId)).toEqual({ ok: true });
    expect([await alive(own), await alive(was.phone)]).toEqual([false, true]);
  });
});

it('methods without a social account behind them are never taken for one another', async () => {
  await reset();
  const me = await session(CUSTOMER_1, 0, null);
  const first = await t.linked(me.userId, 'synthetic-spare-apple');
  const earlier = await session(me.userId, 0, first);
  await db
    .updateTable('linked_identities')
    .set({ unlinked_at: h.clock.now() })
    .where('id', '=', first)
    .execute();
  const again = await t.linked(me.userId, 'synthetic-spare-facebook');
  expect(await marked(earlier)).toEqual([]);
  expect(await s.identities.unlink(me, again)).toEqual({ ok: true });
  expect(await alive(earlier)).toBe(true);
});
