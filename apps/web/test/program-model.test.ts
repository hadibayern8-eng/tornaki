import { describe, expect, it } from 'vitest';
import {
  amountProblems,
  emptyForm,
  formFromTerms,
  requestOf,
  termsOfForm,
  type Builder,
  type FormState,
  type ProgramView,
} from '../components/dashboard/programs/model';

/**
 * The program builder's amount fields (docs/architecture/coding.md, "Monetary input"; owner
 * decision 32): what the form sends for what was typed, in each locale and currency. A refused
 * amount yields no request body, so nothing can reach POST or PUT as another amount.
 */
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

const visits = (locale: 'en' | 'ar', patch: Partial<FormState> = {}): FormState => ({
  ...emptyForm(builder, 'visit_card', locale),
  name: 'Card',
  rewardDescription: 'Gift',
  ...patch,
});

const minSpendSent = (form: FormState) => {
  const body = requestOf(form);
  return body && body.earning && 'minSpendMinor' in body.earning ? body.earning.minSpendMinor : null;
};

describe('visit card minimum spend: the exact minor units sent', () => {
  it.each([
    ['en', 'USD', '4.50', 450],
    ['en', 'USD', '1,234.56', 123_456],
    ['ar', 'USD', '4,50', 450],
    ['ar', 'USD', '1.234,56', 123_456],
    ['ar', 'USD', '٤٫٥٠', 450],
    ['en', 'LBP', '450,000', 450_000],
    ['ar', 'LBP', '450.000', 450_000],
    ['ar', 'LBP', '450000', 450_000],
    ['en', 'USD', '0', 0], // a valid zero is sent as zero; the server refuses it (min_spend_invalid)
  ] as const)('%s %s %j → %d', (locale, currency, text, minor) => {
    expect(minSpendSent(visits(locale, { earningCurrency: currency, minSpend: text }))).toBe(minor);
  });

  it.each([
    ['en', 'USD', '4,50', 'malformed'], // was sent as 45000 ($450) on bec2755
    ['en', 'USD', '1,2,3', 'malformed'], // was 12300
    ['en', 'USD', '1 2', 'malformed'], // was 1200
    ['ar', 'USD', '4.50', 'malformed'],
    ['en', 'LBP', '450.000', 'precision'],
    ['ar', 'LBP', '450,000', 'precision'],
    ['en', 'USD', '4.505', 'precision'],
    ['en', 'USD', '-5', 'malformed'],
    ['en', 'USD', '$5', 'malformed'],
    ['en', 'USD', '1e3', 'malformed'],
    ['en', 'USD', '', 'empty'],
  ] as const)('%s %s %j is refused (%s): no request, no preview', (locale, currency, text, problem) => {
    const form = visits(locale, { earningCurrency: currency, minSpend: text });
    expect(amountProblems(form)).toEqual({ minSpend: problem });
    expect(requestOf(form)).toBeNull();
    expect(termsOfForm(form)).toBeNull();
    // The text stays exactly as typed for the person to correct.
    expect(form.minSpend).toBe(text);
  });
});

describe('points unit and reward amount', () => {
  it('reads the unit and the reward amount with the form currency and locale', () => {
    const form: FormState = {
      ...emptyForm(builder, 'spend_target', 'ar'),
      name: 'Points',
      rewardDescription: 'Discount',
      unit: '1,50',
      rewardKind: 'amount',
      amount: '1.000,00',
    };
    const body = requestOf(form);
    expect(body?.earning).toMatchObject({ mechanic: 'points', currency: 'USD', unitMinor: 150 });
    expect(body?.reward).toMatchObject({ kind: 'discount', amountMinor: 100_000, currency: 'USD' });
  });

  it('refuses the request when the reward amount is unreadable, never sending null or zero', () => {
    const form: FormState = {
      ...emptyForm(builder, 'item_stamp_card', 'en'),
      rewardKind: 'amount',
      amount: '5,0',
    };
    expect(amountProblems(form)).toEqual({ amount: 'malformed' });
    expect(requestOf(form)).toBeNull();
  });

  it('ignores the reward amount field when the reward is not an amount', () => {
    const form: FormState = {
      ...emptyForm(builder, 'item_stamp_card', 'en'),
      rewardKind: 'percent',
      amount: 'x',
    };
    expect(amountProblems(form)).toEqual({});
    expect(requestOf(form)?.reward).toMatchObject({ kind: 'discount', percent: 10 });
  });
});

describe('editing and languages', () => {
  const program = (
    earning: ProgramView['terms']['earning'],
    reward: ProgramView['terms']['reward'],
  ): ProgramView =>
    ({
      id: 'p1',
      brand: { id: 'b1', name: 'Cedar Cup' },
      status: 'draft',
      phase: 'draft',
      template: 'visit_card',
      draftRevision: 1,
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

  it('prefills each locale in its own grammar and sends the stored amounts back unchanged', () => {
    const stored = program(
      { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 123_456 },
      { kind: 'discount', description: 'Off', amountMinor: 7, currency: 'USD' },
    );
    const en = formFromTerms(stored, 'en');
    const ar = formFromTerms(stored, 'ar');
    expect([en.minSpend, en.amount]).toEqual(['1234.56', '0.07']);
    expect([ar.minSpend, ar.amount]).toEqual(['1234,56', '0,07']);
    for (const form of [en, ar]) {
      expect(requestOf(form)?.earning).toMatchObject({ minSpendMinor: 123_456 });
      expect(requestOf(form)?.reward).toMatchObject({ amountMinor: 7 });
    }
  });

  it('prefills LBP as whole numbers in both locales', () => {
    const stored = program(
      { mechanic: 'visits', threshold: 5, currency: 'LBP', minSpendMinor: 450_000 },
      { kind: 'item', description: 'Gift' },
    );
    for (const locale of ['en', 'ar'] as const) {
      const form = formFromTerms(stored, locale);
      expect(form.minSpend).toBe('450000');
      expect(minSpendSent(form)).toBe(450_000);
    }
  });

  it('reads amounts under the locale the form was created in, whatever the page shows later', () => {
    // The dashboard's language link reloads the page, so a form never outlives its locale. Should
    // that change, the text keeps the meaning it was typed with: the locale is part of the form.
    const typedInArabic = visits('ar', { minSpend: '4,50' });
    expect(typedInArabic.amountLocale).toBe('ar');
    expect(minSpendSent(typedInArabic)).toBe(450);
    expect(minSpendSent({ ...typedInArabic, amountLocale: 'en' })).toBeNull(); // refused, never 45000
  });
});
