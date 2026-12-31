import { errorMessage, t, type Locale } from '@tornaki/i18n';

/**
 * A failure as the API reported it: its error code and numbers, never translated text. Screens
 * keep this in state and translate it when they render, so a message already on screen follows
 * a language switch and a response that arrives after one uses the language then selected.
 */
export interface ErrorInfo {
  code?: string;
  /** `retryAfterSeconds` of a rate-limited request. */
  seconds?: number;
  /** `attemptsRemaining` of a wrong verification code. */
  attempts?: number;
}

export function errorInfo(failure: unknown): ErrorInfo {
  const raw = (failure ?? {}) as { code?: unknown; retryAfterSeconds?: unknown; attemptsRemaining?: unknown };
  const info: ErrorInfo = {};
  if (typeof raw.code === 'string') info.code = raw.code;
  if (typeof raw.retryAfterSeconds === 'number') info.seconds = raw.retryAfterSeconds;
  if (typeof raw.attemptsRemaining === 'number') info.attempts = raw.attemptsRemaining;
  return info;
}

/**
 * What a failed command's answer says about its effect (owner decision 53, P05-15; the web's
 * `operationOutcome` in apps/web/lib/pending-operation.ts follows the same rules):
 * - refused: the API judged this request and recorded nothing;
 * - not_sent: it was stopped before being judged (no session, sign-in needed, too many attempts);
 * - unknown: anything else. It may have been recorded: a lost or unreadable answer, a gateway's page,
 *   and any 5xx, even one whose body carries an application error code.
 */
export type OperationOutcome = 'refused' | 'not_sent' | 'unknown';

/** The app's own refusals to send, which carry no status. */
const NEVER_SENT = new Set(['unauthenticated']);
const NOT_JUDGED = new Set([401, 403, 429]);

export function operationOutcome(failure: unknown): OperationOutcome {
  const { code, status } = (failure ?? {}) as { code?: unknown; status?: unknown };
  if (typeof code !== 'string') return 'unknown';
  if (typeof status !== 'number') return NEVER_SENT.has(code) ? 'not_sent' : 'unknown';
  if (status < 400 || status >= 500) return 'unknown';
  return NOT_JUDGED.has(status) ? 'not_sent' : 'refused';
}

/**
 * Whether a failure ends the operation it answers, or its outcome is still unknown. An answer that did
 * not judge the request (sign in again, too many attempts) says nothing about an earlier sending of it:
 * an operation already `unknown` stays so (owner decision 65A).
 */
export const operationEnds = (outcome: OperationOutcome, unknown: boolean): boolean =>
  outcome === 'refused' || (outcome === 'not_sent' && !unknown);

/**
 * A successful status whose answer cannot be used: empty, cut off, incomplete, or about something else. It
 * says nothing about the operation, so it counts as lost, exactly like no answer (owner decisions 53,
 * P05-16, and 65B).
 */
export const UNUSABLE = { code: 'network' } as const;

/** An answer to a read that came but cannot be used. */
export const UNREADABLE = { unreadable: true };

/** Not one that may pass by itself: no answer, one that cannot be used, a server fault, too many requests. */
export const isLasting = (failure: unknown) =>
  operationOutcome(failure) !== 'unknown' && (failure as { status?: unknown }).status !== 429;

/** Whether the API refused the place a page was asked from: the same request can only fail again. */
export const placeRefused = (error: ErrorInfo, after: string | null) =>
  after !== null && error.code === 'invalid_request';

/** What to say while an operation's outcome is unknown, with the reason when the server gave one. */
export function describeUnconfirmed(locale: Locale, info: ErrorInfo | null): string {
  const wait = t(locale, 'collect.uncertain');
  return info?.code && info.code !== 'network' ? `${describeError(locale, info)} ${wait}` : wait;
}

/** The message in the current language; unknown codes get the generic message. */
export function describeError(locale: Locale, info: ErrorInfo): string {
  return errorMessage(locale, info.code, { seconds: info.seconds ?? 60, attempts: info.attempts ?? 0 });
}
