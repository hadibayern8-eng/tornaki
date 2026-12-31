/**
 * Mobile design tokens: plain numbers (points on iOS, dp and sp on Android) that React Native can
 * read, free of any framework. Shared by the customer, cashier and manager areas of the app.
 *
 * Sources, in order:
 * - spacing and radii restate the approved web values of `index.ts`; a unit test keeps them equal;
 * - type roles, button height and motion are the measurements Astra proposed
 *   (docs/ux/mobile/final-design/01-Design-System/tokens), approved as starting values by owner
 *   decision 64 (D14);
 * - the other sizes are measured in Astra's frames and component specifications (revision 01).
 *
 * None of these is emitted by `cssVariables()`: the website does not change.
 */
import { palette } from './palette.js';

/** The nine approved spacing steps. */
export const mobileSpacing = {
  '1': 4,
  '2': 8,
  '3': 12,
  '4': 16,
  '5': 24,
  '6': 32,
  '7': 48,
  '8': 64,
  '9': 96,
} as const;

/** The three approved radii, and the Android button pill Astra draws. */
export const mobileRadii = { small: 6, medium: 12, large: 20, pill: 26 } as const;

/** Roles the mobile components need beyond the shared `roles`, all from the approved palette. */
export const mobileRoles = {
  'action.danger.background': palette.Error,
  'action.danger.pressed': palette.BrandPressed,
  'action.danger.text': palette.White,
  'field.value': palette.Brand,
  'icon.default': palette.Brand,
  /** A selected row, the circle of an empty state and loading placeholders. */
  'surface.tint': palette.BrandTint,
} as const satisfies Record<string, string>;

export type MobileColorRole = keyof typeof mobileRoles;

/**
 * `display` is the editorial face (Libre Baskerville Bold, Noto Naskh Arabic Bold); `text` is the
 * platform's own face; `mono` the platform's monospaced face for codes and references (decision 20).
 */
export type MobileFace = 'display' | 'text' | 'mono';

interface MobileTypeRole {
  face: MobileFace;
  weight: 400 | 600 | 700;
  size: { en: number; ar: number };
  line: { en: number; ar: number };
}

const role = (
  face: MobileFace,
  weight: MobileTypeRole['weight'],
  size: number | { en: number; ar: number },
  en: number,
  ar: number,
): MobileTypeRole => ({
  face,
  weight,
  size: typeof size === 'number' ? { en: size, ar: size } : size,
  line: { en, ar },
});

/** Type roles; every line height is set for each script, because Arabic marks need more room. */
export const mobileType = {
  display: role('display', 700, { en: 27, ar: 30 }, 38, 50),
  title: role('text', 700, 25, 35, 42),
  section: role('text', 700, 20, 28, 33),
  card: role('text', 700, 17, 24, 29),
  body: role('text', 400, 16, 23, 27),
  /** The title of a list row: body size, bold (component C74). */
  row: role('text', 700, 16, 23, 27),
  supporting: role('text', 400, 14, 20, 24),
  /** The label inside a field (component C15). */
  fieldLabel: role('text', 700, 14, 20, 24),
  caption: role('text', 400, 13, 18, 22),
  button: role('text', 700, 16, 23, 27),
  input: role('text', 700, 19, 27, 32),
  /** The mobile number and its prefix on the sign-in page (revision 02). */
  entry: role('text', 400, 19, 27, 32),
  navigation: role('text', 600, 13, 18, 22),
  /** A switch: what it is for, and its state in words (CUS-06-080 and 081). */
  switchLabel: role('text', 700, 15, 21, 26),
  switchState: role('text', 700, 13, 18, 22),
  value: role('text', 700, 22, 31, 37),
  /** On a reward ticket: whose it is and until when, what it is, and its code (CUS-05-050 and 051). */
  ticketLabel: role('text', 700, 15, 21, 26),
  ticketTitle: role('text', 700, 19, 27, 32),
  ticketCode: role('mono', 700, 27, 38, 44),
  receipt: role('mono', 600, 16, 23, 27),
  code: role('mono', 700, 24, 34, 40),
  status: role('text', 600, 14, 20, 24),
  error: role('text', 400, 16, 23, 27),
} as const satisfies Record<string, MobileTypeRole>;

export type MobileTypeRoleName = keyof typeof mobileType;

/** Sizes in points or dp. Minimums: content may always grow, above all with large text. */
export const mobileSizes = {
  border: 1,
  /** The two-colour focus ring: white inside, plum outside. */
  focusRing: 2,
  touchTarget: { ios: 44, android: 48 },
  button: 56,
  field: 82,
  row: 60,
  header: 48,
  /** Logo A in the header: leading on a first screen, centred beside a Back control. */
  logo: {
    leading: { width: 132, height: 29 },
    centred: { width: 110, height: 24 },
    /** The stacked lockup while the app starts (CUS-01-001). */
    launch: { width: 270, height: 197 },
  },
  icon: { header: 23, row: 22, banner: 21, chevron: 17, navigation: 21 },
  iconStroke: 1.85,
  /** The bottom bar above the gesture area, and the tint behind the icon of the area shown. */
  navigation: { bar: 72, pill: { width: 60, height: 32 } },
  /** A switch and its row (CUS-06-080): the track, the round knob and its distance from the track's edge. */
  switch: { row: 64, width: 50, height: 27, knob: 18, inset: 4 },
  /**
   * A reward ticket: its icon, the start of its icon and of its text from the edge, the part above the
   * perforation, the radius of the two notches and the dashes between them (CUS-05-050).
   */
  ticket: { icon: 30, edge: 22, text: 70, head: 92, notch: 9, dash: 5 },
  /**
   * The pages before the signed-in area (revision 02, owner decision 71): the page margin, the wordmark's
   * canvas, the number field, its round flag and the sign that it opens a list, a provider's tile and mark, and one box of the code.
   */
  entry: {
    margin: 20,
    wordmark: { width: 114, height: 27 },
    field: 54,
    flag: 26,
    /** The character of a flag, which is wider than its size: as wide as the round flag. */
    flagCharacter: 21,
    open: 14,
    tile: { size: 60, radius: 16, mark: 24 },
    box: { height: 55, radius: 14 },
  },
  /** From the bottom actions to the edge of the system's gesture area. */
  actionsBottom: 20,
  /** A single reading column on wide screens. */
  maxContent: 544,
  illustration: 176,
  /** The picture of the welcome page: its shape, and the least it shrinks to (CUS-01-002). */
  picture: { ratio: 358 / 280, min: 120 },
} as const;

/** Milliseconds. Reduced motion uses 0 for all of them. */
export const mobileMotion = {
  press: 90,
  stamp: 180,
  screen: 220,
  sheet: 260,
  completion: 420,
} as const;

/**
 * The design is flat: cards sit on the surface with a border, never with a shadow. Only the number field and
 * the provider tiles of revision 02 have a soft shadow in place of a border: its offset, blur and opacity.
 */
export const mobileElevation = { card: 0, entry: { y: 1, blur: 5, opacity: 0.08 } } as const;
