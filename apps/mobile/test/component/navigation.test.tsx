import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Profiler, StrictMode, type ReactElement } from 'react';
import { BackHandler, DeviceEventEmitter, StyleSheet, Text, type ViewStyle } from 'react-native';
import { isolateName, t, type Locale } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { CustomerScreen, SessionProvider, StaffScreen } from '../../src/AppScreen';
import { CashierTiles } from '../../src/CashierTiles';
import type { CheckoutCall } from '../../src/checkout-flow';
import { CustomerHome } from '../../src/CustomerHome';
import { SignInScreen } from '../../src/SignInScreen';
import { BackProvider, BottomBar, LocaleArea, Screen, ScreenHeader } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';
import { FakeSales, NOW, saleId } from '../support/fake-sales';
import { walletOf } from '../support/cards';

/**
 * Owner decision 65 as rendered: one way back for the header's control and the phone's own Back on
 * every screen, the customer's bar, the frame around each role's screens, and what redraws. Where
 * each screen leads, and what Back never does, is in navigation.test.ts. Synthetic data only.
 */
const mockDevice = { api: new FakeApi(), storage: usedPhone() };
jest.mock('../../src/transport', () => ({
  createTransport: () => ({
    http: (...args: Parameters<FakeApi['http']>) => mockDevice.api.http(...args),
    call: (...args: Parameters<FakeApi['call']>) => mockDevice.api.call(...args),
  }),
}));
jest.mock('../../src/session', () => ({
  writtenToDisk: async () => {},
  secureStorage: {
    get: (key: string) => mockDevice.storage.get(key),
    set: (key: string, value: string) => mockDevice.storage.set(key, value),
    delete: (key: string) => mockDevice.storage.delete(key),
  },
}));
jest.setTimeout(30_000);

/** The phone's Back: React Native has none under test, so its listeners are kept here. */
const listeners = new Set<() => boolean | null | undefined>();
let clock = 0;
beforeEach(() => {
  clock = 10_000;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener as () => boolean);
    return { remove: () => void listeners.delete(listener as () => boolean) };
  });
  mockDevice.api = new FakeApi();
  mockDevice.storage = usedPhone();
});
afterEach(() => {
  // The library has unmounted what was shown: nothing is left listening.
  expect(listeners.size).toBe(0);
  jest.restoreAllMocks();
});

/** Presses the phone's Back; false means the platform takes it, and the app closes. */
async function phoneBack({ after = BACK_REPEAT_MS }: { after?: number } = {}): Promise<boolean> {
  clock += after;
  expect(listeners.size).toBe(1);
  let handled = false;
  await act(async () => {
    handled = [...listeners].some((listener) => listener() === true);
  });
  return handled;
}
async function headerBack(name = 'Back') {
  clock += BACK_REPEAT_MS;
  await fireEvent.press(screen.getByRole('button', { name }));
}
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const heading = (name: string) => screen.findByRole('header', { name });
type Element = NonNullable<typeof screen.container>;
const elements = (match: (element: Element) => boolean) => screen.container?.queryAll(match) ?? [];
const show = (children: ReactElement) => render(<BackProvider>{children}</BackProvider>);

const session = { name: 'Synthetic Person', busy: false, onLanguage: () => {}, onSignOut: () => {} };
const signedIn = (children: ReactElement, over: Partial<typeof session> = {}) => (
  <BackProvider>
    <SessionProvider value={{ ...session, ...over }}>{children}</SessionProvider>
  </BackProvider>
);

const reward = (n: number) => ({
  id: `r${n}`,
  programId: `p${n}`,
  programName: 'Christmas Royal',
  description: `Free coffee ${n}`,
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
  state: 'available',
  earnedAt: NOW,
  deadline: '2027-12-31T20:00:00.000Z',
  individualDeadline: null,
  extendedUntil: null,
  timeZone: 'Asia/Beirut',
  collectedAt: null,
  handoverPending: false,
  handover: null,
  complaint: null,
  shops: [{ id: 's1', name: 'Shop 1' }],
  cases: [],
  collectedShop: null,
  serverTime: NOW,
});

function customerApi(rewards = 1) {
  const posts: string[] = [];
  const call: CheckoutCall = async <T,>(method: string, path: string) => {
    if (method === 'POST') {
      posts.push(path);
      return {
        code: 'ABCDEF',
        recovered: false,
        active: true,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        serverTime: new Date(Date.now()).toISOString(),
      } as T;
    }
    if (path.startsWith('/v1/me/wallet'))
      return walletOf(Array.from({ length: rewards }, (_, i) => reward(i + 1))) as T;
    if (path.startsWith('/v1/me/rewards/')) return reward(1) as T;
    if (path.startsWith('/v1/me/history')) return { items: [], nextCursor: null } as T;
    if (path.startsWith('/v1/me/deletion'))
      return {
        request: null,
        pending: { pendingRewards: 0, openComplaints: 0, pendingOutageClaims: 0 },
        recentlyAuthenticated: false,
      } as T;
    if (path.includes('preferences')) return { brands: [], wordings: [], nextCursor: null } as T;
    return { notices: [], complaints: [], nextCursor: null } as T;
  };
  return { posts, call };
}

describe('the way back', () => {
  const page = (back?: { onPress: () => void; disabled?: boolean }) => (
    <Screen header={<ScreenHeader logoLabel="Tornaki" back={back && { label: 'Back', ...back }} />}>
      <Text>Page</Text>
    </Screen>
  );

  it('is one action for the header and the phone, and the platform’s on a first screen', async () => {
    const onPress = jest.fn();
    const view = await show(page({ onPress }));
    expect(await phoneBack()).toBe(true);
    await headerBack();
    expect(onPress).toHaveBeenCalledTimes(2);
    await view.rerender(<BackProvider>{page()}</BackProvider>);
    expect(await phoneBack()).toBe(false);
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('while held does nothing, and never leaves the app instead', async () => {
    const onPress = jest.fn();
    await show(page({ onPress, disabled: true }));
    expect(await phoneBack()).toBe(true);
    await headerBack();
    expect(onPress).not.toHaveBeenCalled();
  });

  it('takes two quick presses as one, in any combination', async () => {
    const onPress = jest.fn();
    const view = await show(page({ onPress }));
    await headerBack();
    // The parent is a first screen already when the second press arrives: the app stays open.
    await view.rerender(<BackProvider>{page()}</BackProvider>);
    expect(await phoneBack({ after: BACK_REPEAT_MS - 1 })).toBe(true);
    expect(await phoneBack({ after: 1 })).toBe(false);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has one listener however often screens change, also under StrictMode', async () => {
    const tree = (n: number) => (
      <StrictMode>
        <BackProvider>
          <Screen
            key={n}
            header={
              <ScreenHeader logoLabel="Tornaki" back={{ label: 'Back', onPress: () => calls.push(n) }} />
            }
          >
            <Text>{n}</Text>
          </Screen>
        </BackProvider>
      </StrictMode>
    );
    const calls: number[] = [];
    const view = await render(tree(0));
    for (let n = 1; n <= 20; n += 1) await view.rerender(tree(n));
    expect(await phoneBack()).toBe(true);
    expect(calls).toEqual([20]);
  });
});

describe('sign-in: what was entered never outlives the way back (decisions 64A and 64B)', () => {
  const PHONE = '+961 71 123 401';
  const value = async (label: string) => (await screen.findByLabelText(label)).props.value;
  const openPhone = async () => {
    await show(<SignInScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Mobile number'), PHONE);
  };
  const ways = [
    ['the phone', () => phoneBack()],
    ['the header', () => headerBack()],
  ] as const;

  it.each(ways)(
    'by %s: code to number keeps the number; the phone’s Back then forgets it',
    async (_, back) => {
      await openPhone();
      await press('Continue');
      await heading('Verify your number');
      await fireEvent.changeText(await screen.findByLabelText('WhatsApp code'), '123');
      await back();
      expect(await value('Mobile number')).toBe(PHONE);
      await press('Continue');
      await heading('Verify your number');
      expect(await value('WhatsApp code')).toBe('');
      await back();
      expect(await value('Mobile number')).toBe(PHONE);
      // The number shares the first screen, which has no arrow (revision 02): Back forgets first, leaves then.
      expect(await phoneBack()).toBe(true);
      expect(await value('Mobile number')).toBe('');
      expect(await phoneBack()).toBe(false);
    },
  );

  it('a code being sent holds the screen; its answer opens the code once', async () => {
    const sending = mockDevice.api.hold('POST /v1/auth/phone/challenges');
    await openPhone();
    await press('Continue');
    await sending.reached;
    expect(await phoneBack()).toBe(true);
    expect(await phoneBack()).toBe(true);
    expect(await value('Mobile number')).toBe(PHONE);
    await act(async () => sending.release());
    await heading('Verify your number');
    expect(mockDevice.api.count('POST /v1/auth/phone/challenges')).toBe(1);
  });

  it('on the first screen the phone’s Back is the platform’s', async () => {
    await show(<SignInScreen />);
    await screen.findByRole('button', { name: 'Continue with Google' });
    expect(await phoneBack()).toBe(false);
  });
});

describe('the customer’s area', () => {
  it.each(['en', 'ar'] as const)('%s: every screen is reached, and Back walks to Home', async (locale) => {
    const text = (key: Parameters<typeof t>[1], params?: Record<string, string>) => t(locale, key, params);
    const { posts, call } = customerApi();
    await render(signedIn(<CustomerHome locale={locale} call={call} />));
    const tab = (name: 'home' | 'wallet' | 'profile') =>
      fireEvent.press(screen.getByRole('tab', { name: text(`customer.tab.${name}`) }));
    await screen.findByText(/Free coffee 1/);

    await press(text('customer.tab.history'));
    await heading(text('record.list.title'));
    expect(screen.queryByRole('tab')).toBeNull();
    expect(await phoneBack()).toBe(true);
    await heading(text('home.hello', { name: isolateName(locale, 'Synthetic Person') }));

    // The bell opens the notices as a page of Home: it has a way back, and no bar.
    await press(text('notices.title'));
    await heading(text('notices.title'));
    expect(screen.queryByRole('tab')).toBeNull();
    expect(await phoneBack()).toBe(true);
    await heading(text('home.hello', { name: isolateName(locale, 'Synthetic Person') }));

    await tab('wallet');
    await heading(text('card.title'));
    expect(await phoneBack()).toBe(true);
    await heading(text('home.hello', { name: isolateName(locale, 'Synthetic Person') }));

    await tab('profile');
    await screen.findByText(/Synthetic Person.* · /);
    expect(screen.getByRole('button', { name: text('signIn.signOut') })).toBeTruthy();
    await press(text('profile.messages'));
    await heading(text('profile.messages'));
    await headerBack(text('signIn.cancel'));
    await heading(text('profile.title'));
    expect(await phoneBack()).toBe(true);

    await fireEvent.press(await screen.findByText(/Free coffee 1/));
    await press(text('pickup.refusal'));
    await heading(text('report.form.title'));
    expect(await phoneBack()).toBe(true);
    await screen.findByRole('button', { name: text('pickup.code.show') });
    expect(await phoneBack()).toBe(true);
    await heading(text('home.hello', { name: isolateName(locale, 'Synthetic Person') }));
    expect(await phoneBack()).toBe(false);
    expect(posts).toEqual([]);
  });

  it('the bar offers only what exists, marks where the customer is, and hides behind the keyboard', async () => {
    const { call } = customerApi();
    await render(signedIn(<CustomerHome locale="en" call={call} />));
    await screen.findByText(/Free coffee 1/);
    const tabs = () =>
      screen
        .getAllByRole('tab')
        .map(({ props }) => [
          props.accessibilityLabel,
          (props.accessibilityState as { selected: boolean }).selected,
        ]);
    expect(tabs()).toEqual([
      ['Home', true],
      ['Wallet', false],
      ['Profile', false],
    ]);
    await fireEvent.press(screen.getByRole('tab', { name: 'Profile' }));
    expect(tabs().filter(([, selected]) => selected)).toEqual([['Profile', true]]);
    await act(async () => void DeviceEventEmitter.emit('keyboardDidShow', {}));
    await act(async () => void DeviceEventEmitter.emit('keyboardWillShow', {}));
    expect(screen.queryByRole('tab')).toBeNull();
    await act(async () => void DeviceEventEmitter.emit('keyboardDidHide', {}));
    await act(async () => void DeviceEventEmitter.emit('keyboardWillHide', {}));
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('a language switch keeps the screen, its parent and sends nothing', async () => {
    const { call } = customerApi();
    let requests = 0;
    const counted: CheckoutCall = (...args) => {
      requests += 1;
      return call(...args);
    };
    const view = await render(signedIn(<CustomerHome locale="en" call={counted} />));
    await fireEvent.press(await screen.findByText(/Free coffee 1/));
    await press(t('en', 'pickup.refusal'));
    await fireEvent.changeText(screen.getByLabelText(t('en', 'report.form.text')), 'Refused');
    const before = requests;
    await view.rerender(signedIn(<CustomerHome locale="ar" call={counted} />));
    expect(screen.getByDisplayValue('Refused')).toBeTruthy();
    expect(requests).toBe(before);
    // A typed report is not lost without a question (owner decision 65A).
    await headerBack(t('ar', 'signIn.cancel'));
    await press(t('ar', 'discard.confirm'));
    expect(await screen.findByRole('button', { name: t('ar', 'pickup.code.show') })).toBeTruthy();
  });
});

// Both clocks of the phone follow the test's (owner decision 68A).
jest.mock('../../src/rewards/code-time', () => ({
  ...(jest.requireActual('../../src/rewards/code-time') as object),
  readClocks: () => ({ steady: Date.now(), wall: Date.now() }),
}));

describe('what redraws (MDA-045)', () => {
  afterEach(() => void jest.useRealTimers());

  it('nothing while a list is shown; only the countdown while a code is', async () => {
    jest.useFakeTimers({ now: Date.parse(NOW), doNotFake: ['performance'] });
    let commits = 0;
    const { call } = customerApi();
    await render(
      <Profiler id="area" onRender={() => (commits += 1)}>
        {signedIn(<CustomerHome locale="en" call={call} />)}
      </Profiler>,
    );
    await act(async () => jest.advanceTimersByTime(1000));
    commits = 0;
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(commits).toBe(0);

    await fireEvent.press(screen.getByText(/Free coffee 1/));
    await press(t('en', 'pickup.code.show'));
    await screen.findByText('Valid for 10:00');
    const title = () => screen.getByRole('header', { name: 'Show this code' });
    const { props } = title();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(screen.getByText('Valid for 9:55')).toBeTruthy();
    // The same element: the reward around the countdown was not drawn again.
    expect(title().props).toBe(props);
  });

  it('a wallet of 200 rewards draws the rows near the visible part, not all of them', async () => {
    const { call } = customerApi(200);
    await render(signedIn(<CustomerHome locale="en" call={call} />));
    await fireEvent.press(await screen.findByRole('tab', { name: 'Wallet' }));
    // Its programs come first, each named like its reward.
    const drawn = await screen.findAllByText('Christmas Royal');
    expect(drawn.length).toBeLessThan(30);
  });
});

describe('the cashier’s area', () => {
  const SHOP = { id: 's1', name: 'Shop 1' };
  const assignments = (shops = [SHOP], role = 'cashier') =>
    shops.map((shop) => ({ role, retailer: { id: 'r1', name: 'Retailer B' }, shop }));
  const tile = {
    programId: 'p1',
    version: 1,
    name: 'Coffee card',
    emblem: 'cup',
    template: 'item_stamp_card',
    input: {
      kind: 'item_quantity',
      scope: 'program',
      fields: ['itemCount'],
      qualifyingItem: 'Cup',
      reuseKey: 'i',
    },
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Cup' },
    reward: { kind: 'item', description: 'Free coffee' },
    sharing: 'sharing',
    endsAt: '2027-07-15T19:00:00.000Z',
    timeZone: 'Asia/Beirut',
    status: 'available',
  };
  function staffApi(options: { shops?: (typeof SHOP)[]; manager?: boolean } = {}) {
    const sales = new FakeSales();
    const call: CheckoutCall = async <T,>(method: string, path: string, ...rest: unknown[]) => {
      if (path === '/v1/me/assignments') return { assignments: assignments(options.shops) } as T;
      if (path.endsWith('/shift'))
        return {
          capabilities: options.manager ? ['sale.void_any_unsettled'] : ['sale.void_own_unsettled'],
        } as T;
      if (path.endsWith('/program-tiles'))
        return { shop: SHOP, operationalStatus: 'active', tiles: [tile] } as T;
      return sales.call(method, path, ...(rest as [])) as Promise<T>;
    };
    return { sales, call };
  }
  const NEW = /^New purchase: Coffee card\./;
  const VERIFY = 'Verify reward';

  it('Back from every screen returns to the programs, where the platform takes over', async () => {
    const { sales, call } = staffApi({ manager: true });
    await render(signedIn(<CashierTiles locale="en" call={call} />));
    for (const [open, title] of [
      [NEW, 'Coffee card'],
      [VERIFY, 'Verify reward code'],
      ['Parked sales', 'Parked sales'],
      ['Shift close', 'Shift close'],
    ] as const) {
      await press(open);
      await heading(title);
      expect(await phoneBack()).toBe(true);
      await heading('New purchase');
      await press(open);
      await heading(title);
      await headerBack();
      await heading('New purchase');
    }
    expect(await phoneBack()).toBe(false);
    expect(sales.writes).toBe(0);
  });

  it('a purchase with its QR shown stays on screen, says why, and can still be signed out of', async () => {
    const { sales, call } = staffApi();
    const onSignOut = jest.fn();
    await render(signedIn(<CashierTiles locale="en" call={call} />, { onSignOut }));
    await press(NEW);
    await fireEvent.changeText(await screen.findByLabelText(/Number of Cup/), '2');
    await press('Review purchase');
    await press('Generate QR');
    await heading('Ask the customer to scan');
    expect(await phoneBack()).toBe(true);
    await headerBack();
    await heading('Ask the customer to scan');
    expect(screen.getByRole('button', { name: 'Back' }).props).toMatchObject({
      accessibilityState: { disabled: true },
      accessibilityHint: 'Finish this step first, with the buttons on this screen.',
    });
    expect(sales.effects).toEqual([`create ${saleId(1)}`]);
    await press('Sign out');
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('Back closes the void question first and voids nothing', async () => {
    const { sales, call } = staffApi();
    sales.add({ status: 'approved', offerStatus: 'approved', version: 4 });
    await render(signedIn(<CashierTiles locale="en" call={call} />));
    await press('Parked sales');
    await fireEvent.press(await screen.findByText('Sale ABCD2345'));
    await press('Void sale');
    await heading('Void this sale?');
    expect(await phoneBack()).toBe(true);
    expect(screen.queryByText('Void this sale?')).toBeNull();
    await heading('Sale ABCD2345');
    expect(sales.effects).toEqual([]);
  });

  it('the shop choice is a first screen, and a cashier is never offered the customer’s bar or shift close', async () => {
    const { call } = staffApi({ shops: [SHOP, { id: 's2', name: 'Shop 2' }] });
    await render(signedIn(<CashierTiles locale="en" call={call} />));
    await heading('Choose your shop for this shift');
    expect(await phoneBack()).toBe(false);
    await press('Shop 1, Retailer B · Cashier');
    await heading('New purchase');
    expect(screen.getByText('Signed in as Synthetic Person')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Shift close' })).toBeNull();
    // Going back would start another shift: that stays a deliberate button.
    expect(await phoneBack()).toBe(false);
    await press(NEW);
    await heading('Coffee card');
    expect(screen.getByText('Shop 1')).toBeTruthy();
    expect(screen.getByText('Signed in as Synthetic Person')).toBeTruthy();
  });

  it('no field shares its name with a button on any form (MDA-048)', async () => {
    for (const locale of ['en', 'ar'] as Locale[]) {
      const { sales, call } = staffApi();
      sales.add({ status: 'approved', offerStatus: 'approved', version: 4 });
      const view = await render(signedIn(<CashierTiles locale={locale} call={call} />));
      const check = (fields: number) => {
        const buttons = screen.getAllByRole('button').map(({ props }) => props.accessibilityLabel);
        const names = elements(({ type }) => type === 'TextInput').map(
          ({ props }) => props.accessibilityLabel,
        );
        expect(names).toHaveLength(fields);
        expect(names.filter((name) => !name || buttons.includes(name))).toEqual([]);
      };
      const back = () => headerBack(t(locale, 'signIn.cancel'));
      await press(new RegExp(`^${t(locale, 'checkout.new')}: .?Coffee card`));
      await screen.findByRole('button', { name: t(locale, 'checkout.review') });
      check(2);
      await back();
      await press(t(locale, 'till.verify'));
      await screen.findByRole('button', { name: t(locale, 'cashierReward.code.submit') });
      check(1);
      await back();
      await press(t(locale, 'checkout.parked.title'));
      await fireEvent.press(await screen.findByText(/ABCD2345/));
      await screen.findByRole('button', { name: t(locale, 'checkout.confirmPaid') });
      check(2);
      await view.unmount();
      await render(<Text>next</Text>);
    }
  });
});

describe('the frame', () => {
  it('is cream for customers and grey for staff', async () => {
    const colors = () =>
      elements(() => true).map(({ props }) => StyleSheet.flatten(props.style as ViewStyle)?.backgroundColor);
    await render(signedIn(<CustomerHome locale="en" call={customerApi().call} />));
    expect(colors()).toContain(roles['surface.public']);
    expect(colors()).not.toContain(roles['surface.workspace']);
    await render(signedIn(<StaffScreen locale="en" title="Work" />));
    expect(colors()).toContain(roles['surface.workspace']);
    expect(colors()).not.toContain(roles['surface.public']);
  });

  it('the bar marks its row as tabs and gives each at least the touch size', async () => {
    const onSelect = jest.fn();
    await render(
      <LocaleArea locale="ar">
        <BottomBar
          destinations={[
            { key: 'a', label: 'المحفظة', icon: 'wallet' },
            { key: 'b', label: 'الحساب', icon: 'profile' },
          ]}
          selected="a"
          onSelect={onSelect}
        />
      </LocaleArea>,
    );
    const other = screen.getByRole('tab', { name: 'الحساب' });
    expect((StyleSheet.flatten(other.props.style as ViewStyle)?.minHeight as number) >= 48).toBe(true);
    await fireEvent.press(other);
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('a screen without a session offers no sign-out and no language switch', async () => {
    await render(<CustomerScreen locale="en" title="Alone" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
