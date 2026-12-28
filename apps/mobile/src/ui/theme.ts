import { Platform, type TextStyle } from 'react-native';
import type { Locale } from '@tornaki/i18n';
import {
  mobileElevation,
  mobileRadii,
  mobileRoles,
  mobileSizes,
  mobileSpacing,
  mobileType,
  roles,
  type MobileTypeRoleName,
} from '@tornaki/tokens';

/**
 * The shared tokens as React Native reads them. Components take every color, size and distance
 * from here; none types its own (docs/ux/colors.md, section 8).
 */
export const color = { ...roles, ...mobileRoles };
export const space = mobileSpacing;
export const radius = mobileRadii;
export const size = mobileSizes;

const android = Platform.OS === 'android';

/** 48 dp on Android, 44 pt on iOS. */
export const touchTarget = android ? size.touchTarget.android : size.touchTarget.ios;

/** Android draws buttons as pills, iOS with the medium radius (component C08). */
export const buttonRadius = android ? radius.pill : radius.medium;

/** The two-color focus ring, for a hardware keyboard or switch access and for the field in use. */
export const focusRing = {
  boxShadow: `0 0 0 ${size.focusRing}px ${color['focus.inner']}, 0 0 0 ${2 * size.focusRing}px ${color['focus.outer']}`,
} as const;

/** The soft shadow of the white parts of the sign-in page (revision 02). */
export const entryShadow = {
  boxShadow: [
    { offsetX: 0, offsetY: mobileElevation.entry.y, blurRadius: mobileElevation.entry.blur, color: shade() },
  ],
} as const;

function shade() {
  const alpha = Math.round(mobileElevation.entry.opacity * 255);
  return `${color['text.primary']}${alpha.toString(16).padStart(2, '0')}`;
}

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * One type role in one language. `editorialFamily` is the loaded display face, or null while the
 * system's bold face stands in for it (fonts.tsx). The display files are true Bold cuts, so no
 * weight is asked for with them: a requested weight could make the system embolden them again.
 */
export function typeStyle(
  role: MobileTypeRoleName,
  locale: Locale,
  editorialFamily: string | null = null,
): TextStyle {
  const { face, weight, size: sizes, line } = mobileType[role];
  const base: TextStyle = { fontSize: sizes[locale], lineHeight: line[locale] };
  if (face === 'display' && editorialFamily) return { ...base, fontFamily: editorialFamily };
  return {
    ...base,
    fontWeight: `${weight}`,
    ...(face === 'mono' ? { fontFamily: MONO } : {}),
  };
}
