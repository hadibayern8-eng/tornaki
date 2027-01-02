import { Pressable, StyleSheet, View } from 'react-native';
import type { Tile } from '../cashier-tiles';
import type { Ui } from '../customer-ui';
import { AppText, Icon } from '../ui';
import { color, focusRing, radius, size, space } from '../ui/theme';
import { useFocus } from '../ui/use-focus';
import { emblemIcon } from '../wallet/program-text';
import { tileLines } from './text';

/** One program of the shop. The whole tile opens its purchase; one that cannot be sold now says why and opens nothing. */
export function ProgramTile({ tile, ui, onPress }: { tile: Tile; ui: Ui; onPress: () => void }) {
  const { focused, focusHandlers } = useFocus();
  const lines = tileLines(tile, ui);
  const open = tile.status === 'available';
  const title = ui.name(tile.name);
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={[
        open ? `${ui.text('checkout.new')}: ${title}` : title,
        lines.status,
        lines.rule,
        lines.reward,
        lines.ends,
      ].join('. ')}
      accessibilityState={{ disabled: !open }}
      disabled={!open}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        !open && styles.closed,
        pressed && styles.pressed,
        focused && focusRing,
      ]}
    >
      <View style={styles.head}>
        <Icon name={emblemIcon(tile.emblem)} tint={open ? undefined : color['control.disabled.text']} />
        <AppText variant="row" style={styles.title}>
          {title}
        </AppText>
        {open && (
          <AppText variant="caption" style={[styles.badge, styles.available]}>
            {lines.status}
          </AppText>
        )}
      </View>
      {/* Why it is closed is a sentence: beside the name it would leave the name no room. */}
      {!open && (
        <AppText variant="caption" style={[styles.badge, styles.unavailable]}>
          {lines.status}
        </AppText>
      )}
      <AppText variant="supporting">{lines.rule}</AppText>
      <AppText variant="supporting">{lines.reward}</AppText>
      <AppText variant="caption" tone="muted">
        {lines.ends}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  closed: { backgroundColor: color['control.disabled'] },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[3], flexWrap: 'wrap' },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: '50%' },
  badge: {
    paddingHorizontal: space[2],
    borderRadius: radius.medium,
    overflow: 'hidden',
    fontWeight: '600',
  },
  available: { color: color['status.success.text'], backgroundColor: color['status.success.background'] },
  unavailable: {
    alignSelf: 'flex-start',
    color: color['status.warning.text'],
    backgroundColor: color['status.warning.background'],
  },
});
