'use client';

import { useState } from 'react';
import {
  CURRENT_CATALOG,
  PLAN_CODES,
  TERM_MONTHS,
  formatMinor,
  fullTermQuote,
  type PlanCode,
  type TermMonths,
} from '@tornaki/domain/billing';
import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { Check } from '../ui/icons';

const FEATURES: Record<PlanCode, MessageKey[]> = {
  basic: ['plan.basic.f1', 'plan.basic.f2', 'plan.basic.f3', 'plan.basic.f4', 'plan.basic.f5'],
  growth: ['plan.growth.f1', 'plan.growth.f2', 'plan.growth.f3', 'plan.growth.f4'],
  platinum: [
    'plan.platinum.f1',
    'plan.platinum.f2',
    'plan.platinum.f3',
    'plan.platinum.f4',
    'plan.platinum.f5',
  ],
};

/**
 * Plans with the term and additional-shop calculator (docs/ux/screens.md, Public web). Prices
 * come from the versioned catalog in @tornaki/domain, which the database migration mirrors and
 * the server re-computes; they are labelled provisional.
 */
export function Pricing({ locale }: { locale: Locale }) {
  const [term, setTerm] = useState<TermMonths>(12);
  const [shops, setShops] = useState(1);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const money = (minor: number) => formatMinor(minor, CURRENT_CATALOG.currency, locale);

  return (
    <>
      <div className="pricing-controls">
        <div>
          <span className="control-label" id="term-label">
            {text('landing.pricing.term')}
          </span>
          <div className="segmented" role="group" aria-labelledby="term-label">
            {TERM_MONTHS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={term === option}
                onClick={() => setTerm(option)}
              >
                {text(`landing.pricing.term.${option}` as MessageKey)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="control-label" id="shops-label">
            {text('landing.pricing.shops')}
          </span>
          <div className="stepper" role="group" aria-labelledby="shops-label">
            <button
              type="button"
              aria-label={text('landing.pricing.decrease')}
              disabled={shops <= 1}
              onClick={() => setShops(shops - 1)}
            >
              −
            </button>
            <output aria-live="polite" aria-labelledby="shops-label">
              {shops}
            </output>
            <button
              type="button"
              aria-label={text('landing.pricing.increase')}
              disabled={shops >= 50}
              onClick={() => setShops(shops + 1)}
            >
              +
            </button>
          </div>
        </div>
      </div>
      <div className="plans">
        {PLAN_CODES.map((plan) => {
          const quote = fullTermQuote(plan, term, shops);
          return (
            <article
              key={plan}
              className={`plan-card${plan === 'growth' ? ' featured' : ''}`}
              aria-labelledby={`plan-${plan}`}
            >
              <span className="chip chip-info badge-provisional">{text('common.provisional')}</span>
              <h3 id={`plan-${plan}`}>{text(`plan.${plan}` as MessageKey)}</h3>
              <p className="muted" style={{ margin: 0 }}>
                {text(`plan.${plan}.tagline` as MessageKey)}
              </p>
              <p style={{ margin: 0 }} aria-live="polite">
                <span className="price ltr">{money(quote.totalMinor)}</span>{' '}
                <span className="muted">{text(`landing.pricing.per.${term}` as MessageKey)}</span>
              </p>
              <p className="small muted" style={{ margin: 0 }}>
                {quote.addonCount > 0
                  ? text('landing.pricing.breakdown', {
                      count: quote.addonCount,
                      price: money(quote.addonEachMinor),
                    })
                  : text('landing.pricing.included')}
              </p>
              {quote.savingsMinor > 0 && (
                <p className="small" style={{ margin: 0, color: 'var(--color-status-success-text)' }}>
                  {text('landing.pricing.savings', { amount: money(quote.savingsMinor) })}
                </p>
              )}
              <a
                className={`button ${plan === 'growth' ? 'button-primary' : 'button-secondary'}`}
                href={`/${locale}/register/?plan=${plan}&term=${term}`}
              >
                {text('landing.pricing.choose', { plan: text(`plan.${plan}` as MessageKey) })}
              </a>
              <ul className="features">
                {FEATURES[plan].map((feature) => (
                  <li key={feature}>
                    <Check />
                    <span>{text(feature)}</span>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
    </>
  );
}
