import { joinWords, pluralForm, t, type Locale } from '@tornaki/i18n';
import type { DeletionStatus } from '@tornaki/domain/rewards';

export { failureText } from '../failure-text';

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
