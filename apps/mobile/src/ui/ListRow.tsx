import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { color, focusRing, radius, size, space } from './theme';
import { useFocus } from './use-focus';

interface ListRowProps {
  title: string;
  /** A choice may have none: its place then stays empty until it is chosen. */
  icon?: IconName;
  /** A picture in the icon's place, such as a flag. The check of a chosen row then stands at the end. */
  picture?: ReactNode;
  supporting?: string;
  /** How it stands, in words under the supporting text. */
  status?: string;
  /** The status, or the supporting text of a row without one, says that something is still open, and is read as such. */
  attention?: boolean;
  onPress: () => void;
  /** One of several choices, currently chosen: shown by tint and a check, and announced. */
  selected?: boolean;
  disabled?: boolean;
  /** Set apart from the white rows around it, as the wallet's way to the past programs is drawn. */
  tinted?: boolean;
  /** An earned reward, ready for pickup: the one use of the apricot surface. */
  earned?: boolean;
}

/** A row that opens or chooses something (components C69 and C74). The whole row is the target. */
export function ListRow({
  title,
  icon,
  picture,
  supporting,
  status,
  attention = false,
  onPress,
  selected,
  disabled = false,
  tinted = false,
  earned = false,
}: ListRowProps) {
  const { focused, focusHandlers } = useFocus();
  const drawn = selected ? 'check' : icon;
  const tint = disabled ? color['control.disabled.text'] : color['icon.default'];
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={[title, supporting?.replaceAll('\n', ', '), status].filter(Boolean).join(', ')}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        (selected || tinted) && styles.selected,
        earned && styles.earned,
        pressed && styles.pressed,
        disabled && styles.disabled,
        focused && focusRing,
      ]}
    >
      {picture ?? (drawn ? <Icon name={drawn} tint={tint} /> : <View style={styles.noIcon} />)}
      <View style={styles.text}>
        <AppText variant="row" tone={disabled ? 'muted' : 'primary'}>
          {title}
        </AppText>
        {supporting !== undefined && (
          <AppText
            variant="supporting"
            tone={earned ? 'primary' : 'muted'}
            style={attention && !status && styles.attention}
          >
            {supporting}
          </AppText>
        )}
        {status !== undefined && (
          <AppText
            variant="supporting"
            tone={earned ? 'primary' : 'muted'}
            style={attention && styles.attention}
          >
            {status}
          </AppText>
        )}
      </View>
      {picture !== undefined && selected && <Icon name="check" tint={tint} />}
      {selected === undefined && <Icon name="next" size={size.icon.chevron} tint={tint} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    // Puts the icon 30 from the row's edge and the title 56, as drawn.
    paddingStart: space[4] + size.border + 1,
    paddingEnd: space[3] + size.border + 1,
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  noIcon: { width: size.icon.row },
  text: { flex: 1 },
  attention: { color: color['status.warning.text'], fontWeight: '700' },
  selected: { backgroundColor: color['surface.tint'], borderColor: color['surface.tint'] },
  earned: {
    backgroundColor: color['reward.earned.background'],
    borderColor: color['reward.earned.background'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  disabled: { backgroundColor: color['control.disabled'], borderColor: color['control.disabled'] },
});
