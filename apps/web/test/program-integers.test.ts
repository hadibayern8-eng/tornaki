import { describe, expect, it } from 'vitest';
import { PROGRAM_LIMITS, termsProblems, type ProgramTemplateId } from '@tornaki/domain/programs';
import { CATALOGS } from '@tornaki/i18n';
import {
  INTEGER_BOUNDS,
  activeIntegerFields,
  emptyForm,
  formFromTerms,
  integerProblems,
  normalizedIntegerText,
  requestOf,
  termsOfForm,
  type Builder,
  type FormState,
  type IntegerField,
  type ProgramView,
} from '../components/dashboard/programs/model';

/**
 * The program builder's whole-number fields (owner decision 39, MI-04; docs/architecture/coding.md,
 * "Integer input"): stamp, visit and points thresholds, stamps per item, points per unit and the
 * percentage discount. Arabic-Indic and Extended Arabic-Indic digits mean what Western digits mean;
 * anything else, or a value outside the existing limits, yields no request body and no preview.
 * On 6d56bb4 the model read them with Number(): `1e1` became 10, `0x10` 16, `4.5` 4.5, a blank 0,
 * and Arabic-Indic digits NaN.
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

const make = (
  template: ProgramTemplateId,
  locale: 'en' | 'ar',
  patch: Partial<FormState> = {},
): FormState => ({
  ...emptyForm(builder, template, locale),
  name: 'Card',
  qualifyingItem: 'Coffee cup',
  rewardDescription: 'Gift',
  ...patch,
});

/** Each field, a form where it is active, and where its value lands in the request body. */
const CASES: {
  field: IntegerField;
  template: ProgramTemplateId;
  patch?: Partial<FormState>;
  sent: (body: NonNullable<ReturnType<typeof requestOf>>) => unknown;
}[] = [
  { field: 'threshold', template: 'item_stamp_card', sent: (b) => b.earning.threshold },
  {
    field: 'stampsPerItem',
    template: 'item_stamp_card',
    sent: (b) => ('stampsPerItem' in b.earning ? b.earning.stampsPerItem : undefined),
  },
  { field: 'threshold', template: 'visit_card', sent: (b) => b.earning.threshold },
  { field: 'threshold', template: 'spend_target', sent: (b) => b.earning.threshold },
  {
    field: 'pointsPerUnit',
    template: 'spend_target',
    sent: (b) => ('pointsPerUnit' in b.earning ? b.earning.pointsPerUnit : undefined),
  },
  {
    field: 'percent',
    template: 'visit_card',
    patch: { rewardKind: 'percent' },
    sent: (b) => ('percent' in b.reward ? b.reward.percent : undefined),
  },
];

const label = (c: (typeof CASES)[number]) => `${c.template} ${c.field}`;

/** The existing limits, written out so the negative control against 6d56bb4 can run this file. */
const LIMITS: Record<IntegerField, { min: number; max: number }> = {
  threshold: { min: 1, max: 1_000_000 },
  stampsPerItem: { min: 1, max: 10 },
  pointsPerUnit: { min: 1, max: 1_000 },
  percent: { min: 1, max: 100 },
};

describe.each(['en', 'ar'] as const)('%s: every whole-number field', (locale) => {
  describe.each(CASES.map((c) => [label(c), c] as const))('%s', (_, c) => {
    const at = (text: string) => make(c.template, locale, { ...c.patch, [c.field]: text });
    const { min, max } = LIMITS[c.field];

    it.each([
      ['5', 5],
      ['٥', 5],
      ['۵', 5],
      [' 5 ', 5],
      ['05', 5],
      [String(min), min],
      [String(max), max],
      [[...String(max)].map((d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).join(''), max],
      [[...String(max)].map((d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]).join(''), max],
    ])('%j is sent as exactly %d', (text, value) => {
      const form = at(text);
      expect(integerProblems(form)).toEqual({});
      const body = requestOf(form);
      expect(body).not.toBeNull();
      expect(c.sent(body as NonNullable<typeof body>)).toBe(value);
      expect(termsProblems(termsOfForm(form) as NonNullable<ReturnType<typeof termsOfForm>>)).toEqual([]);
      // Shown in Western digits once the person leaves the field.
      expect(normalizedIntegerText(form, c.field)).toBe(String(value));
    });

    it('Arabic-Indic input builds the same terms as Western digits', () => {
      const western = String(Math.min(max, 10));
      const arabic = [...western].map((d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).join('');
      const extended = [...western].map((d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]).join('');
      expect(termsOfForm(at(arabic))).toEqual(termsOfForm(at(western)));
      expect(termsOfForm(at(extended))).toEqual(termsOfForm(at(western)));
    });

    it.each([
      ['', 'empty'],
      ['  ', 'empty'],
      [String(min - 1), 'too_small'],
      [String(max + 1), 'too_large'],
      ['-1', 'malformed'],
      ['+5', 'malformed'],
      ['4.5', 'malformed'],
      ['5.0', 'malformed'],
      ['٤٫٥', 'malformed'],
      ['1e1', 'malformed'],
      ['0x10', 'malformed'],
      ['0b1', 'malformed'],
      ['1,0', 'malformed'],
      ['1 0', 'malformed'],
      ['1٠', 'malformed'], // mixed digit sets
      ['١۰', 'malformed'],
      ['१०', 'malformed'], // unsupported numerals
      ['10%', 'malformed'],
      ['9007199254740993', 'too_large'],
    ] as const)('%j is refused (%s): no request, no preview, text kept', (text, problem) => {
      const form = at(text);
      expect(integerProblems(form)).toEqual({ [c.field]: problem });
      expect(requestOf(form)).toBeNull();
      expect(termsOfForm(form)).toBeNull();
      expect(normalizedIntegerText(form, c.field)).toBe(text);
    });
  });
});

/** Uses only what 6d56bb4 exported (requestOf), so a failure there is the defect, not a missing helper. */
describe.each(['en', 'ar'] as const)('%s: MI-04 regression through the request body alone', (locale) => {
  it.each([
    ['item_stamp_card', 'threshold', '١٠', 10],
    ['item_stamp_card', 'stampsPerItem', '٢', 2],
    ['visit_card', 'threshold', '۵', 5],
    ['spend_target', 'threshold', '١٠٠', 100],
    ['spend_target', 'pointsPerUnit', '٣', 3],
  ] as const)('%s %s %j is sent as %d', (template, field, text, value) => {
    const body = requestOf(make(template, locale, { [field]: text }));
    const earning = body?.earning as Record<string, unknown> | undefined;
    expect(earning?.[field]).toBe(value);
  });

  it('an Arabic-Indic percentage is sent as its value', () => {
    const body = requestOf(make('visit_card', locale, { rewardKind: 'percent', percent: '٢٠' }));
    expect(body?.reward).toMatchObject({ percent: 20 });
  });

  it.each([
    ['threshold', '1e1'],
    ['threshold', '0x10'],
    ['threshold', ''],
    ['threshold', '4.5'],
    ['threshold', '1,000'],
    ['stampsPerItem', '1e0'],
    ['stampsPerItem', ' '],
  ] as const)('stamp card %s %j builds no request', (field, text) => {
    expect(requestOf(make('item_stamp_card', locale, { [field]: text }))).toBeNull();
  });

  it.each(['1e1', '0x10', '', '12.5', '+20'])('percentage %j builds no request', (text) => {
    expect(requestOf(make('visit_card', locale, { rewardKind: 'percent', percent: text }))).toBeNull();
  });
});

describe('the bounds are the existing business limits', () => {
  it('reuse PROGRAM_LIMITS unchanged', () => {
    expect(INTEGER_BOUNDS).toEqual(LIMITS);
    expect(INTEGER_BOUNDS.threshold.max).toBe(PROGRAM_LIMITS.thresholdMax);
    expect(INTEGER_BOUNDS.stampsPerItem.max).toBe(PROGRAM_LIMITS.stampsPerItemMax);
    expect(INTEGER_BOUNDS.pointsPerUnit.max).toBe(PROGRAM_LIMITS.pointsPerUnitMax);
    expect(INTEGER_BOUNDS.percent.max).toBe(PROGRAM_LIMITS.rewardPercentMax);
  });

  it('the server rule agrees at each boundary', () => {
    const base = termsOfForm(make('visit_card', 'en', { rewardKind: 'percent' })) as NonNullable<
      ReturnType<typeof termsOfForm>
    >;
    const withPercent = (percent: number) =>
      ({ ...base, reward: { ...base.reward, percent } }) as typeof base;
    expect(termsProblems(withPercent(100))).toEqual([]);
    expect(termsProblems(withPercent(101))).toEqual(['reward_percent_invalid']);
    expect(termsProblems(withPercent(0))).toEqual(['reward_percent_invalid']);
  });
});

describe('only the active fields are validated', () => {
  it.each([
    ['item_stamp_card', 'item', ['threshold', 'stampsPerItem']],
    ['visit_card', 'item', ['threshold']],
    ['spend_target', 'item', ['threshold', 'pointsPerUnit']],
    ['visit_card', 'percent', ['threshold', 'percent']],
    ['item_stamp_card', 'amount', ['threshold', 'stampsPerItem']],
  ] as const)('%s with a %s reward: %j', (template, rewardKind, fields) => {
    expect(activeIntegerFields(make(template, 'en', { rewardKind }))).toEqual(fields);
  });

  it('a hidden field holding junk never blocks a valid program', () => {
    const junk = { stampsPerItem: '1e3', pointsPerUnit: 'abc', percent: '' };
    expect(requestOf(make('visit_card', 'ar', { ...junk, rewardKind: 'item' }))).not.toBeNull();
    expect(requestOf(make('item_stamp_card', 'ar', { pointsPerUnit: '-1', percent: '0x1' }))).not.toBeNull();
    expect(
      requestOf(make('spend_target', 'en', { stampsPerItem: '', percent: '٤٫٥', rewardKind: 'amount' })),
    ).not.toBeNull();
  });
});

describe('stored drafts round-trip unchanged', () => {
  const stored = (earning: Terms['earning'], reward: Terms['reward']): ProgramView =>
    ({
      id: 'p1',
      brand: { id: 'b1', name: 'Cedar Cup' },
      status: 'draft',
      phase: 'draft',
      template:
        earning.mechanic === 'stamps'
          ? 'item_stamp_card'
          : earning.mechanic === 'visits'
            ? 'visit_card'
            : 'spend_target',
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

  it.each([
    [
      { mechanic: 'stamps', threshold: 1_000_000, stampsPerItem: 10, qualifyingItem: 'Cup' },
      { kind: 'discount', description: 'Off', percent: 100 },
    ],
    [
      { mechanic: 'visits', threshold: 1, currency: 'LBP', minSpendMinor: 450_000 },
      { kind: 'discount', description: 'Off', percent: 1 },
    ],
    [
      { mechanic: 'points', threshold: 250, currency: 'USD', unitMinor: 100, pointsPerUnit: 1_000 },
      { kind: 'discount', description: 'Off', amountMinor: 500, currency: 'USD' },
    ],
    [
      { mechanic: 'stamps', threshold: 7, stampsPerItem: 2, qualifyingItem: 'Cup' },
      { kind: 'item', description: 'Free cup' },
    ],
  ] as const)('%j', (earning, reward) => {
    for (const locale of ['en', 'ar'] as const) {
      const program = stored(earning as Terms['earning'], reward as Terms['reward']);
      const body = requestOf(formFromTerms(program, locale));
      expect(body?.earning).toEqual(earning);
      expect(body?.reward).toEqual(reward);
    }
  });
});

describe('messages', () => {
  it('range and format refusals are worded in English and Arabic with the limits', () => {
    for (const key of ['prog.integer.range', 'prog.integer.malformed'] as const) {
      for (const locale of ['en', 'ar'] as const) {
        expect(CATALOGS[locale][key]).toContain('{min}');
        expect(CATALOGS[locale][key]).toContain('{max}');
      }
      expect(CATALOGS.ar[key]).not.toBe(CATALOGS.en[key]);
    }
  });
});
