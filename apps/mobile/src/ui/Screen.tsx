import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from './theme';
import { useKeyboardOpen } from './use-keyboard-open';

/** A long list: only the rows near the visible part are drawn. */
export interface ScreenRows<Row> {
  data: readonly Row[];
  keyOf: (row: Row) => string;
  render: (row: Row) => ReactElement;
  /** What the rows answer, such as a search. When it changes, the list starts at its top again. */
  about?: string;
  /** Under the last row. */
  footer?: ReactNode;
}

interface ScreenProps<Row> {
  /** Stays in place under the status bar. */
  header: ReactNode;
  children: ReactNode;
  /** After the children, in the same scroll area. */
  rows?: ScreenRows<Row>;
  /** The screen's buttons: at the bottom when there is room, after the content when there is not. */
  actions?: ReactNode;
  /** The bottom bar, on the first screens of an area. The keyboard takes its place while open. */
  bar?: ReactNode;
  /** Cream for customers and sign-in, grey for staff at work. */
  surface?: 'public' | 'workspace';
  /** The wider side margin of the pages before the signed-in area (revision 02). */
  entry?: boolean;
}

/** Room for a field's border and label above the typed text, at the normal text size. */
const LABEL_ROOM = space[7];

/**
 * How much of a message's own padding may pass under the header, to leave more room for the actions.
 * Less than the padding (Banner), so its words never touch the header.
 */
const MESSAGE_TRIM = space[2];

/** One page of the API, so a list's first page is drawn in one step. */
const INITIAL_ROWS = 20;

interface Page {
  content: number;
  viewport: number;
}

/**
 * How far the page scrolls while the keyboard is open: to its end, where the actions are, but never
 * past `first`, the top of what must stay in view. The rest is then reached by scrolling.
 */
export function keyboardScroll(page: Page, first: number): number {
  return Math.max(0, Math.min(page.content - page.viewport, first));
}

/** The nearest position that shows a whole part of the page; its start, when it is taller than the page. */
export function revealScroll(page: Page, offset: number, part: { top: number; height: number }): number {
  const nearest = Math.min(part.top, Math.max(offset, part.top + part.height - page.viewport));
  return keyboardScroll(page, nearest);
}

type MessageRef = RefObject<ViewInstance | null>;
/** Tells the screen that a message appeared; the result takes it back. */
const MessageContext = createContext<((message: MessageRef) => () => void) | null>(null);

/**
 * A message the customer must see when it appears, such as a refusal and what to do about it. The
 * screen brings it into view, ahead of the field and the actions (owner decision 64B, MDA-055). A message
 * that stays while what it is about happens again (`about` changes) is brought back into view.
 */
export function ScreenMessage({ about, children }: { about?: unknown; children: ReactNode }) {
  const announce = useContext(MessageContext);
  const view = useRef<ViewInstance>(null);
  useLayoutEffect(() => announce?.(view), [announce, about]);
  return (
    <View ref={view} collapsable={false}>
      {children}
    </View>
  );
}

/**
 * The frame of a full screen. It paints to every edge and keeps its content clear of the status bar,
 * the display cutout, the gesture area and the keyboard. The first tap on a control counts even
 * while the keyboard is open. What stays in view above it, in this order: the message that appeared
 * last, the field in use, the actions (owner decisions 64A and 64B).
 */
export function Screen<Row>({
  header,
  children,
  rows,
  actions,
  bar,
  surface = 'public',
  entry = false,
}: ScreenProps<Row>) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const keyboardOpen = useKeyboardOpen();
  const scroll = useRef<ScrollViewInstance>(null);
  const list = useRef<FlatList<Row>>(null);
  const body = useRef<ViewInstance>(null);
  const page = useRef<Page>({ content: 0, viewport: 0 });
  const offset = useRef(0);
  /** In the order they appeared. */
  const messages = useRef<MessageRef[]>([]);
  /** The customer scrolled: the page stays there until the keyboard opens or a message appears. */
  const held = useRef(false);
  const frame = useRef<number | null>(null);
  const place = useRef(() => {});

  // React reports a new layout before the platform has applied it, and a scroll sent now would still
  // meet the earlier, taller page. In the next frame the new one is in place.
  const [placeSoon] = useState(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      place.current();
    });
  });

  const [announce] = useState(() => (message: MessageRef) => {
    messages.current.push(message);
    held.current = false;
    placeSoon();
    return () => {
      messages.current = messages.current.filter((other) => other !== message);
    };
  });

  useLayoutEffect(() => {
    place.current = () => {
      const message = messages.current.at(-1)?.current;
      const field = keyboardOpen ? TextInput.State.currentlyFocusedInput() : null;
      const first = message ?? field;
      if (held.current || !first || !body.current || page.current.viewport === 0) return;
      first.measureLayout(body.current, (_left, y, _width, height) => {
        const top = styles.content.paddingTop + y;
        const to = field
          ? keyboardScroll(page.current, message ? top + MESSAGE_TRIM : top - LABEL_ROOM * fontScale)
          : revealScroll(page.current, offset.current, { top, height });
        // Not animated: this replaces the scroll Android itself starts to show the caret.
        if (!field && to === offset.current) return;
        scroll.current?.scrollTo({ y: to, animated: false });
        list.current?.scrollToOffset({ offset: to, animated: false });
      });
    };
  });

  const about = rows?.about;
  useEffect(() => {
    if (about !== undefined) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [about]);

  useEffect(() => {
    if (keyboardOpen) held.current = false;
    placeSoon();
  }, [keyboardOpen, placeSoon]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  /** The keyboard, a message or the text size changed the page. Typing and scrolling do not. */
  function resized(change: Partial<Page>) {
    page.current = { ...page.current, ...change };
    placeSoon();
  }

  // Without a bar the page ends above the gesture area, also while it is scrolled (MDA-005). The
  // keyboard covers that area: its room is not added twice.
  const paddingBottom = keyboardOpen || bar ? space[4] : size.actionsBottom;
  const bottom = actions !== undefined && <View style={styles.actions}>{actions}</View>;
  const scrolling: ScrollViewProps = {
    keyboardShouldPersistTaps: 'handled',
    scrollEventThrottle: 16,
    onScroll: (event) => {
      offset.current = event.nativeEvent.contentOffset.y;
    },
    onScrollBeginDrag: () => {
      held.current = true;
    },
    onLayout: (event) => resized({ viewport: event.nativeEvent.layout.height }),
    onContentSizeChange: (_width, content) => resized({ content }),
  };
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[
        styles.fill,
        styles[surface],
        { paddingTop: insets.top, paddingStart: insets.left, paddingEnd: insets.right },
      ]}
    >
      <View style={styles.header}>{header}</View>
      <MessageContext value={announce}>
        {rows ? (
          <FlatList
            ref={list}
            {...scrolling}
            contentContainerStyle={[styles.content, entry && styles.entry, { paddingBottom }]}
            data={rows.data}
            keyExtractor={rows.keyOf}
            renderItem={({ item }) => rows.render(item)}
            initialNumToRender={INITIAL_ROWS}
            ItemSeparatorComponent={Separator}
            ListHeaderComponent={
              <View ref={body} style={[styles.body, styles.listBody]}>
                {children}
              </View>
            }
            ListFooterComponentStyle={styles.listFooter}
            ListFooterComponent={
              <>
                {rows.footer}
                {bottom}
              </>
            }
          />
        ) : (
          <ScrollView
            ref={scroll}
            {...scrolling}
            contentContainerStyle={[styles.content, styles.spaced, entry && styles.entry, { paddingBottom }]}
          >
            <View ref={body} style={styles.body}>
              {children}
            </View>
            {bottom}
          </ScrollView>
        )}
      </MessageContext>
      {!keyboardOpen && (bar ?? <View testID="gesture-area" style={{ height: insets.bottom }} />)}
    </KeyboardAvoidingView>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  public: { backgroundColor: color['surface.public'] },
  workspace: { backgroundColor: color['surface.workspace'] },
  header: { width: '100%', maxWidth: size.maxContent, alignSelf: 'center', paddingHorizontal: space[1] },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: size.maxContent,
    alignSelf: 'center',
    paddingTop: space[4],
    paddingHorizontal: space[4],
  },
  entry: { paddingHorizontal: size.entry.margin },
  body: { gap: space[4] },
  /** Above the actions when the content fills the screen; more room, when there is, goes here too. */
  spaced: { gap: space[5] },
  separator: { height: space[2] },
  listBody: { marginBottom: space[4] },
  listFooter: { flexGrow: 1, gap: space[5], paddingTop: space[4] },
  actions: { marginTop: 'auto', gap: space[2] },
});
