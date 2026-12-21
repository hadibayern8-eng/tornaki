'use client';

import { useCallback, useEffect, useState } from 'react';
import { isolateLtr } from '@tornaki/i18n';
import { formatSpend } from '@tornaki/domain/programs';
import { Ltr } from '../ui/ltr';
import { useDashboard } from './context';
import { RELATED_PAGE, type RelatedPurchase } from './outage-model';
import { ErrorNote } from './shell';

/**
 * Unscanned online purchases near the claimed time (business flow R20; docs/decisions/0020), loaded
 * only once the manager reviews a claim. Information to compare with the POS: it offers no action and
 * a failure to load it never stops the review.
 */
export function RelatedPurchases({ path, time }: { path: string; time: (iso: string) => string }) {
  const { text, errorText, call, locale } = useDashboard();
  /** The cursors that led to the page on screen; empty on the first page. */
  const [trail, setTrail] = useState<string[]>([]);
  const [page, setPage] = useState<{ purchases: RelatedPurchase[]; nextCursor: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cursor = trail.at(-1);

  const load = useCallback(
    async (current: () => boolean) => {
      setPage(null);
      setError(null);
      try {
        const query = new URLSearchParams({ limit: String(RELATED_PAGE), ...(cursor ? { cursor } : {}) });
        const answer = await call<NonNullable<typeof page>>('GET', `${path}/related-purchases?${query}`);
        if (current()) setPage(answer);
      } catch (failure) {
        if (current()) setError(errorText(failure));
      }
    },
    [call, errorText, path, cursor],
  );
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load]);

  const amount = ({ amountMinor, currency }: NonNullable<RelatedPurchase['total']>) => {
    const shown = formatSpend(amountMinor, currency, locale);
    return locale === 'ar' ? isolateLtr(shown) : shown;
  };
  return (
    <section className="stack" data-testid="related-purchases">
      <h3>{text('review.related.title')}</h3>
      <p className="muted small">{text('review.related.hint')}</p>
      <ErrorNote error={error} />
      {error && (
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => void load(() => true)}
        >
          {text('common.retry')}
        </button>
      )}
      {!page && !error && <p className="muted">{text('common.loading')}</p>}
      {page?.purchases.length === 0 && <p>{text('review.related.empty')}</p>}
      {page && page.purchases.length > 0 && (
        <ul className="stack">
          {page.purchases.map((purchase) => (
            <li key={purchase.id}>
              <strong>
                <Ltr>{purchase.reference}</Ltr>
              </strong>{' '}
              · {text(`sale.state.${purchase.status}`)}
              <br />
              <span className="muted small">
                {time(purchase.purchasedAt)} ·{' '}
                {purchase.receiptReference
                  ? text('review.related.receipt', { receipt: isolateLtr(purchase.receiptReference) })
                  : text('review.related.noReceipt')}
                {purchase.tillId &&
                  ` · ${text('review.related.till', { till: isolateLtr(purchase.tillId) })}`}
                {purchase.total && ` · ${text('review.related.total', { amount: amount(purchase.total) })}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(trail.length > 0 || page?.nextCursor) && (
        <nav className="row" aria-label={text('review.related.pages')}>
          <button
            type="button"
            className="button button-secondary button-small"
            disabled={trail.length === 0}
            onClick={() => setTrail(trail.slice(0, -1))}
          >
            {text('review.previous')}
          </button>
          <span className="small muted">{text('review.page', { page: trail.length + 1 })}</span>
          <button
            type="button"
            className="button button-secondary button-small"
            disabled={!page?.nextCursor}
            onClick={() => page?.nextCursor && setTrail([...trail, page.nextCursor])}
          >
            {text('review.next')}
          </button>
        </nav>
      )}
    </section>
  );
}
