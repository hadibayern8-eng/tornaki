import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, isolateName, t, timeZoneText, type Locale, type MessageKey } from '@tornaki/i18n';
import type { RewardSummary } from './customer-flow';
import { startAligned } from './text-direction';

/** The texts, dates and amounts of the customer's screens, free of React Native so they run in unit tests. */
export interface Ui {
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  align: ReturnType<typeof startAligned>;
  ltr: (value: string) => string;
  /** A name written by a retailer, set inside a sentence or beside a number. */
  name: (value: string) => string;
  /** A time zone's identifier, set inside a sentence. */
  zone: (value: string) => string;
  date: (iso: string, timeZone?: string) => string;
  /** The month in words, as drawn: in the program's own zone, or in the phone's where nothing else is known. */
  day: (iso: string, timeZone?: string) => string;
  moment: (iso: string, timeZone: string) => string;
  locale: Locale;
}

/** Texts, amounts and dates in the language shown. */
export function customerUi(locale: Locale): Ui {
  const inWords = (iso: string, timeZone?: string, time: Intl.DateTimeFormatOptions = {}) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      day: 'numeric',
      month: locale === 'ar' ? 'long' : 'short',
      year: 'numeric',
      timeZone,
      ...time,
    }).format(new Date(iso));
  return {
    locale,
    text: (key, params) => t(locale, key, params),
    align: startAligned(locale),
    ltr: (value) => (locale === 'ar' ? isolateLtr(value) : value),
    name: (value) => isolateName(locale, value),
    zone: (value) => timeZoneText(locale, value),
    date: (iso, timeZone) =>
      new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        ...(timeZone ? { timeZone } : {}),
      }).format(new Date(iso)),
    day: (iso, timeZone) => inWords(iso, timeZone),
    moment: (iso, timeZone) => inWords(iso, timeZone, { hour: '2-digit', minute: '2-digit' }),
  };
}

export function rewardLine(
  reward: Pick<RewardSummary, 'kind' | 'description' | 'percent' | 'amountMinor' | 'currency'>,
  ui: Ui,
) {
  if (reward.kind === 'item') return reward.description;
  if (reward.percent !== null) return `${reward.description} (${reward.percent}%)`;
  return `${reward.description} (${ui.ltr(formatSpend(reward.amountMinor ?? 0, reward.currency ?? 'USD', ui.locale))})`;
}
