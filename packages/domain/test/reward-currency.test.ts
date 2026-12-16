import { describe, expect, it } from 'vitest';
import {
  SPEND_CURRENCIES,
  earningRuleOf,
  rewardCurrencyMismatch,
  snapshotProblems,
  termsProblems,
  zonedToUtc,
  type EarningRule,
  type PointsEarning,
  type ProgramTerms,
  type Reward,
  type SpendCurrency,
  type VisitEarning,
} from '../src/index.js';

/**
 * Business-flow revision R15 (owner decisions 34 and 35): a Visit Card or Spend Target pays a
 * fixed monetary reward in its spend currency. An item Stamp Card has no spend currency, so its
 * fixed reward may use any supported currency; item and percentage rewards carry none. The rule
 * applies to authoring (`termsProblems`) and never to stored version snapshots, so a program
 * published before it stays valid history. On c10b7f1 `termsProblems` accepted every mixed pair.
 */
const BEIRUT = 'Asia/Beirut';
const schedule = { timeZone: BEIRUT, startDate: '2027-06-15', endDate: '2027-07-15', endCutoff: '22:00' };

const visits = (currency: SpendCurrency): VisitEarning => ({
  mechanic: 'visits',
  threshold: 5,
  currency,
  minSpendMinor: currency === 'USD' ? 500 : 450_000,
});
const points = (currency: SpendCurrency): PointsEarning => ({
  mechanic: 'points',
  threshold: 100,
  currency,
  unitMinor: currency === 'USD' ? 100 : 10_000,
  pointsPerUnit: 1,
});
const stamps: EarningRule = {
  mechanic: 'stamps',
  threshold: 10,
  stampsPerItem: 1,
  qualifyingItem: 'Coffee cup',
};
type FixedReward = Extract<Reward, { amountMinor: number }>;
const fixed = (currency: SpendCurrency): FixedReward => ({
  kind: 'discount',
  description: 'Off',
  amountMinor: currency === 'USD' ? 250 : 100_000,
  currency,
});
const item: Reward = { kind: 'item', description: 'Free coffee' };
const percent: Reward = { kind: 'discount', description: '15% off', percent: 15 };

const terms = (earning: EarningRule, reward: Reward): ProgramTerms => ({
  name: 'Card',
  description: '',
  emblem: 'gift',
  earning,
  reward,
  sharing: 'sharing',
  returnPolicy: 'honor_until_deadline',
  schedule,
});

const PAIRS: [SpendCurrency, SpendCurrency][] = [
  ['USD', 'USD'],
  ['LBP', 'LBP'],
  ['USD', 'LBP'],
  ['LBP', 'USD'],
];

describe('R15: spend programs pay a fixed reward in their spend currency', () => {
  for (const [label, rule] of [
    ['Visit Card', visits],
    ['Spend Target', points],
  ] as const) {
    it.each(PAIRS)(`${label}: %s spend, %s fixed reward`, (spend, rewardCurrency) => {
      const problems = termsProblems(terms(rule(spend), fixed(rewardCurrency)));
      if (spend === rewardCurrency) {
        expect(problems).toEqual([]);
        expect(rewardCurrencyMismatch(rule(spend), fixed(rewardCurrency))).toBe(false);
      } else {
        // One stable problem, and nothing else: the amounts themselves are valid.
        expect(problems).toEqual(['reward_currency_mismatch']);
        expect(rewardCurrencyMismatch(rule(spend), fixed(rewardCurrency))).toBe(true);
      }
    });
  }

  it.each(SPEND_CURRENCIES)('Stamp Card: a fixed %s reward is valid (no spend currency)', (currency) => {
    expect(termsProblems(terms(stamps, fixed(currency)))).toEqual([]);
    expect(rewardCurrencyMismatch(stamps, fixed(currency))).toBe(false);
  });

  it('item rewards and percentage rewards carry no currency, for every mechanic', () => {
    for (const earning of [stamps, visits('USD'), visits('LBP'), points('USD'), points('LBP')]) {
      for (const reward of [item, percent]) {
        expect(termsProblems(terms(earning, reward)), `${earning.mechanic} ${reward.description}`).toEqual(
          [],
        );
        expect(rewardCurrencyMismatch(earning, reward)).toBe(false);
      }
    }
  });

  it('an unsupported currency is reported as before, never as a mismatch', () => {
    const eur = 'EUR' as SpendCurrency;
    expect(termsProblems(terms(visits(eur), fixed('USD')))).toEqual(['currency_unsupported']);
    expect(termsProblems(terms(points('USD'), { ...fixed('USD'), currency: eur }))).toEqual([
      'reward_amount_invalid',
    ]);
    expect(termsProblems(terms(points(eur), { ...fixed('USD'), currency: eur }))).toEqual([
      'currency_unsupported',
      'reward_amount_invalid',
    ]);
    expect(rewardCurrencyMismatch(visits(eur), fixed('USD'))).toBe(false);
  });

  it('keeps amount validation separate: an invalid amount and a mismatch are both named, in order', () => {
    expect(termsProblems(terms(visits('USD'), { ...fixed('LBP'), amountMinor: 0 }))).toEqual([
      'reward_amount_invalid',
      'reward_currency_mismatch',
    ]);
    expect(termsProblems(terms(visits('USD'), { ...fixed('USD'), amountMinor: 0 }))).toEqual([
      'reward_amount_invalid',
    ]);
    expect(termsProblems(terms({ ...visits('LBP'), minSpendMinor: 0 }, fixed('USD')))).toEqual([
      'min_spend_invalid',
      'reward_currency_mismatch',
    ]);
    // The problem comes after the reward's own problems and before the sharing and schedule ones.
    expect(termsProblems({ ...terms(points('LBP'), fixed('USD')), sharing: 'nobody' as 'sharing' })).toEqual([
      'reward_currency_mismatch',
      'sharing_unknown',
    ]);
  });

  it('compares currency codes only: no amount is converted or rescaled', () => {
    const lbp100k: Reward = { kind: 'discount', description: 'Off', amountMinor: 100_000, currency: 'LBP' };
    const before = JSON.stringify(lbp100k);
    expect(termsProblems(terms(visits('USD'), lbp100k))).toEqual(['reward_currency_mismatch']);
    expect(JSON.stringify(lbp100k)).toBe(before);
  });
});

describe('R15 is not applied to stored history', () => {
  it('a version snapshot published before R15 with mixed currencies stays valid', () => {
    for (const [spend, rewardCurrency] of [
      ['USD', 'LBP'],
      ['LBP', 'USD'],
    ] as const) {
      for (const rule of [visits, points]) {
        const program = terms(rule(spend), fixed(rewardCurrency));
        const snapshot = JSON.parse(JSON.stringify(program)) as unknown;
        const endsAt = zonedToUtc(schedule.endDate, schedule.endCutoff, BEIRUT);
        expect(snapshotProblems(snapshot, program, endsAt)).toEqual([]);
        expect(earningRuleOf(program.earning)).toEqual(program.earning);
        // The authoring rule would refuse the same terms as a new draft.
        expect(termsProblems(program)).toEqual(['reward_currency_mismatch']);
      }
    }
  });
});
