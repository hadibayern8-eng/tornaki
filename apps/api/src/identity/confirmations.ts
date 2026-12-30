import type { Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import type { VerifiedIdentity } from '../auth/identity-provider.js';
import { claimOperation } from '../checkout/operations.js';
import { tokenDigest } from '../checkout/secrets.js';
import { sameIdentity } from './linked-methods.js';

/**
 * One record for every use of a provider's confirmation, whatever it is for: a deletion request (decision 75C), a
 * change of the sign-in methods, or the new method itself (decision 77). So one confirmation serves one purpose. The
 * name is that of its first use, and stays: the 0019 release claims under it, and so honours the others too.
 */
const RECORD = 'privacy.deletion_proof';

/** A digest that names neither the person nor the credential. */
const keyOf = ({ issuer, subject, authentication }: VerifiedIdentity) =>
  tokenDigest(JSON.stringify([issuer, subject, authentication]));

/** Why a confirmation counts no more: it was used already, or its identity was removed from an account since. */
export type ConfirmationRefusal = 'used' | 'before_removal';

/**
 * What an identity's past says about a confirmation of it (owner decision 77A, C43.1-03). An identity can go from one
 * account to another, and its confirmations must not go with it: so a use by an account that had it before counts as
 * much as one by this account, and nothing from before a removal counts anywhere. One dated exactly at the removal
 * cannot be told from an earlier one.
 *
 * A method that only moved to another user pool was not removed. `IdentityService.signIn` ends its row and begins the
 * next at one time, always under another issuer. Equal times alone do not show that: a method can be linked and
 * removed, or removed and linked again, at one instant (owner decision 77B, C43.1-04).
 *
 * The caller holds the lock of the account's methods, or has just taken the identity for it.
 */
export async function confirmationRefusal(
  trx: Transaction<Database>,
  userId: string,
  identity: VerifiedIdentity,
): Promise<ConfirmationRefusal | null> {
  const removed = await trx
    .selectFrom('linked_identities')
    .select((eb) => [
      'user_id',
      'unlinked_at',
      eb
        .exists(
          eb
            .selectFrom('linked_identities as next')
            .select('next.id')
            .whereRef('next.user_id', '=', 'linked_identities.user_id')
            .whereRef('next.linked_at', '=', 'linked_identities.unlinked_at')
            .whereRef('next.issuer', '<>', 'linked_identities.issuer')
            .whereRef('next.upstream_provider', '=', 'linked_identities.upstream_provider')
            .whereRef('next.upstream_subject', '=', 'linked_identities.upstream_subject'),
        )
        .as('moved'),
    ])
    .where('unlinked_at', 'is not', null)
    .where(sameIdentity(identity))
    .execute();
  const used = await trx
    .selectFrom('idempotency_records')
    .select('command')
    .where('actor_user_id', 'in', [...new Set([userId, ...removed.map((row) => row.user_id)])])
    .where('command', '=', RECORD)
    .where('idempotency_key', '=', keyOf(identity))
    .executeTakeFirst();
  if (used) return 'used';
  return removed.some(
    ({ moved, unlinked_at: at }) =>
      !moved && at !== null && at.getTime() >= identity.authenticatedAt.getTime(),
  )
    ? 'before_removal'
    : null;
}

/**
 * Record that this confirmation is used by the account; or say why it counts no more. A concurrent use waits here
 * until the first has ended, and a transaction that fails records nothing.
 */
export async function claimConfirmation(
  trx: Transaction<Database>,
  input: {
    userId: string;
    sessionId: string;
    identity: VerifiedIdentity;
    now: Date;
    /** Absent for a deletion request. */
    use?: 'identity_change' | 'identity_added';
  },
): Promise<ConfirmationRefusal | null> {
  const refused = await confirmationRefusal(trx, input.userId, input.identity);
  if (refused) return refused;
  const { kind } = await claimOperation(trx, {
    actorUserId: input.userId,
    command: RECORD,
    key: keyOf(input.identity),
    request: null,
    record: { sessionId: input.sessionId, ...(input.use && { use: input.use }) },
    now: input.now,
  });
  return kind === 'new' ? null : 'used';
}
