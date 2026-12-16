import { describe, expect, it } from 'vitest';
import { termsProblems } from '@tornaki/domain/programs';
import { CATALOGS, errorMessage, t } from '@tornaki/i18n';
import {
  currencyOf,
  emptyForm,
  formFromTerms,
  requestOf,
  rewardCurrencyConflict,
  termsOfForm,
  withEarningCurrency,
  type Builder,
  type FormState,
  type ProgramView,
} from '../components/dashboard/programs/model';

/**
 * Business-flow revision R15 in the program builder (owner decision 35): a Visit Card or Spend
 * Target pays a fixed discount in its spend currency. New spend programs have one currency choice;
 * a draft stored before R15 with another discount currency opens exactly as stored (MI-02, owner
 * decision 33), is explained and cannot be sent until the person chooses the currency and amount.
 * Nothing is converted. The rule is the domain's (`rewardCurrencyMismatch`), so the form and the
 * API (`termsProblems`) agree.
 */
type Terms = ProgramView['terms'];

const builder: Builder = {
  canPublish: true,
  brands: [
    {
      id: 'b1',
      name: 'Cedar Cup',
      shops: [{ id: 's1', name: 'Shop 1', timeZone: 'Asia/Beirut', verified: true }],
    },
  ],
  templates: [],
  currencies: ['USD', 'LBP'],
  paidThrough: null,
  contact: null,
  today: '2026-12-16T10:00:00.000Z',
};

const stored = (earning: Terms['earning'], reward: Terms['reward']): ProgramView =>
  ({
    id: 'p1',
    brand: { id: 'b1', name: 'Cedar Cup' },
    status: 'draft',
    phase: 'draft',
    template: earning.mechanic === 'stamps' ? 'item_stamp_card' : 'visit_card',
    draftRevision: 2,
    currentVersion: null,
    terms: {
      name: 'Card',
      description: '',
      emblem: 'gift',
      earning,
      reward,
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: {
        timeZone: 'Asia/Beirut',
        startDate: '2026-12-20',
        endDate: '2027-01-20',
        endCutoff: '22:00',
      },
    },
    shops: [{ id: 's1', name: 'Shop 1' }],
    startsAt: '',
    endsAt: '',
  }) as ProgramView;

const stamps = { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' } as const;
const visitsUsd = { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 } as const;
const visitsLbp = { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 } as const;
const pointsLbp = {
  mechanic: 'points',
  threshold: 100,
  currency: 'LBP',
  unitMinor: 10_000,
  pointsPerUnit: 2,
} as const;
const fixed = (amountMinor: number, currency: 'USD' | 'LBP') =>
  ({ kind: 'discount', description: 'Off', amountMinor, currency }) as const;

const newSpend = (template: 'visit_card' | 'spend_target', locale: 'en' | 'ar'): FormState => ({
  ...emptyForm(builder, template, locale),
  name: 'Card',
  rewardDescription: 'Off',
  rewardKind: 'amount',
});

describe('R15: new spend programs use one currency', () => {
  it('a new USD Visit Card sends a USD discount; the discount follows the spend currency', () => {
    const form = { ...newSpend('visit_card', 'en'), minSpend: '5.00', amount: '2.50' };
    expect(form.rewardFollowsSpend).toBe(true);
    expect(rewardCurrencyConflict(form)).toBe(false);
    const body = requestOf(form);
    expect(body?.earning).toMatchObject({ currency: 'USD', minSpendMinor: 500 });
    expect(body?.reward).toEqual(fixed(250, 'USD'));
    expect(termsProblems(termsOfForm(form) as Terms)).toEqual([]);
  });

  it('a new LBP Spend Target sends an LBP discount (Arabic grammar)', () => {
    const form = {
      ...withEarningCurrency(newSpend('spend_target', 'ar'), 'LBP'),
      unit: '10.000',
      amount: '50.000',
    };
    expect([form.earningCurrency, form.rewardCurrency]).toEqual(['LBP', 'LBP']);
    expect(rewardCurrencyConflict(form)).toBe(false);
    const body = requestOf(form);
    expect(body?.earning).toMatchObject({ currency: 'LBP', unitMinor: 10_000 });
    expect(body?.reward).toEqual(fixed(50_000, 'LBP'));
  });

  it('no sequence of spend currency choices can split a new spend program', () => {
    let form = newSpend('visit_card', 'en');
    for (const currency of ['LBP', 'USD', 'LBP'] as const) {
      form = withEarningCurrency(form, currency);
      expect(rewardCurrencyConflict(form)).toBe(false);
      expect(currencyOf(form, 'amount')).toBe(currency);
    }
  });
});

describe('R15: an existing valid draft stays editable', () => {
  it.each(['en', 'ar'] as const)(
    '%s: an LBP Visit Card with an LBP discount opens and saves unchanged',
    (locale) => {
      const form = formFromTerms(stored(visitsLbp, fixed(100_000, 'LBP')), locale);
      expect(rewardCurrencyConflict(form)).toBe(false);
      expect(form.rewardFollowsSpend).toBe(true);
      expect(requestOf(form)?.reward).toEqual(fixed(100_000, 'LBP'));
    },
  );
});

describe('R15: a mixed-currency draft stored before the rule', () => {
  const program = stored(visitsUsd, fixed(100_000, 'LBP'));

  it.each(['en', 'ar'] as const)(
    '%s: opens with its stored currencies and exact amounts, flagged',
    (locale) => {
      const form = formFromTerms(program, locale);
      // Never silently replaced: the discount stays LBP 100,000 beside a USD 5.00 minimum.
      expect([form.earningCurrency, form.rewardCurrency]).toEqual(['USD', 'LBP']);
      expect(form.amount).toBe('100000');
      expect(form.minSpend).toBe(locale === 'en' ? '5.00' : '5,00');
      expect(form.rewardFollowsSpend).toBe(false);
      expect(rewardCurrencyConflict(form)).toBe(true);
      // The preview and the mapped terms show exactly what is stored; the server would refuse it.
      expect(termsOfForm(form)?.reward).toEqual(fixed(100_000, 'LBP'));
      expect(termsProblems(termsOfForm(form) as Terms)).toEqual(['reward_currency_mismatch']);
    },
  );

  it('is corrected only by an explicit choice; the amount is never converted or rescaled', () => {
    const form = formFromTerms(program, 'en');
    // Choosing USD for the discount: the same text now reads as USD, as the label shows.
    const usd: FormState = { ...form, rewardCurrency: 'USD' };
    expect(rewardCurrencyConflict(usd)).toBe(false);
    expect(currencyOf(usd, 'amount')).toBe('USD');
    expect(requestOf(usd)?.reward).toEqual(fixed(10_000_000, 'USD'));
    // The person then enters the intended amount, which is sent exactly.
    const corrected = { ...usd, amount: '25.00' };
    expect(requestOf(corrected)?.reward).toEqual(fixed(2_500, 'USD'));
    expect(termsProblems(termsOfForm(corrected) as Terms)).toEqual([]);
  });

  it('can also be corrected by choosing the spend currency; the discount keeps its LBP amount', () => {
    const form = formFromTerms(program, 'en');
    const lbp = { ...withEarningCurrency(form, 'LBP'), minSpend: '450,000' };
    expect(rewardCurrencyConflict(lbp)).toBe(false);
    expect(requestOf(lbp)?.earning).toMatchObject({ currency: 'LBP', minSpendMinor: 450_000 });
    expect(requestOf(lbp)?.reward).toEqual(fixed(100_000, 'LBP'));
  });

  it('reappears if the spend currency is changed back', () => {
    const corrected = { ...formFromTerms(program, 'en'), rewardCurrency: 'USD' as const };
    expect(rewardCurrencyConflict(withEarningCurrency(corrected, 'LBP'))).toBe(true);
  });

  it('a Spend Target LBP with a USD 12.34 discount is flagged too, its minor units preserved', () => {
    const form = formFromTerms(stored(pointsLbp, fixed(1_234, 'USD')), 'ar');
    expect([form.unit, form.amount]).toEqual(['10000', '12,34']);
    expect(rewardCurrencyConflict(form)).toBe(true);
    expect(requestOf(form)?.reward).toEqual(fixed(1_234, 'USD'));
  });

  it('switching the reward to an item or a percentage resolves it: those carry no currency', () => {
    const form = formFromTerms(program, 'en');
    expect(rewardCurrencyConflict({ ...form, rewardKind: 'item' })).toBe(false);
    expect(rewardCurrencyConflict({ ...form, rewardKind: 'percent' })).toBe(false);
  });
});

describe('R15: Stamp Cards, item and percentage rewards are unaffected', () => {
  it.each(['USD', 'LBP'] as const)('a Stamp Card fixed %s discount is valid', (currency) => {
    const form = formFromTerms(stored(stamps, fixed(currency === 'USD' ? 500 : 100_000, currency)), 'en');
    expect(rewardCurrencyConflict(form)).toBe(false);
    expect(termsProblems(termsOfForm(form) as Terms)).toEqual([]);
    expect(rewardCurrencyConflict(emptyForm(builder, 'item_stamp_card', 'en'))).toBe(false);
  });

  it('item and percentage rewards on spend programs', () => {
    for (const reward of [
      { kind: 'item', description: 'Gift' },
      { kind: 'discount', description: 'Off', percent: 15 },
    ] as const) {
      const form = formFromTerms(stored(visitsLbp, reward), 'en');
      expect(rewardCurrencyConflict(form)).toBe(false);
      expect(termsProblems(termsOfForm(form) as Terms)).toEqual([]);
    }
  });
});

describe('R15: messages in English and Arabic', () => {
  it('explains the rule without codes and without suggesting conversion', () => {
    const en = t('en', 'prog.currency.mismatch', { spend: 'USD', reward: 'LBP' });
    expect(en).toContain("The fixed discount must use the same currency as the program's spend condition");
    expect(en).toContain('(USD)');
    expect(en).toContain('in LBP');
    expect(en).toContain('nothing is converted');
    expect(en).not.toMatch(/reward_currency_mismatch|convert it|will be converted/);
    const ar = t('ar', 'prog.currency.mismatch', { spend: 'USD', reward: 'LBP' });
    expect(ar).toContain('يجب أن يكون الخصم الثابت بعملة شرط الإنفاق نفسها في البرنامج');
    expect(ar).toContain('(USD)');
    expect(ar).toContain('لا يُحوَّل أي مبلغ');
    expect(t('ar', 'prog.currency.mismatchDetail', { spend: 'USD', reward: 'LBP' })).toContain('(LBP)');
  });

  it("maps the API's program_invalid problem to a specific message in both languages", () => {
    expect('error.program_invalid.reward_currency_mismatch' in CATALOGS.en).toBe(true);
    expect(errorMessage('en', 'program_invalid.reward_currency_mismatch')).toMatch(
      /^The fixed discount must use the same currency/,
    );
    expect(errorMessage('ar', 'program_invalid.reward_currency_mismatch')).toMatch(
      /^يجب أن يكون الخصم الثابت/,
    );
  });
});
