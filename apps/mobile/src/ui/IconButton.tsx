import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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
  /** A dot on the icon: something new is behind it. The label has to say it too. */
  marked?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** A control of the header drawn as an icon alone (components C04 and C05). */
export function IconButton({
  icon,
  label,
  onPress,
  back,
  disabled = false,
  hint,
  marked,
  style,
}: IconButtonProps) {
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
      {marked && <View testID="mark" style={styles.mark} />}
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
  /** At the upper end corner of the icon, with a ring of the page's color so that it stands apart from the line. */
  mark: {
    position: 'absolute',
    top: (size.header - size.icon.header) / 2 - 2,
    end: (size.header - size.icon.header) / 2 - 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: color['surface.public'],
    backgroundColor: color['status.error.text'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
});
