import { sql, type ExpressionBuilder, type Kysely, type Transaction } from 'kysely';
import { FAKE_IDENTITY_ISSUER, type Database } from '@tornaki/db';
import type { SignInMethod, VerifiedIdentity } from '../auth/identity-provider.js';

type Db = Kysely<Database> | Transaction<Database>;

/** A sign-in method linked to an account now. */
export interface LinkedMethod {
  id: string;
  method: SignInMethod;
  issuer: string;
  subject: string;
  upstream_provider: string | null;
  upstream_subject: string | null;
}

/**
 * The methods of an account, always in one order. Everything that locks several of them locks them in this order, so
 * two such transactions wait for each other and cannot deadlock.
 */
export async function linkedMethods(
  db: Db,
  userId: string,
  lock?: 'share' | 'update',
): Promise<LinkedMethod[]> {
  const query = db
    .selectFrom('linked_identities')
    .select(['id', 'method', 'issuer', 'subject', 'upstream_provider', 'upstream_subject'])
    .where('user_id', '=', userId)
    .where('unlinked_at', 'is', null)
    .orderBy('linked_at')
    .orderBy('id');
  if (lock === 'share') return query.forShare().execute();
  return (lock === 'update' ? query.forUpdate() : query).execute();
}

/**
 * Lock the methods of an account to change which there are, and read them. The advisory lock lets one change at a
 * time decide, also when it adds a row no other could have locked. The rows are locked against sign-ins, proofs and
 * the 0019 release. They are read again afterwards: a statement that waited still sees the rows as they were when it
 * began, without one that was added meanwhile.
 */
export async function lockLinkedMethods(trx: Transaction<Database>, userId: string): Promise<LinkedMethod[]> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`user-identities:${userId}`}, 0))`.execute(trx);
  await linkedMethods(trx, userId, 'update');
  return linkedMethods(trx, userId);
}

/** By issuer and subject, or by the social account behind them; never by an email address or a name. */
export const sameIdentity =
  ({ issuer, subject, upstream }: VerifiedIdentity) =>
  (eb: ExpressionBuilder<Database, 'linked_identities'>) =>
    eb.or([
      eb.and([eb('issuer', '=', issuer), eb('subject', '=', subject)]),
      ...(upstream
        ? [
            eb.and([
              eb('upstream_provider', '=', upstream.provider),
              eb('upstream_subject', '=', upstream.subject),
            ]),
          ]
        : []),
    ]);

/**
 * Every row a linked method has had in this account: its own, and those it had under earlier user pools. The 0019
 * release left sessions open under them (owner decision 77A, C43.1-01). They are told by the social account that the
 * provider vouched for, so a method without one has only its own row.
 */
export async function rowsOfMethod(db: Db, userId: string, method: LinkedMethod): Promise<string[]> {
  if (method.upstream_provider === null || method.upstream_subject === null) return [method.id];
  const earlier = await db
    .selectFrom('linked_identities')
    .select('id')
    .where('user_id', '=', userId)
    .where('unlinked_at', 'is not', null)
    .where('upstream_provider', '=', method.upstream_provider)
    .where('upstream_subject', '=', method.upstream_subject)
    .execute();
  return [method.id, ...earlier.map(({ id }) => id)];
}

/** The linked method that opened a session, also when it has moved to another row since; null when there is none. */
export async function methodInUse(db: Db, sessionId: string): Promise<string | null> {
  const row = await db
    .selectFrom('sessions as s')
    .innerJoin('linked_identities as opened', 'opened.id', 's.identity_id')
    .innerJoin('linked_identities as i', 'i.user_id', 's.user_id')
    .select('i.id')
    .where('s.id', '=', sessionId)
    .where('i.unlinked_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('i.id', '=', eb.ref('opened.id')),
        // Never true without a social account: null equals nothing.
        eb.and([
          eb('opened.unlinked_at', 'is not', null),
          eb('i.upstream_provider', '=', eb.ref('opened.upstream_provider')),
          eb('i.upstream_subject', '=', eb.ref('opened.upstream_subject')),
        ]),
      ]),
    )
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * The number the account signs in with, from the linked method itself. The local fake carries it in the subject;
 * a provider's phone method is bound to the account's verified number (`IdentityService.hasPhoneIdentity`).
 */
export async function signInNumber(
  db: Db,
  linked: readonly LinkedMethod[],
  userId: string,
  preferred: string | null,
): Promise<{ identityId: string; e164: string } | null> {
  const own = linked.filter(({ method }) => method === 'phone');
  const entry = own.find(({ id }) => id === preferred) ?? own[0];
  if (!entry) return null;
  if (entry.issuer === FAKE_IDENTITY_ISSUER) {
    const e164 = /^phone:(\+[1-9][0-9]{6,14})$/.exec(entry.subject)?.[1];
    return e164 ? { identityId: entry.id, e164 } : null;
  }
  const verified = await db
    .selectFrom('verified_phones')
    .select('e164')
    .where('user_id', '=', userId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return verified ? { identityId: entry.id, e164: verified.e164 } : null;
}
