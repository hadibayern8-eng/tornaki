import { describe, expect, it } from 'vitest';
import {
  CURRENCY_MINOR_DIGITS,
  PROGRAM_LIMITS,
  formatSpend,
  moneyInputText,
  parseMoneyInput,
  parseSpend,
  type MoneyInputLocale,
  type MoneyInputProblem,
  type SpendCurrency,
} from '../src/programs/index.js';

/**
 * Monetary input contract (docs/architecture/coding.md, "Monetary input"; owner decisions 22 and
 * 32). Every row states the exact integer minor units, or the exact refusal. The first block holds
 * the regressions reproduced on bec2755, where the old parser stripped every comma and space.
 */
type Row = [
  input: string,
  currency: SpendCurrency,
  locale: MoneyInputLocale,
  expected: number | MoneyInputProblem,
];

const run = (rows: Row[]) =>
  it.each(rows)('%j %s %s → %s', (input, currency, locale, expected) => {
    const result = parseMoneyInput(input, currency, locale);
    if (typeof expected === 'number') {
      expect(result).toEqual({ ok: true, minor: expected });
      expect(parseSpend(input, currency, locale)).toBe(expected);
    } else {
      expect(result).toEqual({ ok: false, problem: expected });
      expect(parseSpend(input, currency, locale)).toBeNull();
    }
  });

describe('regressions reproduced on bec2755 (old results in comments)', () => {
  run([
    ['4,50', 'USD', 'en', 'malformed'], // was 45000 ($450)
    ['4,50', 'USD', 'ar', 450], // the Arabic display's decimal comma
    ['450.000', 'LBP', 'ar', 450_000], // was refused: the Arabic display's grouping dot
    ['1,2,3', 'USD', 'en', 'malformed'], // was 12300 ($123)
    ['1 2', 'USD', 'en', 'malformed'], // was 1200 ($12)
    ['1000000000000', 'LBP', 'en', 1_000_000_000_000], // was refused (12-digit cap), yet it is minSpendMinorMax
  ]);
});

describe('English fields: "." decimal, "," grouping', () => {
  run([
    ['4.50', 'USD', 'en', 450],
    ['4.5', 'USD', 'en', 450],
    ['4', 'USD', 'en', 400],
    ['12.5', 'USD', 'en', 1_250],
    ['0.07', 'USD', 'en', 7],
    ['1,234.56', 'USD', 'en', 123_456],
    ['1,234', 'USD', 'en', 123_400],
    ['1,234,567.89', 'USD', 'en', 123_456_789],
    ['1234567.89', 'USD', 'en', 123_456_789],
    ['450000', 'LBP', 'en', 450_000],
    ['450,000', 'LBP', 'en', 450_000],
    ['1,000,000,000,000', 'LBP', 'en', 1_000_000_000_000],
    ['  4.50  ', 'USD', 'en', 450], // surrounding spaces only
    // Malformed grouping
    ['4,5', 'USD', 'en', 'malformed'],
    ['4,5000', 'USD', 'en', 'malformed'],
    ['1,23,456', 'USD', 'en', 'malformed'],
    ['1234,567', 'USD', 'en', 'malformed'],
    [',123', 'USD', 'en', 'malformed'],
    ['1,', 'USD', 'en', 'malformed'],
    ['1,,234', 'USD', 'en', 'malformed'],
    ['0,450', 'USD', 'en', 'malformed'],
    ['1,234.5,6', 'USD', 'en', 'malformed'],
    ['450.000', 'LBP', 'en', 'precision'], // "." is the decimal here, and LBP has none
    // Repeated and mixed separators
    ['1.2.3', 'USD', 'en', 'malformed'],
    ['4..50', 'USD', 'en', 'malformed'],
    ['1.234,56', 'USD', 'en', 'malformed'],
    ['4.', 'USD', 'en', 'malformed'],
    ['.5', 'USD', 'en', 'malformed'],
    // Precision
    ['4.505', 'USD', 'en', 'precision'],
    ['1.234', 'USD', 'en', 'precision'],
    ['450.5', 'LBP', 'en', 'precision'],
    ['450.0', 'LBP', 'en', 'precision'],
  ]);
});

describe('Arabic fields: "," decimal, "." grouping (ar-LB, as displayed)', () => {
  run([
    ['4,50', 'USD', 'ar', 450],
    ['4,5', 'USD', 'ar', 450],
    ['1.234,56', 'USD', 'ar', 123_456],
    ['1.234', 'USD', 'ar', 123_400],
    ['1234,56', 'USD', 'ar', 123_456],
    ['450000', 'LBP', 'ar', 450_000],
    ['450.000', 'LBP', 'ar', 450_000],
    ['1.000.000', 'LBP', 'ar', 1_000_000],
    ['4.50', 'USD', 'ar', 'malformed'], // "." only groups three digits here; never read as a decimal
    ['1,234.56', 'USD', 'ar', 'malformed'],
    ['4,505', 'USD', 'ar', 'precision'],
    ['450,000', 'LBP', 'ar', 'precision'], // "," is the decimal here, and LBP has none
    ['450,5', 'LBP', 'ar', 'precision'],
    ['1.23.456', 'LBP', 'ar', 'malformed'],
    ['4,5,0', 'USD', 'ar', 'malformed'],
  ]);
});

describe('Arabic-Indic and Extended Arabic-Indic digits, native Arabic separators', () => {
  run([
    ['١٠', 'USD', 'en', 1_000],
    ['١٠', 'USD', 'ar', 1_000],
    ['۴۵', 'USD', 'ar', 4_500], // Extended (Persian/Urdu) forms
    ['٤,٥٠', 'USD', 'ar', 450],
    ['٤.٥٠', 'USD', 'en', 450],
    ['٤٥٠٫٥', 'USD', 'ar', 45_050], // U+066B Arabic decimal separator
    ['٤٥٠٫٥', 'USD', 'en', 45_050], // same meaning in every field
    ['١٬٢٣٤٫٥٦', 'USD', 'ar', 123_456], // U+066C Arabic thousands separator
    ['٤٥٠٬٠٠٠', 'LBP', 'ar', 450_000],
    ['٤٥٠٬٠٠٠', 'LBP', 'en', 450_000],
    ['١٠٫', 'USD', 'en', 'malformed'],
    ['٤٥٠٫٥', 'LBP', 'ar', 'precision'],
    ['١٬٢٣٤.٥٦', 'USD', 'en', 'malformed'], // Arabic grouping with an ASCII decimal: mixed styles
    ['١٬٢٣٤,٥٦', 'USD', 'ar', 'malformed'],
    ['1٢3', 'USD', 'en', 'malformed'], // mixed digit sets
    ['١۲', 'USD', 'ar', 'malformed'],
    ['١٢٬٣٤', 'USD', 'ar', 'malformed'], // grouping still in threes
  ]);
});

describe('zero, leading zeros and empty input are distinct', () => {
  run([
    ['0', 'USD', 'en', 0],
    ['0.00', 'USD', 'en', 0],
    ['0,00', 'USD', 'ar', 0],
    ['٠', 'LBP', 'ar', 0],
    ['007', 'USD', 'en', 700],
    ['05.50', 'USD', 'en', 550],
    ['0005', 'LBP', 'ar', 5],
    ['', 'USD', 'en', 'empty'],
    ['   ', 'LBP', 'ar', 'empty'],
  ]);
});

describe('refused: signs, symbols, spaces, notation and special values', () => {
  const rows: Row[] = [];
  for (const locale of ['en', 'ar'] as const) {
    for (const input of [
      '-5',
      '+5',
      '−5', // U+2212 minus
      '(5)',
      '$5',
      '5$',
      'USD 5',
      '5 USD',
      '5 US$',
      'ل.ل. 450',
      '£5',
      '1e3',
      '1E3',
      '0x10',
      'Infinity',
      'NaN',
      '1 000',
      '1 000', // no-break space
      '1 000', // narrow no-break space
      '1\t2',
      '1_000',
      "1'000",
      '‏4,50', // a right-to-left mark from a pasted display string
      '⁦4,50⁩', // isolates
      'abc',
      '5O', // letter O
    ]) {
      rows.push([input, 'USD', locale, 'malformed']);
    }
  }
  run(rows);
});

describe('exact integers, overflow and field limits', () => {
  run([
    ['90071992547409.91', 'USD', 'en', Number.MAX_SAFE_INTEGER],
    ['90071992547409.92', 'USD', 'en', 'too_large'],
    ['9007199254740991', 'LBP', 'ar', Number.MAX_SAFE_INTEGER],
    ['9.007.199.254.740.992', 'LBP', 'ar', 'too_large'],
    ['99999999999999999999', 'LBP', 'en', 'too_large'],
    [`1${'0'.repeat(39)}`, 'LBP', 'en', 'too_large'],
    [`1${'0'.repeat(40)}`, 'LBP', 'en', 'malformed'], // over the input length cap
    // Domain field maxima stay reachable and stay the caller's to enforce.
    ['1,000,000', 'USD', 'en', PROGRAM_LIMITS.unitMinorMax],
    ['1.000.000,00', 'USD', 'ar', PROGRAM_LIMITS.discountAmountMax],
    ['10,000,000,000', 'USD', 'en', PROGRAM_LIMITS.minSpendMinorMax],
    ['0.01', 'USD', 'en', 1],
    ['1', 'LBP', 'ar', 1],
  ]);

  it('converts without floating point (values that binary fractions get wrong)', () => {
    expect(parseSpend('0.29', 'USD', 'en')).toBe(29); // 0.29 * 100 = 28.999999999999996
    expect(parseSpend('1,005.57', 'USD', 'en')).toBe(100_557); // 1005.57 * 100 = 100556.99999999999
    expect(parseSpend('4,35', 'USD', 'ar')).toBe(435); // 4.35 * 100 = 434.99999999999994
  });
});

describe('editable text round trip and display consistency', () => {
  const samples = [0, 1, 7, 99, 100, 450, 123_456, 100_000, 1_000_000_000_000, Number.MAX_SAFE_INTEGER];

  it.each(['en', 'ar'] as const)('moneyInputText reads back exactly (%s)', (locale) => {
    for (const currency of ['USD', 'LBP'] as const) {
      for (const minor of samples) {
        for (const grouped of [false, true]) {
          const text = moneyInputText(minor, currency, locale, { grouped });
          expect(parseSpend(text, currency, locale), `${text} ${currency}`).toBe(minor);
        }
      }
    }
  });

  it('writes each locale its own form', () => {
    expect(moneyInputText(500, 'USD', 'en')).toBe('5.00');
    expect(moneyInputText(500, 'USD', 'ar')).toBe('5,00');
    expect(moneyInputText(7, 'USD', 'en')).toBe('0.07');
    expect(moneyInputText(123_456, 'USD', 'ar', { grouped: true })).toBe('1.234,56');
    expect(moneyInputText(450_000, 'LBP', 'ar', { grouped: true })).toBe('450.000');
    expect(moneyInputText(450_000, 'LBP', 'en', { grouped: true })).toBe('450,000');
    expect(() => moneyInputText(-1, 'USD', 'en')).toThrow(RangeError);
    expect(() => moneyInputText(1.5, 'USD', 'en')).toThrow(RangeError);
  });

  // The number a person reads in the display is accepted by the field of the same locale with the
  // same meaning. A test of the grammar only: application code never parses display strings.
  it.each(['en', 'ar'] as const)('the displayed number parses to the same amount (%s)', (locale) => {
    for (const currency of ['USD', 'LBP'] as const) {
      for (const minor of [1, 450, 123_456, 100_000, 1_234_567, 1_000_000_000_000]) {
        const shown = formatSpend(minor, currency, locale);
        const number = /[0-9][0-9.,]*/.exec(shown)?.[0] as string;
        expect(parseSpend(number, currency, locale), `${shown}`).toBe(minor);
      }
    }
  });

  // A language switch can therefore never give the same text a different valid meaning: it keeps
  // its amount or is refused. This holds because a group is three digits and no supported currency
  // has three decimals; a currency with three would break it, so the precisions are pinned here.
  it('text accepted under both locales always means the same amount', () => {
    expect(CURRENCY_MINOR_DIGITS).toEqual({ USD: 2, LBP: 0 });
    const pieces = [
      '0',
      '4',
      '45',
      '450',
      '1',
      '12',
      '123',
      '000',
      '5',
      '50',
      '505',
      '٤',
      '٫',
      '٬',
      '.',
      ',',
    ];
    const texts = new Set<string>();
    for (const a of pieces)
      for (const b of pieces)
        for (const c of pieces) for (const d of ['', ...pieces]) texts.add(`${a}${b}${c}${d}`);
    let bothAccepted = 0;
    let checked = 0;
    for (const currency of ['USD', 'LBP'] as const) {
      for (const text of texts) {
        checked += 1;
        const en = parseSpend(text, currency, 'en');
        const ar = parseSpend(text, currency, 'ar');
        if (en !== null && ar !== null) {
          bothAccepted += 1;
          expect(ar, `${text} ${currency}`).toBe(en);
        }
      }
    }
    expect(checked).toBeGreaterThan(100_000);
    expect(bothAccepted).toBeGreaterThan(1_000); // plain digits and native separators
  });
});
