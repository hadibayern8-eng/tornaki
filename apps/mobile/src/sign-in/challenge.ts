import { operationOutcome, UNUSABLE } from '../error-info';

/** An open WhatsApp code, as the server names it. */
export type Challenge = {
  challengeId: string;
  maskedPhone: string;
  resendAvailableAt: string;
  delivery: 'sent' | 'uncertain';
};

/**
 * What the app knows about the code on the code page (owner decision 70, D7):
 * - `open`: it can be entered.
 * - `expired`, `locked`: the server refused it for good.
 * - `unconfirmed`: another code was asked for and no usable answer came. The server may have replaced the
 *   code, so the newest message may belong to a code this app cannot name. Nothing is checked any more.
 * - `notSent`: the server said that it sent no other code. It had already ended the earlier one.
 */
export type CodeStanding = 'open' | 'expired' | 'locked' | 'unconfirmed' | 'notSent';

const DELIVERIES: readonly unknown[] = ['sent', 'uncertain'] satisfies Challenge['delivery'][];

/**
 * The answer to a request for a code, or a failure like a lost one when it cannot be used: incomplete, or in
 * contradiction to `replaced`, the code it should replace (the same code again, or another number's).
 */
export function readChallenge(answer: unknown, replaced: Challenge | null): Challenge {
  const { challengeId, maskedPhone, resendAvailableAt, delivery } = (answer ?? {}) as Record<string, unknown>;
  if (
    typeof challengeId !== 'string' ||
    !/^[\w-]+$/.test(challengeId) ||
    typeof maskedPhone !== 'string' ||
    maskedPhone === '' ||
    typeof resendAvailableAt !== 'string' ||
    Number.isNaN(Date.parse(resendAvailableAt)) ||
    !DELIVERIES.includes(delivery) ||
    (replaced && (challengeId === replaced.challengeId || maskedPhone !== replaced.maskedPhone))
  )
    throw UNUSABLE;
  return { challengeId, maskedPhone, resendAvailableAt, delivery: delivery as Challenge['delivery'] };
}

/** A refused check that ends the code. */
export function standingAfterCheck(code: string | undefined): CodeStanding {
  if (code === 'challenge_locked') return 'locked';
  return code === 'challenge_expired' || code === 'challenge_not_found' ? 'expired' : 'open';
}

/**
 * What a failed request for another code leaves of the earlier one. The server ends the earlier code as soon
 * as it accepts the request, before it asks WhatsApp; it refuses for its limits before that
 * (apps/api/src/identity/phone.service.ts).
 */
export function standingAfterResend(failure: unknown, before: CodeStanding): CodeStanding {
  const code = (failure as { code?: unknown } | null)?.code;
  if (code === 'whatsapp_unreachable' || code === 'verification_unavailable') return 'notSent';
  return isLimited(failure) || operationOutcome(failure) !== 'unknown' ? before : 'unconfirmed';
}

export function isLimited(failure: unknown): boolean {
  const { code, status } = (failure ?? {}) as { code?: unknown; status?: unknown };
  return code === 'rate_limited' || status === 429;
}
