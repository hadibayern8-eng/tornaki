import { formatMinor } from '@tornaki/domain/billing';
import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { Check } from './icons';

/**
 * Components shared by the retailer dashboard and the landing page previews, so a preview shows
 * the implemented interface rather than a mock-up.
 */
export function formatDate(locale: Locale, iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Beirut',
  }).format(new Date(iso));
}

export function money(locale: Locale, minor: number, currency = 'USD'): string {
  return formatMinor(minor, currency, locale);
}

const SUBSCRIPTION_CHIP: Record<string, string> = {
  active: 'chip-success',
  renewal_pending_confirmation: 'chip-warning',
  frozen: 'chip-error',
  awaiting_initial_payment: 'chip-warning',
  awaiting_approval: 'chip-info',
  ended: 'chip-neutral',
};

const CASE_CHIP: Record<string, string> = {
  draft: 'chip-neutral',
  pending_review: 'chip-warning',
  info_requested: 'chip-warning',
  approved: 'chip-success',
  rejected: 'chip-error',
};

export function SubscriptionStatusChip({ locale, status }: { locale: Locale; status: string }) {
  return (
    <span className={`chip ${SUBSCRIPTION_CHIP[status] ?? 'chip-neutral'}`}>
      {t(locale, `sub.status.${status}` as MessageKey)}
    </span>
  );
}

export function CaseStatusChip({ locale, status }: { locale: Locale; status: string }) {
  return (
    <span className={`chip ${CASE_CHIP[status] ?? 'chip-neutral'}`}>
      {t(locale, `ver.status.${status}` as MessageKey)}
    </span>
  );
}

export interface SubscriptionSummaryProps {
  locale: Locale;
  plan: string;
  term: number;
  status: string;
  paidThrough: string | null;
  renewalTotalMinor: number | null;
  renewalMode: string;
  currency: string;
}

export function SubscriptionSummary(props: SubscriptionSummaryProps) {
  const { locale } = props;
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBlockEnd: 'var(--space-4)' }}>
        <strong style={{ fontSize: 'var(--size-h3)' }}>{text(`plan.${props.plan}` as MessageKey)}</strong>
        <SubscriptionStatusChip locale={locale} status={props.status} />
      </div>
      <dl className="facts">
        <dt>{text('sub.term')}</dt>
        <dd>{props.term === 1 ? text('sub.month') : text('sub.months', { count: props.term })}</dd>
        <dt>{text('sub.paidThrough')}</dt>
        <dd>{formatDate(locale, props.paidThrough)}</dd>
        <dt>{text('sub.nextTotal')}</dt>
        <dd className="ltr">
          {props.renewalTotalMinor === null ? '—' : money(locale, props.renewalTotalMinor, props.currency)}
        </dd>
        <dt>{text('sub.renewalChoice')}</dt>
        <dd>{text(props.renewalMode === 'automatic' ? 'sub.renewal.automatic' : 'sub.renewal.manual')}</dd>
      </dl>
    </div>
  );
}

export function Checklist({
  locale,
  items,
}: {
  locale: Locale;
  items: { key: MessageKey; done: boolean }[];
}) {
  return (
    <ol className="checklist">
      {items.map((item) => (
        <li key={item.key} className={item.done ? 'done' : ''}>
          <span className="mark" aria-hidden="true">
            {item.done ? <Check /> : null}
          </span>
          <span>
            {t(locale, item.key)}
            <span className="visually-hidden">{item.done ? ' ✓' : ''}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
