import { joinWords, pluralForm, t, type Locale } from '@tornaki/i18n';
import type { DeletionStatus } from '@tornaki/domain/rewards';
import { describeError, type ErrorInfo } from '../error-info';

const ITEMS = [
  ['pendingRewards', 'rewards'],
  ['openComplaints', 'reports'],
  ['pendingOutageClaims', 'claims'],
] as const;

/** What the customer still has, in one sentence; null when nothing is left. It informs and never blocks. */
export function pendingText(locale: Locale, pending: DeletionStatus['pending']): string | null {
  const items = ITEMS.flatMap(([field, name]) => {
    const count = pending[field];
    return count === 0 ? [] : [t(locale, `deletion.${name}.${pluralForm(locale, count)}`, { count })];
  });
  return items.length === 0 ? null : t(locale, 'deletion.stillHave', { items: joinWords(locale, items) });
}

/** A failure in words, with a long wait in minutes or hours instead of thousands of seconds (C4-F12). */
export function failureText(locale: Locale, error: ErrorInfo): string {
  const { code, seconds = 0 } = error;
  if (code !== 'rate_limited' || seconds <= 60) return describeError(locale, error);
  // Rounded up: at the time told, the limit is over.
  const minutes = Math.ceil(seconds / 60);
  const [unit, count] =
    minutes < 60 ? (['minutes', minutes] as const) : (['hours', Math.ceil(minutes / 60)] as const);
  const time = t(locale, `wait.${unit}.${pluralForm(locale, count)}`, { count });
  return t(locale, 'deletion.limited', { time });
}
