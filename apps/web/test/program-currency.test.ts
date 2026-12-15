import { describe, expect, it } from 'vitest';
import {
  amountProblems,
  currencyOf,
  emptyForm,
  formFromTerms,
  requestOf,
  termsOfForm,
  withEarningCurrency,
  type Builder,
  type FormState,
  type ProgramView,
} from '../components/dashboard/programs/model';

/**
 * MI-02 (owner decision 33): every monetary field of the program builder keeps its own stored
 * currency. A fixed discount has its own currency (`Reward.currency`), separate from a spend
 * program's earning currency; opening a draft and saving it unchanged sends exactly the stored
 * minor units and currencies. On 6be78ad the form read the discount in one shared currency (USD for
 * stamp cards, the spend currency otherwise), so a stored LBP 100,000 stamp-card discount was sent
 * as USD 100,000.00 (10,000,000 minor units).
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
  today: '2026-12-15T10:00:00.000Z',
};

const stored = (earning: Terms['earning'], reward: Terms['reward']): ProgramView =>
  ({
    id: 'p1',
    brand: { id: 'b1', name: 'Cedar Cup' },
    status: 'draft',
    phase: 'draft',
    template: 'visit_card',
    draftRevision: 3,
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
const fixed = (amountMinor: number, currency: 'USD' | 'LBP') =>
  ({ kind: 'discount', description: 'Off', amountMinor, currency }) as const;

/** Every stored monetary configuration the contracts accept (terms.ts: termsProblems). */
const CONFIGURATIONS: [string, Terms['earning'], Terms['reward']][] = [
  ['stamp card, fixed USD 5.00', stamps, fixed(500, 'USD')],
  ['stamp card, fixed LBP 100,000 (the reported defect)', stamps, fixed(100_000, 'LBP')],
  ['stamp card, fixed USD 0.07', stamps, fixed(7, 'USD')],
  [
    'visit card USD 5.00, fixed USD 2.50',
    { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
    fixed(250, 'USD'),
  ],
  [
    'visit card LBP 450,000, fixed LBP 100,000',
    { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
    fixed(100_000, 'LBP'),
  ],
  [
    'visit card USD 12.34, fixed LBP 100,000',
    { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 1_234 },
    fixed(100_000, 'LBP'),
  ],
  [
    'visit card LBP 450,000, fixed USD 12.34',
    { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
    fixed(1_234, 'USD'),
  ],
  [
    'spend target USD 1.00, fixed USD 10.00',
    { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    fixed(1_000, 'USD'),
  ],
  [
    'spend target LBP 10,000, fixed LBP 50,000',
    { mechanic: 'points', threshold: 100, currency: 'LBP', unitMinor: 10_000, pointsPerUnit: 2 },
    fixed(50_000, 'LBP'),
  ],
  [
    'spend target LBP 10,000, fixed USD 12.34',
    { mechanic: 'points', threshold: 100, currency: 'LBP', unitMinor: 10_000, pointsPerUnit: 2 },
    fixed(1_234, 'USD'),
  ],
  [
    'spend target USD 1.50, fixed LBP 1,000,000',
    { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 150, pointsPerUnit: 1 },
    fixed(1_000_000, 'LBP'),
  ],
  [
    'visit card LBP, percentage reward',
    { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
    { kind: 'discount', description: 'Off', percent: 15 },
  ],
  [
    'spend target USD, item reward',
    { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    { kind: 'item', description: 'Gift' },
  ],
];

describe('MI-02: an unchanged edit sends the stored amounts and currencies exactly', () => {
  for (const locale of ['en', 'ar'] as const) {
    it.each(CONFIGURATIONS)(`${locale}: %s`, (_name, earning, reward) => {
      const form = formFromTerms(stored(earning, reward), locale);
      expect(amountProblems(form)).toEqual({});
      const body = requestOf(form);
      expect(body?.earning).toEqual(earning);
      expect(body?.reward).toEqual(reward);
      // The preview shows the same terms the request carries.
      expect(termsOfForm(form)?.reward).toEqual(reward);
    });
  }
});

describe('MI-02: each monetary field is prefilled, labelled and validated in its own currency', () => {
  it('a stamp card LBP 100,000 discount stays LBP: whole number, never USD', () => {
    const program = stored(stamps, fixed(100_000, 'LBP'));
    const en = formFromTerms(program, 'en');
    const ar = formFromTerms(program, 'ar');
    expect([en.amount, ar.amount]).toEqual(['100000', '100000']);
    for (const form of [en, ar]) {
      expect(currencyOf(form, 'amount')).toBe('LBP');
      expect(form.rewardCurrency).toBe('LBP');
      // Its own currency field is shown: a stamp card has no spend currency to follow.
      expect(form.rewardFollowsSpend).toBe(false);
    }
  });

  it('a stamp card USD 5.00 discount is prefilled with two decimals in each grammar', () => {
    const program = stored(stamps, fixed(500, 'USD'));
    expect(formFromTerms(program, 'en').amount).toBe('5.00');
    expect(formFromTerms(program, 'ar').amount).toBe('5,00');
  });

  it('mixed currencies: the spend amount and the discount use different precision', () => {
    const form = formFromTerms(
      stored(
        { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
        fixed(1_234, 'USD'),
      ),
      'en',
    );
    expect([form.minSpend, form.amount]).toEqual(['450000', '12.34']);
    expect([currencyOf(form, 'minSpend'), currencyOf(form, 'amount')]).toEqual(['LBP', 'USD']);
    expect(form.rewardFollowsSpend).toBe(false);
    // Decimals are refused in the LBP spend field and accepted in the USD discount field.
    const typed = { ...form, minSpend: '4.50', amount: '4.50' };
    expect(amountProblems(typed)).toEqual({ minSpend: 'precision' });
    expect(requestOf(typed)).toBeNull();
    expect(requestOf({ ...form, amount: '4.50' })?.reward).toEqual(fixed(450, 'USD'));
    // A whole LBP discount amount typed into a USD field reads as USD, as labelled; never LBP.
    expect(amountProblems({ ...form, amount: '450.000' })).toEqual({ amount: 'precision' });
  });

  it('Arabic: the USD spend unit takes "," decimals; the LBP discount takes "." groups', () => {
    const form = formFromTerms(
      stored(
        { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 150, pointsPerUnit: 1 },
        fixed(1_000_000, 'LBP'),
      ),
      'ar',
    );
    expect([form.unit, form.amount]).toEqual(['1,50', '1000000']);
    const edited = { ...form, unit: '٢٫٥٠', amount: '1.500.000' };
    const body = requestOf(edited);
    expect(body?.earning).toMatchObject({ currency: 'USD', unitMinor: 250 });
    expect(body?.reward).toEqual(fixed(1_500_000, 'LBP'));
    expect(amountProblems({ ...form, amount: '1.500,5' })).toEqual({ amount: 'precision' });
    expect(amountProblems({ ...form, unit: '2.50' })).toEqual({ unit: 'malformed' });
  });

  it('a spend program whose discount is in the spend currency keeps one currency choice', () => {
    const form = formFromTerms(
      stored(
        { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
        fixed(100_000, 'LBP'),
      ),
      'en',
    );
    expect(form.rewardFollowsSpend).toBe(true);
    expect([currencyOf(form, 'minSpend'), currencyOf(form, 'amount')]).toEqual(['LBP', 'LBP']);
  });
});

describe('MI-02: currencies change only by an explicit choice', () => {
  it('choosing the spend currency never changes a discount that has its own currency', () => {
    const form = formFromTerms(
      stored(
        { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
        fixed(100_000, 'LBP'),
      ),
      'en',
    );
    const changed = withEarningCurrency({ ...form, minSpend: '450000' }, 'LBP');
    expect(changed.rewardCurrency).toBe('LBP');
    expect(requestOf(changed)?.reward).toEqual(fixed(100_000, 'LBP'));
    const back = withEarningCurrency(form, 'LBP');
    expect(withEarningCurrency(back, 'USD').rewardCurrency).toBe('LBP');
  });

  it('a stamp card discount is changed only by its own currency field, and the text is not rescaled', () => {
    const form = formFromTerms(stored(stamps, fixed(100_000, 'LBP')), 'en');
    expect(withEarningCurrency(form, 'USD').rewardCurrency).toBe('LBP');
    // The person chooses USD for the discount: the same text now means USD, as the label,
    // format hint and preview show; nothing is converted.
    const usd: FormState = { ...form, rewardCurrency: 'USD' };
    expect(usd.amount).toBe('100000');
    expect(currencyOf(usd, 'amount')).toBe('USD');
    expect(requestOf(usd)?.reward).toEqual(fixed(10_000_000, 'USD'));
    expect(termsOfForm(usd)?.reward).toEqual(fixed(10_000_000, 'USD'));
    // Corrected to the intended USD amount.
    expect(requestOf({ ...usd, amount: '25.00' })?.reward).toEqual(fixed(2_500, 'USD'));
  });

  it('a discount in the spend currency follows the person’s spend currency choice, visibly', () => {
    const form: FormState = {
      ...emptyForm(builder, 'spend_target', 'en'),
      name: 'Points',
      rewardDescription: 'Off',
      rewardKind: 'amount',
      amount: '5.00',
    };
    expect(form.rewardFollowsSpend).toBe(true);
    const lbp = withEarningCurrency(form, 'LBP');
    expect([lbp.earningCurrency, lbp.rewardCurrency]).toEqual(['LBP', 'LBP']);
    // "5.00" is not silently read as LBP 500 or LBP 5: it is refused until rewritten.
    expect(amountProblems(lbp)).toEqual({ amount: 'precision' });
    expect(requestOf(lbp)).toBeNull();
    expect(requestOf({ ...lbp, amount: '50,000' })?.reward).toEqual(fixed(50_000, 'LBP'));
  });

  it('new stamp cards start with a USD discount in its own field', () => {
    const form = emptyForm(builder, 'item_stamp_card', 'ar');
    expect([form.rewardCurrency, form.rewardFollowsSpend]).toEqual(['USD', false]);
  });
});

describe('MI-02: invalid amounts block the request', () => {
  it.each([
    ['en', 'LBP', '100,000.5', 'precision'],
    ['en', 'LBP', '100.000', 'precision'],
    ['ar', 'LBP', '100,000', 'precision'],
    ['ar', 'USD', '5.00', 'malformed'],
    ['en', 'USD', '5,0', 'malformed'],
    ['en', 'USD', 'LBP 5', 'malformed'],
    ['en', 'USD', '', 'empty'],
  ] as const)('%s stamp card discount in %s: %j is refused (%s)', (locale, currency, text, problem) => {
    const form = { ...formFromTerms(stored(stamps, fixed(500, currency)), locale), amount: text };
    expect(amountProblems(form)).toEqual({ amount: problem });
    expect(requestOf(form)).toBeNull();
    expect(termsOfForm(form)).toBeNull();
  });
});
