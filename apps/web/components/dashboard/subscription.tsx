'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { SubscriptionSummary, formatDate, money } from '../ui/summaries';
import { newIdempotencyKey, useDashboard } from './context';
import { NoRetailer } from './overview';
import { ErrorNote, useAction } from './shell';

interface View {
  subscription: {
    status: string;
    plan: string;
    term: number;
    renewalMode: string;
    paidThrough: string | null;
    cancelAtPeriodEnd: boolean;
    scheduledPlan: string | null;
    currency: string;
    paymentMethod: string | null;
    renewal: { at: string | null; plan: string; totalMinor: number } | null;
    banners: { paymentPendingConfirmation: boolean; frozen: boolean };
    nextRetries: { retry: number; dueAt: string | null }[];
  } | null;
  shops: { slotId: string; kind: string; status: string; shop: { name: string } | null }[];
  invoices: {
    id: string;
    reference: string;
    kind: string;
    status: string;
    totalMinor: number;
    currency: string;
    createdAt: string | null;
    bankTransferEligible: boolean;
  }[];
  payments: {
    id: string;
    purpose: string;
    status: string;
    amountMinor: number;
    currency: string;
    createdAt: string | null;
    checkoutUrl: string | null;
  }[];
  refunds: {
    id: string;
    reason: string;
    status: string;
    amountMinor: number;
    currency: string;
    destination: string;
    createdAt: string | null;
  }[];
  accountCreditMinor: number;
  automaticRenewalOffered: boolean;
  market: { tax_confirmed: boolean | null } | null;
}

interface Quote {
  quoteId: string;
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
}

const PLANS = ['basic', 'growth', 'platinum'] as const;
const RANK: Record<string, number> = { basic: 1, growth: 2, platinum: 3 };

/**
 * One Subscription page (business flow, Manage a subscription): plan, term, shops, paid-through
 * date, renewal choice and next total, with today's charge, credit and new dates shown together
 * before paying. Prices come only from server quotes. Returning from checkout asks the server to
 * check with the provider; the redirect itself changes nothing.
 */
export function Subscription() {
  const { text, call, retailerId, retailers, locale } = useDashboard();
  const [view, setView] = useState<View | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [choice, setChoice] = useState({
    plan: 'basic',
    term: 12,
    renewalMode: 'manual',
    count: 1,
    extend: 12,
    upgradePlan: 'growth',
    upgradeTerm: 12,
    downgrade: 'basic',
  });
  const action = useAction();
  const keys = useRef(new Map<string, string>());
  const keyFor = (purpose: string) => {
    const existing = keys.current.get(purpose);
    if (existing) return existing;
    const created = newIdempotencyKey();
    keys.current.set(purpose, created);
    return created;
  };

  const reload = useCallback(async () => {
    if (!retailerId) return;
    setView(await call<View>('GET', `/v1/retailers/${retailerId}/subscription`));
  }, [call, retailerId]);

  useEffect(() => {
    void action.run(async () => {
      const params = new URLSearchParams(window.location.search);
      const invoice = params.get('invoice');
      if (retailerId && params.get('returned') === '1' && invoice) {
        setNotice(text('sub.returned'));
        await call('POST', `/v1/retailers/${retailerId}/invoices/${invoice}/checkout-return`);
      }
      const plan = params.get('plan');
      const term = Number(params.get('term'));
      if (plan && RANK[plan])
        setChoice((current) => ({ ...current, plan, term: [1, 3, 12].includes(term) ? term : current.term }));
      await reload();
    });
    // Once per retailer selection.
  }, [retailerId]);

  if (retailers.length === 0 || !retailerId) return <NoRetailer />;
  const sub = view?.subscription ?? null;
  const currency = sub?.currency ?? 'USD';
  const fmt = (minor: number) => money(locale, minor, currency);

  const post = (path: string, body?: unknown) =>
    action.run(async () => {
      await call('POST', `/v1/retailers/${retailerId}${path}`, body);
      setQuote(null);
      await reload();
    });

  const requestQuote = (body: Record<string, unknown>) =>
    action.run(async () => {
      keys.current.delete('change');
      setQuote(await call<Quote>('POST', `/v1/retailers/${retailerId}/subscription/quotes`, body));
    });

  const goToCheckout = (result: { status: string; redirectUrl: string | null }) => {
    if (result.redirectUrl && result.status === 'pending') window.location.assign(result.redirectUrl);
  };

  const commit = () =>
    action.run(async () => {
      if (!quote) return;
      const result = await call<{ status: string; redirectUrl: string | null }>(
        'POST',
        `/v1/retailers/${retailerId}/subscription/changes`,
        { quoteId: quote.quoteId },
        { 'idempotency-key': keyFor('change') },
      );
      goToCheckout(result);
      setQuote(null);
      await reload();
    });

  const pay = (invoiceId: string) =>
    action.run(async () => {
      const result = await call<{ status: string; redirectUrl: string | null }>(
        'POST',
        `/v1/retailers/${retailerId}/invoices/${invoiceId}/pay`,
        undefined,
        { 'idempotency-key': keyFor(`pay:${invoiceId}`) },
      );
      goToCheckout(result);
      await reload();
    });

  const termLabel = (term: number) => (term === 1 ? text('sub.month') : text('sub.months', { count: term }));
  const select = (
    key: keyof typeof choice,
    options: { value: string | number; label: string }[],
    label: MessageKey,
  ) => (
    <div className="field">
      <label htmlFor={`choice-${key}`}>{text(label)}</label>
      <select
        id={`choice-${key}`}
        value={String(choice[key])}
        onChange={(event) =>
          setChoice({
            ...choice,
            [key]: typeof choice[key] === 'number' ? Number(event.target.value) : event.target.value,
          })
        }
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
  const planOptions = (filter: (plan: string) => boolean) =>
    PLANS.filter(filter).map((plan) => ({ value: plan, label: text(`plan.${plan}` as MessageKey) }));
  const termOptions = (terms: number[]) => terms.map((term) => ({ value: term, label: termLabel(term) }));

  return (
    <>
      <h1>{text('sub.title')}</h1>
      {notice && (
        <p className="alert alert-info" role="status">
          {notice}
        </p>
      )}
      <ErrorNote error={action.error} />
      {sub?.banners.paymentPendingConfirmation && (
        <p className="alert alert-warning">{text('dash.banner.pending')}</p>
      )}
      {sub?.banners.frozen && !sub.banners.paymentPendingConfirmation && (
        <p className="alert alert-error">{text('dash.banner.frozen')}</p>
      )}

      {view && !sub && (
        <section className="card" aria-labelledby="choose-title">
          <h2 id="choose-title" style={{ marginBlockStart: 0 }}>
            {text('sub.choose')}
          </h2>
          <p className="muted">{text('sub.chooseText')}</p>
          <div className="grid-2">
            {select(
              'plan',
              planOptions(() => true),
              'sub.plan',
            )}
            {select('term', termOptions([1, 3, 12]), 'sub.term')}
          </div>
          <fieldset className="field" style={{ border: 'none', padding: 0 }}>
            <legend>{text('sub.renewalChoice')}</legend>
            {(['manual', 'automatic'] as const).map((mode) => (
              <label key={mode} className="checkbox">
                <input
                  type="radio"
                  name="renewal"
                  value={mode}
                  checked={choice.renewalMode === mode}
                  disabled={mode === 'automatic' && !view.automaticRenewalOffered}
                  onChange={() => setChoice({ ...choice, renewalMode: mode })}
                />
                <span>{text(`sub.renewal.${mode}` as MessageKey)}</span>
              </label>
            ))}
            {!view.automaticRenewalOffered && (
              <span className="small muted">{text('sub.renewal.unavailable')}</span>
            )}
          </fieldset>
          <button
            type="button"
            className="button button-primary"
            disabled={action.busy}
            onClick={() =>
              void post('/subscription/plan', {
                plan: choice.plan,
                term: choice.term,
                renewalMode: choice.renewalMode,
              })
            }
          >
            {text('common.save')}
          </button>
        </section>
      )}

      {view && sub && (
        <div className="stack">
          <SubscriptionSummary
            locale={locale}
            plan={sub.plan}
            term={sub.term}
            status={sub.status}
            paidThrough={sub.paidThrough}
            renewalTotalMinor={sub.renewal?.totalMinor ?? null}
            renewalMode={sub.renewalMode}
            currency={currency}
          />
          {sub.cancelAtPeriodEnd && (
            <p className="alert alert-info">
              {text('sub.cancelled', { date: formatDate(locale, sub.paidThrough) })}
            </p>
          )}
          {sub.scheduledPlan && (
            <p className="alert alert-info">
              {text('sub.scheduledPlan', {
                plan: text(`plan.${sub.scheduledPlan}` as MessageKey),
                date: formatDate(locale, sub.paidThrough),
              })}
            </p>
          )}
          {view.accountCreditMinor > 0 && (
            <p className="small">
              {text('sub.credit')}: <strong className="ltr">{fmt(view.accountCreditMinor)}</strong>
            </p>
          )}

          <section aria-labelledby="shops-title">
            <h2 id="shops-title">{text('sub.shops')}</h2>
            <div className="table-scroll">
              <table className="data">
                <tbody>
                  {view.shops.map((slot) => (
                    <tr key={slot.slotId}>
                      <td>{text(slot.kind === 'included' ? 'sub.slot.included' : 'sub.slot.addon')}</td>
                      <td>
                        {slot.shop?.name ?? <span className="muted">{text('sub.slot.unassigned')}</span>}
                      </td>
                      <td>{text(`sub.slot.status.${slot.status}` as MessageKey)}</td>
                      <td>
                        {slot.kind === 'addon' && slot.status === 'active' && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => void post(`/subscription/slots/${slot.slotId}/remove`)}
                          >
                            {text('sub.remove')}
                          </button>
                        )}
                        {slot.status === 'removal_scheduled' && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => void post(`/subscription/slots/${slot.slotId}/keep`)}
                          >
                            {text('sub.keepShop')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {['active', 'frozen'].includes(sub.status) && (
            <section className="card" aria-labelledby="actions-title">
              <h2 id="actions-title" style={{ marginBlockStart: 0 }}>
                {text('sub.actions')}
              </h2>
              <div className="toolbar">
                <div className="field">
                  <label htmlFor="count">{text('sub.count')}</label>
                  <input
                    id="count"
                    type="number"
                    min={1}
                    max={50}
                    value={choice.count}
                    dir="ltr"
                    onChange={(event) => setChoice({ ...choice, count: Number(event.target.value) })}
                  />
                </div>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={action.busy}
                  onClick={() => void requestQuote({ kind: 'addon', count: choice.count })}
                >
                  {text('sub.addShop')}
                </button>
              </div>
              <div className="toolbar">
                {select('extend', termOptions([3, 12]), 'sub.term')}
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={action.busy}
                  onClick={() => void requestQuote({ kind: 'extension', term: choice.extend })}
                >
                  {text('sub.extend')}
                </button>
              </div>
              {sub.plan !== 'platinum' && (
                <div className="toolbar">
                  {select(
                    'upgradePlan',
                    planOptions((plan) => (RANK[plan] ?? 0) > (RANK[sub.plan] ?? 0)),
                    'sub.plan',
                  )}
                  {select('upgradeTerm', termOptions([1, 3, 12]), 'sub.term')}
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={action.busy}
                    onClick={() =>
                      void requestQuote({
                        kind: 'upgrade',
                        plan:
                          (RANK[choice.upgradePlan] ?? 0) > (RANK[sub.plan] ?? 0)
                            ? choice.upgradePlan
                            : (PLANS[RANK[sub.plan] ?? 0] ?? 'platinum'),
                        term: choice.upgradeTerm,
                      })
                    }
                  >
                    {text('sub.upgrade')}
                  </button>
                </div>
              )}
              {sub.plan !== 'basic' && !sub.scheduledPlan && (
                <div className="toolbar">
                  {select(
                    'downgrade',
                    planOptions((plan) => (RANK[plan] ?? 0) < (RANK[sub.plan] ?? 0)),
                    'sub.plan',
                  )}
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={action.busy}
                    onClick={() =>
                      void post('/subscription/downgrade', {
                        plan:
                          (RANK[choice.downgrade] ?? 0) < (RANK[sub.plan] ?? 0) ? choice.downgrade : 'basic',
                      })
                    }
                  >
                    {text('sub.downgrade')}
                  </button>
                </div>
              )}
              <div className="row" style={{ marginBlockStart: 'var(--space-4)' }}>
                {sub.scheduledPlan && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => void post('/subscription/keep-plan')}
                  >
                    {text('sub.keepPlan')}
                  </button>
                )}
                {sub.cancelAtPeriodEnd ? (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => void post('/subscription/keep')}
                  >
                    {text('sub.keepSubscription')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => void post('/subscription/cancel')}
                  >
                    {text('sub.cancel')}
                  </button>
                )}
                {view.automaticRenewalOffered && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() =>
                      void post('/subscription/renewal-mode', {
                        mode: sub.renewalMode === 'automatic' ? 'manual' : 'automatic',
                      })
                    }
                  >
                    {text(sub.renewalMode === 'automatic' ? 'sub.renewal.manual' : 'sub.renewal.automatic')}
                  </button>
                )}
              </div>
            </section>
          )}

          {quote && (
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
                <dd>
                  {view.market?.tax_confirmed ? fmt(quote.totals.taxMinor) : text('sub.quote.taxUnconfirmed')}
                </dd>
                <dt>{text('sub.quote.newDate')}</dt>
                <dd>{formatDate(locale, quote.newPaidThrough)}</dd>
                <dt>{text('sub.quote.renewalTotal')}</dt>
                <dd className="ltr">{fmt(quote.renewalTotalMinor)}</dd>
              </dl>
              <p className="total" style={{ marginBlock: 'var(--space-4) var(--space-2)' }}>
                {text('sub.quote.due')}: <span className="ltr">{fmt(quote.totals.totalMinor)}</span>
              </p>
              {quote.totals.excessCreditMinor > 0 && (
                <p className="small">
                  {text('sub.quote.excess', { amount: fmt(quote.totals.excessCreditMinor) })}
                </p>
              )}
              <p className="small muted">
                {text('sub.quote.expires', { time: new Date(quote.expiresAt).toLocaleTimeString(locale) })}
              </p>
              <div className="row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={action.busy}
                  onClick={() => void commit()}
                >
                  {text('sub.payAndConfirm', { amount: fmt(quote.totals.totalMinor) })}
                </button>
                <button type="button" className="button button-secondary" onClick={() => setQuote(null)}>
                  {text('common.cancel')}
                </button>
              </div>
            </section>
          )}

          <section aria-labelledby="invoices-title">
            <h2 id="invoices-title">{text('sub.invoices')}</h2>
            <div className="table-scroll">
              <table className="data">
                <tbody>
                  {view.invoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td className="mono" dir="ltr">
                        {invoice.reference}
                      </td>
                      <td>{formatDate(locale, invoice.createdAt)}</td>
                      <td className="ltr">{money(locale, invoice.totalMinor, invoice.currency)}</td>
                      <td>
                        <span
                          className={`chip ${invoice.status === 'paid' ? 'chip-success' : invoice.status === 'open' ? 'chip-warning' : 'chip-neutral'}`}
                        >
                          {text(`sub.invoice.${invoice.status}` as MessageKey)}
                        </span>
                      </td>
                      <td>
                        {invoice.status === 'open' && !sub.banners.paymentPendingConfirmation && (
                          <button
                            type="button"
                            className="button button-primary button-small"
                            disabled={action.busy}
                            onClick={() => void pay(invoice.id)}
                          >
                            {text('sub.pay')}
                          </button>
                        )}
                        {invoice.bankTransferEligible && (
                          <p className="small muted">
                            {text('sub.bankTransfer', { reference: invoice.reference })}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="payments-title">
            <h2 id="payments-title">{text('sub.payments')}</h2>
            <div className="table-scroll">
              <table className="data">
                <tbody>
                  {view.payments.map((payment) => (
                    <tr key={payment.id}>
                      <td>{formatDate(locale, payment.createdAt)}</td>
                      <td className="ltr">{money(locale, payment.amountMinor, payment.currency)}</td>
                      <td>{text(`sub.payment.${payment.status}` as MessageKey)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {view.refunds.length > 0 && (
            <section aria-labelledby="refunds-title">
              <h2 id="refunds-title">{text('sub.refunds')}</h2>
              <div className="table-scroll">
                <table className="data">
                  <tbody>
                    {view.refunds.map((refund) => (
                      <tr key={refund.id}>
                        <td>{formatDate(locale, refund.createdAt)}</td>
                        <td className="ltr">{money(locale, refund.amountMinor, refund.currency)}</td>
                        <td>
                          <span
                            className={`chip ${refund.status === 'succeeded' ? 'chip-success' : refund.status === 'failed' ? 'chip-error' : 'chip-info'}`}
                          >
                            {text(`sub.refund.${refund.status}` as MessageKey)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
