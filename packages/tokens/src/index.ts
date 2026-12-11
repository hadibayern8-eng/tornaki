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

/**
 * Spacing scale (rem), required by docs/ux/screens.md. A small, 4-px based scale shared by web
 * and mobile; components refer to the step name, never to raw lengths.
 */
export const spacing = {
  '1': '0.25rem',
  '2': '0.5rem',
  '3': '0.75rem',
  '4': '1rem',
  '5': '1.5rem',
  '6': '2rem',
  '7': '3rem',
  '8': '4rem',
  '9': '6rem',
} as const;

/**
 * Typography roles (docs/landing/design.md, approved December 11, 2026): an editorial serif for
 * display headings, a readable sans-serif for functional text, restrained monospaced labels for
 * ticket details. System font stacks only: no font files are downloaded at build or run time
 * (docs/decisions/0012). Arabic falls back to the platform's Arabic faces in each stack.
 */
export const typography = {
  'font.display':
    "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', 'Noto Naskh Arabic', 'Traditional Arabic', Georgia, serif",
  'font.text': "system-ui, -apple-system, 'Segoe UI', Tahoma, 'Noto Sans Arabic', 'Geeza Pro', sans-serif",
  'font.mono': "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
  'size.label': '0.8125rem',
  'size.small': '0.875rem',
  'size.body': '1rem',
  'size.lead': '1.1875rem',
  'size.h3': '1.25rem',
  'size.h2': 'clamp(1.75rem, 1.2rem + 2.2vw, 2.75rem)',
  'size.display': 'clamp(2.5rem, 1.4rem + 4.6vw, 4.75rem)',
  'leading.tight': '1.1',
  'leading.body': '1.55',
  'radius.small': '6px',
  'radius.medium': '12px',
  'radius.large': '20px',
} as const;

/**
 * Public website typography (owner-approved landing refinement, docs/decisions/0012). Self-hosted
 * OFL fonts served from apps/web/public/fonts; each Latin and Arabic face covers only its own
 * script through unicode-range, so one stack serves both languages and the browser picks the
 * Arabic face for Arabic glyphs. Applied only under the public site's `.public-site` wrapper; the
 * dashboard and the mobile app keep `typography` above.
 */
export const publicTypography = {
  'font.public.display': "'Libre Baskerville', 'Noto Naskh Arabic', Georgia, serif",
  'font.public.text': "Inter, 'Noto Sans Arabic', system-ui, -apple-system, 'Segoe UI', sans-serif",
  'font.public.mono': "'IBM Plex Mono', 'Noto Sans Arabic', ui-monospace, Menlo, Consolas, monospace",
  'size.public.display': 'clamp(2.5rem, 4.75vw, 4.375rem)',
  'size.public.h2': 'clamp(2rem, 1.35rem + 2.1vw, 3.25rem)',
} as const;

/** CSS custom properties for the web, e.g. --color-action-primary-background, --space-4, --font-display. */
export function cssVariables(): string {
  return [
    ...Object.entries(roles).map(([role, hex]) => `--color-${role.replaceAll('.', '-')}: ${hex};`),
    ...Object.entries(spacing).map(([step, value]) => `--space-${step}: ${value};`),
    ...Object.entries(typography).map(([role, value]) => `--${role.replaceAll('.', '-')}: ${value};`),
    ...Object.entries(publicTypography).map(([role, value]) => `--${role.replaceAll('.', '-')}: ${value};`),
  ].join('\n');
}
