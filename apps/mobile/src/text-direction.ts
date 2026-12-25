import { direction, type Locale } from '@tornaki/i18n';

/**
 * Text direction styles for screens whose container sets the layout `direction` (the sign-in
 * column does, so every child follows the current language without an app restart).
 *
 * React Native resolves `textAlign: 'left' | 'right'` against the inherited layout direction
 * (0.88: iOS `RCTResolveTextAlignment`, Android `TextLayoutManager.getTextAlignment`): inside an
 * RTL container, 'right' renders at the physical left. Ordinary text therefore uses the logical
 * 'start', which is the right edge in Arabic and the left edge in English. `writingDirection`
 * sets the paragraph's base direction on iOS, so mixed Arabic and Latin text keeps its order.
 */
export function startAligned(locale: Locale) {
  return { textAlign: 'start', writingDirection: direction(locale) } as const;
}

/**
 * A left-to-right island for machine entry (the phone number field) in either language: its own
 * LTR layout direction makes 'left' the physical left on both platforms.
 */
export const LTR_FIELD = { direction: 'ltr', writingDirection: 'ltr', textAlign: 'left' } as const;

/**
 * The value of a shared field, under its label: at the left in English and at the right in Arabic.
 * The same left-to-right island, because Android aligns 'start' by the first letter of the value: a
 * Latin name in an Arabic form stood at the left. A number or code also reads left to right.
 */
export function fieldValue(locale: Locale, leftToRight: boolean) {
  return {
    direction: 'ltr',
    writingDirection: leftToRight ? 'ltr' : direction(locale),
    textAlign: direction(locale) === 'rtl' ? 'right' : 'left',
  } as const;
}
