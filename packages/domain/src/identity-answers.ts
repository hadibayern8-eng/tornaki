import { isInstant, isListOf, isMaskedPhone, isObject, isUuid, oneOf, type Json } from './answer-checks.js';
import { ADDABLE_METHODS, sameChange, type AddableMethod, type IdentityChange } from './identity-changes.js';
import { PROOF_METHODS, type EligibleMethod, type ProofMethod } from './rewards/deletion.js';

/**
 * The answers about changing how a customer signs in (owner decisions 77 and 78; docs/architecture/data-api.md). Each
 * is judged whole before anything of it is kept or shown: an answer that is cut off, incomplete, contradicts itself or
 * is about another change says nothing.
 */

/** A proof for one change (`POST /v1/me/identities/proof` and `…/proof/phone/verify`). */
export interface ChangeProof {
  method: ProofMethod;
  change: IdentityChange;
  provedUntil: string;
}

/** `GET /v1/me/identities/proof`. */
export interface ChangeProofStatus {
  methods: EligibleMethod[];
  recentlyAuthenticated: boolean;
  proof: ChangeProof | null;
}

/** `POST /v1/me/identities`. */
export interface LinkAnswer {
  identity: { id: string; method: AddableMethod; linkedAt: string };
  alreadyLinked: boolean;
}

const isChange = (value: unknown): value is IdentityChange =>
  isObject(value) &&
  (value.operation === 'add'
    ? oneOf(value.method, ADDABLE_METHODS) && value.identityId === undefined
    : value.operation === 'remove' && isUuid(value.identityId) && value.method === undefined);

const isEligible = (value: unknown): value is EligibleMethod =>
  isObject(value) &&
  oneOf(value.method, PROOF_METHODS) &&
  // `***` is the mask of no number, so no code can go there.
  (value.method === 'phone'
    ? isMaskedPhone(value.maskedPhone) && value.maskedPhone !== '***'
    : value.maskedPhone === undefined);

const isProof = (value: unknown): value is ChangeProof =>
  isObject(value) &&
  oneOf(value.method, PROOF_METHODS) &&
  isChange(value.change) &&
  isInstant(value.provedUntil);

export function isChangeProofStatus(value: unknown): value is ChangeProofStatus {
  if (!isObject(value) || !isListOf(value.methods, isEligible)) return false;
  const kinds = (value.methods as EligibleMethod[]).map(({ method }) => method);
  return (
    new Set(kinds).size === kinds.length &&
    typeof value.recentlyAuthenticated === 'boolean' &&
    // A proof counts only while the method that gave it is linked.
    (value.proof === null || (isProof(value.proof) && kinds.includes(value.proof.method)))
  );
}

/**
 * Whether a proof answers the confirmation asked for, for exactly this change. A code gives one by WhatsApp. A provider
 * gives its own, or the answer names the proof that already stood, by any method of the account (`judgeProof`).
 */
export const isProofForChange = (
  value: unknown,
  change: IdentityChange,
  asked: ProofMethod,
  eligible: readonly EligibleMethod[],
): value is ChangeProof =>
  isProof(value) &&
  sameChange(value.change, change) &&
  (value.method === asked || (asked !== 'phone' && eligible.some(({ method }) => method === value.method)));

/** Whether the customer can go on to the change itself. Only for the way there: the server decides again. */
export const allowsChange = (
  { recentlyAuthenticated, proof }: ChangeProofStatus,
  change: IdentityChange,
): boolean => recentlyAuthenticated || (proof !== null && sameChange(proof.change, change));

/** The method that was linked, when it is of the provider asked for. */
export function isLinkAnswer(value: unknown, method: AddableMethod): value is LinkAnswer {
  if (!isObject(value) || typeof value.alreadyLinked !== 'boolean' || !isObject(value.identity)) return false;
  const identity: Json = value.identity;
  return isUuid(identity.id) && identity.method === method && isInstant(identity.linkedAt);
}
