/**
 * Shared color tokens for web and mobile.
 *
 * APPROVED. Values come from docs/ux/colors.md, which the owner approved on
 * December 10, 2026 without value changes. When a color decision changes, update
 * docs/ux/colors.md and this file in the same change; a unit test compares them.
 */
export const TOKENS_STATUS = 'approved' as const;

/** Palette: token name to sRGB hex, exactly as in docs/ux/colors.md section 1. */
export const palette = {
  Brand: '#492341',
  BrandHover: '#603258',
  BrandPressed: '#35182F',
  BrandTint: '#F2EAF0',
  Apricot: '#FFAB78',
  ApricotTint: '#FFF0E6',
  Canvas: '#FFF8F1',
  White: '#FFFFFF',
  WorkCanvas: '#F7F5F7',
  Ink: '#251F24',
  Muted: '#625761',
  Line: '#DFD8DE',
  Control: '#796D77',
  Disabled: '#EAE6E9',
  Black: '#000000',
  Success: '#176145',
  SuccessTint: '#E8F5EE',
  Warning: '#805000',
  WarningTint: '#FFF3D6',
  Error: '#A12638',
  ErrorTint: '#FDECEF',
  Info: '#245787',
  InfoTint: '#EDF4FC',
} as const;

export type PaletteToken = keyof typeof palette;

/**
 * Semantic roles. Components use these names, never raw hex values
 * (docs/ux/colors.md section 8, item 1). Further roles are added with the screens that need them.
 */
export const roles = {
  'surface.public': palette.Canvas,
  'surface.workspace': palette.WorkCanvas,
  'surface.card': palette.White,
  'text.primary': palette.Ink,
  'text.muted': palette.Muted,
  'text.onBrand': palette.White,
  'text.onApricot': palette.Ink,
  'action.primary.background': palette.Brand,
  'action.primary.hover': palette.BrandHover,
  'action.primary.pressed': palette.BrandPressed,
  'action.primary.text': palette.White,
  'action.secondary.border': palette.Brand,
  'action.secondary.hover': palette.BrandTint,
  'reward.earned.background': palette.Apricot,
  'reward.earned.text': palette.Ink,
  'reward.detail.background': palette.ApricotTint,
  'border.decorative': palette.Line,
  'border.control': palette.Control,
  'control.disabled': palette.Disabled,
  'control.disabled.text': palette.Muted,
  'focus.inner': palette.White,
  'focus.outer': palette.Brand,
  'qr.module': palette.Black,
  'qr.background': palette.White,
  'footer.background': palette.BrandPressed,
  'status.success.text': palette.Success,
  'status.success.background': palette.SuccessTint,
  'status.warning.text': palette.Warning,
  'status.warning.background': palette.WarningTint,
  'status.error.text': palette.Error,
  'status.error.background': palette.ErrorTint,
  'status.info.text': palette.Info,
  'status.info.background': palette.InfoTint,
} as const satisfies Record<string, string>;

export type ColorRole = keyof typeof roles;

/** CSS custom properties for the web, e.g. --color-action-primary-background. */
export function cssVariables(): string {
  return Object.entries(roles)
    .map(([role, hex]) => `--color-${role.replaceAll('.', '-')}: ${hex};`)
    .join('\n');
}
