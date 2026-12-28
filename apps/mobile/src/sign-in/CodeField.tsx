import { useEffect, useRef } from 'react';
import { StyleSheet, TextInput, useWindowDimensions, View, type TextInputInstance } from 'react-native';
import { t } from '@tornaki/i18n';
import { AppText, useLocale } from '../ui';
import { color, size, space, typeStyle } from '../ui/theme';
import { useFocus } from '../ui/use-focus';

export const CODE_LENGTH = 6;
/** Android is still closing the keyboard of the field before; asked for at once, the new one is closed with it. */
const KEYBOARD_PAUSE_MS = 150;
const PLACES = [...Array(CODE_LENGTH).keys()];

interface CodeFieldProps {
  value: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (code: string) => void;
}

/**
 * The code in six boxes, left to right in both languages (revision 02). There is one real input, laid over
 * them without a drawing of its own: so the system can fill the code in, a paste brings all six digits, and a
 * screen reader meets one field, not six.
 */
export function CodeField({ value, invalid, disabled, onChange }: CodeFieldProps) {
  const locale = useLocale();
  const { fontScale } = useWindowDimensions();
  const { focused, focusHandlers } = useFocus();
  const input = useRef<TextInputInstance>(null);
  const asked = useRef(false);
  // The page exists to enter the code: the keyboard comes with it, once, and only when the field can be used.
  // The page may appear a moment before the request behind it has ended, and Android refuses a field that is
  // disabled. autoFocus is refused as well: it comes before the input has a size (both seen on the emulator).
  useEffect(() => {
    if (disabled || asked.current) return;
    const pause = setTimeout(() => {
      asked.current = true;
      input.current?.focus();
    }, KEYBOARD_PAUSE_MS);
    return () => clearTimeout(pause);
  }, [disabled]);
  const next = Math.min(value.length, CODE_LENGTH - 1);
  // Large digits stay whole, and all six boxes stay in the row.
  const minHeight = Math.max(size.entry.box.height, (typeStyle('value', 'en').lineHeight ?? 0) * fontScale);
  return (
    <View style={styles.field}>
      <View
        style={styles.boxes}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {PLACES.map((place) => (
          <View
            key={place}
            testID={`code-box-${place}`}
            style={[
              styles.box,
              { minHeight },
              disabled && styles.disabled,
              focused && place === next && styles.active,
              invalid && styles.invalid,
            ]}
          >
            <AppText variant="value" center tone={disabled ? 'muted' : 'primary'}>
              {value[place] ?? ''}
            </AppText>
          </View>
        ))}
      </View>
      <TextInput
        {...focusHandlers}
        ref={input}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        accessibilityLabel={t(locale, 'signIn.code.field')}
        accessibilityState={{ disabled }}
        caretHidden
        autoCorrect={false}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        maxLength={CODE_LENGTH}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { direction: 'ltr' },
  boxes: { flexDirection: 'row', gap: space[2] },
  box: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: size.entry.box.radius,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  // The digit stands in the middle, so a wider border moves nothing.
  active: { borderWidth: size.focusRing, borderColor: color['action.primary.background'] },
  invalid: { borderWidth: size.focusRing, borderColor: color['status.error.text'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
  // Not transparent as a whole: Android would then hide it from screen readers. The letters are too small to
  // be in the way, so a tap anywhere sets the caret after the last digit.
  input: {
    ...StyleSheet.absoluteFill,
    padding: 0,
    fontSize: 1,
    // Android takes a wholly transparent color for none, and draws the letters in its own.
    color: `${color['surface.card']}01`,
    backgroundColor: 'transparent',
    direction: 'ltr',
    writingDirection: 'ltr',
    textAlign: 'left',
  },
});
