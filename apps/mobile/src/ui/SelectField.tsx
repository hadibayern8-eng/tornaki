import { Pressable, StyleSheet } from 'react-native';
import { isolateLtr } from '@tornaki/i18n';
import { AppText } from './AppText';
import { color, focusRing, radius, size, space } from './theme';
import { useFocus } from './use-focus';

interface SelectFieldProps {
  label: string;
  /** What is chosen now. */
  value: string;
  /** A prefix or code, which reads left to right in both languages. */
  leftToRight?: boolean;
  disabled?: boolean;
  /** Opens the choices. */
  onPress: () => void;
}

/** A field whose value is chosen on a page of its own (component C15, as drawn for the country). */
export function SelectField({
  label,
  value,
  leftToRight = false,
  disabled = false,
  onPress,
}: SelectFieldProps) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.box,
        pressed && styles.pressed,
        disabled && styles.disabled,
        focused && focusRing,
      ]}
    >
      <AppText variant="fieldLabel" tone="muted">
        {label}
      </AppText>
      <AppText variant="input" tone={disabled ? 'muted' : 'brand'}>
        {leftToRight ? isolateLtr(value) : value}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  pressed: { backgroundColor: color['action.secondary.hover'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
});
