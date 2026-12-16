import { describe, expect, it } from 'vitest';
import { buildPurchaseInputs, reusableFrom, transactionCurrencies, type FormProgram } from '../src/index.js';

/** The shared purchase form (cashier app and outage review): accepted parsers, program-specific inputs. */
const programs: FormProgram[] = [
  {
    programId: 'coffee',
    input: { kind: 'item_quantity', qualifyingItem: 'Coffee cup', reuseKey: 'item:Coffee cup' },
  },
  {
    programId: 'coffee-2',
    input: { kind: 'item_quantity', qualifyingItem: 'Coffee cup', reuseKey: 'item:Coffee cup' },
  },
  { programId: 'visits', input: { kind: 'transaction_spend', currency: 'USD' } },
  { programId: 'points', input: { kind: 'eligible_spend', currency: 'USD' } },
  { programId: 'lbp', input: { kind: 'eligible_spend', currency: 'LBP' } },
];

describe('buildPurchaseInputs', () => {
  it('reads counts with the integer parser and amounts with the money parser in the field currency', () => {
    expect(
      buildPurchaseInputs(
        programs,
        { transactionSpend: { USD: '12.50' }, programs: { coffee: '٣', points: '4.50' } },
        'en',
      ),
    ).toEqual({
      ok: true,
      inputs: {
        currency: 'USD',
        transactionSpendMinor: 1250,
        programs: [
          { programId: 'coffee', itemCount: 3 },
          { programId: 'points', eligibleSpendMinor: 450 },
        ],
      },
    });
    expect(
      buildPurchaseInputs(programs, { transactionSpend: {}, programs: { points: '4,50' } }, 'ar'),
    ).toMatchObject({
      ok: true,
      inputs: { programs: [{ programId: 'points', eligibleSpendMinor: 450 }] },
    });
  });

  it('refuses ambiguous, out-of-range, mixed-currency and empty forms as a whole', () => {
    expect(
      buildPurchaseInputs(
        programs,
        { transactionSpend: {}, programs: { coffee: '1e3', points: '4,50' } },
        'en',
      ),
    ).toEqual({
      ok: false,
      problems: { 'program:coffee': 'malformed', 'program:points': 'malformed' },
    });
    expect(buildPurchaseInputs(programs, { transactionSpend: {}, programs: { coffee: '0' } }, 'en')).toEqual({
      ok: false,
      problems: { 'program:coffee': 'too_small' },
    });
    expect(
      buildPurchaseInputs(
        programs,
        { transactionSpend: {}, programs: { points: '1.00', lbp: '1000' } },
        'en',
      ),
    ).toEqual({
      ok: false,
      problems: { 'program:lbp': 'currency_conflict' },
    });
    expect(buildPurchaseInputs(programs, { transactionSpend: {}, programs: {} }, 'en')).toEqual({
      ok: false,
      problems: { form: 'nothing_entered' },
    });
  });

  it('asks one transaction total per currency and offers reuse only for identical item definitions', () => {
    expect(transactionCurrencies(programs)).toEqual(['USD']);
    expect(reusableFrom(programs, 'coffee-2', { coffee: '2' })).toBe('coffee');
    expect(reusableFrom(programs, 'points', { coffee: '2' })).toBeNull();
  });
});
