import { StyleSheet, Text, type TextProps } from 'react-native';
import type { MobileTypeRoleName } from '@tornaki/tokens';
import { startAligned } from '../text-direction';
import { useEditorialFont } from './fonts';
import { useLocale } from './locale';
import { color, typeStyle } from './theme';

const TONES = {
  primary: color['text.primary'],
  muted: color['text.muted'],
  brand: color['action.primary.background'],
  error: color['status.error.text'],
} as const;

interface AppTextProps extends TextProps {
  /** The type role; `display` is the editorial face, for approved editorial headings only. */
  variant?: MobileTypeRoleName;
  tone?: keyof typeof TONES;
  center?: boolean;
}

/** All text of the shared design: a type role, a tone, and the reading direction of the language. */
export function AppText({ variant = 'body', tone = 'primary', center, style, ...rest }: AppTextProps) {
  const locale = useLocale();
  const { family, pending } = useEditorialFont(locale);
  return (
    <Text
      {...rest}
      style={[
        startAligned(locale),
        typeStyle(variant, locale, family),
        { color: TONES[tone] },
        center && styles.center,
        variant === 'display' && pending && styles.pending,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  pending: { opacity: 0 },
});
