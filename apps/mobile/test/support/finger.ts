import { act } from '@testing-library/react-native';

/** The rendered host element, as the queries return it. */
interface Element {
  props: Record<string, unknown>;
  parent: Element | null;
}
type Handler = (event: object) => void;

/** Where a button lies on the screen, for the handler that asks whether the finger is still on it. */
const PLACE = { left: 20, top: 500, width: 320, height: 48 };
const ON = { pageX: 100, pageY: 520 };
/** Farther away than a press may slide. */
const OFF = { pageX: 100, pageY: 60 };
const node = {
  measure: (tell: (...place: number[]) => void) =>
    tell(0, 0, PLACE.width, PLACE.height, PLACE.left, PLACE.top),
};

const event = (at: typeof ON) => {
  const touch = { ...at, identifier: 0, locationX: 10, locationY: 10, target: 0, timestamp: Date.now() };
  return {
    currentTarget: node,
    target: node,
    persist() {},
    stopPropagation() {},
    nativeEvent: { ...touch, touches: [touch], changedTouches: [touch] },
  };
};

/** As the phone decides it at the first contact: no element on the way may be closed to touches. */
function open(element: Element): boolean {
  for (let one: Element | null = element; one; one = one.parent)
    if (one.props.pointerEvents === 'none' || (one !== element && one.props.pointerEvents === 'box-only'))
      return false;
  return true;
}

/**
 * One finger on one element, for tests in which it matters when a touch begins and when it ends. It calls what React
 * Native itself put on the element (Pressability), as the phone does: who gets a touch is decided once, when the
 * finger comes down, and an element that did not get it hears nothing more of it.
 */
export class Finger {
  #taken = false;
  readonly #element: Element;
  constructor(element: unknown) {
    this.#element = element as Element;
  }

  async down() {
    const wants = this.#element.props.onStartShouldSetResponder as (() => boolean) | undefined;
    this.#taken = open(this.#element) && wants?.() === true;
    await this.#tell('onResponderGrant', ON);
  }
  /** Slides off the element, still down. */
  leave = () => this.#tell('onResponderMove', OFF);
  /** Slides back onto it. */
  enter = () => this.#tell('onResponderMove', ON);
  async up() {
    await this.#tell('onResponderRelease', ON);
    this.#taken = false;
  }
  /** The system takes the touch away: a scroll, a call, another app. */
  async cancel() {
    await this.#tell('onResponderTerminate', ON);
    this.#taken = false;
  }

  async #tell(name: string, at: typeof ON) {
    if (this.#taken) await act(async () => (this.#element.props[name] as Handler)(event(at)));
  }
}

/** What a screen reader, a switch or a keyboard does: a click without any touch before it. */
export const screenReaderPress = (element: unknown) =>
  act(async () =>
    ((element as Element).props.onClick as Handler)({
      currentTarget: node,
      target: node,
      stopPropagation() {},
      nativeEvent: {},
    }),
  );
