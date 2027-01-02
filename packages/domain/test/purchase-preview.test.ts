import { describe, expect, it } from 'vitest';
import { readPurchasePreview, type FormProgram } from '../src/checkout/index.js';
import { selectPrograms, type PurchaseInputs, type SelectionCandidate } from '../src/programs/index.js';

/**
 * The purchase review's preview (owner decision 89, D01): what the server's own selection produces is read as it
 * is, and an answer that cannot be about these details is refused, never repaired.
 */
const NOW = new Date('2027-06-01T10:00:00.000Z');
const base = {
  version: 1,
  status: 'published' as const,
  startsAt: new Date('2027-05-01T00:00:00.000Z'),
  endsAt: new Date('2027-07-01T00:00:00.000Z'),
  sharing: 'sharing' as const,
  participating: true,
  earningAllowed: true,
};
const CANDIDATES: SelectionCandidate[] = [
  { ...base, programId: 'cups', earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 2 } },
  {
    ...base,
    programId: 'visits',
    earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
  },
  {
    ...base,
    programId: 'points',
    sharing: 'exclusive',
    earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 3 },
  },
];
const PROGRAMS: FormProgram[] = [
  { programId: 'cups', input: { kind: 'item_quantity', reuseKey: null } },
  { programId: 'visits', input: { kind: 'transaction_spend', currency: 'USD' } },
  { programId: 'points', input: { kind: 'eligible_spend', currency: 'USD' } },
];
const TEMPLATE: Record<string, string> = {
  cups: 'item_stamp_card',
  visits: 'visit_card',
  points: 'spend_target',
};
const ALL: PurchaseInputs = {
  currency: 'USD',
  transactionSpendMinor: 900,
  programs: [
    { programId: 'cups', itemCount: 3 },
    { programId: 'points', eligibleSpendMinor: 450 },
  ],
};

/** As CashierService.selectionPreview answers, from the same selection. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function answer(inputs: PurchaseInputs, candidates = CANDIDATES): any {
  const result = selectPrograms(candidates, inputs, NOW);
  const named = (programId: string) => ({
    programId,
    name: `Name of ${programId}`,
    template: TEMPLATE[programId],
  });
  return structuredClone({
    automatic: result.automatic,
    options: result.options.map(({ kind, programs }) => ({
      kind,
      programs: programs.map((program) => ({ ...named(program.programId), ...program })),
    })),
    excluded: result.excluded.map(({ programId, reason }) => ({ ...named(programId), reason })),
    evaluatedAt: NOW.toISOString(),
  });
}
const read = (value: unknown, inputs = ALL) => readPurchasePreview(value, { inputs, programs: PROGRAMS });

describe('readPurchasePreview', () => {
  it('reads every mechanic and an exclusive choice as the server computed them', () => {
    expect(read(answer(ALL))?.options).toEqual([
      {
        kind: 'sharing_set',
        programs: [
          { programId: 'cups', name: 'Name of cups', quantity: 6 },
          { programId: 'visits', name: 'Name of visits', quantity: 1 },
        ],
      },
      { kind: 'exclusive', programs: [{ programId: 'points', name: 'Name of points', quantity: 12 }] },
    ]);
  });

  it('reads the reason of every program that earns nothing', () => {
    const inputs: PurchaseInputs = { currency: 'USD', transactionSpendMinor: 499, programs: [] };
    expect(read(answer(inputs), inputs)).toMatchObject({
      options: [],
      excluded: [
        { programId: 'cups', reason: 'missing_item_count' },
        { programId: 'points', reason: 'missing_spend' },
        { programId: 'visits', reason: 'below_minimum_spend' },
      ],
    });
    const frozen = CANDIDATES.map((candidate) => ({ ...candidate, earningAllowed: false }));
    expect(read(answer(ALL, frozen))?.excluded.map(({ reason }) => reason)).toEqual(
      Array(3).fill('subscription_inactive'),
    );
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  it.each<[string, (value: any) => unknown]>([
    ['nothing', () => null],
    ['an empty object', () => ({})],
    ['no time', (value) => ({ ...value, evaluatedAt: 'now' })],
    ['a wrong "automatic"', (value) => ({ ...value, automatic: true })],
    ['an unknown option', (value) => ((value.options[0].kind = 'both'), value)],
    ['two sharing sets', (value) => ((value.options[1].kind = 'sharing_set'), value)],
    ['an empty option', (value) => ((value.options[0].programs = []), value)],
    [
      'the same program twice',
      (value) => (value.options[1].programs.push(value.options[0].programs[0]), value),
    ],
    ['an entered program left out', (value) => ((value.automatic = true), value.options.pop(), value)],
    ['a program of another kind', (value) => ((value.options[0].programs[0].template = 'visit_card'), value)],
    ['no quantity', (value) => ((value.options[0].programs[0].quantity = 0), value)],
    ['a fraction', (value) => ((value.options[0].programs[0].quantity = 1.5), value)],
    ['stamps the items cannot give', (value) => ((value.options[0].programs[0].quantity = 7), value)],
    ['more stamps than any rule allows', (value) => ((value.options[0].programs[0].quantity = 33), value)],
    ['two visits for one purchase', (value) => ((value.options[0].programs[1].quantity = 2), value)],
    ['the credit of other details', (value) => ((value.options[0].programs[0].inputs.itemCount = 6), value)],
    ['another currency', (value) => ((value.options[1].programs[0].inputs.currency = 'LBP'), value)],
    [
      'a program nothing was entered for',
      (value) => (
        value.options.push({
          kind: 'exclusive',
          programs: [
            {
              programId: 'other',
              name: 'Other',
              template: 'item_stamp_card',
              quantity: 1,
              inputs: { itemCount: 1 },
            },
          ],
        }),
        value
      ),
    ],
  ])('refuses %s', (_, spoil) => {
    expect(read(spoil(answer(ALL)))).toBeNull();
  });

  it('refuses a reason that contradicts what was entered, and one it does not know', () => {
    const inputs: PurchaseInputs = { programs: [{ programId: 'cups', itemCount: 1 }] };
    const excluding = (reason: string) => ({
      automatic: false,
      options: [],
      excluded: [{ programId: 'cups', name: 'Cups', template: 'item_stamp_card', reason }],
      evaluatedAt: NOW.toISOString(),
    });
    expect(read(excluding('expired'), inputs)).not.toBeNull();
    expect(read(excluding('missing_item_count'), inputs)).toBeNull();
    expect(read(excluding('because'), inputs)).toBeNull();
  });
});
