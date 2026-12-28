import { Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { t } from '@tornaki/i18n';
import { LTR_FIELD } from '../text-direction';
import { AppText, useLocale } from '../ui';
import { color, entryShadow, size, space, touchTarget, typeStyle } from '../ui/theme';
import { useFocus } from '../ui/use-focus';
import { countryOf, type PhoneCountry } from './countries';
import { Flag } from './Flag';

interface PhoneFieldProps {
  value: string;
  country: PhoneCountry;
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
  hint,
  invalid,
  disabled,
  onChange,
  onCountry,
}: PhoneFieldProps) {
  const locale = useLocale();
  const { fontScale } = useWindowDimensions();
  const { focused, focusHandlers } = useFocus();
  const { prefix, example } = countryOf(country);
  // The least height keeps Android from measuring the input as empty (see TextField).
  const { lineHeight, ...type } = typeStyle('entry', locale);
  const name = t(locale, `signIn.country.${country}`);
  // With large text a whole number with its own country code needs the room of the gaps (360 dp, text 1.5).
  const tight = fontScale > 1.3;
  return (
    <View style={[styles.pill, focused && styles.focused, invalid && styles.invalid]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`${t(locale, 'signIn.country.field')} · ${name}`, prefix]
          .filter(Boolean)
          .join(', ')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onCountry}
        style={({ pressed }) => [styles.country, tight && styles.countryTight, pressed && styles.pressed]}
      >
        <Flag country={country} />
        {prefix !== null && (
          <AppText variant="entry" style={LTR_FIELD}>
            {prefix}
          </AppText>
        )}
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
        placeholder={example}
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
    // Always there, so that nothing moves when the field is used or refused.
    borderWidth: size.focusRing,
    borderColor: color['surface.card'],
    backgroundColor: color['surface.card'],
    overflow: 'hidden',
    ...entryShadow,
  },
  focused: { borderColor: color['focus.outer'] },
  invalid: { borderColor: color['status.error.text'] },
  country: {
    minHeight: touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingStart: space[4] - size.focusRing,
  },
  countryTight: { gap: space[2], paddingStart: space[3] },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  divider: { width: size.border, height: '52%', backgroundColor: color['border.decorative'] },
  input: { flex: 1, paddingVertical: 0, paddingStart: space[4], paddingEnd: space[4] },
  inputTight: { paddingStart: space[2], paddingEnd: space[2] },
});
