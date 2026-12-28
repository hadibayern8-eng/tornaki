import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
// Owned by their companies, and to be replaced before a release: apps/mobile/assets/auth/README.md.
import apple from '../../assets/auth/apple.png';
import facebook from '../../assets/auth/facebook.png';
import google from '../../assets/auth/google.png';
import type { Method } from '../sign-in-flow';
import { useLocale } from '../ui';
import { color, entryShadow, focusRing, size, space } from '../ui/theme';
import { useFocus } from '../ui/use-focus';

/** In the order of revision 02. */
const PROVIDERS = [
  { method: 'google', mark: google },
  { method: 'apple', mark: apple },
  { method: 'facebook', mark: facebook },
] as const satisfies readonly { method: Method; mark: unknown }[];

interface ProviderButtonsProps {
  /** False while no real provider is connected: every tile is then shown as not available. */
  connected: boolean;
  /** Something is being done: no tile answers. */
  busy: boolean;
  /** The one being asked. */
  asking: Method | null;
  onProvider: (method: Method) => void;
}

/** One white tile for each provider. Only the mark is drawn; the whole action is its accessible name. */
export function ProviderButtons({ connected, busy, asking, onProvider }: ProviderButtonsProps) {
  return (
    <View style={styles.row}>
      {PROVIDERS.map(({ method, mark }) => (
        <Tile
          key={method}
          method={method}
          mark={mark}
          available={connected}
          disabled={busy || !connected}
          busy={asking === method}
          onPress={() => onProvider(method)}
        />
      ))}
    </View>
  );
}

interface TileProps {
  method: Method;
  mark: (typeof PROVIDERS)[number]['mark'];
  available: boolean;
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
}

function Tile({ method, mark, available, disabled, busy, onPress }: TileProps) {
  const locale = useLocale();
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={t(locale, `signIn.continue.${method}`)}
      accessibilityState={{ disabled, busy }}
      accessibilityHint={available ? undefined : t(locale, 'signIn.providerPending')}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        available ? entryShadow : styles.unavailable,
        pressed && styles.pressed,
        focused && focusRing,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color['icon.default']} />
      ) : (
        <Image source={mark} resizeMode="contain" style={[styles.mark, !available && styles.faded]} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The marks stand in the same order in both languages, as drawn.
  row: { direction: 'ltr', flexDirection: 'row', justifyContent: 'center', gap: space[3] },
  tile: {
    width: size.entry.tile.size,
    height: size.entry.tile.size,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: size.entry.tile.radius,
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  unavailable: { backgroundColor: color['control.disabled'] },
  mark: { width: size.entry.tile.mark, height: size.entry.tile.mark },
  faded: { opacity: 0.4 },
});
