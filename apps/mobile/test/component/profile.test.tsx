import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, BackHandler, Linking } from 'react-native';
import { isolateLtr, isolateName, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY } from '../../src/device-settings';
import { SignInScreen } from '../../src/SignInScreen';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';

/**
 * Owner decision 73, Stage C4.1, as rendered in the whole app: Profile and its pages, the linked methods for
 * reading only, the language inside Profile, and the question before a customer signs out. Where Back leads is in
 * navigation.test.ts, which answer counts in account-access.test.ts. Synthetic data only.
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
jest.setTimeout(20_000);

const ME = 'GET /v1/me';
const REVOKE = 'DELETE /v1/session';
const ASSIGNMENTS = 'GET /v1/me/assignments';
const DELETION = '/v1/me/deletion-request';
const LOCALES: Locale[] = ['en', 'ar'];
const NAME = 'Synthetic Customer 1';
const AT = '2026-12-14T09:30:00.000Z';
const PHONE = { masked: '+961•••••••01', verifiedAt: AT };
const OTHER_PHONE = { masked: '+961•••••••77', verifiedAt: AT };

const me = (methods: string[], phone: object | null = null) => ({
  user: { id: '60000000-0000-4000-8000-000000000001', displayName: NAME },
  identities: methods.map((method, n) => ({
    id: `50000000-0000-4000-8000-00000000000${n}`,
    method,
    linkedAt: AT,
  })),
  phone,
  assignments: [],
});
const deletion = (over: object = {}) => ({
  request: null,
  pending: { pendingRewards: 2, openComplaints: 1, pendingOutageClaims: 0 },
  processing: 'awaiting_retention_rules',
  recentlyAuthenticated: true,
  ...over,
});
const RECEIVED = deletion({
  request: { reference: 'D7K2PX9Q', status: 'received', channel: 'app', receivedAt: AT },
});

let api: FakeApi;
let storage: ReturnType<typeof usedPhone>;
let phoneBack: (() => boolean | null | undefined) | null = null;
let foreground: ((status: 'active' | 'background') => void)[] = [];
beforeEach(() => {
  jest.useFakeTimers();
  phoneBack = null;
  foreground = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    phoneBack = listener as () => boolean;
    return { remove: () => void (phoneBack = null) };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: never) => {
    foreground.push(listener);
    return { remove: () => void (foreground = foreground.filter((other) => other !== listener)) };
  }) as never);
  api = mockDevice.api = new FakeApi();
  storage = mockDevice.storage = usedPhone();
  api.data.set(ME, () => me(['google']));
  api.data.set(`GET ${DELETION}`, () => deletion());
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => fireEvent.press(await button(name));
const title = (name: string) => screen.findByRole('header', { name });
const buttons = () => screen.queryAllByRole('button').map(({ props }) => props.accessibilityLabel as string);
/** Time passes, for the clock and for whatever waits on it. */
const pass = (ms = BACK_REPEAT_MS) => act(async () => void jest.advanceTimersByTime(ms));
const back = async () => {
  await pass();
  return act(async () => void phoneBack?.());
};
const headerBack = async () => {
  await pass();
  await fireEvent.press(await screen.findByRole('button', { name: /^(Back|رجوع)$/ }));
};
const returnToApp = () => act(async () => foreground.forEach((listener) => listener('active')));
const signInAs = (name: string | null = NAME) => {
  const session = api.issue();
  storage.entries.set(SESSION_KEY, encodeSession(FakeApi.stored(session, name)));
  return session;
};
/** The app, signed in, with Profile open. */
async function openProfile(l: Locale = 'en', name: string | null = NAME) {
  storage.entries.set(LANGUAGE_KEY, l);
  const session = signInAs(name);
  await render(
    <BackProvider>
      <SignInScreen />
    </BackProvider>,
  );
  await fireEvent.press(await screen.findByRole('tab', { name: t(l, 'customer.tab.profile') }));
  await title(t(l, 'profile.title'));
  return session;
}
/** Everything read aloud or drawn on the page. */
const everything = () => JSON.stringify(screen.toJSON());

const ROWS: MessageKey[] = [
  'profile.access',
  'language.title',
  'profile.messages',
  'profile.privacy',
  'complaint.list',
  'notices.title',
  'signIn.signOut',
];

describe.each(LOCALES)('Profile (%s)', (l) => {
  const text = (key: MessageKey) => t(l, key);

  it('offers what works, in the approved order, and nothing else', async () => {
    await openProfile(l);
    expect(buttons()).toEqual(ROWS.map(text));
    expect(screen.getByText(`${isolateName(l, NAME)} · ${text('profile.personal')}`)).toBeTruthy();
    expect(screen.getAllByRole('tab').map(({ props }) => props.accessibilityLabel as string)).toEqual([
      text('customer.tab.wallet'),
      text('customer.tab.notices'),
      text('customer.tab.profile'),
    ]);
    // Neither reports nor deletion stand on Profile itself, and opening it reads nothing.
    expect(screen.queryByText(text('deletion.intro'))).toBeNull();
    expect(screen.queryByText(text('complaint.none'))).toBeNull();
    expect(api.count(ME)).toBe(0);
    expect(everything()).not.toMatch(/tk[ar]_|0000-4000/);
  });

  it.each(ROWS.slice(0, 6))('%s opens its page, and Back returns to Profile', async (row) => {
    await openProfile(l);
    await press(text(row));
    await waitFor(() => expect(screen.queryByText(text('profile.title'))).toBeNull());
    await title(text(row === 'profile.messages' ? 'prefs.title' : row));
    await back();
    await title(text('profile.title'));
  });

  it('shows the methods and the masked number, for reading only', async () => {
    api.data.set(ME, () => me(['google', 'apple', 'facebook', 'phone'], PHONE));
    await openProfile(l);
    await press(text('profile.access'));
    for (const name of ['Google', 'Apple', 'Facebook', text('access.method.whatsapp')])
      expect(await screen.findByText(name)).toBeTruthy();
    expect(screen.getByText(l === 'ar' ? isolateLtr(PHONE.masked) : PHONE.masked)).toBeTruthy();
    expect(screen.getByText(text('access.phone.signIn'))).toBeTruthy();
    expect(buttons()).toEqual([text('signIn.cancel')]);
    expect(everything()).not.toMatch(/0000-4000|\+961\d/);
  });

  it('asks before signing out: opening, Cancel and Back send nothing', async () => {
    await openProfile(l);
    const sent = api.requests.length;
    for (const leave of [() => press(text('common.cancel')), back, headerBack]) {
      await press(text('signIn.signOut'));
      await title(text('signOut.title'));
      expect(screen.getByText(text('signOut.lead'))).toBeTruthy();
      expect(screen.queryByRole('tab')).toBeNull();
      await leave();
      await title(text('profile.title'));
    }
    expect(api.requests).toHaveLength(sent);
    expect(storage.value).not.toBeNull();
  });
});

describe('the name', () => {
  it.each<[string, string | null]>([
    ['none, as with a WhatsApp number', null],
    ['an empty one', ''],
  ])('%s: only the kind of account', async (_, name) => {
    await openProfile('en', name);
    expect(screen.getByText('Personal account')).toBeTruthy();
    expect(screen.queryByText(/null|undefined/)).toBeNull();
  });

  it.each(['ليلى Haddad', 'A'.repeat(120), 'مريم '.repeat(20).trim()])(
    'is whole and keeps its own direction: %s',
    async (name) => {
      await openProfile('ar', name);
      expect(screen.getByText(`${isolateName('ar', name)} · حساب شخصي`).props.numberOfLines).toBeUndefined();
    },
  );
});

describe('Account access', () => {
  const open = async () => {
    const session = await openProfile();
    await press('Account access');
    return session;
  };

  it('waits, then says when nothing is linked and no number is verified', async () => {
    api.data.set(ME, () => me([]));
    const held = api.hold(ME);
    await openProfile();
    await press('Account access');
    expect(await screen.findByLabelText('Loading your sign-in methods…')).toBeTruthy();
    await act(async () => held.release());
    expect(await screen.findByText('We found no sign-in method for this account.')).toBeTruthy();
    expect(screen.getByText('No number is verified on this account.')).toBeTruthy();
  });

  it('a number for contact is not said to sign in', async () => {
    api.data.set(ME, () => me(['google'], PHONE));
    await open();
    expect(await screen.findByText('For contact only. You cannot sign in with this number.')).toBeTruthy();
    expect(screen.queryByText('WhatsApp')).toBeNull();
  });

  it.each<[string, () => void]>([
    ['no connection', () => api.dropRequest(ME)],
    ['a server error', () => api.answer(ME, 500, { code: 'internal_error' })],
    ['a refusal', () => api.answer(ME, 403, { code: 'forbidden' })],
    ['an answer that cannot be used', () => api.answer(ME, 200, { identities: 'x' })],
    ['a number that is not masked', () => api.answer(ME, 200, me([], { ...PHONE, masked: '+96171123401' }))],
    [
      'an address for a number',
      () => api.answer(ME, 200, me([], { ...PHONE, masked: 'c71123401@example.com' })),
    ],
    ['WhatsApp without a number', () => api.answer(ME, 200, me(['phone']))],
  ])('%s: explained, and Try again reads anew', async (_, prepare) => {
    prepare();
    await open();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(everything()).not.toMatch(/71123401/);
    await press('Try again');
    expect(await screen.findByText('Google')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.count(ME)).toBe(2);
  });

  it('is read again after a return from the background, and kept with a warning if that fails', async () => {
    await open();
    await screen.findByText('Google');
    api.dropRequest(ME);
    await returnToApp();
    expect(await screen.findByText(/^This may be out of date\./)).toBeTruthy();
    expect(screen.getByText('Google')).toBeTruthy();
    api.data.set(ME, () => me(['apple']));
    await press('Try again');
    expect(await screen.findByText('Apple')).toBeTruthy();
    expect(screen.queryByText('Google')).toBeNull();
    expect(screen.queryByText(/^This may be out of date\./)).toBeNull();
  });

  it('a malformed number read later is neither shown, read aloud, logged nor kept', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level),
    );
    api.data.set(ME, () => me(['google'], PHONE));
    await open();
    await screen.findByText(PHONE.masked);
    api.answer(ME, 200, me(['apple'], { ...PHONE, masked: 'customer@example.com' }));
    await returnToApp();
    expect(await screen.findByText(/^This may be out of date\./)).toBeTruthy();
    expect(screen.getByText(PHONE.masked)).toBeTruthy();
    expect(screen.queryByText('Apple')).toBeNull();
    for (const place of [everything(), [...storage.entries], logs.flatMap(({ mock }) => mock.calls)])
      expect(JSON.stringify(place)).not.toContain('customer@example.com');
  });

  it('a session refused by the server takes away what was shown', async () => {
    const session = await open();
    await screen.findByText('Google');
    session.revoked = 'refresh_reuse';
    await returnToApp();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Google')).toBeNull();
  });

  it('a renewed session shows it; an ended one returns to sign-in, without the question', async () => {
    const session = await openProfile();
    session.accessExpired = true;
    await press('Account access');
    expect(await screen.findByText('Google')).toBeTruthy();
    session.accessExpired = true;
    session.atRefreshLimit = true;
    await returnToApp();
    await title('Sign in');
    expect(screen.queryByText('Sign out?')).toBeNull();
    expect(screen.queryByText('Google', { exact: true })).toBeNull();
    expect(api.count(REVOKE)).toBe(0);
    expect(storage.value).toBeNull();
  });

  it('a late answer of one customer never reaches the next', async () => {
    api.data.set(ME, ({ id }) => (id === 's-1' ? me(['facebook'], PHONE) : me(['apple'], OTHER_PHONE)));
    const late = api.hold(ME, 'after');
    await openProfile();
    await press('Account access');
    await late.reached;
    await back();
    await press('Sign out');
    await pass();
    await press('Sign out');
    await press('Continue with Google');
    await press('Synthetic Cashier A');
    await fireEvent.press(await screen.findByRole('tab', { name: 'Profile' }));
    await press('Account access');
    await screen.findByText('Apple');
    await act(async () => late.release());
    expect(screen.queryByText('Facebook')).toBeNull();
    expect(everything()).toContain(OTHER_PHONE.masked);
    expect(everything()).not.toContain(PHONE.masked);
  });

  it('keeps nothing of the answer on the phone, and logs nothing', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level),
    );
    api.data.set(ME, () => me(['google', 'phone'], PHONE));
    await open();
    await screen.findByText('WhatsApp');
    expect(JSON.stringify([...storage.entries])).not.toMatch(/linkedAt|identities|•/);
    expect(JSON.stringify(logs.flatMap(({ mock }) => mock.calls))).not.toMatch(/linkedAt|identities|•/);
  });
});

describe('the language', () => {
  it('is chosen in Profile, changes with Save only, and is kept over a restart', async () => {
    await openProfile();
    expect(buttons()).not.toContain('العربية');
    await press('Language');
    await press('العربية');
    // The page follows the mark; the app does not until Save.
    await title('اللغة');
    await back();
    await title('Your profile');
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('en');
    await press('Language');
    await press('العربية');
    await press('حفظ');
    await title('حسابك');
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('ar');
    await screen.unmount();
    await render(<SignInScreen />);
    expect(await screen.findByRole('tab', { name: 'المحفظة' })).toBeTruthy();
  });

  it('applies for now when the phone cannot keep it', async () => {
    await openProfile();
    storage.failures.keepLanguage = 5;
    await press('Language');
    await press('العربية');
    await press('حفظ');
    await title('حسابك');
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('en');
  });

  it.each(['Wallet', 'Notices', 'Profile'])('is not in the header of %s', async (area) => {
    await openProfile();
    await fireEvent.press(await screen.findByRole('tab', { name: area }));
    expect(buttons()).not.toContain('العربية');
  });

  it('stays in the header while it is not known who signed in', async () => {
    api.answer(ASSIGNMENTS, 500, { code: 'internal_error' });
    signInAs();
    await render(<SignInScreen />);
    await button('Try again');
    await press('العربية');
    await press('تسجيل الخروج');
    await title('تسجيل الخروج؟');
    await press('إلغاء');
    await button(t('ar', 'signIn.retry'));
    expect(api.count(REVOKE)).toBe(0);
  });
});

describe('signing out', () => {
  it('a double press on Sign out does not answer the question; one answer signs out once', async () => {
    const session = await openProfile();
    await press('Sign out');
    await press('Sign out');
    await title('Sign out?');
    expect(api.count(REVOKE)).toBe(0);
    await pass();
    const held = api.hold(REVOKE);
    const confirm = await button('Sign out');
    await fireEvent.press(confirm);
    await fireEvent.press(confirm);
    await act(async () => held.release());
    await title('Sign in');
    expect(api.count(REVOKE)).toBe(1);
    expect(session.revoked).toBe('sign_out');
    expect(storage.value).toBeNull();
  });

  it('without a connection it still ends here, and says that the server could not confirm it', async () => {
    await openProfile();
    await press('Sign out');
    await pass();
    api.online = false;
    await press('Sign out');
    expect(await screen.findByText(t('en', 'signIn.signedOut.unconfirmed'))).toBeTruthy();
    expect(storage.value).toBeNull();
  });

  it('staff sign out at once, as before, with the language in the header', async () => {
    const staff = {
      assignments: [
        { role: 'cashier', retailer: { id: 'r1', name: 'Retailer B' }, shop: { id: 's1', name: 'Shop 1' } },
      ],
    };
    api.data.set(ASSIGNMENTS, () => staff);
    signInAs();
    await render(<SignInScreen />);
    await button('Sign out');
    expect(await button('العربية')).toBeTruthy();
    await press('Sign out');
    await title('Sign in');
    expect(api.count(REVOKE)).toBe(1);
  });
});

describe('Privacy & permissions', () => {
  it('opens the settings of the phone, and nothing else happens', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await openProfile();
    await press('Privacy & permissions');
    const sent = api.requests.length;
    await press('Notification access');
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.requests).toHaveLength(sent);
    expect(buttons()).toEqual(['Back', 'Notification access', 'Delete account']);
  });

  it('says how to go there when the phone does not open them, until it does', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockRejectedValueOnce(new Error('no activity'));
    await openProfile();
    await press('Privacy & permissions');
    await press('Notification access');
    expect(await screen.findByText(t('en', 'privacy.settingsFailed'))).toBeTruthy();
    open.mockResolvedValue();
    await press('Notification access');
    await waitFor(() => expect(screen.queryByText(t('en', 'privacy.settingsFailed'))).toBeNull());
  });
});

describe('the deletion request, as before', () => {
  const POST = `POST ${DELETION}`;
  const SEND = 'I understand. Send my deletion request';
  const open = async () => {
    await openProfile();
    await press('Privacy & permissions');
    await press('Delete account');
    await title('Delete my account');
  };
  /** Once the button has been there for a moment. */
  const send = async () => {
    await button(SEND);
    await pass();
    await press(SEND);
  };
  const keys = () =>
    api.sent.filter(({ key }) => key === POST).map(({ headers }) => headers?.['idempotency-key']);

  it('is not sent by opening it; Back returns to Privacy', async () => {
    await open();
    await button(SEND);
    await back();
    await title('Privacy & permissions');
    expect(api.count(POST)).toBe(0);
  });

  it('a double press on Delete account does not send it', async () => {
    api.data.set(POST, () => RECEIVED);
    await open();
    await press(SEND);
    await pass(BACK_REPEAT_MS - 1);
    await press(SEND);
    expect(api.count(POST)).toBe(0);
    await pass(1);
    await press(SEND);
    expect(await screen.findByText(/D7K2PX9Q/)).toBeTruthy();
    expect(api.count(POST)).toBe(1);
  });

  it('sends once, and shows the reference and the date', async () => {
    api.data.set(POST, () => RECEIVED);
    await open();
    await send();
    expect(await screen.findByText(/D7K2PX9Q.*received on 14 Dec 2026/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: SEND })).toBeNull();
    expect(api.count(POST)).toBe(1);
  });

  it('an unanswered one is sent again as the same request', async () => {
    api.data.set(POST, () => RECEIVED);
    api.loseResponse(POST);
    await open();
    await send();
    await press(
      await screen
        .findByRole('button', { name: /again/i })
        .then((it) => it.props.accessibilityLabel as string),
    );
    expect(await screen.findByText(/D7K2PX9Q/)).toBeTruthy();
    expect(keys()).toHaveLength(2);
    expect(new Set(keys()).size).toBe(1);
  });

  it('asks for a recent sign-in, and offers no button then', async () => {
    api.data.set(`GET ${DELETION}`, () => deletion({ recentlyAuthenticated: false }));
    await open();
    expect(await screen.findByText(/sign in again before you send this request/)).toBeTruthy();
    expect(buttons()).toEqual(['Back']);
  });

  it('one already received is shown as received', async () => {
    api.data.set(`GET ${DELETION}`, () => RECEIVED);
    await open();
    expect(await screen.findByText(/D7K2PX9Q/)).toBeTruthy();
    expect(buttons()).toEqual(['Back']);
  });
});
