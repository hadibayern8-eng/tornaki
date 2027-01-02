import { Pressable, StyleSheet, View } from 'react-native';
import { parseIntegerInput } from '@tornaki/domain';
import { ITEM_COUNT_BOUNDS } from '@tornaki/domain/checkout';
import type { Ui } from '../customer-ui';
import { AppText, TextField } from '../ui';
import { color, focusRing, radius, size, space } from '../ui/theme';
import { useFocus } from '../ui/use-focus';

/** The count one step away, or null when there is none: at a bound, or while the text is not a count. */
export function stepped(value: string, by: 1 | -1): string | null {
  const { min, max } = ITEM_COUNT_BOUNDS;
  if (value.trim() === '') return by === 1 ? String(min) : null;
  // Zero is never a count, but one more than zero is.
  const read = parseIntegerInput(value, { ...ITEM_COUNT_BOUNDS, min: 0 });
  if (!read.ok) return null;
  const next = read.value + by;
  return next < min || next > max ? null : String(next);
}

/** A count: typed, or changed one at a time. What is typed is never corrected, only refused where it stands. */
export function Stepper({
  label,
  name,
  program,
  value,
  error,
  disabled,
  ui,
  onChange,
}: {
  label: string;
  name: string;
  /** Whose count it is, for the two buttons. */
  program: string;
  value: string;
  error?: string;
  disabled: boolean;
  ui: Ui;
  onChange: (value: string) => void;
}) {
  const less = stepped(value, -1);
  const more = stepped(value, 1);
  return (
    <View style={styles.row}>
      <Step
        sign="−"
        name={ui.text('till.less', { program })}
        disabled={disabled || less === null}
        onPress={() => less !== null && onChange(less)}
      />
      <View style={styles.field}>
        <TextField
          label={label}
          name={name}
          value={value}
          error={error}
          disabled={disabled}
          leftToRight
          keyboardType="number-pad"
          onChangeText={onChange}
        />
      </View>
      <Step
        sign="+"
        name={ui.text('till.more', { program })}
        disabled={disabled || more === null}
        onPress={() => more !== null && onChange(more)}
      />
    </View>
  );
}

function Step(props: { sign: string; name: string; disabled: boolean; onPress: () => void }) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={props.name}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.step,
        pressed && styles.pressed,
        props.disabled && styles.disabled,
        focused && focusRing,
      ]}
    >
      <AppText
        variant="value"
        style={{ color: color[props.disabled ? 'control.disabled.text' : 'icon.default'] }}
      >
        {props.sign}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space[2] },
  field: { flex: 1 },
  step: {
    width: size.button,
    minHeight: size.field,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.control'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
});
