import { isCount, isInstant, isListOf, isMaskedPhone, isObject, isUuid, oneOf } from '../answer-checks.js';
import { SHORT_CODE_ALPHABET } from './collection.js';

/**
 * The answers about a customer's deletion request and the proof of identity it needs (owner decisions 51, D15, and
 * 75; docs/architecture/data-api.md, "The deletion request"). Each is judged whole before anything of it is kept or
 * shown: an answer that is cut off, incomplete or contradicts itself is a failed read, and never means "no request".
 */

/** In the order they are offered, unless one of them opened this session. */
export const PROOF_METHODS = ['google', 'apple', 'facebook', 'phone'] as const;
export type ProofMethod = (typeof PROOF_METHODS)[number];

/** The only state of processing there is: a request is recorded, and no rule for handling it is approved (D16). */
export const DELETION_PROCESSING = 'awaiting_retention_rules';

/** What the server gives out as a reference, since the first request (the check of `deletion_requests`, 0013). */
const REFERENCE = new RegExp(`^[${SHORT_CODE_ALPHABET}]{8}$`);

/** A sign-in method of the account that can confirm the request; only WhatsApp has a number, always masked. */
export type EligibleMethod =
  { method: Exclude<ProofMethod, 'phone'> } | { method: 'phone'; maskedPhone: string };

export interface DeletionStatus {
  request: { reference: string; status: 'received'; channel: 'app' | 'web'; receivedAt: string } | null;
  pending: { pendingRewards: number; openComplaints: number; pendingOutageClaims: number };
  processing: typeof DELETION_PROCESSING;
  recentlyAuthenticated: boolean;
  /** Absent from an API before owner decision 75. */
  verification?: {
    methods: EligibleMethod[];
    /** Until when the proof of this session counts; null without one. The server judges it again when it is used. */
    provedUntil: string | null;
  };
}

/** The answer of both ways to prove (`POST /v1/me/deletion-request/proof` and `…/proof/phone/verify`). */
export interface DeletionProof {
  method: ProofMethod;
  provedUntil: string;
}

/** The answer to a request for a WhatsApp code. */
export interface DeletionChallenge {
  challengeId: string;
  maskedPhone: string;
  expiresAt: string;
  resendAvailableAt: string;
  delivery: 'sent' | 'uncertain';
}

const isPending = (value: unknown) =>
  isObject(value) &&
  isCount(value.pendingRewards) &&
  isCount(value.openComplaints) &&
  isCount(value.pendingOutageClaims);

const isReference = (value: unknown) => typeof value === 'string' && REFERENCE.test(value);

/** The number a code goes to. `***`, the mask of nothing, cannot be one: every stored number has a mask of its own. */
const isOwnPhone = (value: unknown): value is string => isMaskedPhone(value) && value !== '***';

const isRequest = (value: unknown) =>
  isObject(value) &&
  isReference(value.reference) &&
  value.status === 'received' &&
  oneOf(value.channel, ['app', 'web']) &&
  isInstant(value.receivedAt);

const isEligible = (value: unknown) =>
  isObject(value) &&
  oneOf(value.method, PROOF_METHODS) &&
  (value.method === 'phone' ? isOwnPhone(value.maskedPhone) : value.maskedPhone === undefined);

function isVerification(value: unknown): boolean {
  if (!isObject(value) || !isListOf(value.methods, isEligible)) return false;
  const kinds = value.methods.map((entry) => (entry as EligibleMethod).method);
  if (new Set(kinds).size !== kinds.length) return false;
  // Every proof was given with a method of this account that is still linked.
  return value.provedUntil === null || (isInstant(value.provedUntil) && kinds.length > 0);
}

/** `GET /v1/me/deletion-request`. `request: null` alone says that nothing is recorded; a missing one says nothing. */
export function isDeletionStatus(value: unknown): value is DeletionStatus {
  return (
    isObject(value) &&
    (value.request === null || isRequest(value.request)) &&
    isPending(value.pending) &&
    value.processing === DELETION_PROCESSING &&
    typeof value.recentlyAuthenticated === 'boolean' &&
    (value.verification === undefined || isVerification(value.verification))
  );
}

/**
 * `POST /v1/me/deletion-request`: the status with the request received, the one just made or the one already open
 * from either channel (owner decision 53, P05-16).
 */
export const isDeletionAnswer = (value: unknown): value is DeletionStatus =>
  isDeletionStatus(value) && value.request !== null;

export const isDeletionProof = (value: unknown): value is DeletionProof =>
  isObject(value) && oneOf(value.method, PROOF_METHODS) && isInstant(value.provedUntil);

/**
 * Whether a proof answers the confirmation asked for. A code always gives a proof by WhatsApp. A provider gives its
 * own, or the answer names the proof that already stood, by any method of this account (`judgeProof`, `standing`).
 */
export const isProofFrom = (
  value: unknown,
  asked: ProofMethod,
  eligible: readonly EligibleMethod[],
): value is DeletionProof =>
  isDeletionProof(value) &&
  (value.method === asked || (asked !== 'phone' && eligible.some(({ method }) => method === value.method)));

export const isDeletionChallenge = (value: unknown): value is DeletionChallenge =>
  isObject(value) &&
  isUuid(value.challengeId) &&
  isOwnPhone(value.maskedPhone) &&
  isInstant(value.expiresAt) &&
  isInstant(value.resendAvailableAt) &&
  Date.parse(value.resendAvailableAt) <= Date.parse(value.expiresAt) &&
  oneOf(value.delivery, ['sent', 'uncertain']);

/** Whether the customer can go on to the question itself. Only for the way there: the server decides when it is sent. */
export const isProved = ({ recentlyAuthenticated, verification }: DeletionStatus): boolean =>
  recentlyAuthenticated || (verification?.provedUntil ?? null) !== null;
