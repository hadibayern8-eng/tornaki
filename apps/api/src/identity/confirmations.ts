import type { Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import type { VerifiedIdentity } from '../auth/identity-provider.js';
import { claimOperation } from '../checkout/operations.js';
import { tokenDigest } from '../checkout/secrets.js';

/**
 * One record for every use of a provider's confirmation, whatever it is for: a deletion request (decision 75C), a
 * change of the sign-in methods, or the new method itself (decision 77). So one confirmation serves one purpose. The
 * name is that of its first use, and stays: the 0019 release claims under it, and so honours the others too.
 */
const RECORD = 'privacy.deletion_proof';

/** A digest that names neither the person nor the credential. */
const keyOf = ({ issuer, subject, authentication }: VerifiedIdentity) =>
  tokenDigest(JSON.stringify([issuer, subject, authentication]));

/**
 * Record that this confirmation is used by the account; false when it already was, in this session or another. A
 * concurrent use waits here until the first has ended, and a transaction that fails records nothing.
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
): Promise<boolean> {
  const { kind } = await claimOperation(trx, {
    actorUserId: input.userId,
    command: RECORD,
    key: keyOf(input.identity),
    request: null,
    record: { sessionId: input.sessionId, ...(input.use && { use: input.use }) },
    now: input.now,
  });
  return kind === 'new';
}

/** Whether the account already used this confirmation. For a caller that holds the lock of its methods. */
export async function confirmationUsed(
  trx: Transaction<Database>,
  userId: string,
  identity: VerifiedIdentity,
): Promise<boolean> {
  const row = await trx
    .selectFrom('idempotency_records')
    .select('command')
    .where('actor_user_id', '=', userId)
    .where('command', '=', RECORD)
    .where('idempotency_key', '=', keyOf(identity))
    .executeTakeFirst();
  return row !== undefined;
}
