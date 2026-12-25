import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from './theme';

/** A flat white group on the surface: a border, no shadow. */
export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    gap: space[2],
    padding: space[4],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
});
