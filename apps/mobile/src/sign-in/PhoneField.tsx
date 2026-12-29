import { Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { t } from '@tornaki/i18n';
import { LTR_FIELD } from '../text-direction';
import { AppText, Icon, useLocale } from '../ui';
import { color, entryShadow, size, space, touchTarget, typeStyle } from '../ui/theme';
import { useFocus } from '../ui/use-focus';
import { exampleFor, type PhoneCountry, type shownBefore } from './countries';
import { countryName } from './country-search';
import { Flag } from './Flag';

interface PhoneFieldProps {
  value: string;
  /** Whose example an empty field shows. */
  country: PhoneCountry;
  /** The country and the prefix before the number. */
  shown: ReturnType<typeof shownBefore>;
  /** What a screen reader adds to the name of the field. */
  hint: string;
  /** Marks the field; the reason is shown in a message. */
  invalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  /** Opens the countries. */
  onCountry: () => void;
}

/** The country and the mobile number in one white pill. It reads left to right in both languages (revision 02). */
export function PhoneField({
  value,
  country,
  shown,
  hint,
  invalid,
  disabled,
  onChange,
  onCountry,
}: PhoneFieldProps) {
  const locale = useLocale();
  const { fontScale } = useWindowDimensions();
  const { focused, focusHandlers } = useFocus();
  // The least height keeps Android from measuring the input as empty (see TextField).
  const { lineHeight, ...type } = typeStyle('entry', locale);
  const name = shown.country ? countryName(locale, shown.country) : t(locale, 'signIn.country.fromNumber');
  // With large text a whole number with its own country code needs the room of the gaps (360 dp, text 1.5).
  const tight = fontScale > 1.3;
  return (
    <View testID="phone-field" style={[styles.pill, focused && styles.focused, invalid && styles.invalid]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`${t(locale, 'signIn.country.field')} · ${name}`, shown.prefix]
          .filter(Boolean)
          .join(', ')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onCountry}
        style={({ pressed }) => [styles.country, tight && styles.countryTight, pressed && styles.pressed]}
      >
        <Flag country={shown.country} />
        {shown.prefix !== null && (
          <AppText variant="entry" style={LTR_FIELD}>
            {shown.prefix}
          </AppText>
        )}
        <Icon name="down" size={size.entry.open} />
        <View style={styles.divider} />
      </Pressable>
      <TextInput
        {...focusHandlers}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        accessibilityLabel={t(locale, 'signIn.phone.label')}
        accessibilityHint={hint}
        accessibilityState={{ disabled }}
        placeholder={exampleFor(country)}
        placeholderTextColor={color['border.control']}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        cursorColor={color['action.primary.background']}
        selectionColor={color['action.primary.background']}
        style={[
          styles.input,
          tight && styles.inputTight,
          LTR_FIELD,
          { ...type, minHeight: Math.max(size.entry.field - 4, (lineHeight ?? 0) * fontScale) },
          { color: disabled ? color['control.disabled.text'] : color['text.primary'] },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    direction: 'ltr',
    minHeight: size.entry.field,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: size.entry.field / 2,
    // The outline of every control (owner decision 71A, D4). In use or refused it is wider: the padding gives way,
    // so that nothing moves.
    borderWidth: size.border,
    padding: size.focusRing - size.border,
    borderColor: color['border.control'],
    backgroundColor: color['surface.card'],
    overflow: 'hidden',
    ...entryShadow,
  },
  focused: { borderWidth: size.focusRing, padding: 0, borderColor: color['focus.outer'] },
  invalid: { borderWidth: size.focusRing, padding: 0, borderColor: color['status.error.text'] },
  country: {
    minHeight: touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingStart: space[4] - size.focusRing,
  },
  countryTight: { gap: space[1], paddingStart: space[3] },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  divider: { width: size.border, height: '52%', backgroundColor: color['border.decorative'] },
  input: { flex: 1, paddingVertical: 0, paddingStart: space[4], paddingEnd: space[4] },
  inputTight: { paddingStart: space[2], paddingEnd: space[2] },
});
