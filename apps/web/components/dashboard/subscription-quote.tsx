'use client';

import { formatDate } from '../ui/summaries';
import { useDashboard } from './context';

export interface Quote {
  quoteId: string;
  kind: 'addon' | 'extension' | 'upgrade';
  expiresAt: string;
  currency: string;
  newPaidThrough: string;
  renewalTotalMinor: number;
  totals: {
    subtotalMinor: number;
    unusedCreditMinor: number;
    accountCreditMinor: number;
    taxMinor: number;
    totalMinor: number;
    excessCreditMinor: number;
  };
  /** Extensions only (revision R9). */
  extensionStart?: string;
  coveredSlotIds?: string[];
  scheduledRemovals?: { slotId: string; removalEffectiveAt: string }[];
  removalChoice?: 'keep' | 'confirm' | null;
}

/**
 * The server quote, shown in full before paying: today's charge, credits, tax, new dates and the
 * next renewal total. For an extension with a scheduled shop removal it also states the removal
 * date, the extension start and how many additional shops are covered (R9). Split from
 * subscription.tsx in the phase 02 review (finding 6).
 */
export function QuoteBox(props: {
  quote: Quote;
  taxConfirmed: boolean;
  busy: boolean;
  fmt: (minor: number) => string;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const { text, locale } = useDashboard();
  const { quote, fmt } = props;
  return (
    <section className="quote-box" aria-labelledby="quote-title" aria-live="polite">
      <h2 id="quote-title" style={{ marginBlockStart: 0 }}>
        {text('sub.quote')}
      </h2>
      <dl className="facts">
        <dt>{text('sub.quote.charges')}</dt>
        <dd className="ltr">{fmt(quote.totals.subtotalMinor)}</dd>
        {quote.totals.unusedCreditMinor > 0 && (
          <>
            <dt>{text('sub.quote.credit')}</dt>
            <dd className="ltr">−{fmt(quote.totals.unusedCreditMinor)}</dd>
          </>
        )}
        {quote.totals.accountCreditMinor > 0 && (
          <>
            <dt>{text('sub.quote.accountCredit')}</dt>
            <dd className="ltr">−{fmt(quote.totals.accountCreditMinor)}</dd>
          </>
        )}
        <dt>{text('sub.quote.tax')}</dt>
        <dd>{props.taxConfirmed ? fmt(quote.totals.taxMinor) : text('sub.quote.taxUnconfirmed')}</dd>
        {quote.extensionStart && (
          <>
            <dt>{text('sub.quote.extensionStart')}</dt>
            <dd>{formatDate(locale, quote.extensionStart)}</dd>
            <dt>{text('sub.quote.coveredShops')}</dt>
            <dd className="ltr">{quote.coveredSlotIds?.length ?? 0}</dd>
          </>
        )}
        <dt>{text('sub.quote.newDate')}</dt>
        <dd>{formatDate(locale, quote.newPaidThrough)}</dd>
        <dt>{text('sub.quote.renewalTotal')}</dt>
        <dd className="ltr">{fmt(quote.renewalTotalMinor)}</dd>
      </dl>
      {quote.removalChoice === 'keep' && <p className="small">{text('sub.quote.removalKept')}</p>}
      {quote.removalChoice === 'confirm' &&
        quote.scheduledRemovals?.map((removal) => (
          <p key={removal.slotId} className="small">
            {text('sub.quote.removalConfirmed', { date: formatDate(locale, removal.removalEffectiveAt) })}
          </p>
        ))}
      <p className="total" style={{ marginBlock: 'var(--space-4) var(--space-2)' }}>
        {text('sub.quote.due')}: <span className="ltr">{fmt(quote.totals.totalMinor)}</span>
      </p>
      {quote.totals.excessCreditMinor > 0 && (
        <p className="small">{text('sub.quote.excess', { amount: fmt(quote.totals.excessCreditMinor) })}</p>
      )}
      <p className="small muted">
        {text('sub.quote.expires', { time: new Date(quote.expiresAt).toLocaleTimeString(locale) })}
      </p>
      <div className="row">
        <button
          type="button"
          className="button button-primary"
          disabled={props.busy}
          onClick={props.onCommit}
        >
          {text('sub.payAndConfirm', { amount: fmt(quote.totals.totalMinor) })}
        </button>
        <button type="button" className="button button-secondary" onClick={props.onCancel}>
          {text('common.cancel')}
        </button>
      </div>
    </section>
  );
}
