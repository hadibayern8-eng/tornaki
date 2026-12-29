import type { ReactNode } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
// The approved standalone symbol of Logo A, as used by the launcher files (docs/brand/README.md).
import SYMBOL from '../../assets/brand/splash-icon.png';
import { AppText } from './AppText';
import { Banner } from './Banner';
import { Button } from './Button';
import { color, radius, size, space } from './theme';

/** A short wait with words saying what is happening (component C60). */
export function LoadingState({ label }: { label: string }) {
  return (
    <View style={styles.loading} accessible accessibilityLabel={label} accessibilityLiveRegion="polite">
      <ActivityIndicator color={color['action.primary.background']} />
      <AppText tone="muted" center>
        {label}
      </AppText>
    </View>
  );
}

/** Still shapes where list rows are about to appear, so nothing jumps when they do (component C59). */
export function LoadingRows({ label, rows }: { label: string; rows: number }) {
  return (
    <View
      style={styles.rows}
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: true }}
    >
      {Array.from({ length: rows }, (_, row) => (
        <View key={row} style={styles.placeholder} />
      ))}
    </View>
  );
}

/** The symbol of Tornaki in its circle, as the design draws it on a page with little to say. Decoration only. */
export function Emblem() {
  return (
    <View style={styles.circle} accessible={false} importantForAccessibility="no-hide-descendants">
      <Image source={SYMBOL} resizeMode="contain" style={styles.symbol} />
    </View>
  );
}

/** Nothing here yet: what will appear, and the one next step if there is one (component C61). */
export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <Emblem />
      <AppText variant="title" center accessibilityRole="header">
        {title}
      </AppText>
      <AppText tone="muted" center>
        {body}
      </AppText>
      {action}
    </View>
  );
}

/** Something failed: why, and a way to try again. */
export function ErrorState({
  message,
  retryLabel,
  onRetry,
  busy,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
  busy?: boolean;
}) {
  return (
    <View style={styles.error}>
      <Banner tone="error" message={message} />
      <Button label={retryLabel} onPress={onRetry} busy={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', gap: space[3], paddingVertical: space[5] },
  rows: { gap: space[2] },
  placeholder: {
    height: size.row,
    borderRadius: radius.medium,
    backgroundColor: color['surface.tint'],
  },
  empty: { alignItems: 'center', gap: space[3], paddingVertical: space[5] },
  circle: {
    width: size.illustration,
    height: size.illustration,
    borderRadius: size.illustration / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color['surface.tint'],
  },
  symbol: { width: '60%', height: '60%' },
  error: { gap: space[4] },
});
