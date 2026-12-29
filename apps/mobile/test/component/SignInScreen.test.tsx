import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { SignInScreen } from '../../src/SignInScreen';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';

/**
 * Sign-in as rendered (owner decision 64): the redesign keeps every sign-in method, message,
 * recovery path and protection. The session rules themselves are tested in sign-in-flow.test.ts and
 * credential-lifecycle.test.ts; here the screen is checked to reach them. Synthetic identities only.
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

// The first render loads every screen of the app, which took over 5 seconds on a busy machine.
jest.setTimeout(20_000);

const CONFIG = 'GET /v1/auth/config';
const SEND = 'POST /v1/auth/phone/challenges';
const VERIFY = 'POST /v1/auth/phone/challenges/ch-1/verify';
const REVOKE = 'DELETE /v1/session';
const ASSIGNMENTS = 'GET /v1/me/assignments';
const PHONE = '+961 71 123 401';

/** Android's own Back, as the app's one listener gets it. */
const phoneBack: { current: (() => boolean | null | undefined) | null } = { current: null };
jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
  phoneBack.current = listener as () => boolean;
  return { remove: () => void (phoneBack.current = null) };
});

let api: FakeApi;
let storage: ReturnType<typeof usedPhone>;
let clock = 0;
beforeEach(() => {
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  api = mockDevice.api = new FakeApi();
  storage = mockDevice.storage = usedPhone();
});

const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => fireEvent.press(await button(name));
const type = async (label: string, value: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), value);
const title = (name: string) => screen.findByRole('header', { name });
const isDisabled = async (name: string) =>
  ((await button(name)).props.accessibilityState as { disabled: boolean }).disabled;

const openedCustomerArea = () => screen.findByRole('tab', { name: 'Wallet' });
/** Signing out is on the customer's Profile, and is asked about (decision 73). */
const signOut = async () => {
  await fireEvent.press(await screen.findByRole('tab', { name: 'Profile' }));
  await press('Sign out');
  await title('Sign out?');
  clock += BACK_REPEAT_MS;
  await press('Sign out');
};

const openCodeStep = async () => {
  await render(<SignInScreen />);
  await type('Mobile number', PHONE);
  await press('Continue');
  await title('Verify your number');
};

describe('the first screen', () => {
  it('offers the mobile number, Google, Apple and Facebook, and nothing that does not work', async () => {
    await render(<SignInScreen />);
    await title('Sign in');
    const names = screen.getAllByRole('button').map((control) => control.props.accessibilityLabel);
    expect(names).toEqual([
      'العربية',
      'Country · Lebanon, +961',
      'Continue',
      'Continue with Google',
      'Continue with Apple',
      'Continue with Facebook',
    ]);
    expect(screen.getByLabelText('Mobile number')).toBeTruthy();
    // The legal documents do not exist yet, so nothing claims an agreement to them (owner decision 71).
    expect(screen.queryByText(/Terms|Privacy/)).toBeNull();
    expect(screen.getByRole('image', { name: 'Tornaki' })).toBeTruthy();
  });

  it('shows providers that are not connected as unavailable, with the reason', async () => {
    api.answer(CONFIG, 200, { authMode: 'provider', apiPhoneSignIn: true });
    await render(<SignInScreen />);
    expect(await isDisabled('Continue with Google')).toBe(true);
    await press('Continue with Google');
    expect(api.requests).toEqual([CONFIG]);
    expect(screen.getByText('This sign-in method is not configured in this environment yet.')).toBeTruthy();
    // The mobile number does not depend on them.
    await type('Mobile number', PHONE);
    expect(await isDisabled('Continue')).toBe(false);
  });

  it('offers no mobile number where the API has none', async () => {
    api.answer(CONFIG, 200, { authMode: 'fake', apiPhoneSignIn: false });
    await render(<SignInScreen />);
    await button('Continue with Google');
    expect(screen.queryByLabelText('Mobile number')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('offers nothing where sign-in is switched off', async () => {
    api.answer(CONFIG, 200, { authMode: 'disabled', apiPhoneSignIn: false });
    await render(<SignInScreen />);
    expect(await screen.findByText('Sign-in is not available in this environment.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
  });

  it('explains an unreachable API and tries again', async () => {
    api.online = false;
    await render(<SignInScreen />);
    await button('Try again');
    expect(screen.getByRole('alert')).toBeTruthy();
    api.online = true;
    await press('Try again');
    expect(await button('Continue with Google')).toBeTruthy();
  });
});

describe('the mobile number and code', () => {
  it('signs in with the code and stores the session in secure storage', async () => {
    await openCodeStep();
    expect(await isDisabled('Verify')).toBe(true);
    await type('WhatsApp code', '123456');
    await press('Verify');
    await fireEvent.press(await screen.findByRole('tab', { name: 'Profile' }));
    expect(await screen.findByText('Synthetic Cashier A · Personal account')).toBeTruthy();
    expect(storage.value).toMatchObject({ sessionId: 's-1' });
    expect(api.count(SEND)).toBe(1);
    expect(api.count(VERIFY)).toBe(1);
  });

  it('names the field and the button apart, and sends only when there is a number', async () => {
    await render(<SignInScreen />);
    expect(await isDisabled('Continue')).toBe(true);
    await press('Continue');
    expect(api.count(SEND)).toBe(0);
    // One control answers to the name: the field.
    expect(screen.getAllByLabelText('Mobile number')).toHaveLength(1);
  });

  it('sends one request however often the button is pressed, and holds the page meanwhile', async () => {
    await render(<SignInScreen />);
    await type('Mobile number', PHONE);
    const held = api.hold(SEND);
    await press('Continue');
    const send = await button('Continue');
    expect(send.props.accessibilityState).toMatchObject({ busy: true });
    await fireEvent.press(send);
    await press('Continue with Google');
    // The number has its own code, so none stands beside the flag.
    await fireEvent.press(await screen.findByRole('button', { name: 'Country · Lebanon' }));
    expect(await screen.findByLabelText('Mobile number')).toBeTruthy();
    await act(async () => held.release());
    await title('Verify your number');
    expect(api.count(SEND)).toBe(1);
  });

  it.each([
    ['a refused number', 400, { code: 'invalid_phone' }],
    ['too many requests', 429, { code: 'rate_limited', retryAfterSeconds: 30 }],
  ])('keeps the number after %s and explains it', async (_, status, body) => {
    api.answer(SEND, status, body);
    await render(<SignInScreen />);
    await type('Mobile number', PHONE);
    await press('Continue');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Mobile number').props.value).toBe(PHONE);
    await press('Continue');
    await title('Verify your number');
  });

  it('leaves the message behind when a provider is chosen instead, and the number with the way back', async () => {
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await render(<SignInScreen />);
    await type('Mobile number', '12');
    await press('Continue');
    await screen.findByRole('alert');
    await press('Continue with Google');
    await title('Local synthetic sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Back');
    expect((await screen.findByLabelText('Mobile number')).props.value).toBe('');
  });

  it('says how many attempts are left after a wrong code, then accepts the right one', async () => {
    await openCodeStep();
    await type('WhatsApp code', '000000');
    await press('Verify');
    expect(await screen.findByRole('alert')).toHaveTextContent(/3/);
    await type('WhatsApp code', '123456');
    await press('Verify');
    await openedCustomerArea();
  });

  it('explains an expired code and offers another number', async () => {
    api.answer(VERIFY, 410, { code: 'challenge_expired' });
    await openCodeStep();
    await type('WhatsApp code', '123456');
    await press('Verify');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(storage.value).toBeNull();
    await press('Use a different number');
    expect((await screen.findByLabelText('Mobile number')).props.value).toBe(PHONE);
  });

  it('says when delivery of the code is uncertain', async () => {
    api.answer(SEND, 201, {
      challengeId: 'ch-1',
      maskedPhone: '+961•••••01',
      resendAvailableAt: '2026-12-15T10:01:00Z',
      delivery: 'uncertain',
    });
    await openCodeStep();
    expect(screen.getByText(/has not confirmed delivery yet/)).toBeTruthy();
    // The described way on exists since owner decision 70: a wait, then a request the customer makes.
    expect(screen.getByText(/^Resend in \d+s$/)).toBeTruthy();
    await press('العربية');
    expect(screen.getByText(/لم يؤكّد واتساب وصول الرمز بعد/)).toBeTruthy();
    expect(screen.getByText(/^إعادة الإرسال بعد /)).toBeTruthy();
    await type('رمز واتساب', '123');
    await press('رجوع');
    await press('متابعة');
    await title('تحقّق من رقمك');
    expect(api.count(SEND)).toBe(2);
  });

  it('warns against sharing the code, in both languages, beside the masked number', async () => {
    await openCodeStep();
    expect(screen.getByText(/^We sent a 6-digit code on WhatsApp to .*\.$/)).toBeTruthy();
    expect(screen.getByText('Never share your verification code with anyone.')).toBeTruthy();
    await press('العربية');
    expect(screen.getByText(/لا تشارك رمز التحقق مع أي شخص\.$/)).toBeTruthy();
    // The masked number keeps its order inside the Arabic sentence.
    expect(screen.getByText(/^\u2066\+961•••••01\u2069$/).props.style).toMatchObject({
      writingDirection: 'ltr',
    });
  });
});

describe('a code belongs to its challenge, and what was entered to its customer (decision 64A)', () => {
  const OTHER = '+961 71 123 402';
  const valueOf = async (label: string) => (await screen.findByLabelText(label)).props.value;
  const editable = async (label: string) => (await screen.findByLabelText(label)).props.editable;

  it('asks for the code of a new challenge from the start', async () => {
    await openCodeStep();
    await type('WhatsApp code', '123456');
    await press('Back');
    await type('Mobile number', OTHER);
    await press('Continue');
    await title('Verify your number');
    expect(await valueOf('WhatsApp code')).toBe('');
    expect(await isDisabled('Verify')).toBe(true);
    await press('Verify');
    expect(api.count(VERIFY)).toBe(0);
  });

  it('shows the next customer an empty number after sign-out', async () => {
    await openCodeStep();
    await type('WhatsApp code', '123456');
    await press('Verify');
    await signOut();
    expect(await valueOf('Mobile number')).toBe('');
  });

  it('holds the number while it is being sent, and returns it for correction after a refusal', async () => {
    await render(<SignInScreen />);
    await type('Mobile number', PHONE);
    const held = api.hold(SEND);
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await press('Continue');
    expect(await editable('Mobile number')).toBe(false);
    // Switching language neither restarts the request nor opens the field.
    await press('العربية');
    expect(await editable('رقم الهاتف المحمول')).toBe(false);
    await press('English');
    await act(async () => held.release());
    await screen.findByRole('alert');
    expect(api.count(SEND)).toBe(1);
    expect(await editable('Mobile number')).toBe(true);
    await type('Mobile number', OTHER);
    expect(await valueOf('Mobile number')).toBe(OTHER);
  });

  it('holds the code while it is checked, and returns it for correction after a wrong one', async () => {
    await openCodeStep();
    await type('WhatsApp code', '000000');
    const held = api.hold(VERIFY);
    await press('Verify');
    expect(await editable('WhatsApp code')).toBe(false);
    await press('Back');
    await title('Verify your number');
    await act(async () => held.release());
    await screen.findByRole('alert');
    expect(await editable('WhatsApp code')).toBe(true);
    expect(await valueOf('WhatsApp code')).toBe('000000');
  });
});

describe('an abandoned number (decision 64B)', () => {
  const numberShown = async (label = 'Mobile number') => (await screen.findByLabelText(label)).props.value;

  it('is gone with the phone’s Back, and so is its refusal', async () => {
    api.answer(SEND, 400, { code: 'invalid_phone' });
    await render(
      <BackProvider>
        <SignInScreen />
      </BackProvider>,
    );
    await type('Mobile number', '12');
    await press('Continue');
    await screen.findByRole('alert');
    await act(async () => void phoneBack.current?.());
    expect(await numberShown()).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await isDisabled('Continue')).toBe(true);
  });

  it('stays while it is corrected from the code, whatever the language', async () => {
    await openCodeStep();
    await type('WhatsApp code', '123');
    await press('Back');
    expect(await numberShown()).toBe(PHONE);
    // Something is entered: the language changes at once, and the number stays.
    await press('العربية');
    await title('تسجيل الدخول');
    expect(await numberShown('رقم الهاتف المحمول')).toBe(PHONE);
    expect(api.count(SEND)).toBe(1);
  });
});

describe('the language', () => {
  it('is chosen on its page at first, switches at once later, asks for the code in it and keeps what was entered', async () => {
    await render(<SignInScreen />);
    await press('العربية');
    await title('اللغة');
    await press('حفظ');
    await title('تسجيل الدخول');
    await type('رقم الهاتف المحمول', PHONE);
    await press('متابعة');
    await title('تحقّق من رقمك');
    expect(api.challengeLocales).toEqual(['ar']);
    await type('رمز واتساب', '123');
    const sent = api.requests.length;
    await press('English');
    expect((await screen.findByLabelText('WhatsApp code')).props.value).toBe('123');
    expect(api.requests).toHaveLength(sent);
  });
});

describe('the session', () => {
  const restore = () => {
    const session = api.issue();
    storage.entries.set(SESSION_KEY, encodeSession(FakeApi.stored(session)));
    return session;
  };

  it('signs in with a synthetic identity and opens the customer area', async () => {
    await render(<SignInScreen />);
    await press('Continue with Google');
    await press('Synthetic Cashier A');
    await openedCustomerArea();
    // No staff assignment: the customer area reads the wallet, and no cashier route is asked.
    expect(api.requests.some((request) => request.startsWith('GET /v1/me/wallet'))).toBe(true);
    expect(api.requests.some((request) => request.includes('/shift'))).toBe(false);
  });

  it('opens the cashier area for staff', async () => {
    restore();
    api.answer(ASSIGNMENTS, 200, STAFF);
    api.answer(ASSIGNMENTS, 200, STAFF);
    await render(<SignInScreen />);
    expect(await screen.findByText(/Signed in as Synthetic Cashier A/)).toBeTruthy();
    await act(async () => {});
    expect(api.requests.some((request) => request.startsWith('GET /v1/me/wallet'))).toBe(false);
    expect(api.requests).toContain('POST /v1/shops/s1/shift');
  });

  it('is restored without asking to sign in again', async () => {
    restore();
    await render(<SignInScreen />);
    await openedCustomerArea();
    expect(api.count('POST /v1/auth/sessions')).toBe(0);
  });

  it('ends on the server and on the device at sign-out, back at the first screen', async () => {
    await openCodeStep();
    await type('WhatsApp code', '123456');
    await press('Verify');
    await signOut();
    // The first screen, not the number entry the session began from.
    expect(await button('Continue with Google')).toBeTruthy();
    expect(api.latest.revoked).toBe('sign_out');
    expect(storage.value).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('says when the server could not confirm the sign-out', async () => {
    restore();
    await render(<SignInScreen />);
    await openedCustomerArea();
    api.dropRequest(REVOKE);
    await signOut();
    await button('Continue with Google');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(storage.value).toBeNull();
  });

  it('offers only Try again while the device keeps the tokens after sign-out', async () => {
    restore();
    await render(<SignInScreen />);
    await openedCustomerArea();
    storage.failClears = 5;
    await signOut();
    await button('Try again');
    await title('Sign-out is not complete');
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    storage.failClears = 0;
    await press('Try again');
    expect(await button('Continue with Google')).toBeTruthy();
    expect(storage.value).toBeNull();
  });

  it('names a sign-in the device could not save, and its button only cleans up (decision 71B)', async () => {
    await openCodeStep();
    await type('WhatsApp code', '123456');
    storage.failures.save = 1;
    storage.failClears = 2;
    await press('Verify');
    await title('Couldn’t save your sign-in');
    expect(screen.queryByText(/Sign-out|Sign out/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    const sent = api.requests.length;
    await press('Finish cleanup');
    await title('Couldn’t save your sign-in');
    await press('العربية');
    await title('تعذّر حفظ تسجيل دخولك');
    await press('إكمال الإزالة');
    await title('تسجيل الدخول');
    expect(api.requests.slice(sent)).toEqual([]);
    expect(storage.value).toBeNull();
  });

  it('names a renewed session the device could not save, then asks to sign in again (decision 71B)', async () => {
    restore().accessExpired = true;
    storage.failures.save = 1;
    storage.failClears = 1;
    await render(<SignInScreen />);
    await title('Your session couldn’t be saved');
    expect(screen.queryByText(/Sign-out|Sign out/)).toBeNull();
    const sent = api.requests.length;
    await press('Finish cleanup');
    await title('Sign in');
    expect(screen.getByText(/^Your session couldn’t be saved on this device/)).toBeTruthy();
    expect(api.requests.slice(sent)).toEqual([]);
  });

  it('offers only Try again while secure storage cannot be read, then restores the session', async () => {
    restore();
    storage.failures.readMark = 1;
    await render(<SignInScreen />);
    await button('Try again');
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    await press('Try again');
    await openedCustomerArea();
  });
});

const STAFF = {
  assignments: [
    { role: 'cashier', retailer: { id: 'r1', name: 'Retailer B' }, shop: { id: 's1', name: 'Shop 1' } },
  ],
};
