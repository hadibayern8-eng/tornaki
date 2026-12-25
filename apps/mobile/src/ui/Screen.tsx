import { useRef, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from './theme';
import { useKeyboardOpen } from './use-keyboard-open';

interface ScreenProps {
  /** Stays in place under the status bar. */
  header: ReactNode;
  children: ReactNode;
  /** The screen's buttons: at the bottom when there is room, after the content when there is not. */
  actions?: ReactNode;
}

/** Room for a field's border and label above the typed text, at the normal text size. */
const LABEL_ROOM = space[7];

/**
 * How far the page scrolls while the keyboard is open: to its end, where the actions are, but never
 * past the field in use. The rest is then reached by scrolling.
 */
export function keyboardScroll(page: { content: number; viewport: number }, fieldTop: number): number {
  return Math.max(0, Math.min(page.content - page.viewport, fieldTop));
}

/**
 * The frame of a full screen. It paints to every edge and keeps its content clear of the status bar,
 * the display cutout, the gesture area and the keyboard. The first tap on a control counts even
 * while the keyboard is open, and the actions come into view above it (owner decision 64A).
 */
export function Screen({ header, children, actions }: ScreenProps) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const keyboardOpen = useKeyboardOpen();
  const scroll = useRef<ScrollViewInstance>(null);
  const body = useRef<ViewInstance>(null);
  const page = useRef({ content: 0, viewport: 0 });

  /** After the keyboard opened, or the page changed under it. Typing changes neither. */
  function resized(change: Partial<typeof page.current>) {
    page.current = { ...page.current, ...change };
    // React reports a new layout before the platform has applied it, and a scroll sent now would still
    // meet the earlier, taller page. In the next frame the new one is in place.
    if (keyboardOpen) requestAnimationFrame(showActions);
  }

  /** Not animated: this replaces the scroll Android itself starts to show the caret. */
  function showActions() {
    const field = TextInput.State.currentlyFocusedInput();
    if (!field || !body.current) return;
    field.measureLayout(body.current, (_left, top) => {
      const y = keyboardScroll(page.current, styles.content.paddingTop + top - LABEL_ROOM * fontScale);
      scroll.current?.scrollTo({ y, animated: false });
    });
  }

  // The page ends at the keyboard, which covers the gesture area: that room is not added twice.
  const paddingBottom = keyboardOpen ? space[4] : insets.bottom + size.actionsBottom;
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.fill, { paddingTop: insets.top, paddingStart: insets.left, paddingEnd: insets.right }]}
    >
      <View style={styles.header}>{header}</View>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onLayout={(event) => resized({ viewport: event.nativeEvent.layout.height })}
        onContentSizeChange={(_width, content) => resized({ content })}
        contentContainerStyle={[styles.content, { paddingBottom }]}
      >
        <View ref={body} style={styles.body}>
          {children}
        </View>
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
