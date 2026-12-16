import { describe, expect, it } from 'vitest';
import { CATALOGS } from '@tornaki/i18n';
import {
  EMPTY_TRANSFER,
  bankTransferRequestOf,
  transferAmountProblem,
  type TransferForm,
} from '../components/dashboard/finance-model';

/**
 * The bank-transfer proposal amount (owner decision 39, MI-03). It is already in minor units: the
 * whole number typed is sent exactly, never scaled or converted. Anything else yields no request
 * body, so nothing reaches POST /v1/platform/finance/bank-transfers. On 6d56bb4 the form sent
 * `Number(text)`: `1e3` as 1000, `0x10` as 16 and a blank field as 0.
 */
const form = (amountMinor: string, patch: Partial<TransferForm> = {}): TransferForm => ({
  ...EMPTY_TRANSFER,
  invoiceReference: 'TK-2026-000042',
  bankReference: '  BANK/REF 0012 ',
  valueDate: '2026-12-14',
  amountMinor,
  ...patch,
});

describe('a valid amount is sent exactly as the integer typed', () => {
  it.each([
    ['1250', 1250],
    ['١٢٥٠', 1250],
    ['۱۲۵۰', 1250],
    [' 1250 ', 1250],
    ['01250', 1250],
    ['1', 1],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('%j → %d minor units', (text, minor) => {
    expect(transferAmountProblem(form(text))).toBeNull();
    expect(bankTransferRequestOf(form(text))).toEqual({
      invoiceReference: 'TK-2026-000042',
      amountMinor: minor,
      bankReference: '  BANK/REF 0012 ',
      valueDate: '2026-12-14',
    });
  });

  it('no multiplication or currency conversion: 1250 stays 1250, not 125000 or 12.5', () => {
    expect(bankTransferRequestOf(form('1250'))?.amountMinor).toBe(1250);
    expect(bankTransferRequestOf(form('١٢٥٠'))?.amountMinor).toBe(1250);
  });

  it('identifiers are sent exactly as entered, never normalized like the amount', () => {
    const body = bankTransferRequestOf(
      form('1250', { invoiceReference: 'TK-2026-٠٠٠٠٤٢', bankReference: '١٢٣ ref' }),
    );
    expect(body?.invoiceReference).toBe('TK-2026-٠٠٠٠٤٢');
    expect(body?.bankReference).toBe('١٢٣ ref');
  });
});

describe('a refused amount yields no request body', () => {
  it.each([
    ['1e3', 'malformed'], // was 1000 on 6d56bb4
    ['0x10', 'malformed'], // was 16
    ['', 'empty'], // was 0
    ['   ', 'empty'],
    ['0', 'too_small'],
    ['٠', 'too_small'],
    ['-1250', 'malformed'],
    ['+1250', 'malformed'],
    ['12.50', 'malformed'], // was 12.5
    ['12,50', 'malformed'],
    ['1,250', 'malformed'],
    ['1 250', 'malformed'],
    ['$1250', 'malformed'],
    ['1250 USD', 'malformed'],
    ['0b11', 'malformed'],
    ['0o17', 'malformed'],
    ['Infinity', 'malformed'],
    ['١2٥0', 'malformed'], // mixed digit sets
    ['9007199254740992', 'too_large'], // was 9007199254740992, not exactly representable beyond it
    ['12345678901234567890', 'too_large'],
    ['1'.repeat(40), 'malformed'],
  ] as const)('%j (%s)', (text, problem) => {
    expect(transferAmountProblem(form(text))).toBe(problem);
    expect(bankTransferRequestOf(form(text))).toBeNull();
  });
});

describe('messages', () => {
  it('every refusal and the minor-unit hint are worded in English and Arabic', () => {
    for (const key of [
      'admin.amount',
      'admin.amount.hint',
      'admin.amount.required',
      'admin.amount.malformed',
      'admin.amount.positive',
      'admin.amount.tooLarge',
    ] as const) {
      expect(CATALOGS.en[key].length).toBeGreaterThan(0);
      expect(CATALOGS.ar[key].length).toBeGreaterThan(0);
      expect(CATALOGS.ar[key]).not.toBe(CATALOGS.en[key]);
    }
    expect(CATALOGS.en['admin.amount.hint']).toContain('{major}');
    expect(CATALOGS.ar['admin.amount.hint']).toContain('{minor}');
  });

  it('the identifier fields are labelled in words, not by their request names (owner decision 40, MI-06)', () => {
    expect(CATALOGS.en['admin.invoiceReference']).toBe('Invoice reference');
    expect(CATALOGS.en['admin.bankReference']).toBe('Bank reference');
    expect(CATALOGS.en['admin.valueDate']).toBe('Value date');
    expect(CATALOGS.ar['admin.invoiceReference']).toBe('مرجع الفاتورة');
    expect(CATALOGS.ar['admin.bankReference']).toBe('المرجع المصرفي');
    expect(CATALOGS.ar['admin.valueDate']).toBe('تاريخ القيمة');
  });
});
