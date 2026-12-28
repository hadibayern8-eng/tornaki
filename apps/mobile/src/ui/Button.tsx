import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { buttonRadius, color, focusRing, size, space, touchTarget } from './theme';
import { useFocus } from './use-focus';

type Variant = 'primary' | 'secondary' | 'danger' | 'link';

interface Look {
  background: string;
  pressed: string;
  border: string;
  text: string;
}

const CLEAR = 'transparent';
const LOOKS: Record<Variant, Look> = {
  primary: {
    background: color['action.primary.background'],
    pressed: color['action.primary.pressed'],
    border: CLEAR,
    text: color['action.primary.text'],
  },
  secondary: {
    background: color['surface.card'],
    pressed: color['action.secondary.hover'],
    border: color['border.control'],
    text: color['action.secondary.border'],
  },
  danger: {
    background: color['action.danger.background'],
    pressed: color['action.danger.pressed'],
    border: CLEAR,
    text: color['action.danger.text'],
  },
  link: {
    background: CLEAR,
    pressed: color['action.secondary.hover'],
    border: CLEAR,
    text: color['action.primary.background'],
  },
};
const DISABLED: Look = {
  background: color['control.disabled'],
  pressed: color['control.disabled'],
  border: CLEAR,
  text: color['control.disabled.text'],
};

interface ButtonProps {
  label: string;
  /** What a screen reader says when the label alone does not tell which one, as in a list. */
  name?: string;
  onPress: () => void;
  variant?: Variant;
  disabled?: boolean;
  /** One request is in flight: the label stays, an indicator joins it and further taps do nothing. */
  busy?: boolean;
  /** What a screen reader says while busy. */
  busyLabel?: string;
  /** Why the action is not available; read with the button. */
  disabledReason?: string;
  /** Fully round ends on both platforms, as the pages before sign-in are drawn (revision 02). */
  round?: boolean;
}

/** The four actions of the design (components C08 to C11, C13 and C14). */
export function Button({
  label,
  name = label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  busyLabel,
  disabledReason,
  round = false,
}: ButtonProps) {
  const { focused, focusHandlers } = useFocus();
  const look = disabled && variant !== 'link' ? DISABLED : LOOKS[variant];
  const text = disabled ? DISABLED.text : look.text;
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: disabled || busy, busy }}
      accessibilityValue={busy && busyLabel ? { text: busyLabel } : undefined}
      accessibilityHint={disabled ? disabledReason : undefined}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'link' ? styles.link : styles.block,
        round && styles.round,
        { backgroundColor: pressed ? look.pressed : look.background, borderColor: look.border },
        focused && focusRing,
      ]}
    >
      <AppText variant="button" center style={[styles.label, { color: text }]}>
        {label}
      </AppText>
      {busy && (
        <View style={styles.indicator}>
          <ActivityIndicator size="small" color={text} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: buttonRadius,
    borderWidth: size.border,
  },
  block: { minHeight: size.button, paddingHorizontal: space[7], paddingVertical: space[3] },
  round: { borderRadius: size.button / 2 },
  link: { minHeight: touchTarget, paddingHorizontal: space[2], alignSelf: 'flex-start' },
  label: { flexShrink: 1 },
  // At the start of the button, as drawn, and outside the row's flow: the label does not move when the
  // request starts.
  indicator: { position: 'absolute', start: space[4] },
});
