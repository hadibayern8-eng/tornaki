import type { Metadata } from 'next';
import type { CSSProperties } from 'react';

/**
 * Logo A, "The Return" (owner decisions 17 and 34; docs/brand/guidelines.md). Every placement
 * renders one of the approved SVGs in public/images/brand/ unchanged, from the same origin: never
 * recolored, retyped, rasterized or mirrored. The width and height attributes carry the
 * artwork's canvas, so the browser reserves its intrinsic ratio before it loads; CSS sets only
 * the rendered height. Primary goes on light surfaces, reverse on plum.
 */
const CANVAS = {
  horizontal: { width: 840, height: 232 },
  compact: { width: 752, height: 162 },
  symbol: { width: 232, height: 232 },
  wordmark: { width: 608, height: 144 },
} as const;

export type LogoLockup = keyof typeof CANVAS;
export type LogoTreatment = 'primary' | 'reverse';

/**
 * `alt` is the accessible name, from the language catalog: `brand.home` when the logo is a
 * link's only content, `brand.name` on its own, empty inside decorative artwork.
 */
export function BrandLogo({
  lockup,
  treatment,
  alt,
  className,
  style,
}: {
  lockup: LogoLockup;
  treatment: LogoTreatment;
  alt: string;
  className?: string;
  /** Only for pages outside the locale layout's style sheets (the root entry page). */
  style?: CSSProperties;
}) {
  const { width, height } = CANVAS[lockup];
  return (
    <img
      className={className ? `brand-logo ${className}` : 'brand-logo'}
      style={style}
      src={`/images/brand/${lockup}-${treatment}.svg`}
      width={width}
      height={height}
      alt={alt}
      decoding="async"
    />
  );
}

/**
 * The approved website icons (docs/brand/README.md#web-runtime-files). Same-origin files only;
 * no web manifest, because PWA support is not approved.
 */
export const BRAND_ICONS = {
  icon: [
    { url: '/images/brand/icons/favicon.ico', sizes: '16x16 32x32 48x48 64x64' },
    { url: '/images/brand/icons/favicon.svg', type: 'image/svg+xml', sizes: 'any' },
    { url: '/images/brand/icons/favicon-32x32.png', type: 'image/png', sizes: '32x32' },
    { url: '/images/brand/icons/favicon-16x16.png', type: 'image/png', sizes: '16x16' },
  ],
  apple: { url: '/images/brand/icons/apple-touch-icon-180x180.png', sizes: '180x180' },
} satisfies Metadata['icons'];
