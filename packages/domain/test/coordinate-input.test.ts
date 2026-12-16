import { describe, expect, it } from 'vitest';
import {
  COORDINATE_BOUNDS,
  COORDINATE_DECIMALS,
  COORDINATE_INPUT_MAX_LENGTH,
  parseCoordinateInput,
  type CoordinateAxis,
  type CoordinateInputProblem,
} from '../src/coordinate-input.js';

/**
 * The map-pin coordinate grammar (docs/architecture/coding.md, "Coordinate input"; owner decision 40,
 * MI-05): signed decimal degrees, validated as a whole before conversion, range-checked exactly on
 * the decimal digits, at most the 6 decimal places `numeric(9, 6)` stores. A blank field is `empty`,
 * never zero; nothing malformed is stripped or reinterpreted.
 */
const AR = (western: string) => western.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] as string);
const FA = (western: string) => western.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)] as string);

const accepted = (input: string, axis: CoordinateAxis) => {
  const result = parseCoordinateInput(input, axis);
  if (!result.ok) throw new Error(`${JSON.stringify(input)} refused: ${result.problem}`);
  return result;
};
const refused = (input: string, axis: CoordinateAxis): CoordinateInputProblem => {
  const result = parseCoordinateInput(input, axis);
  if (result.ok) throw new Error(`${JSON.stringify(input)} accepted as ${result.value}`);
  return result.problem;
};

describe('accepted: the exact value and its Western text', () => {
  it.each([
    // Beirut-like pins.
    ['33.8938', 'latitude', 33.8938, '33.8938'],
    ['35.5018', 'longitude', 35.5018, '35.5018'],
    ['33.893812', 'latitude', 33.893812, '33.893812'],
    // Whole degrees.
    ['33', 'latitude', 33, '33'],
    ['-122', 'longitude', -122, '-122'],
    // Southern and western hemispheres.
    ['-33.8688', 'latitude', -33.8688, '-33.8688'],
    ['-151.2093', 'longitude', -151.2093, '-151.2093'],
    ['-0.5', 'latitude', -0.5, '-0.5'],
    // Zero is a real place: accepted, never -0.
    ['0', 'latitude', 0, '0'],
    ['0.0', 'longitude', 0, '0.0'],
    ['-0', 'latitude', 0, '0'],
    ['-0.000000', 'longitude', 0, '0.000000'],
    // Inclusive bounds.
    ['90', 'latitude', 90, '90'],
    ['-90', 'latitude', -90, '-90'],
    ['90.000000', 'latitude', 90, '90.000000'],
    ['180', 'longitude', 180, '180'],
    ['-180', 'longitude', -180, '-180'],
    ['-180.000000', 'longitude', -180, '-180.000000'],
    // Just inside.
    ['89.999999', 'latitude', 89.999999, '89.999999'],
    ['-179.999999', 'longitude', -179.999999, '-179.999999'],
    // Harmless outer whitespace and leading zeros.
    ['  33.8938  ', 'latitude', 33.8938, '33.8938'],
    ['\t35.5\n', 'longitude', 35.5, '35.5'],
    ['033.5', 'latitude', 33.5, '033.5'],
    // The Arabic decimal separator, in any digit set.
    ['33٫8938', 'latitude', 33.8938, '33.8938'],
  ] as const)('%j (%s) is %d', (input, axis, value, text) => {
    const result = accepted(input, axis);
    expect(result.value).toBe(value);
    expect(Object.is(result.value, -0)).toBe(false);
    expect(result.text).toBe(text);
  });

  it.each(['33.8938', '-33.8688', '0', '90', '-179.999999', '35.5018'])(
    'Arabic-Indic and Extended Arabic-Indic digits of %s read the same, with either separator',
    (western) => {
      const axis: CoordinateAxis = 'longitude';
      const expected = accepted(western, axis);
      for (const typed of [
        AR(western),
        FA(western),
        AR(western).replace('.', '٫'),
        FA(western).replace('.', '٫'),
      ]) {
        const result = accepted(typed, axis);
        expect(result.value).toBe(expected.value);
        expect(result.text).toBe(expected.text);
      }
    },
  );

  it('converts the validated decimal text exactly as written (no float drift)', () => {
    for (const text of ['33.893812', '0.000001', '-0.000001', '12.345678', '89.999999', '179.999999']) {
      expect(accepted(text, 'longitude').value).toBe(Number(text));
    }
  });
});

describe('refused: never zero, a prefix or another reading', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['\t\n', 'empty'],
  ] as const)('%j is %s, distinct from zero', (input, problem) => {
    expect(refused(input, 'latitude')).toBe(problem);
    expect(refused(input, 'longitude')).toBe(problem);
  });

  it.each([
    // Exponents and special values.
    '1e1',
    '1E1',
    '3.3e1',
    '1e-7',
    'Infinity',
    '-Infinity',
    'NaN',
    // Base prefixes.
    '0x10',
    '0X1A',
    '0b11',
    '0o17',
    // Grouping and commas: never interpreted.
    '33,89',
    '1,000',
    '33,8938',
    '33٬8938',
    '1.000.5',
    '1_0',
    // Signs other than one leading minus.
    '+33.5',
    '−33.5', // U+2212
    '--33',
    '33-',
    '3-3',
    '(33)',
    // Incomplete signed decimals.
    '-',
    '.',
    '٫',
    '-.5',
    '.5',
    '33.',
    '33٫',
    '-33.',
    '33..5',
    '33.5.1',
    '33.٫5',
    // Inner whitespace of any kind.
    '33 .8938',
    '33. 8938',
    '- 33',
    '33 .5',
    '3 3',
    // Arbitrary text, units and symbols.
    'abc',
    '33.8938N',
    '33°',
    'N33.8938',
    '١٢٣abc',
    // Mixed or unsupported numerals.
    '3٣.5',
    '٣٣.۸',
    '१२.५',
    '１２.５',
    '𝟑𝟑.5',
    '³³',
    // Bidirectional marks.
    '‏33.5',
    '⁦33.5⁩',
  ])('%j is malformed', (input) => {
    expect(refused(input, 'latitude')).toBe('malformed');
    expect(refused(input, 'longitude')).toBe('malformed');
  });

  it(`refuses more than ${COORDINATE_DECIMALS} decimal places (the database stores ${COORDINATE_DECIMALS})`, () => {
    for (const input of [
      '33.1234567',
      '33.89380000',
      '-0.0000001',
      '0.0000000',
      AR('33.1234567'),
      '90.0000001',
    ]) {
      expect(refused(input, 'latitude')).toBe('precision');
    }
  });

  it.each([
    ['90.000001', 'latitude'],
    ['-90.000001', 'latitude'],
    ['91', 'latitude'],
    ['180', 'latitude'],
    ['1000', 'latitude'],
    ['180.000001', 'longitude'],
    ['-180.000001', 'longitude'],
    ['181', 'longitude'],
    ['-999', 'longitude'],
    ['00000000000000000000000000000181', 'longitude'],
  ] as const)('%j is out of range for %s', (input, axis) => {
    expect(refused(input, axis)).toBe('out_of_range');
  });

  it('longitudes beyond the latitude bound are valid longitudes only', () => {
    expect(refused('120', 'latitude')).toBe('out_of_range');
    expect(accepted('120', 'longitude').value).toBe(120);
    expect(COORDINATE_BOUNDS).toEqual({ latitude: 90, longitude: 180 });
  });

  it('refuses excessively long text unread', () => {
    const long = `1${'0'.repeat(COORDINATE_INPUT_MAX_LENGTH)}`;
    expect(refused(long, 'longitude')).toBe('malformed');
    expect(refused(`0.${'1'.repeat(64)}`, 'latitude')).toBe('malformed');
    // Exactly at the limit, leading zeros are harmless.
    expect(accepted(`${'0'.repeat(COORDINATE_INPUT_MAX_LENGTH - 2)}33`, 'latitude').value).toBe(33);
  });
});
