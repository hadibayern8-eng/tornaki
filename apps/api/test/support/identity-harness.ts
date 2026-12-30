import { randomUUID } from 'node:crypto';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS, SYNTHETIC_PHONES } from '@tornaki/db';
import type { IdentityChange } from '@tornaki/domain';
import {
  FakeIdentityProvider,
  type IdentityProvider,
  type VerifiedIdentity,
} from '../../src/auth/identity-provider.js';
import { SESSION_POLICY, type Principal } from '../../src/auth/session.service.js';
import type { Usable } from '../../src/identity/identity-changes.js';
import { IdentityProofService } from '../../src/identity/identity-proof.service.js';
import { IdentityService } from '../../src/identity/identity.service.js';
import { createRewardsHarness } from './rewards-harness.js';

export { CUSTOMER_1, code, key } from './rewards-harness.js';
export type Persona = keyof typeof SYNTHETIC_PERSONAS;
export const PHONE = SYNTHETIC_PHONES.phoneCustomer;
export const IP = '192.0.2.8';
export const APPLE = 'synthetic-spare-apple';
export const FACEBOOK = 'synthetic-spare-facebook';
export const GOOGLE = 'synthetic-customer-1';
/** A Google persona without an account of its own. */
export const GOOGLE_2 = 'synthetic-newcomer-1';

export const add = (method: 'google' | 'apple' | 'facebook'): IdentityChange => ({
  operation: 'add',
  method,
});
export const remove = (identityId: string): IdentityChange => ({ operation: 'remove', identityId });

/**
 * Changing sign-in methods on real PostgreSQL with a fake clock (owner decision 77). Races are staged with real row
 * locks (`hold`, `blocked`), never with waiting times. Synthetic people only.
 */
export function createIdentityHarness() {
  const t = createRewardsHarness();
  const { h, db, c } = t;
  const s = {} as { identities: IdentityService; proofs: IdentityProofService; dated: IdentityProofService };
  const now = () => h.clock.now().getTime();

  /** `persona@<epoch ms>`: a provider that says when it last authenticated the customer, as a real one must. */
  const datedProvider: IdentityProvider = {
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

  async function reset(usable?: Usable) {
    await t.reset();
    s.identities = new IdentityService(db, h.clock, h.sessions, usable);
    const proofs = (provider: IdentityProvider) =>
      new IdentityProofService(
        db,
        h.clock,
        h.sessions,
        provider,
        c.phones,
        c.limiter,
        usable ?? (() => true),
      );
    s.proofs = proofs(new FakeIdentityProvider('test', h.clock));
    s.dated = proofs(datedProvider);
  }

  /** A new confirmation at the provider, unless its attempt is named. */
  const credential = (persona: Persona, attempt: string = randomUUID()) => `fake-${persona}.${attempt}`;
  async function confirmed(persona: Persona, at?: number): Promise<VerifiedIdentity> {
    const verified =
      at === undefined
        ? await new FakeIdentityProvider('test', h.clock).verify(credential(persona))
        : await datedProvider.verify(`${persona}@${at}`);
    if (!verified.ok) throw new Error(persona);
    return verified.identity;
  }

  async function session(userId: string, age = 0, identityId: string | null = null) {
    const issued = await h.sessions.issue({
      userId,
      identityId,
      clientKind: 'mobile',
      authenticatedAt: new Date(now() - age),
    });
    const who = await h.sessions.authenticate(issued.accessToken);
    if (!who.ok) throw new Error(who.code);
    return { ...who.principal, refreshToken: issued.refreshToken, accessToken: issued.accessToken };
  }
  /** Signed in long ago: only a proof can allow a change. */
  const late = (userId: string, identityId: string | null = null) =>
    session(userId, SESSION_POLICY.recentAuthMs + 1_000, identityId);

  /** A method linked before, written as an earlier release did: also a second one of a provider. */
  async function linked(userId: string, persona: Persona): Promise<string> {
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
  const methodsOf = async (userId: string) =>
    (
      await db
        .selectFrom('linked_identities')
        .select(['id', 'method', 'subject'])
        .where('user_id', '=', userId)
        .where('unlinked_at', 'is', null)
        .orderBy('linked_at')
        .orderBy('id')
        .execute()
    ).map((row) => ({ ...row }));
  const idOf = async (userId: string, persona: Persona) => {
    const found = (await methodsOf(userId)).find(({ subject }) => subject === persona);
    if (!found) throw new Error(`${persona} is not linked`);
    return found.id;
  };
  const alive = async (who: Principal) => h.sessions.stillActive(who.sessionId);
  /** Open sessions that belong to a removed method: there must never be one. */
  const orphans = async () =>
    (
      await db
        .selectFrom('sessions as s')
        .innerJoin('linked_identities as i', 'i.id', 's.identity_id')
        .select('s.id')
        .where('s.revoked_at', 'is', null)
        .where('i.unlinked_at', 'is not', null)
        .execute()
    ).length;
  const audits = (action: string) =>
    db
      .selectFrom('audit_events')
      .select(['details', 'actor_user_id', 'subject_user_id'])
      .where('action', '=', action)
      .orderBy('id')
      .execute();
  async function sendCode(who: Principal, change: IdentityChange) {
    const sent = await s.proofs.startPhone(who, { change, locale: 'en', ip: IP });
    if (!sent.ok) throw new Error(sent.code);
    return { challengeId: sent.challengeId, code: c.sender.delivered.at(-1)?.code ?? '', ip: IP };
  }
  const standing = async (who: Principal) => (await s.proofs.describe(who)).proof;

  return {
    ...t,
    s,
    now,
    reset,
    credential,
    confirmed,
    session,
    late,
    linked,
    methodsOf,
    idOf,
    alive,
    orphans,
    audits,
    sendCode,
    standing,
  };
}
