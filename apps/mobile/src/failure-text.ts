import { pluralForm, t, type Locale } from '@tornaki/i18n';
import { describeError, type ErrorInfo } from './error-info';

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
