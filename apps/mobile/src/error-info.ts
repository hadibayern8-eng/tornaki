import { errorMessage, type Locale } from '@tornaki/i18n';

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

/** The message in the current language; unknown codes get the generic message. */
export function describeError(locale: Locale, info: ErrorInfo): string {
  return errorMessage(locale, info.code, { seconds: info.seconds ?? 60, attempts: info.attempts ?? 0 });
}
