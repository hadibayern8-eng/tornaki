'use client';

import { formatSpend, type ProgramTerms, type SpendCurrency } from '@tornaki/domain/programs';
import { useDashboard } from '../context';
import { ltr } from './model';

/**
 * The customer terms, in the dashboard language: exactly what a customer reads before buying
 * (screens contract: earning rule, reward, one reward per program, the local cutoff and zone,
 * participating shops, sharing and the return treatment).
 */
export function TermsPreview({ terms, shops }: { terms: ProgramTerms; shops: string[] }) {
  const { text, locale } = useDashboard();
  // Arabic amounts are isolated so "4,50 US$" keeps its order inside Arabic text (decision 22), as
  // the mobile tiles do; English strings are unchanged.
  const money = (minor: number, currency: SpendCurrency) =>
    locale === 'ar' ? ltr(formatSpend(minor, currency, locale)) : formatSpend(minor, currency, locale);
  const earning = terms.earning;
  const reward = terms.reward;
  const rewardText =
    reward.kind === 'item'
      ? reward.description
      : 'percent' in reward
        ? `${reward.description} (${reward.percent}%)`
        : `${reward.description} (${money(reward.amountMinor, reward.currency)})`;
  const earn = () => {
    switch (earning.mechanic) {
      case 'stamps':
        return earning.qualifyingItem
          ? text('prog.preview.earn.stampsItem', {
              perItem: earning.stampsPerItem,
              item: earning.qualifyingItem,
              threshold: earning.threshold,
            })
          : text('prog.preview.earn.stamps', {
              perItem: earning.stampsPerItem,
              threshold: earning.threshold,
            });
      case 'visits':
        return text('prog.preview.earn.visits', {
          min: money(earning.minSpendMinor, earning.currency),
          threshold: earning.threshold,
        });
      case 'points':
        return text('prog.preview.earn.points', {
          points: earning.pointsPerUnit,
          unit: money(earning.unitMinor, earning.currency),
          threshold: earning.threshold,
        });
    }
  };
  return (
    <section className="card preview-terms" aria-labelledby="terms-preview-title">
      <h3 id="terms-preview-title">{text('prog.preview.title')}</h3>
      <p className="preview-name">{terms.name || '—'}</p>
      {terms.description && <p className="muted">{terms.description}</p>}
      <ul>
        <li>{earn()}</li>
        {earning.mechanic === 'points' && (
          <li>
            {text('prog.preview.fullUnits', {
              unit: money(earning.unitMinor, earning.currency),
            })}
          </li>
        )}
        <li>{text('prog.preview.reward', { reward: rewardText })}</li>
        <li>{text('prog.preview.once')}</li>
        <li>
          {text('prog.preview.window', {
            start: ltr(terms.schedule.startDate),
            end: ltr(terms.schedule.endDate),
            cutoff: ltr(terms.schedule.endCutoff),
            zone: ltr(terms.schedule.timeZone),
          })}
        </li>
        <li>{text('prog.preview.shops', { shops: shops.join(locale === 'ar' ? '، ' : ', ') || '—' })}</li>
        <li>{text(terms.sharing === 'sharing' ? 'prog.preview.sharing' : 'prog.preview.exclusive')}</li>
        <li>
          {text(terms.returnPolicy === 'honor_until_deadline' ? 'prog.preview.honor' : 'prog.preview.pause')}
        </li>
      </ul>
    </section>
  );
}
