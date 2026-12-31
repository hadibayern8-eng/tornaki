import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { color, focusRing, radius, size, space } from './theme';
import { useFocus } from './use-focus';

interface SwitchProps {
  label: string;
  /** What a screen reader says when the label alone does not tell which one. */
  name?: string;
  /** What is known to be true. Pressing asks for the other state; the switch moves only once `value` does. */
  value: boolean;
  /** The state in words, so that neither color nor place carries it alone. */
  stateLabel: string;
  onChange: (value: boolean) => void;
  supporting?: string;
  disabled?: boolean;
  /** Why it cannot be used; read with the switch. */
  disabledReason?: string;
  /** Its change is on the way: further presses do nothing. */
  busy?: boolean;
  /** Shown in place of the state while busy. */
  busyLabel?: string;
}

/** A setting that is on or off (component C26; CUS-06-080 and 081). The whole row is the target. */
export function Switch({
  label,
  name = label,
  value,
  stateLabel,
  onChange,
  supporting,
  disabled = false,
  disabledReason,
  busy = false,
  busyLabel,
}: SwitchProps) {
  const { focused, focusHandlers } = useFocus();
  const locked = disabled || busy;
  // Off as Astra drew it; on as colors.md has it, a filled track with a white knob.
  const accent = disabled
    ? color['control.disabled.text']
    : color[value ? 'action.primary.background' : 'border.control'];
  const filled = value && !busy;
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="switch"
      accessibilityLabel={supporting ? `${name}, ${supporting}` : name}
      accessibilityState={{ checked: value, disabled: locked, busy }}
      accessibilityValue={busy && busyLabel ? { text: busyLabel } : undefined}
      accessibilityHint={disabled ? disabledReason : undefined}
      disabled={locked}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.pressed,
        disabled && styles.disabled,
        focused && focusRing,
      ]}
    >
      <View style={styles.text}>
        <AppText variant="switchLabel" tone={disabled ? 'muted' : 'primary'}>
          {label}
        </AppText>
        {supporting !== undefined && (
          <AppText variant="supporting" tone="muted">
            {supporting}
          </AppText>
        )}
      </View>
      <AppText variant="switchState" tone={value && !locked ? 'primary' : 'muted'} style={styles.state}>
        {busy && busyLabel ? busyLabel : stateLabel}
      </AppText>
      {/* `flex-start` and `flex-end` follow the reading direction: on is at the end in both languages. */}
      <View
        style={[styles.track, value && styles.on, filled && { backgroundColor: accent, borderColor: accent }]}
        testID={`switch-${value ? 'on' : 'off'}`}
      >
        {busy ? (
          <ActivityIndicator size={size.switch.knob} color={color['action.primary.background']} />
        ) : (
          <View style={[styles.knob, { backgroundColor: filled ? color['surface.card'] : accent }]} />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.switch.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingStart: space[4],
    paddingEnd: space[4] + space[1],
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
  text: { flex: 1 },
  state: { flexShrink: 0 },
  track: {
    width: size.switch.width,
    height: size.switch.height,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: size.switch.inset - size.border,
    borderRadius: size.switch.height / 2,
    borderWidth: size.border,
    borderColor: color['border.control'],
    backgroundColor: color['surface.card'],
  },
  on: { justifyContent: 'flex-end' },
  knob: { width: size.switch.knob, height: size.switch.knob, borderRadius: size.switch.knob / 2 },
});
