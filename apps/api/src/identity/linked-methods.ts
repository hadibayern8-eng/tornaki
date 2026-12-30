import { sql, type Kysely, type Transaction } from 'kysely';
import { FAKE_IDENTITY_ISSUER, type Database } from '@tornaki/db';
import type { SignInMethod } from '../auth/identity-provider.js';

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
