import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from './AppText';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { color, focusRing, radius, size, space } from './theme';
import { useFocus } from './use-focus';

export interface Destination<Key extends string = string> {
  key: Key;
  label: string;
  icon: IconName;
}

interface BottomBarProps<Key extends string> {
  /** In reading order; Arabic mirrors them. */
  destinations: readonly Destination<Key>[];
  selected: Key;
  onSelect: (key: Key) => void;
}

/** The first screens of one area, always at hand (component C06). It paints under the gesture area. */
export function BottomBar<Key extends string>({ destinations, selected, onSelect }: BottomBarProps<Key>) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom }]}>
      <View accessibilityRole="tablist" style={styles.row}>
        {destinations.map(({ key, ...destination }) => (
          <Tab key={key} {...destination} selected={key === selected} onPress={() => onSelect(key)} />
        ))}
      </View>
    </View>
  );
}

interface TabProps extends Omit<Destination, 'key'> {
  selected: boolean;
  onPress: () => void;
}

function Tab({ label, icon, selected, onPress }: TabProps) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.tab, focused && focusRing]}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.pill, selected && styles.selected, pressed && styles.pressed]}>
            <Icon
              name={icon}
              size={size.icon.navigation}
              tint={selected ? color['icon.default'] : color['text.muted']}
            />
          </View>
          <AppText
            variant="navigation"
            tone={selected ? 'brand' : 'muted'}
            center
            style={selected && styles.bold}
          >
            {label}
          </AppText>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: size.border,
    borderTopColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  row: { flexDirection: 'row', width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[1],
    minHeight: size.navigation.bar,
    paddingVertical: space[2],
    paddingHorizontal: space[1],
    borderRadius: radius.medium,
  },
  pill: {
    width: size.navigation.pill.width,
    height: size.navigation.pill.height,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: color['surface.tint'] },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  bold: { fontWeight: '700' },
});
