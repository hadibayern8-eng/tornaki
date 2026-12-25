import { describe, expect, it } from 'vitest';
import { LTR_FIELD, ltrField, startAligned } from '../src/text-direction';

/**
 * Arabic RTL runtime correction (December 15, 2026). React Native resolves 'left' and 'right'
 * against the inherited layout direction, so 'right' inside the RTL column rendered Arabic at
 * the physical left on Android and iOS. Ordinary text must stay logically aligned.
 */
describe('text direction styles', () => {
  it('aligns ordinary text to the logical start in both languages, never to a physical edge', () => {
    expect(startAligned('ar')).toEqual({ textAlign: 'start', writingDirection: 'rtl' });
    expect(startAligned('en')).toEqual({ textAlign: 'start', writingDirection: 'ltr' });
  });

  it('keeps machine-entry fields a left-to-right island with their own layout direction', () => {
    expect(LTR_FIELD).toEqual({ direction: 'ltr', writingDirection: 'ltr', textAlign: 'left' });
  });

  it('puts the value of a shared field under its label, with the digits still left to right', () => {
    expect(ltrField('en')).toEqual(LTR_FIELD);
    expect(ltrField('ar')).toEqual({ ...LTR_FIELD, textAlign: 'right' });
  });
});
