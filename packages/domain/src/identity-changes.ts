import type { ProofMethod } from './rewards/deletion.js';

/**
 * The rules for changing how a customer signs in (owner decision 77; docs/decisions/0005, section 10). Pure: the
 * caller holds the locks. When a confirmation counts is `judgeProof` (deletion-proof.ts).
 */

/** What can be added. WhatsApp waits for account recovery (decisions 74, C4-D09, and 77, D5). */
export const ADDABLE_METHODS = ['google', 'apple', 'facebook'] as const;
export type AddableMethod = (typeof ADDABLE_METHODS)[number];

/** One named change. A confirmation counts for exactly one: adding this provider, or removing this method. */
export type IdentityChange =
  { operation: 'add'; method: AddableMethod } | { operation: 'remove'; identityId: string };

export const isAddable = (method: ProofMethod): method is AddableMethod =>
  (ADDABLE_METHODS as readonly string[]).includes(method);

export const sameChange = (a: IdentityChange, b: IdentityChange): boolean =>
  a.operation === 'add'
    ? b.operation === 'add' && a.method === b.method
    : b.operation === 'remove' && a.identityId === b.identityId;

/** A method linked now, and whether somebody can still sign in with it where this runs. */
export interface LinkedMethodState {
  id: string;
  method: ProofMethod;
  usable: boolean;
}

export type IdentityChangeRefusal =
  'provider_already_linked' | 'identity_not_found' | 'sign_in_method_not_removable' | 'last_identity';

/**
 * Why the account as it stands does not allow this change; null when it does. Accounts that already have two methods
 * of one provider keep both and may remove either; only a further one is refused.
 */
export function changeRefusal(
  linked: readonly LinkedMethodState[],
  change: IdentityChange,
): IdentityChangeRefusal | null {
  if (change.operation === 'add')
    return linked.some(({ method }) => method === change.method) ? 'provider_already_linked' : null;
  const target = linked.find(({ id }) => id === change.identityId);
  if (!target) return 'identity_not_found';
  if (target.method === 'phone') return 'sign_in_method_not_removable';
  return linked.some((entry) => entry !== target && entry.usable) ? null : 'last_identity';
}
