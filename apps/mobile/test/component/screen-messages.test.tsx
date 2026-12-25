import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DeviceEventEmitter, ScrollView, Text, TextInput, View } from 'react-native';
import { Banner, Button, Screen, TextField } from '../../src/ui';
import { keyboardScroll, revealScroll, ScreenMessage } from '../../src/ui/Screen';
import { SignInScreen } from '../../src/SignInScreen';
import { FakeApi } from '../support/fake-api';

/**
 * What stays in view when the keyboard or a message changes the page (owner decision 64B, MDA-055).
 * Jest has no layout engine, so each test states the geometry the platform would report, in dp, and
 * reads where the page was scrolled. The real geometry is checked on the emulator
 * (docs/ux/audits/decision-64b).
 */
const mockDevice = { api: new FakeApi() };
jest.mock('../../src/transport', () => ({
  createTransport: () => ({
    http: (...args: Parameters<FakeApi['http']>) => mockDevice.api.http(...args),
    call: (...args: Parameters<FakeApi['call']>) => mockDevice.api.call(...args),
  }),
}));
jest.mock('../../src/session', () => ({
  secureStorage: { get: async () => null, set: async () => {}, delete: async () => {} },
}));
jest.mock(
  'react-native-safe-area-context',
  () => (jest.requireActual('react-native-safe-area-context/jest/mock') as { default: object }).default,
);
jest.setTimeout(20_000);

interface BannerLook {
  tone: string;
  message: string;
}
type Measured = (left: number, top: number, width: number, height: number) => void;
type Measure = (relativeTo: unknown, done: Measured) => void;
const measureView = (View as unknown as { prototype: { measureLayout: jest.Mock<Measure> } }).prototype
  .measureLayout;
const scrollTo = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;

/** Where the message and the typed text are, from the top of the page's content. */
let message = { top: 0, height: 0 };
let field = 0;
let focused = false;

beforeEach(() => {
  message = { top: 100, height: 80 };
  field = 230;
  focused = false;
  measureView.mockImplementation((_relativeTo, done) => done(0, message.top, 328, message.height));
  jest
    .spyOn(TextInput.State, 'currentlyFocusedInput')
    .mockImplementation(() =>
      focused
        ? ({ measureLayout: ((_, done) => done(0, field, 296, 27)) satisfies Measure } as never)
        : (null as never),
    );
  scrollTo.mockClear();
});
afterEach(() => {
  measureView.mockReset();
  jest.restoreAllMocks();
});

const nextFrame = () => act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
/** The scrolling part of the screen. */
const page = () => {
  const [found] = screen.container.queryAll((element) => element.type === 'RCTScrollView');
  if (!found) throw new Error('no page');
  return found;
};
/** The message the screen measured last, which is the one it brings into view. */
const inView = () => {
  const target = measureView.mock.contexts.at(-1) as { props: { children: ReactElement<BannerLook> } };
  return target.props.children.props;
};
const layout = async (viewport: number, content: number) => {
  const target = page();
  await fireEvent(target, 'layout', { nativeEvent: { layout: { height: viewport } } });
  await fireEvent(target, 'contentSizeChange', 360, content);
  await nextFrame();
};
const keyboard = async (open: boolean) => {
  focused = open;
  await act(async () => {
    DeviceEventEmitter.emit(open ? 'keyboardWillShow' : 'keyboardWillHide', {
      duration: 0,
      endCoordinates: { screenX: 0, screenY: 385, width: 360, height: open ? 255 : 0 },
    });
  });
};
const drag = async (y: number) => {
  await fireEvent(page(), 'scrollBeginDrag', { nativeEvent: { contentOffset: { y: 0 } } });
  await fireEvent(page(), 'scroll', { nativeEvent: { contentOffset: { y } } });
};
const scrolledTo = () => (scrollTo.mock.calls.at(-1)?.[0] as { y: number } | undefined)?.y;

/** 16 above the content, and 8 of a message's own 16 of padding may pass under the header. */
const TOP = 16;
const TRIM = 8;

const Sample = ({ text, second }: { text?: string; second?: string }) => (
  <Screen header={<Text>Header</Text>} actions={<Button label="Send" onPress={() => {}} />}>
    <Text>Title</Text>
    {second !== undefined && (
      <ScreenMessage>
        <Banner tone="info" message={second} />
      </ScreenMessage>
    )}
    {text !== undefined && (
      <ScreenMessage>
        <Banner tone="error" message={text} />
      </ScreenMessage>
    )}
    <TextField label="Code" />
  </Screen>
);

describe('the position of the page', () => {
  it('ends at the actions, and never passes what must stay in view', () => {
    expect(keyboardScroll({ content: 440, viewport: 300 }, 200)).toBe(140);
    expect(keyboardScroll({ content: 440, viewport: 300 }, 124)).toBe(124);
    expect(keyboardScroll({ content: 280, viewport: 300 }, 124)).toBe(0);
  });

  it('moves only as far as a message needs', () => {
    const small = { content: 900, viewport: 300 };
    expect(revealScroll(small, 0, { top: 100, height: 80 })).toBe(0); // already whole
    expect(revealScroll(small, 150, { top: 100, height: 80 })).toBe(100); // cut above
    expect(revealScroll(small, 0, { top: 400, height: 80 })).toBe(180); // below
    expect(revealScroll(small, 0, { top: 200, height: 500 })).toBe(200); // taller: from its start
  });
});

describe('a screen with a message', () => {
  it('without one, the keyboard shows the actions as before (decision 64A)', async () => {
    await render(<Sample />);
    await keyboard(true);
    await layout(300, 440);
    expect(scrolledTo()).toBe(140);
  });

  it('keeps the message whole when the keyboard opens, at the cost of the last actions', async () => {
    await render(<Sample text="Wrong" />);
    await layout(556, 556);
    await keyboard(true);
    await layout(300, 440);
    expect(scrolledTo()).toBe(TOP + 100 + TRIM);
  });

  it('shows everything when everything fits', async () => {
    await render(<Sample text="Wrong" />);
    await keyboard(true);
    await layout(530, 530);
    expect(scrolledTo()).toBe(0);
  });

  it('keeps an enlarged message at the top when little else fits', async () => {
    message = { top: 190, height: 260 };
    field = 500;
    await render(<Sample text="Wrong" />);
    await keyboard(true);
    await layout(300, 900);
    expect(scrolledTo()).toBe(TOP + 190 + TRIM);
  });

  it('shows one that appears later, above where the page was, with the keyboard open or closed', async () => {
    const view = await render(<Sample />);
    await layout(300, 700);
    await fireEvent(page(), 'scroll', { nativeEvent: { contentOffset: { y: 250 } } });
    await view.rerender(<Sample text="Wrong" />);
    await nextFrame();
    expect(scrolledTo()).toBe(TOP + 100);
    await view.rerender(<Sample />);
    await keyboard(true);
    await layout(300, 700);
    await view.rerender(<Sample text="Wrong" />);
    await nextFrame();
    expect(scrolledTo()).toBe(TOP + 100 + TRIM);
  });

  it('returns to the field and the actions when the message goes', async () => {
    const view = await render(<Sample text="Wrong" />);
    await keyboard(true);
    await layout(300, 440);
    await view.rerender(<Sample />);
    await layout(300, 344);
    expect(scrolledTo()).toBe(44);
  });

  it('follows the message that appeared last, then the one that remains', async () => {
    const view = await render(<Sample second="Not confirmed" />);
    await keyboard(true);
    await layout(300, 540);
    expect(scrolledTo()).toBe(TOP + 100 + TRIM);
    message = { top: 240, height: 80 };
    await view.rerender(<Sample second="Not confirmed" text="Wrong" />);
    await layout(300, 640);
    expect(inView().message).toBe('Wrong');
    expect(scrolledTo()).toBe(TOP + 240 + TRIM);
    await view.rerender(<Sample second="Not confirmed" />);
    await layout(300, 540);
    expect(inView().message).toBe('Not confirmed');
  });
});

describe('scrolling by hand', () => {
  it('is kept while the page changes, until the keyboard opens again or a message appears', async () => {
    const view = await render(<Sample text="Wrong" />);
    await keyboard(true);
    await layout(300, 440);
    await drag(140);
    scrollTo.mockClear();
    await layout(290, 440);
    await layout(300, 460);
    await keyboard(false);
    await layout(300, 440);
    expect(scrollTo).not.toHaveBeenCalled();

    await keyboard(true);
    await layout(300, 440);
    expect(scrolledTo()).toBe(TOP + 100 + TRIM);

    await drag(140);
    scrollTo.mockClear();
    await view.rerender(<Sample text="Wrong" second="Another" />);
    await nextFrame();
    expect(scrollTo).toHaveBeenCalled();
  });

  it('is not undone by typing', async () => {
    await render(<Sample text="Wrong" />);
    await keyboard(true);
    await layout(300, 440);
    scrollTo.mockClear();
    await fireEvent.changeText(screen.getByLabelText('Code'), '123');
    await nextFrame();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('stops nothing after the screen is left', async () => {
    const view = await render(<Sample text="Wrong" />);
    await layout(300, 700);
    scrollTo.mockClear();
    await view.unmount();
    await nextFrame();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('sign-in marks what the customer must see', () => {
  const SEND = 'POST /v1/auth/phone/challenges';
  const words = {
    en: {
      phone: 'Mobile number',
      send: 'Send code on WhatsApp',
      code: 'WhatsApp code',
      verify: 'Verify and sign in',
      title: 'Check WhatsApp',
      wrong: 'That code is not right. Attempts left: 3.',
    },
    ar: {
      phone: 'رقم الهاتف المحمول',
      send: 'إرسال الرمز عبر واتساب',
      code: 'رمز واتساب',
      verify: 'تحقّق وسجّل الدخول',
      title: 'تحقق من واتساب',
      wrong: /الرمز غير صحيح.*3/,
    },
  } as const;
  const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

  it.each(['en', 'ar'] as const)(
    'refused number, unconfirmed delivery, then a wrong code (%s)',
    async (l) => {
      const text = words[l];
      const api = (mockDevice.api = new FakeApi());
      await render(<SignInScreen />);
      await screen.findByRole('button', { name: 'Continue with Google' });
      if (l === 'ar') await press('العربية');
      await press(text.phone);
      await layout(300, 700);
      expect(measureView).not.toHaveBeenCalled(); // no message yet

      api.answer(SEND, 400, { code: 'invalid_phone' });
      await fireEvent.changeText(await screen.findByLabelText(text.phone), '12');
      await press(text.send);
      await screen.findByRole('alert');
      await layout(300, 700);
      expect(inView().tone).toBe('error');
      expect(scrollTo).not.toHaveBeenCalled(); // already whole

      api.answer(SEND, 201, {
        challengeId: 'ch-1',
        maskedPhone: '+961•••••01',
        resendAvailableAt: '2026-12-15T10:01:00Z',
        delivery: 'uncertain',
      });
      await press(text.send);
      await screen.findByRole('header', { name: text.title });
      await layout(300, 700);
      expect(inView().tone).toBe('info');

      // A slow answer: the message appears long after the button was pressed.
      const held = api.hold('POST /v1/auth/phone/challenges/ch-1/verify');
      await fireEvent.changeText(await screen.findByLabelText(text.code), '000000');
      await press(text.verify);
      await act(async () => held.release());
      expect(await screen.findByRole('alert')).toHaveTextContent(text.wrong);
      await nextFrame();
      expect(inView().tone).toBe('error');
      // The delivery notice stays, above the newer error, which is beside the field.
      const order = JSON.stringify(screen.toJSON());
      expect(order.indexOf('polite')).toBeGreaterThan(-1);
      expect(order.indexOf('polite')).toBeLessThan(order.indexOf('assertive'));
    },
  );
});
