import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { callingCode } from '@tornaki/domain/phone-countries';
import { CATALOGS, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY, WELCOME_KEY } from '../../src/device-settings';
import { INSTALLATION_KEY } from '../../src/installation';
import { SignInScreen } from '../../src/SignInScreen';
import type { PhoneCountry } from '../../src/sign-in/countries';
import { countryName } from '../../src/sign-in/country-search';
import { color } from '../../src/ui/theme';
import { ControlledStorage, usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';
import { openAndWait } from '../support/protected-time';

/**
 * The pages before the signed-in area as rendered (owner decision 70): the logo, the welcome page once, the
 * language of the phone and the chosen one over restarts and accounts, the country of a number, and the code
 * page in each state. The rules behind them: device-language, sign-in-start and resend tests. A restart is
 * the screen mounted anew over the same storage; a real one is observed on the emulator. Synthetic data only.
 */
const mockDevice = { api: new FakeApi(), storage: new ControlledStorage(), language: 'en-US' };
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
const { focus } = jest.requireActual<{ default: { focus: jest.Mock } }>(
  '@react-native/jest-preset/jest/MockNativeMethods',
).default;

const CONFIG = 'GET /v1/auth/config';
const SEND = 'POST /v1/auth/phone/challenges';
const DEVICES = 'POST /v1/me/devices';
const verify = (n: number) => `${SEND}/ch-${n}/verify`;
const LOCALES: Locale[] = ['en', 'ar'];
const TABS = {
  en: { wallet: 'Wallet', profile: 'Profile' },
  ar: { wallet: 'المحفظة', profile: 'حسابي' },
};

const STAFF = {
  assignments: [
    { role: 'cashier', retailer: { id: 'r1', name: 'Retailer B' }, shop: { id: 's1', name: 'Shop 1' } },
  ],
};

let api: FakeApi;
let storage: ControlledStorage;
/** The bodies of the device registrations, which carry the language for messages. */
let reported: { language?: string }[];
let clock = 0;
/** The page's own once-a-second work, done when the test says so. */
const everySecond = new Map<unknown, () => void>();

beforeEach(() => {
  reported = [];
  clock = Date.parse('2026-12-15T10:00:00Z');
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  everySecond.clear();
  const { setInterval: every, clearInterval: stop } = globalThis;
  jest.spyOn(globalThis, 'setInterval').mockImplementation(((work: () => void, ms: number) => {
    if (ms !== 1000) return every(work, ms);
    const id = { ms };
    everySecond.set(id, work);
    return id;
  }) as never);
  jest.spyOn(globalThis, 'clearInterval').mockImplementation(((id: never) => {
    if (!everySecond.delete(id)) stop(id);
  }) as never);
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(() => ({ locale: mockDevice.language, timeZone: 'Asia/Beirut' }) as never);
  api = mockDevice.api = new FakeApi();
  storage = mockDevice.storage = new ControlledStorage();
  mockDevice.language = 'en-US';
  const call = api.call;
  api.call = (method, path, body, ...rest) => {
    if (`${method} ${path}` === DEVICES) reported.push(body as { language?: string });
    return call(method, path, body, ...rest);
  };
});
afterEach(() => void jest.restoreAllMocks());

const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => fireEvent.press(await button(name));
const title = (name: string) => screen.findByRole('header', { name });
const buttons = () => screen.getAllByRole('button').map(({ props }) => props.accessibilityLabel as string);
const start = () => render(<SignInScreen />);
/** The app is closed and opened again: only the storage remains. */
const restart = async () => {
  await screen.unmount();
  return start();
};
const direction = () => {
  const [area] = screen.container.queryAll(
    ({ props }) =>
      (StyleSheet.flatten(props.style as object) as { direction?: string })?.direction !== undefined,
  );
  return (StyleSheet.flatten(area?.props.style as object) as { direction?: string }).direction;
};
const signedInAs = (name = 'Synthetic Customer 1') => {
  const session = api.issue();
  storage.entries.set(SESSION_KEY, encodeSession(FakeApi.stored(session, name)));
  storage.entries.set(INSTALLATION_KEY, JSON.stringify({ id: 'i-synthetic-phone', sequence: 0 }));
};
/** From Profile, with the question asked before it (decision 73). */
const signOut = async (l: Locale) => {
  await fireEvent.press(await screen.findByRole('tab', { name: TABS[l].profile }));
  await openAndWait(async () => {
    await press(t(l, 'signIn.signOut'));
    await title(t(l, 'signOut.title'));
  });
  await press(t(l, 'signIn.signOut'));
  await title(t(l, 'entry.title'));
};
/** The storage of the installation belongs to the device registration, not to this test's storage model. */
const storageWithInstallation = () => {
  const { get, set } = storage;
  storage.get = async (key) => (key === INSTALLATION_KEY ? (storage.entries.get(key) ?? null) : get(key));
  storage.set = async (key, value) =>
    key === INSTALLATION_KEY ? void storage.entries.set(key, value) : set(key, value);
};

describe('the logo at the start', () => {
  it('stands alone, without words or buttons, until the language and the session are known', async () => {
    const held = storage.hold('readLanguage');
    await start();
    expect(screen.getByRole('image', { name: 'Tornaki' }).props.accessibilityState).toEqual({ busy: true });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('header')).toBeNull();
    await act(async () => held.release());
    await title(t('en', 'welcome.title'));
  });

  it('gives way to the wallet of a returning customer, never to the sign-in pages', async () => {
    storage = mockDevice.storage = usedPhone('ar');
    storageWithInstallation();
    signedInAs();
    const config = api.hold(CONFIG);
    const session = api.hold('GET /v1/session');
    await start();
    expect(screen.queryByRole('button')).toBeNull();
    await act(async () => session.release());
    expect(await screen.findByRole('tab', { name: 'المحفظة' })).toBeTruthy();
    expect(screen.queryByText(t('ar', 'entry.title'))).toBeNull();
    await act(async () => config.release());
  });
});

describe('the welcome page', () => {
  it.each<[string, Locale, string]>([
    ['en-US', 'en', 'ltr'],
    ['ar-LB', 'ar', 'rtl'],
    ['fr-FR', 'en', 'ltr'],
  ])('greets a new phone set to %s in %s', async (device, l, reads) => {
    mockDevice.language = device;
    await start();
    await title(t(l, 'welcome.title'));
    expect(screen.getByText(t(l, 'welcome.body'))).toBeTruthy();
    expect(buttons()).toEqual([t(l, 'signIn.language'), t(l, 'welcome.signIn')]);
    expect(direction()).toBe(reads);
  });

  it('is passed with Sign in, and does not come back after a restart', async () => {
    await start();
    await press('Sign in');
    await title('Sign in');
    await restart();
    await title('Sign in');
    expect(storage.log).toEqual(['keepWelcome passed']);
  });

  it('comes back after a restart while nobody pressed Sign in, also after the language was chosen', async () => {
    await start();
    await press('العربية');
    await press('حفظ');
    await title(t('ar', 'welcome.title'));
    await restart();
    await title(t('ar', 'welcome.title'));
  });

  it('is not shown to a customer who was signed in before the page existed', async () => {
    storageWithInstallation();
    signedInAs();
    await start();
    await screen.findByRole('tab', { name: TABS.en.profile });
    expect(screen.queryByText(t('en', 'welcome.title'))).toBeNull();
    await signOut('en');
    await title('Sign in');
    expect(storage.entries.get(WELCOME_KEY)).toBe('passed');
  });

  it('does not hide why a session ended', async () => {
    storageWithInstallation();
    signedInAs();
    api.latest.revoked = 'sign_out';
    await start();
    await title('Sign in');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(CATALOGS.en['signIn.signInAgain']);
  });
});

describe('the language page', () => {
  it.each<[Locale, Locale]>([
    ['en', 'ar'],
    ['ar', 'en'],
  ])('opened in %s offers %s first and marked, drawn in it', async (from, to) => {
    storage = mockDevice.storage = usedPhone(from);
    await start();
    await press(t(from, 'signIn.language'));
    await title(t(to, 'language.title'));
    expect(direction()).toBe(to === 'ar' ? 'rtl' : 'ltr');
    const [, first, second] = screen.getAllByRole('button');
    expect(first?.props.accessibilityState).toMatchObject({ selected: true });
    expect(second?.props.accessibilityState).toMatchObject({ selected: false });
    expect(first?.props.accessibilityLabel).toBe(to === 'ar' ? 'العربية' : 'English');
    await press(t(to, 'language.save'));
    await title(t(to, 'entry.title'));
    expect(storage.entries.get(LANGUAGE_KEY)).toBe(to);
    await restart();
    await title(t(to, 'entry.title'));
  });

  it('changes nothing with Back, whatever was marked', async () => {
    storage = mockDevice.storage = usedPhone('en');
    await start();
    await press('العربية');
    await press('English');
    await title('Language');
    await press('العربية');
    await press('رجوع');
    await title('Sign in');
    expect(storage.log).toEqual([]);
  });

  it('is there while sign-in cannot be reached', async () => {
    storage = mockDevice.storage = usedPhone('en');
    api.online = false;
    await start();
    await button('Try again');
    await press('العربية');
    await press('حفظ');
    expect(await button(t('ar', 'signIn.retry'))).toBeTruthy();
  });
});

describe('a choice the phone does not keep (decision 71, C3-R01)', () => {
  it('counts on the screen, and no registration names it before the phone has it', async () => {
    storage = mockDevice.storage = usedPhone('en');
    storageWithInstallation();
    storage.failures.keepLanguage = 99;
    await start();
    await press('العربية');
    await press('حفظ');
    await title(t('ar', 'entry.title'));
    await press(t('ar', 'signIn.continue.google'));
    await press('Synthetic Cashier A');
    await screen.findByRole('tab', { name: TABS.ar.wallet });
    await act(async () => {});
    expect(reported).toHaveLength(1);
    expect(reported[0]).not.toHaveProperty('language');
    // Closed before the phone kept it: the earlier choice is back, and is what the server is told.
    storage.failures.keepLanguage = 0;
    await restart();
    await screen.findByRole('tab', { name: TABS.en.wallet });
    await act(async () => {});
    expect(reported.at(-1)).toMatchObject({ language: 'en' });
  });
});

describe('the language belongs to the phone', () => {
  const signIn = async (l: Locale) => {
    await press(t(l, 'signIn.continue.google'));
    await press('Synthetic Cashier A');
    await screen.findByRole('tab', { name: TABS[l].wallet });
  };

  it('stays through sign-out, the next customer and a restart, and each registration names it', async () => {
    storage = mockDevice.storage = usedPhone('ar');
    storageWithInstallation();
    await start();
    await signIn('ar');
    await signOut('ar');
    await signIn('ar');
    await restart();
    await screen.findByRole('tab', { name: TABS.ar.wallet });
    expect(reported.length).toBeGreaterThanOrEqual(3);
    expect(new Set(reported.map(({ language }) => language))).toEqual(new Set(['ar']));
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('ar');
  });

  it('is the phone’s for staff as well, who report none', async () => {
    storage = mockDevice.storage = usedPhone('ar');
    storageWithInstallation();
    signedInAs();
    api.answer('GET /v1/me/assignments', 200, STAFF);
    api.answer('GET /v1/me/assignments', 200, STAFF);
    await start();
    expect(await screen.findByText(/Synthetic Customer 1/)).toBeTruthy();
    expect(direction()).toBe('rtl');
    await act(async () => {});
    expect(reported).toEqual([]);
  });

  it('is not reported while it is a guess, and is once somebody chooses', async () => {
    storage = mockDevice.storage = usedPhone('ar');
    storageWithInstallation();
    signedInAs();
    storage.failures.readLanguage = 1;
    await start();
    await screen.findByRole('tab', { name: 'Wallet' }); // the phone's own language, as a guess
    await act(async () => {});
    expect(reported).toHaveLength(1);
    expect(reported[0]).not.toHaveProperty('language');
    await signOut('en');
    await press('العربية');
    await press('حفظ');
    await signIn('ar');
    await act(async () => {});
    expect(reported.at(-1)).toMatchObject({ language: 'ar' });
  });
});

describe.each(LOCALES)('the country of a number (%s)', (l) => {
  const say = (key: MessageKey, params?: Record<string, string>) => t(l, key, params);
  const name = (country: PhoneCountry) => countryName(l, country);
  /** The control in the number field, as a screen reader names it. */
  const control = (what: string) =>
    screen.findByRole('button', { name: `${say('signIn.country.field')} · ${what}` });
  const atNumber = async () => {
    storage = mockDevice.storage = usedPhone(l);
    await start();
    await control(`${name('LB')}, +961`);
  };
  const number = () => screen.getByLabelText(say('signIn.phone.label'));
  const typeNumber = async (value: string) =>
    fireEvent.changeText(await screen.findByLabelText(say('signIn.phone.label')), value);
  const openCountries = async () => {
    await fireEvent.press(
      await screen.findByRole('button', { name: new RegExp(`^${say('signIn.country.field')} · `) }),
    );
    await title(say('signIn.country.title'));
  };
  const search = async (value: string) =>
    fireEvent.changeText(screen.getByLabelText(say('signIn.country.search')), value);
  const row = (country: PhoneCountry) =>
    screen.getByRole('button', { name: new RegExp(`^${name(country)}, .*\\${callingCode(country)}\\D*$`) });
  const rows = () =>
    screen
      .queryAllByTestId(/^flag-/, { includeHiddenElements: true })
      .map((flag) => String(flag.props.testID).slice(5));

  it('is Lebanon first; the page says who gets the code', async () => {
    await atNumber();
    await typeNumber('71 123 401');
    expect(screen.getByText(/\+96171123401/)).toBeTruthy();
    await press(say('entry.continue'));
    await title(say('verify.title'));
    expect(api.challenges).toEqual([{ phone: '71 123 401', country: 'LB', locale: l }]);
  });

  it('changes with one tap, sends nothing, and the number typed stays', async () => {
    await atNumber();
    await typeNumber('050 123 4567');
    await openCountries();
    // The list draws only what is in sight, so the page also names the chosen one above it.
    expect(screen.getByText(new RegExp(`${name('LB')} \\(\\u2066?\\+961`))).toBeTruthy();
    await search('961');
    expect(row('LB').props.accessibilityState).toMatchObject({ selected: true });
    await search('971');
    await fireEvent.press(row('AE'));
    await control(`${name('AE')}, +971`);
    expect(number().props).toMatchObject({ value: '050 123 4567', placeholder: '50 123 4567' });
    expect(screen.getByText(/\+971501234567/)).toBeTruthy();
    expect(api.challenges).toEqual([]);
    await press(say('entry.continue'));
    await title(say('verify.title'));
    expect(api.challenges).toEqual([{ phone: '050 123 4567', country: 'AE', locale: l }]);
  });

  it('stays with Back after a search, and keeps the number', async () => {
    await atNumber();
    await typeNumber('71 123 401');
    await openCountries();
    await search('965');
    await press(say('signIn.cancel'));
    await control(`${name('LB')}, +961`);
    expect(number().props.value).toBe('71 123 401');
  });

  it.each(['kuwait', 'الكويت', 'كويت', '965', '+965', '00965', '٩٦٥', 'KW'])(
    'is found by %s in either language of the app',
    async (typed) => {
      await atNumber();
      await openCountries();
      await search(typed);
      expect(rows()).toEqual(['KW']);
      await fireEvent.press(row('KW'));
      await control(`${name('KW')}, +965`);
    },
  );

  it('lets countries with one code be chosen apart', async () => {
    await atNumber();
    await typeNumber('416 555 0123');
    await openCountries();
    await search('canada');
    await fireEvent.press(row('CA'));
    await control(`${name('CA')}, +1`);
    expect(screen.getByText(/\+14165550123/)).toBeTruthy();
    await openCountries();
    await search('us');
    await fireEvent.press(row('US'));
    await control(`${name('US')}, +1`);
    expect(screen.getByText(/\+14165550123/)).toBeTruthy();
  });

  it('that is not found is said, and an empty search brings all back', async () => {
    await atNumber();
    await openCountries();
    await search('zzzz');
    expect(rows()).toEqual([]);
    expect(screen.getByText(say('signIn.country.none.title'))).toBeTruthy();
    await search('');
    await title(say('signIn.country.title'));
    expect(rows().length).toBeGreaterThan(9);
  });

  it('follows a number pasted with its own code, which is shown once', async () => {
    await atNumber();
    await typeNumber('+965 500 12345');
    await control(name('KW'));
    expect(screen.queryByText('+965')).toBeNull();
    expect(screen.queryByText('+961')).toBeNull();
    expect(screen.getByText(/\+96550012345/)).toBeTruthy();
    await press(say('entry.continue'));
    await title(say('verify.title'));
    expect(api.challenges).toEqual([{ phone: '+965 500 12345', country: 'KW', locale: l }]);
  });

  it('is left open where the number does not settle it', async () => {
    await atNumber();
    await typeNumber('+61 412 345 678');
    await control(say('signIn.country.fromNumber'));
    expect(rows()).toEqual([]);
    expect(screen.getByText(/\+61412345678/)).toBeTruthy();
  });

  /** Owner decision 71C, C3-05. */
  it('taken from a number is gone beside an ambiguous one, whatever the language and the list opened', async () => {
    await atNumber();
    await typeNumber('+1 416 555 0123');
    await control(name('CA'));
    expect(rows()).toEqual(['CA']);
    // Looked at the list and left it: no choice.
    await openCountries();
    await press(say('signIn.cancel'));
    await typeNumber('+1 800 555 1212');
    await control(say('signIn.country.fromNumber'));
    expect(rows()).toEqual([]);
    expect(screen.queryByText('+1')).toBeNull();
    expect(number().props.value).toBe('+1 800 555 1212');
    expect(screen.getByText(/\+18005551212/)).toBeTruthy();
    const other = l === 'en' ? 'ar' : 'en';
    await press(say('signIn.language'));
    await screen.findByRole('button', {
      name: `${t(other, 'signIn.country.field')} · ${t(other, 'signIn.country.fromNumber')}`,
    });
    expect(rows()).toEqual([]);
    expect(api.challenges).toEqual([]);
    await press(t(other, 'entry.continue'));
    await title(t(other, 'verify.title'));
    expect(api.challenges).toEqual([{ phone: '+1 800 555 1212', country: 'CA', locale: other }]);
  });

  it('already shown and then chosen is a choice, and stays beside an ambiguous number', async () => {
    await atNumber();
    await typeNumber('+1 416 555 0123');
    await openCountries();
    await search('canada');
    expect(row('CA').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(row('CA'));
    await control(`${name('CA')}, +1`);
    await typeNumber('+1 800 555 1212');
    await control(name('CA'));
    expect(rows()).toEqual(['CA']);
    expect(screen.getByText(/\+18005551212/)).toBeTruthy();
    // The list marks it, and another country of the code can be chosen: the number stays the same.
    await openCountries();
    await search('us');
    await fireEvent.press(row('US'));
    await control(`${name('US')}, +1`);
    expect(number().props.value).toBe('800 555 1212');
    expect(screen.getByText(/\+18005551212/)).toBeTruthy();
    expect(api.challenges).toEqual([]);
    await press(say('entry.continue'));
    await title(say('verify.title'));
    expect(api.challenges).toEqual([{ phone: '800 555 1212', country: 'US', locale: l }]);
  });

  it('chosen by hand replaces the code of a pasted number, in sight', async () => {
    await atNumber();
    await typeNumber('00965 500 12345');
    await openCountries();
    await search('966');
    await fireEvent.press(row('SA'));
    await control(`${name('SA')}, +966`);
    expect(number().props.value).toBe('500 12345');
    expect(screen.queryByText(/\+96550012345/)).toBeNull();
  });

  it('is named when the number is refused, but not beside a number with its own code', async () => {
    await atNumber();
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await typeNumber('12');
    await press(say('entry.continue'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      say('signIn.phone.invalid.country', { country: name('LB') }),
    );
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await typeNumber('+965 12');
    await press(say('entry.continue'));
    expect(await screen.findByRole('alert')).toHaveTextContent(say('error.invalid_phone'));
  });
});

describe.each(LOCALES)('the page of revision 02 (%s)', (l) => {
  const say = (key: MessageKey) => t(l, key);
  const atEntry = async () => {
    storage = mockDevice.storage = usedPhone(l);
    await start();
    await title(say('entry.title'));
  };

  it('has a thin outline that grows inward when the field is used or refused', async () => {
    await atEntry();
    expect(screen.getByTestId('flag-LB', { includeHiddenElements: true })).toBeTruthy();
    const number = screen.getByLabelText(say('signIn.phone.label'));
    expect(number.props.placeholder).toBe('03 123 456');
    const outline = () => {
      const { borderWidth, padding, borderColor } = StyleSheet.flatten(
        screen.getByTestId('phone-field').props.style as object,
      ) as { borderWidth: number; padding: number; borderColor: string };
      return { room: borderWidth + padding, borderWidth, borderColor };
    };
    const still = outline();
    expect(still).toEqual({ room: 2, borderWidth: 1, borderColor: color['border.control'] });
    await fireEvent(number, 'focus');
    expect(outline()).toEqual({ room: 2, borderWidth: 2, borderColor: color['focus.outer'] });
    await fireEvent(number, 'blur');
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await fireEvent.changeText(number, '12');
    await press(say('entry.continue'));
    await screen.findByRole('alert');
    expect(outline()).toEqual({ room: 2, borderWidth: 2, borderColor: color['status.error.text'] });
  });

  it('keeps the number and the six boxes left to right, one digit in each', async () => {
    await atEntry();
    const number = screen.getByLabelText(say('signIn.phone.label'));
    expect(StyleSheet.flatten(number.props.style as object)).toMatchObject({ direction: 'ltr' });
    await fireEvent.changeText(number, '71 123 401');
    await press(say('entry.continue'));
    await title(say('verify.title'));
    const code = screen.getByLabelText(say('signIn.code.field'));
    // The system can fill it in. That the keyboard comes with the page is observed on the emulator.
    expect(code.props).toMatchObject({ autoComplete: 'sms-otp', maxLength: 6 });
    await fireEvent.changeText(code, l === 'ar' ? '١٢٣' : '123');
    const boxes = screen.getAllByTestId(/^code-box-/, { includeHiddenElements: true });
    expect(boxes).toHaveLength(6);
    ['1', '2', '3', '', '', ''].forEach((digit, place) =>
      expect(boxes[place]).toHaveTextContent(digit, { exact: true }),
    );
  });

  it('shows which action is running, and lets no other begin', async () => {
    await atEntry();
    const held = api.hold('GET /v1/auth/fake/personas');
    await press(say('signIn.continue.google'));
    const state = async (name: MessageKey) => (await button(say(name))).props.accessibilityState;
    expect(await state('signIn.continue.google')).toEqual({ disabled: true, busy: true });
    expect(await state('signIn.continue.apple')).toEqual({ disabled: true, busy: false });
    expect(await state('entry.continue')).toEqual({ disabled: true, busy: false });
    await act(async () => held.release());
    await title(say('signIn.local.title'));
  });
});

describe.each(LOCALES)('the code page (%s)', (l) => {
  const say = (key: MessageKey) => t(l, key);
  const field = () => screen.queryByLabelText(say('signIn.code.field'));
  const resend = () => button(say('signIn.code.resend'));
  const waits = (seconds: number) =>
    l === 'en'
      ? `Resend in ${seconds}s`
      : `إعادة الإرسال بعد ${seconds} ${seconds >= 3 && seconds <= 10 ? 'ثوانٍ' : 'ثانية'}`;
  const atCode = async () => {
    storage = mockDevice.storage = usedPhone(l);
    await start();
    await fireEvent.changeText(await screen.findByLabelText(say('signIn.phone.label')), '71 123 401');
    await press(say('entry.continue'));
    await title(say('verify.title'));
  };
  /** Time passes for the phone's clocks; the page follows at its next second. */
  const passes = async (ms: number) => {
    clock += ms;
    api.challenge.resendAvailableAt = new Date(clock + 60_000).toISOString();
    await act(async () => [...everySecond.values()].forEach((work) => work()));
  };
  const enter = async (code: string) => {
    await fireEvent.changeText(screen.getByLabelText(say('signIn.code.field')), code);
    await press(say('verify.submit'));
  };

  it('counts down where Resend will be, then offers it, and names the new code', async () => {
    focus.mockClear();
    await atCode();
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
    expect(screen.getByText(waits(60))).toBeTruthy();
    expect(screen.queryByRole('button', { name: say('signIn.code.resend') })).toBeNull();
    await passes(15_000);
    expect(screen.getByText(waits(45))).toBeTruthy();
    // Arabic names three to ten in their own form.
    await passes(42_000);
    expect(screen.getByText(waits(3))).toBeTruthy();
    await passes(3_000);
    expect(everySecond.size).toBe(0); // nothing goes on ticking once the wait is over
    await fireEvent.press(await resend());
    expect(await screen.findByText(waits(60))).toBeTruthy();
    expect(api.count(SEND)).toBe(2);
    // The new code is entered without touching the field first.
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
    await enter('123456');
    await screen.findByRole('tab', { name: TABS[l].wallet });
    expect(api.requests).toContain(verify(2));
  });

  it.each([
    ['challenge_expired', 'signIn.code.expired.title'],
    ['challenge_locked', 'signIn.code.locked.title'],
  ] as const)('after %s asks for no code and makes Resend the way on', async (code, heading) => {
    await atCode();
    api.answer(verify(1), 410, { code });
    await enter('123456');
    await title(say(heading));
    expect(field()).toBeNull();
    expect(screen.queryByRole('button', { name: say('verify.submit') })).toBeNull();
    expect((await resend()).props.accessibilityState).toMatchObject({ disabled: true });
    await passes(60_000);
    await fireEvent.press(await resend());
    await title(say('verify.title'));
    expect(field()?.props.value).toBe('');
  });

  it('says honestly that a replacement is not confirmed, and recovers when asked again', async () => {
    await atCode();
    await passes(60_000);
    api.loseResponse(SEND);
    await fireEvent.press(await resend());
    await title(say('signIn.code.unconfirmed.title'));
    expect(field()).toBeNull();
    expect(api.count(SEND)).toBe(2);
    await passes(60_000);
    expect(api.count(SEND)).toBe(2);
    await fireEvent.press(await resend());
    await title(say('verify.title'));
    expect(api.count(SEND)).toBe(3);
  });

  it('shows the wait of the server’s limits and keeps the code in use', async () => {
    await atCode();
    await passes(60_000);
    api.answer(SEND, 429, { code: 'rate_limited', retryAfterSeconds: 1800 });
    await fireEvent.press(await resend());
    expect(await screen.findByRole('alert')).toHaveTextContent(say('error.resend_limited'));
    expect(screen.getByText(/30:00/)).toBeTruthy();
    expect(field()).toBeTruthy();
  });
});
