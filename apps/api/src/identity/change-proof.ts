import type { Kysely, Selectable, Transaction } from 'kysely';
import type { Database, IdentityChangeProofsTable } from '@tornaki/db';
import { proofStands, sameChange, type IdentityChange } from '@tornaki/domain';
import type { SignInMethod } from '../auth/identity-provider.js';
import type { LinkedMethod } from './linked-methods.js';

type Db = Kysely<Database> | Transaction<Database>;
export type ChangeProofRow = Selectable<IdentityChangeProofsTable>;

/**
 * The stored proof for one change of the sign-in methods (migration 0020). Whoever reads it to decide, or writes it,
 * holds its session's lock (`SessionService.lockActiveForChange`).
 */
export async function readChangeProof(db: Db, sessionId: string): Promise<ChangeProofRow | undefined> {
  return db
    .selectFrom('identity_change_proofs')
    .selectAll()
    .where('session_id', '=', sessionId)
    .executeTakeFirst();
}

export const changeColumns = (change: IdentityChange) =>
  change.operation === 'add'
    ? { change_operation: 'add' as const, change_method: change.method, change_identity_id: null }
    : { change_operation: 'remove' as const, change_method: null, change_identity_id: change.identityId };

/** The change that a proof or a code names. */
export function changeOf(row: {
  change_operation: 'add' | 'remove' | null;
  change_method: 'google' | 'apple' | 'facebook' | null;
  change_identity_id: string | null;
}): IdentityChange | null {
  if (row.change_operation === 'add' && row.change_method)
    return { operation: 'add', method: row.change_method };
  if (row.change_operation === 'remove' && row.change_identity_id)
    return { operation: 'remove', identityId: row.change_identity_id };
  return null;
}

export interface StandingProof {
  change: IdentityChange;
  method: SignInMethod;
  at: Date;
}

/** The proof of a session, while it counts and the method that gave it is still linked. */
export function standingProof(
  row: ChangeProofRow | undefined,
  linked: readonly LinkedMethod[],
  now: Date,
): StandingProof | null {
  const change = row && changeOf(row);
  const by = linked.find(({ id }) => id === row?.proof_identity_id);
  const at = row?.proved_at ?? null;
  return change && by && proofStands(at, now) ? { change, method: by.method, at } : null;
}

/** Use the proof up with the change it names. One for another change stays; the newest authentication does too. */
export async function consumeChangeProof(
  trx: Transaction<Database>,
  sessionId: string,
  change: IdentityChange,
): Promise<void> {
  const row = await readChangeProof(trx, sessionId);
  const named = row && changeOf(row);
  if (!named || !sameChange(named, change)) return;
  await trx
    .updateTable('identity_change_proofs')
    .set({
      change_operation: null,
      change_method: null,
      change_identity_id: null,
      proved_at: null,
      proof_identity_id: null,
    })
    .where('session_id', '=', sessionId)
    .execute();
}
