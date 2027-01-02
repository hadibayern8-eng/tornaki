import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DeviceEventEmitter, StyleSheet, Text, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { mobileSizes, mobileType } from '@tornaki/tokens';
import {
  AppText,
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FontProvider,
  Icon,
  ListRow,
  LoadingRows,
  LoadingState,
  LocaleArea,
  Screen,
  ScreenHeader,
  Switch,
  TextField,
} from '../../src/ui';
import { FONT_DEADLINE_MS } from '../../src/ui/fonts';
import { keyboardScroll } from '../../src/ui/Screen';
import { ICON_PATHS, type IconName } from '../../src/ui/icon-paths';
import { color, focusRing } from '../../src/ui/theme';
import { contrast } from '../support/contrast';

/**
 * The shared presentation components (owner decision 64), as rendered. What only a device can show
 * (glyph shapes, real pressed feedback, keyboard) is in docs/ux/audits/decision-64.
 */
const mockLoad = jest.fn<() => Promise<void>>();
jest.mock('expo-font', () => ({ loadAsync: () => mockLoad() }));

const nothing = () => {};
const styleOf = (element: { props: Record<string, unknown> }) =>
  StyleSheet.flatten(element.props.style as ViewStyle) as ViewStyle & TextStyle;
const inArabic = (children: React.ReactNode) => <LocaleArea locale="ar">{children}</LocaleArea>;

describe('Button', () => {
  it('runs its action once per press', async () => {
    const onPress = jest.fn();
    await render(<Button label="Send code" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['disabled', { disabled: true }],
    ['busy', { busy: true }],
  ])('does nothing while %s, and says so', async (_, state) => {
    const onPress = jest.fn();
    await render(<Button label="Send code" onPress={onPress} {...state} />);
    const button = screen.getByRole('button', { name: 'Send code' });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('keeps its label and size while busy, and announces the wait', async () => {
    await render(<Button label="Send code" onPress={nothing} busy busyLabel="Please wait…" />);
    const button = screen.getByRole('button', { name: 'Send code' });
    expect(screen.getByText('Send code')).toBeTruthy();
    expect(button.props.accessibilityState).toMatchObject({ busy: true });
    expect(button.props.accessibilityValue).toMatchObject({ text: 'Please wait…' });
    expect(styleOf(button).minHeight).toBe(mobileSizes.button);
    // The indicator is at the button's start, as Astra draws it: the right-hand side in Arabic.
    expect(JSON.stringify(screen.toJSON())).toMatch(/"position":"absolute","start":\d+/);
  });

  it('explains why it is disabled, only while it is', async () => {
    const props = { label: 'Send code', onPress: nothing, disabledReason: 'Enter a number' };
    const view = await render(<Button {...props} disabled />);
    expect(screen.getByRole('button').props.accessibilityHint).toBe('Enter a number');
    await view.rerender(<Button {...props} />);
    expect(screen.getByRole('button').props.accessibilityHint).toBeUndefined();
  });

  it.each(['primary', 'secondary', 'danger'] as const)(
    'keeps a readable %s label when enabled, and when disabled',
    async (variant) => {
      const view = await render(<Button label="Label" variant={variant} onPress={nothing} />);
      for (const disabled of [false, true]) {
        await view.rerender(<Button label="Label" variant={variant} onPress={nothing} disabled={disabled} />);
        const text = styleOf(screen.getByText('Label')).color as string;
        const background = styleOf(screen.getByRole('button')).backgroundColor as string;
        expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('wraps a long label and grows instead of cutting it', async () => {
    const long = 'Verify the code and sign in to your Tornaki account on this device';
    await render(<Button label={long} onPress={nothing} />);
    expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
    const { height, minHeight } = styleOf(screen.getByRole('button'));
    expect(height).toBeUndefined();
    expect(minHeight).toBe(56);
  });
});

describe('TextField', () => {
  it('has the label as its name and passes on what is typed', async () => {
    const onChangeText = jest.fn();
    await render(
      <TextField label="Mobile number" hint="Include the country code" onChangeText={onChangeText} />,
    );
    const input = screen.getByLabelText('Mobile number');
    await fireEvent.changeText(input, '+9613');
    expect(onChangeText).toHaveBeenCalledWith('+9613');
    expect(input.props.accessibilityHint).toBe('Include the country code');
    expect(screen.getByText('Include the country code')).toBeTruthy();
  });

  it('shows and announces the reason instead of the hint when the value is refused', async () => {
    await render(<TextField label="Code" hint="Six digits" error="That code is not correct" />);
    expect(screen.queryByText('Six digits')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('That code is not correct');
    expect(screen.getByLabelText('Code').props.accessibilityHint).toBe('That code is not correct');
  });

  it('cannot be edited while disabled, and says so', async () => {
    await render(<TextField label="Code" disabled value="123" />);
    const input = screen.getByLabelText('Code');
    expect(input.props.editable).toBe(false);
    expect(input.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('can be edited unless a screen disables it', async () => {
    await render(<TextField label="Code" value="123" />);
    expect(screen.getByLabelText('Code').props.editable).toBe(true);
  });

  it('shows the focus ring only while it has the focus', async () => {
    await render(<TextField label="Code" />);
    const input = screen.getByLabelText('Code');
    const ring = () => JSON.stringify(screen.toJSON()).includes(focusRing.boxShadow);
    expect(ring()).toBe(false);
    await fireEvent(input, 'focus', {});
    expect(ring()).toBe(true);
    await fireEvent(input, 'blur', {});
    expect(ring()).toBe(false);
  });

  it('keeps a least height for the value, so Android never measures the input as empty', async () => {
    await render(<TextField label="Code" />);
    const style = styleOf(screen.getByLabelText('Code'));
    expect(style.minHeight).toBeGreaterThanOrEqual(mobileType.input.line.en);
    expect(style.lineHeight).toBeUndefined();
  });

  it('puts a number under its Arabic label with the digits left to right', async () => {
    await render(inArabic(<TextField label="رقم الهاتف المحمول" leftToRight />));
    expect(styleOf(screen.getByLabelText('رقم الهاتف المحمول'))).toMatchObject({
      textAlign: 'right',
      writingDirection: 'ltr',
    });
  });
});

describe('Screen and the keyboard (decision 64A)', () => {
  const keyboard = (event: 'keyboardWillShow' | 'keyboardWillHide') =>
    act(async () => {
      DeviceEventEmitter.emit(event, {
        duration: 0,
        endCoordinates: { screenX: 0, screenY: 400, width: 360, height: 240 },
      });
    });

  it('scrolls to the actions, and no further than the field in use', () => {
    // Everything fits: nothing moves.
    expect(keyboardScroll({ content: 300, viewport: 300 }, 120)).toBe(0);
    // A small phone: to the end of the page, where the actions are.
    expect(keyboardScroll({ content: 330, viewport: 300 }, 120)).toBe(30);
    // Enlarged text or a very short screen: the field stays, the rest is reached by scrolling.
    expect(keyboardScroll({ content: 700, viewport: 200 }, 120)).toBe(120);
    expect(keyboardScroll({ content: 700, viewport: 200 }, -10)).toBe(0);
  });

  it('ends above the gesture area, also while it is scrolled, and at the keyboard while that is open', async () => {
    await render(
      <SafeAreaInsetsContext.Provider value={{ top: 0, bottom: 24, left: 0, right: 0 }}>
        <Screen header={<Text>Header</Text>} actions={<Button label="Send" onPress={nothing} />}>
          <TextField label="Code" />
        </Screen>
      </SafeAreaInsetsContext.Provider>,
    );
    // Beside the scrolling page, not inside it: nothing scrolls under the system's bar (MDA-005).
    const room = () => screen.queryByTestId('gesture-area');
    expect(StyleSheet.flatten(room()?.props.style as ViewStyle)?.height).toBe(24);
    await keyboard('keyboardWillShow');
    expect(room()).toBeNull();
    await keyboard('keyboardWillHide');
    expect(room()).not.toBeNull();
  });

  it('leaves the gesture area to the bottom bar where there is one', async () => {
    await render(
      <Screen header={<Text>Header</Text>} bar={<Text>Bar</Text>}>
        <Text>Content</Text>
      </Screen>,
    );
    expect(screen.queryByTestId('gesture-area')).toBeNull();
  });
});

describe('ListRow', () => {
  it('is one target, named by its title and supporting text', async () => {
    const onPress = jest.fn();
    await render(<ListRow icon="profile" title="Harbor Pages" supporting="Shop 1" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Harbor Pages, Shop 1' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('icon-next', { includeHiddenElements: true })).toBeTruthy();
  });

  it('shows a choice with a check, not only a color, and announces it', async () => {
    await render(<ListRow icon="store" title="Shop 1" selected onPress={nothing} />);
    expect(screen.getByRole('button').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('icon-check', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('icon-next', { includeHiddenElements: true })).toBeNull();
  });

  it('does nothing while disabled and stays readable', async () => {
    const onPress = jest.fn();
    await render(<ListRow icon="profile" title="Continue with Google" disabled onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(
      contrast(styleOf(screen.getByText('Continue with Google')).color as string, color['control.disabled']),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the texts of a ListRow on its surface', () => {
  const colorOf = (text: string) => styleOf(screen.getByText(text)).color as string;
  const row = {
    icon: 'gift',
    title: 'Title',
    supporting: 'Shop',
    status: 'Status',
    onPress: nothing,
  } as const;

  it('an earned row: every text in the text color of apricot, at least 4.5:1, also pressed (decision 87A, C8-03)', async () => {
    await render(<ListRow {...row} earned />);
    for (const text of ['Title', 'Shop', 'Status']) {
      expect(colorOf(text)).toBe(color['reward.earned.text']);
      for (const surface of ['reward.earned.background', 'action.secondary.hover'] as const)
        expect(contrast(colorOf(text), color[surface])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ['plain', {}, 'text.primary', 'text.muted'],
    ['attention', { attention: true }, 'text.primary', 'status.warning.text'],
    ['tinted', { tinted: true }, 'text.primary', 'text.muted'],
    ['selected', { selected: true }, 'text.primary', 'text.muted'],
    ['disabled', { disabled: true }, 'text.muted', 'text.muted'],
  ] as const)('a row that is %s keeps its colors', async (_name, over, title, status) => {
    await render(<ListRow {...row} {...over} />);
    expect([colorOf('Title'), colorOf('Shop'), colorOf('Status')]).toEqual([
      color[title],
      color['text.muted'],
      color[status],
    ]);
  });
});

describe('messages and waiting', () => {
  it('announces an error at once, and a notice only when asked', async () => {
    const view = await render(<Banner tone="error" message="No connection" />);
    expect(screen.getByRole('alert')).toHaveTextContent('No connection');
    await view.rerender(<Banner tone="info" message="Signed out" />);
    expect(screen.queryByRole('alert')).toBeNull();
    await view.rerender(<Banner tone="info" alert message="Signed out" />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it.each(['error', 'warning', 'info', 'success'] as const)('keeps a %s message readable', async (tone) => {
    await render(<Banner tone={tone} message="Message" />);
    expect(
      contrast(styleOf(screen.getByText('Message')).color as string, color[`status.${tone}.background`]),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('says what it is waiting for', async () => {
    const view = await render(<LoadingState label="Please wait…" />);
    expect(screen.getByLabelText('Please wait…')).toBeTruthy();
    await view.rerender(<LoadingRows label="Please wait…" rows={3} />);
    expect(screen.getByLabelText('Please wait…').props.accessibilityState).toMatchObject({ busy: true });
  });

  it('offers the next step of an empty or failed area', async () => {
    const onRetry = jest.fn();
    const view = await render(
      <ErrorState message="No connection" retryLabel="Try again" onRetry={onRetry} />,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await view.rerender(
      <Card>
        <EmptyState
          title="No rewards yet"
          body="They appear here."
          action={<Button label="Find" onPress={nothing} />}
        />
      </Card>,
    );
    expect(screen.getByRole('header', { name: 'No rewards yet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Find' })).toBeTruthy();
  });
});

describe('Arabic and right to left', () => {
  const hidden = { includeHiddenElements: true };

  it('turns only the icons that point forward', async () => {
    const all = Object.keys(ICON_PATHS) as IconName[];
    await render(inArabic(all.map((name) => <Icon key={name} name={name} />)));
    const flipped = all.filter((name) => screen.queryByTestId(`icon-${name}-flipped`, hidden));
    expect(flipped).toEqual(['arrow', 'next']);
  });

  it('points Back against the reading direction in both languages', async () => {
    const header = <ScreenHeader logoLabel="Tornaki" back={{ label: 'Back', onPress: nothing }} />;
    const view = await render(<LocaleArea locale="en">{header}</LocaleArea>);
    expect(screen.getByTestId('icon-arrow-flipped', hidden)).toBeTruthy();
    await view.rerender(<LocaleArea locale="ar">{header}</LocaleArea>);
    expect(screen.getByTestId('icon-arrow', hidden)).toBeTruthy();
  });

  it('never mirrors the logo', async () => {
    await render(inArabic(<ScreenHeader logoLabel="Tornaki" />));
    expect(styleOf(screen.getByRole('image', { name: 'Tornaki' })).transform).toBeUndefined();
  });

  it('sets the reading direction and the Arabic line height without an app restart', async () => {
    await render(inArabic(<AppText>نص</AppText>));
    expect(styleOf(screen.getByText('نص'))).toMatchObject({
      textAlign: 'start',
      writingDirection: 'rtl',
      lineHeight: mobileType.body.line.ar,
    });
  });
});

describe('editorial fonts', () => {
  const heading = (
    <FontProvider>
      <AppText variant="display">Heading</AppText>
      <AppText>Body</AppText>
    </FontProvider>
  );
  const shown = () => styleOf(screen.getByText('Heading', { includeHiddenElements: true }));

  beforeEach(() => {
    mockLoad.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses the English and Arabic faces once they are loaded, for editorial headings only', async () => {
    mockLoad.mockResolvedValue(undefined);
    const view = await render(heading);
    await act(async () => {});
    // A true Bold cut: no weight is asked for, or the system could embolden it again.
    expect(shown().fontFamily).toBe('LibreBaskerville-Bold');
    expect(shown().fontWeight).toBeUndefined();
    expect(styleOf(screen.getByText('Body')).fontFamily).toBeUndefined();
    await view.rerender(
      <FontProvider>{inArabic(<AppText variant="display">Heading</AppText>)}</FontProvider>,
    );
    await act(async () => {});
    expect(shown().fontFamily).toBe('NotoNaskhArabic-Bold');
  });

  it('shows the system bold face when the files cannot be loaded', async () => {
    mockLoad.mockRejectedValue(new Error('font file damaged'));
    await render(heading);
    await act(async () => {});
    expect(shown()).toMatchObject({ fontWeight: '700' });
    expect(shown().fontFamily).toBeUndefined();
    expect(shown().opacity).toBeUndefined();
  });

  it('stops waiting after the deadline and never changes the face afterwards', async () => {
    jest.useFakeTimers();
    let finish = nothing;
    mockLoad.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await render(heading);
    // Its place is kept while it waits; ordinary text never waits.
    expect(shown().opacity).toBe(0);
    expect(styleOf(screen.getByText('Body')).opacity).toBeUndefined();
    await act(async () => jest.advanceTimersByTime(FONT_DEADLINE_MS));
    expect(shown().opacity).toBeUndefined();
    await act(async () => finish());
    expect(shown().fontFamily).toBeUndefined();
  });
});

describe('Switch', () => {
  const NAME = 'Offers and reminders';
  it('is one target that asks for the other state and never moves by itself', async () => {
    const onChange = jest.fn();
    const view = await render(<Switch label={NAME} value={false} stateLabel="Off" onChange={onChange} />);
    const control = () => screen.getByRole('switch', { name: NAME });
    expect(styleOf(control()).minHeight).toBeGreaterThanOrEqual(48);
    await fireEvent.press(control());
    expect(onChange).toHaveBeenCalledWith(true);
    expect(control().props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText('Off')).toBeTruthy();
    await view.rerender(<Switch label={NAME} value stateLabel="On" onChange={onChange} />);
    expect(control().props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(control());
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('says that it is busy or why it is locked, and does nothing then', async () => {
    const onChange = jest.fn();
    const props = { label: NAME, value: true, stateLabel: 'On', onChange };
    const view = await render(<Switch {...props} busy busyLabel="Saving…" />);
    const control = () => screen.getByRole('switch', { name: NAME });
    expect(control().props.accessibilityState).toMatchObject({ checked: true, busy: true, disabled: true });
    expect(control().props.accessibilityValue).toEqual({ text: 'Saving…' });
    expect(screen.queryByText('On')).toBeNull();
    await fireEvent.press(control());
    await view.rerender(<Switch {...props} disabled disabledReason="First settle the other change." />);
    expect(control().props.accessibilityHint).toBe('First settle the other change.');
    await fireEvent.press(control());
    expect(onChange).not.toHaveBeenCalled();
    expect(
      contrast(styleOf(screen.getByText(NAME)).color as string, color['control.disabled']),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('puts the knob by the reading direction, so that Arabic mirrors it', async () => {
    const view = await render(inArabic(<Switch label="العروض" value stateLabel="مفعّل" onChange={nothing} />));
    expect(styleOf(screen.getByTestId('switch-on')).justifyContent).toBe('flex-end');
    // colors.md: a filled track when on; Astra drew only the switch that is off.
    expect(styleOf(screen.getByTestId('switch-on')).backgroundColor).toBe(color['action.primary.background']);
    await view.rerender(
      inArabic(<Switch label="العروض" value={false} stateLabel="متوقف" onChange={nothing} />),
    );
    expect(styleOf(screen.getByTestId('switch-off')).justifyContent).toBe('flex-start');
    expect(styleOf(screen.getByTestId('switch-off')).backgroundColor).toBe(color['surface.card']);
  });
});
