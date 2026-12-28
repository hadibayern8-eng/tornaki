import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { CATALOGS, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY, WELCOME_KEY } from '../../src/device-settings';
import { INSTALLATION_KEY } from '../../src/installation';
import { SignInScreen } from '../../src/SignInScreen';
import { ControlledStorage, usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';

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
  secureStorage: {
    get: (key: string) => mockDevice.storage.get(key),
    set: (key: string, value: string) => mockDevice.storage.set(key, value),
    delete: (key: string) => mockDevice.storage.delete(key),
  },
}));
jest.setTimeout(20_000);

const CONFIG = 'GET /v1/auth/config';
const SEND = 'POST /v1/auth/phone/challenges';
const DEVICES = 'POST /v1/me/devices';
const verify = (n: number) => `${SEND}/ch-${n}/verify`;
const LOCALES: Locale[] = ['en', 'ar'];
const TABS = {
  en: { wallet: 'Wallet', account: 'Account' },
  ar: { wallet: 'المحفظة', account: 'الحساب' },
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
    expect(screen.queryByText(t('ar', 'signIn.title'))).toBeNull();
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
    await title('Sign in to Tornaki');
    await restart();
    await title('Sign in to Tornaki');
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
    await fireEvent.press(await screen.findByRole('tab', { name: 'Account' }));
    expect(screen.queryByText(t('en', 'welcome.title'))).toBeNull();
    await press('Sign out');
    await title('Sign in to Tornaki');
    expect(storage.entries.get(WELCOME_KEY)).toBe('passed');
  });

  it('does not hide why a session ended', async () => {
    storageWithInstallation();
    signedInAs();
    api.latest.revoked = 'sign_out';
    await start();
    await title('Sign in to Tornaki');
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
    await title(t(to, 'signIn.title'));
    expect(storage.entries.get(LANGUAGE_KEY)).toBe(to);
    await restart();
    await title(t(to, 'signIn.title'));
  });

  it('changes nothing with Back, whatever was marked', async () => {
    storage = mockDevice.storage = usedPhone('en');
    await start();
    await press('العربية');
    await press('English');
    await title('Language');
    await press('العربية');
    await press('رجوع');
    await title('Sign in to Tornaki');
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

describe('the language belongs to the phone', () => {
  const signIn = async (l: Locale) => {
    await press(t(l, 'signIn.continue.google'));
    await press('Synthetic Cashier A');
    await screen.findByRole('tab', { name: TABS[l].wallet });
  };
  const signOut = async (l: Locale) => {
    await fireEvent.press(await screen.findByRole('tab', { name: TABS[l].account }));
    await press(t(l, 'signIn.signOut'));
    await title(t(l, 'signIn.title'));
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
  const lebanon = () =>
    screen.findByRole('button', { name: new RegExp(`${say('signIn.country.LB')}, \\+961$`) });
  const atNumber = async () => {
    storage = mockDevice.storage = usedPhone(l);
    await start();
    await press(say('signIn.phone.label'));
    await lebanon();
  };
  const typeNumber = async (value: string) =>
    fireEvent.changeText(await screen.findByLabelText(say('signIn.phone.label')), value);

  it('is Lebanon first; the page says who gets the code', async () => {
    await atNumber();
    await typeNumber('71 123 401');
    expect(screen.getByText(/\+96171123401/)).toBeTruthy();
    await press(say('signIn.phone.submit'));
    await title(say('signIn.code.title'));
    expect(api.challenges).toEqual([{ phone: '71 123 401', country: 'LB', locale: l }]);
  });

  it('changes to the Emirates with the button, and the number typed stays', async () => {
    await atNumber();
    await typeNumber('050 123 4567');
    await press(say('signIn.country.change'));
    await title(say('signIn.country.title'));
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${say('signIn.country.AE')}, `) }));
    await fireEvent.press(
      screen.getByRole('button', { name: new RegExp(`${say('signIn.country.AE')} \\(\\u2066?\\+971`) }),
    );
    expect(await screen.findByText(/\+971501234567/)).toBeTruthy();
    await press(say('signIn.phone.submit'));
    await title(say('signIn.code.title'));
    expect(api.challenges[0]).toMatchObject({ phone: '050 123 4567', country: 'AE' });
  });

  it('stays with Back, and keeps the number', async () => {
    await atNumber();
    await typeNumber('71 123 401');
    await press(say('signIn.country.change'));
    await fireEvent.press(
      screen.getByRole('button', { name: new RegExp(`^${say('signIn.country.other')}, `) }),
    );
    await press(say('signIn.cancel'));
    await lebanon();
    expect(screen.getByLabelText(say('signIn.phone.label')).props.value).toBe('71 123 401');
  });

  it('is not sent for another country, whose number is typed in full', async () => {
    await atNumber();
    await press(say('signIn.country.change'));
    await fireEvent.press(
      screen.getByRole('button', { name: new RegExp(`^${say('signIn.country.other')}, `) }),
    );
    await press(say('signIn.country.use', { country: say('signIn.country.other') }));
    await typeNumber('+33 6 39 98 12 34');
    await press(say('signIn.phone.submit'));
    await title(say('signIn.code.title'));
    expect(api.challenges[0]?.country).toBeUndefined();
  });

  it('is named when the number is refused', async () => {
    await atNumber();
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await typeNumber('12');
    await press(say('signIn.phone.submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      say('signIn.phone.invalid.country', { country: say('signIn.country.LB') }),
    );
  });
});

describe.each(LOCALES)('the code page (%s)', (l) => {
  const say = (key: MessageKey) => t(l, key);
  const field = () => screen.queryByLabelText(say('signIn.code.field'));
  const resend = () => button(say('signIn.code.resend'));
  const atCode = async () => {
    storage = mockDevice.storage = usedPhone(l);
    await start();
    await press(say('signIn.phone.label'));
    await fireEvent.changeText(await screen.findByLabelText(say('signIn.phone.label')), '71 123 401');
    await press(say('signIn.phone.submit'));
    await title(say('signIn.code.title'));
  };
  /** Time passes for the phone's clocks; the page follows at its next second. */
  const passes = async (ms: number) => {
    clock += ms;
    api.challenge.resendAvailableAt = new Date(clock + 60_000).toISOString();
    await act(async () => [...everySecond.values()].forEach((work) => work()));
  };
  const enter = async (code: string) => {
    await fireEvent.changeText(screen.getByLabelText(say('signIn.code.field')), code);
    await press(say('signIn.code.submit'));
  };

  it('counts down where Resend will be, then offers it, and names the new code', async () => {
    await atCode();
    expect(screen.getByText(/01:00/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: say('signIn.code.resend') })).toBeNull();
    await passes(15_000);
    expect(screen.getByText(/00:45/)).toBeTruthy();
    await passes(45_000);
    expect(everySecond.size).toBe(0); // nothing goes on ticking once the wait is over
    await fireEvent.press(await resend());
    expect(await screen.findByText(/01:00/)).toBeTruthy();
    expect(api.count(SEND)).toBe(2);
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
    expect(screen.queryByRole('button', { name: say('signIn.code.submit') })).toBeNull();
    expect((await resend()).props.accessibilityState).toMatchObject({ disabled: true });
    await passes(60_000);
    await fireEvent.press(await resend());
    await title(say('signIn.code.title'));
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
    await title(say('signIn.code.title'));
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
