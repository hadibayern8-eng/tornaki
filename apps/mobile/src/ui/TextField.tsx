import { useRef } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { fieldValue } from '../text-direction';
import { AppText } from './AppText';
import { useLocale } from './locale';
import { color, focusRing, radius, size, space, typeStyle } from './theme';
import { useFocus } from './use-focus';

interface TextFieldProps extends Omit<TextInputProps, 'style' | 'accessibilityLabel' | 'editable'> {
  /** Shown inside the field, above the value, and read as its name. */
  label: string;
  /** What a screen reader says when the label alone does not tell which field, as among several programs. */
  name?: string;
  /** Guidance below the field. */
  hint?: string;
  /** Why the value was refused; replaces the hint and marks the field. */
  error?: string;
  /** Marks the field when the reason is already shown elsewhere, as in a banner. */
  invalid?: boolean;
  disabled?: boolean;
  /** A number or code, which reads left to right in both languages. */
  leftToRight?: boolean;
  /** Sets the characters apart, as in a verification code. */
  spaced?: boolean;
}

/** A labeled field (components C15, C19, C21 and C56). The whole field opens the keyboard. */
export function TextField({
  label,
  name = label,
  hint,
  error,
  invalid = false,
  disabled = false,
  leftToRight = false,
  spaced = false,
  onFocus,
  onBlur,
  ...input
}: TextFieldProps) {
  const locale = useLocale();
  const field = useRef<TextInputInstance>(null);
  const { focused, focusHandlers } = useFocus();
  const { fontScale } = useWindowDimensions();
  // The line height becomes the least height of the input. Without one, Android (seen on the emulator)
  // measured the input as empty after the first character, removed it and closed the keyboard.
  const { lineHeight, ...inputType } = typeStyle('input', locale);
  const refused = invalid || error !== undefined;
  const below = error ?? hint;
  return (
    <View style={styles.stack}>
      <Pressable
        accessible={false}
        disabled={disabled}
        onPress={() => field.current?.focus()}
        style={[styles.box, refused && styles.refused, disabled && styles.disabled, focused && focusRing]}
      >
        {/* The input carries this text as its name, so it is not read twice. */}
        <AppText
          variant="fieldLabel"
          tone="muted"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {label}
        </AppText>
        <TextInput
          {...input}
          ref={field}
          accessibilityLabel={name}
          accessibilityHint={below}
          accessibilityState={{ disabled }}
          editable={!disabled}
          onFocus={(event) => {
            focusHandlers.onFocus();
            onFocus?.(event);
          }}
          onBlur={(event) => {
            focusHandlers.onBlur();
            onBlur?.(event);
          }}
          cursorColor={color['action.primary.background']}
          selectionColor={color['action.primary.background']}
          style={[
            styles.input,
            fieldValue(locale, leftToRight),
            { ...inputType, minHeight: (lineHeight ?? 0) * fontScale },
            { color: disabled ? color['control.disabled.text'] : color['field.value'] },
            spaced && styles.spaced,
          ]}
        />
      </Pressable>
      {below !== undefined && (
        <AppText
          variant={error === undefined ? 'supporting' : 'error'}
          tone={error === undefined ? 'muted' : 'error'}
          accessibilityRole={error === undefined ? undefined : 'alert'}
        >
          {below}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[2] },
  box: {
    minHeight: size.field,
    justifyContent: 'center',
    gap: space[1],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.control'],
    backgroundColor: color['surface.card'],
  },
  refused: { borderColor: color['status.error.text'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
  input: { padding: 0 },
  spaced: { letterSpacing: space[2] },
});
