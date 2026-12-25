import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { BackHandler } from 'react-native';

/** The one way back from the screen shown. */
export interface BackAction {
  onPress: () => void;
  /** The screen may not be left now: Back does nothing, and never leaves the app instead. */
  disabled?: boolean;
}

/** Two presses closer than this are one intention: the second does not also leave the parent. */
export const BACK_REPEAT_MS = 300;

type Entry = RefObject<BackAction>;
interface BackControl {
  /** Makes a screen's way back the current one; the result takes it away again. */
  register: (entry: Entry) => () => void;
  /** Goes back once, the same for the header's control and the phone's own Back. */
  goBack: () => boolean;
}

const BackContext = createContext<BackControl | null>(null);

function createBackControl(): BackControl {
  /** The last one registered is the screen in front. */
  let entries: Entry[] = [];
  let handledAt = Number.NEGATIVE_INFINITY;
  return {
    register(entry) {
      entries = [...entries, entry];
      return () => {
        entries = entries.filter((other) => other !== entry);
      };
    },
    goBack() {
      const now = performance.now();
      if (now - handledAt < BACK_REPEAT_MS) return true;
      const back = entries.at(-1)?.current;
      // A first screen: the platform decides, which on Android leaves the app.
      if (!back) return false;
      if (back.disabled) return true;
      handledAt = now;
      back.onPress();
      return true;
    },
  };
}

/**
 * Owns the app's only listener for Android's Back (docs/architecture/mobile-navigation.md). It holds no
 * navigation state: where Back leads is decided by the flow store behind the screen in front.
 */
export function BackProvider({ children }: { children: ReactNode }) {
  const [control] = useState(createBackControl);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', control.goBack);
    return () => subscription.remove();
  }, [control]);
  return <BackContext value={control}>{children}</BackContext>;
}

/**
 * Makes `back` the way back while the calling screen is shown, and returns what its visible control
 * runs, so both behave alike. A first screen passes nothing.
 */
export function useBack(back: BackAction | undefined): () => void {
  const control = useContext(BackContext);
  const present = back !== undefined;
  const latest = useRef<BackAction>({ onPress: () => {} });
  useLayoutEffect(() => {
    if (back) latest.current = back;
  });
  useLayoutEffect(() => (present ? control?.register(latest) : undefined), [control, present]);
  return () => {
    if (control) control.goBack();
    else if (!latest.current.disabled) latest.current.onPress();
  };
}
