import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { color, focusRing, radius, size } from './theme';
import { useFocus } from './use-focus';

interface IconButtonProps {
  icon: IconName;
  /** What a screen reader says: nothing is written on the control. */
  label: string;
  onPress: () => void;
  /** Points a directional icon backward. */
  back?: boolean;
  disabled?: boolean;
  /** Why it does nothing now; read with a disabled control. */
  hint?: string;
  style?: StyleProp<ViewStyle>;
}

/** A control of the header drawn as an icon alone (components C04 and C05). */
export function IconButton({ icon, label, onPress, back, disabled = false, hint, style }: IconButtonProps) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      accessibilityHint={disabled ? hint : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.control, style, pressed && styles.pressed, focused && focusRing]}
    >
      <Icon
        name={icon}
        back={back}
        size={size.icon.header}
        tint={disabled ? color['control.disabled.text'] : color['icon.default']}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  control: {
    width: size.header,
    height: size.header,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.large,
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
});
