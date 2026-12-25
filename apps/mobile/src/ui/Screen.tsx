import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from './theme';

interface ScreenProps {
  /** Stays in place under the status bar. */
  header: ReactNode;
  children: ReactNode;
  /** The screen's buttons: at the bottom when there is room, after the content when there is not. */
  actions?: ReactNode;
}

/**
 * The frame of a full screen. It paints to every edge and keeps its content clear of the status bar,
 * the display cutout, the gesture area and the keyboard. The first tap on a control counts even
 * while the keyboard is open.
 */
export function Screen({ header, children, actions }: ScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.fill, { paddingTop: insets.top, paddingStart: insets.left, paddingEnd: insets.right }]}
    >
      <View style={styles.header}>{header}</View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + size.actionsBottom }]}
      >
        <View style={styles.body}>{children}</View>
        {actions !== undefined && <View style={styles.actions}>{actions}</View>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color['surface.public'] },
  header: { width: '100%', maxWidth: size.maxContent, alignSelf: 'center', paddingHorizontal: space[1] },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: size.maxContent,
    alignSelf: 'center',
    gap: space[5],
    paddingTop: space[4],
    paddingHorizontal: space[4],
  },
  body: { gap: space[4] },
  actions: { marginTop: 'auto', gap: space[2] },
});
