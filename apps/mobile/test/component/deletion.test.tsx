import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, BackHandler } from 'react-native';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY } from '../../src/device-settings';
import { SignInScreen } from '../../src/SignInScreen';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import {
  ASK_CODE,
  CHECK_CODE,
  DeletionServer,
  MASKED,
  PROVE,
  READ,
  REFERENCE,
  SUBMIT,
  UNUSABLE_ANSWERS,
} from '../support/deletion-server';
import { FakeApi } from '../support/fake-api';

/**
 * Owner decision 75, Stage C4.2, as rendered in the whole app: *Delete account*, *Verify it's you*, *Submit deletion
 * request?* and *Request received* (CUS-05-076 to 079). What every lost answer leads to is in deletion-request.test.ts,
 * every outcome of a proof in deletion-verification.test.ts, and the gestures in deliberate.test.tsx. Synthetic data only.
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

const LOCALES: Locale[] = ['en', 'ar'];
let api: FakeApi;
let server: DeletionServer;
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
  mockDevice.storage = usedPhone();
  server = new DeletionServer(api);
  server.resendAvailableAt = new Date(Date.now() + 60_000).toISOString();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const pass = (ms = BACK_REPEAT_MS) => act(async () => void jest.advanceTimersByTime(ms));
const title = (name: string) => screen.findByRole('header', { name });
const buttons = () => screen.queryAllByRole('button').map(({ props }) => props.accessibilityLabel as string);
/** A deliberate press: the page has been there for a moment. */
async function press(name: string) {
  await screen.findByRole('button', { name });
  await pass();
  await fireEvent.press(screen.getByRole('button', { name }));
}
const back = async () => {
  await pass();
  await act(async () => void phoneBack?.());
};
const leaveAndReturn = async () => {
  await act(async () => foreground.forEach((listener) => listener('background')));
  await act(async () => foreground.forEach((listener) => listener('active')));
};

async function openApp(l: Locale = 'en') {
  mockDevice.storage.entries.set(LANGUAGE_KEY, l);
  const session = FakeApi.stored(api.issue(), 'Synthetic Customer 1');
  mockDevice.storage.entries.set(SESSION_KEY, encodeSession(session));
  return render(
    <BackProvider>
      <SignInScreen />
    </BackProvider>,
  );
}
/** *Delete account*, opened by its own way. */
async function open(l: Locale = 'en') {
  const app = await openApp(l);
  await fireEvent.press(await screen.findByRole('tab', { name: t(l, 'customer.tab.profile') }));
  await press(t(l, 'profile.privacy'));
  await press(t(l, 'privacy.delete'));
  return app;
}
const typeCode = async (l: Locale = 'en', code = '123456') =>
  fireEvent.changeText(await screen.findByLabelText(t(l, 'signIn.code.field')), code);

describe.each(LOCALES)('the four pages (%s)', (l) => {
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(l, key, params);
  const SEND_CODE = text('deletion.verify.phone', { number: isolateLtr(MASKED) });

  it('explains, verifies, asks and shows the receipt; only the last press sends', async () => {
    await open(l);
    await title(text('privacy.delete'));
    expect(await screen.findByText(text('deletion.intro'))).toBeTruthy();
    expect(screen.getByText(text('deletion.keeps'))).toBeTruthy();
    const pending = {
      en: 'You still have 2 rewards to collect and 1 open report.',
      ar: 'لديك مكافأتان للاستلام وبلاغ واحد مفتوح.',
    };
    expect(screen.getByText(pending[l])).toBeTruthy();
    expect(buttons()).toEqual([
      text('signIn.cancel'),
      text('deletion.verifyIdentity'),
      text('common.cancel'),
    ]);

    await press(text('deletion.verifyIdentity'));
    await title(text('deletion.verify.title'));
    expect(screen.getByText(text('deletion.verify.lead'))).toBeTruthy();
    expect(buttons().slice(1, 3)).toEqual([expect.stringContaining('Google'), SEND_CODE]);
    await press(SEND_CODE);
    await typeCode(l);
    await press(text('deletion.verify.submit'));

    await title(text('deletion.submit.title'));
    expect(screen.getByText(text('deletion.submit.lead'))).toBeTruthy();
    expect(buttons().slice(1)).toEqual([text('deletion.submit.send'), text('common.cancel')]);
    expect(api.count(SUBMIT)).toBe(0);
    await press(text('deletion.submit.send'));

    await title(text('deletion.done.title'));
    expect(screen.getByText(text('deletion.done.lead'))).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`${REFERENCE}.*2026`))).toBeTruthy();
    expect(buttons()).toEqual([text('signIn.cancel'), text('deletion.done.back')]);
    expect(api.count(SUBMIT)).toBe(1);
    await press(text('deletion.done.back'));
    await title(text('profile.title'));
  });

  it('a lost answer: the page can only check, and then shows the receipt', async () => {
    server.recent = true;
    await open(l);
    await press(text('deletion.continue'));
    api.loseResponse(SUBMIT);
    server.refuse(READ, 503, 'service_unavailable');
    await press(text('deletion.submit.send'));
    expect(await screen.findByText(text('deletion.submit.uncertain'))).toBeTruthy();
    expect(buttons().slice(1)).toEqual([text('deletion.submit.check')]);
    expect(screen.queryByText(text('deletion.submit.lead'))).toBeNull();
    server.recent = false;
    await press(text('deletion.submit.check'));
    await title(text('deletion.done.title'));
    expect(screen.queryByText(text('deletion.submit.uncertain'))).toBeNull();
    expect(api.count(SUBMIT)).toBe(1);
  });
});

describe('Delete account', () => {
  it.each(UNUSABLE_ANSWERS)('%s does not stop the app, and trying again only reads', async (_, answer) => {
    server.answer(READ, answer);
    await open();
    expect(await screen.findByText(/cannot reach Tornaki|went wrong/)).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Try again']);
    await press('Try again');
    expect(await screen.findByText(t('en', 'deletion.intro'))).toBeTruthy();
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('nothing left is not mentioned', async () => {
    server.pending = { pendingRewards: 0, openComplaints: 0, pendingOutageClaims: 0 };
    await open();
    await screen.findByText(t('en', 'deletion.intro'));
    expect(screen.queryByText(/still have/)).toBeNull();
  });

  it('Cancel and Back return to Privacy and send nothing', async () => {
    await open();
    await press('Cancel');
    await title('Privacy & permissions');
    await press('Delete account');
    await screen.findByText(t('en', 'deletion.intro'));
    await back();
    await title('Privacy & permissions');
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('an API that knows no proof yet: a new sign-in is asked for, as before', async () => {
    const { verification: _, ...before } = server.status();
    api.data.set(READ, () => before);
    await open();
    expect(await screen.findByText(t('en', 'deletion.reauth'))).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Cancel']);
  });

  it('an account without a method that can confirm: the same', async () => {
    server.methods = [];
    await open();
    expect(await screen.findByText(t('en', 'deletion.reauth'))).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Cancel']);
  });

  it('a request that exists shows its receipt at once, without a proof', async () => {
    server.record('web');
    await open();
    await title('Request received');
    expect(screen.getByLabelText(new RegExp(REFERENCE))).toBeTruthy();
  });

  it('a receipt stays when it cannot be read again, and says that it may be out of date', async () => {
    server.record();
    await open();
    await title('Request received');
    api.data.set(READ, () => ({}));
    await act(async () => foreground.forEach((listener) => listener('background')));
    await act(async () => foreground.forEach((listener) => listener('active')));
    expect(await screen.findByText(/may be out of date/)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(REFERENCE))).toBeTruthy();
    expect(buttons()).not.toContain('Submit request');
  });
});

describe('Verify it’s you', () => {
  const toMethods = async () => {
    await open();
    await press('Verify identity');
    await title('Verify it’s you');
  };

  it('offers only what the server names', async () => {
    server.methods = [{ method: 'apple' }];
    await toMethods();
    expect(buttons()).toEqual(['Back', 'Confirm with Apple', 'Cancel']);
  });

  it('with a provider: turning back says that nothing was sent; confirming leads to the question', async () => {
    await toMethods();
    await press('Confirm with Google');
    await title(t('en', 'signIn.local.title'));
    await press('Cancel');
    expect(await screen.findByText('Not confirmed. No request has been sent.')).toBeTruthy();
    await press('Confirm with Google');
    await press('Synthetic Cashier A');
    await title('Submit deletion request?');
    expect(api.count(PROVE)).toBe(1);
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('another account is refused in words that tell nothing about it', async () => {
    await toMethods();
    await press('Confirm with Google');
    server.refuse(PROVE, 403, 'identity_not_linked');
    await press('Synthetic Cashier A');
    expect(
      await screen.findByText('This sign-in does not belong to this account. Nothing has changed.'),
    ).toBeTruthy();
    expect(screen.queryByText('Submit request')).toBeNull();
  });

  it('a wrong code, a locked one, and another in its place', async () => {
    await toMethods();
    await press(`Send a WhatsApp code to ${isolateLtr(MASKED)}`);
    await typeCode();
    server.refuse(CHECK_CODE, 400, 'invalid_code', { attemptsRemaining: 1 });
    await press('Verify and continue');
    expect(await screen.findByText('That code is not right. Attempts left: 1.')).toBeTruthy();
    server.refuse(CHECK_CODE, 423, 'challenge_locked');
    await press('Verify and continue');
    await title('Code locked');
    expect(screen.queryByLabelText('WhatsApp code')).toBeNull();
    await pass(60_000);
    server.resendAvailableAt = new Date(Date.now() + 60_000).toISOString();
    await press('Resend code');
    await title('Verify it’s you');
    expect(screen.getByLabelText('WhatsApp code').props.value).toBe('');
    expect(api.count(ASK_CODE)).toBe(2);
  });

  it('the code page stays when the customer looks into WhatsApp and comes back', async () => {
    await toMethods();
    await press(`Send a WhatsApp code to ${isolateLtr(MASKED)}`);
    await typeCode('en', '123');
    await leaveAndReturn();
    expect((await screen.findByLabelText('WhatsApp code')).props.value).toBe('123');
    server.refuse(READ, 503);
    await leaveAndReturn();
    expect(screen.getByLabelText('WhatsApp code').props.value).toBe('123');
  });

  it('two quick presses on Verify identity ask for no code', async () => {
    server.methods = [{ method: 'phone', maskedPhone: MASKED }];
    await open();
    await press('Verify identity');
    const code = await screen.findByRole('button', { name: /WhatsApp code/ });
    await fireEvent.press(code);
    await pass(BACK_REPEAT_MS - 1);
    await fireEvent.press(code);
    expect(api.count(ASK_CODE)).toBe(0);
  });

  it('Back goes one step at a time, and never sends', async () => {
    await toMethods();
    await press(`Send a WhatsApp code to ${isolateLtr(MASKED)}`);
    await screen.findByLabelText('WhatsApp code');
    await back();
    await screen.findByText(t('en', 'deletion.verify.lead'));
    await back();
    await title('Delete account');
    await back();
    await title('Privacy & permissions');
    expect(api.count(SUBMIT)).toBe(0);
  });
});

describe('Submit deletion request?', () => {
  const toQuestion = async () => {
    server.recent = true;
    await open();
    await press('Continue');
    await title('Submit deletion request?');
  };

  it('Cancel sends nothing', async () => {
    await toQuestion();
    await press('Cancel');
    await title('Delete account');
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('not recorded: says so, and the next press is protected from the last one', async () => {
    await toQuestion();
    api.dropRequest(SUBMIT);
    await press('Submit request');
    expect(await screen.findByText(t('en', 'deletion.submit.notRecorded'))).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Submit request' }));
    expect(api.count(SUBMIT)).toBe(1);
    await press('Submit request');
    await title('Request received');
    expect(new Set(server.keys()).size).toBe(1);
  });

  it('the proof ended before the press: confirm again, then ask again', async () => {
    await toQuestion();
    server.recent = false;
    server.refuse(SUBMIT, 403, 'reauthentication_required');
    await press('Submit request');
    expect(await screen.findByText(t('en', 'deletion.verify.expired'))).toBeTruthy();
    await press('Confirm with Google');
    await press('Synthetic Cashier A');
    await title('Submit deletion request?');
    expect(api.count(SUBMIT)).toBe(1);
    await press('Submit request');
    await title('Request received');
    expect(server.records).toBe(1);
  });

  it('ended while the app was away: the same, on return', async () => {
    await toQuestion();
    server.recent = false;
    await leaveAndReturn();
    expect(await screen.findByText(t('en', 'deletion.verify.expired'))).toBeTruthy();
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('the daily limit is told in hours', async () => {
    await toQuestion();
    server.refuse(SUBMIT, 429, 'rate_limited', { retryAfterSeconds: 80_000 });
    await press('Submit request');
    expect(await screen.findByText('Too many attempts. Try again in 23 hours.')).toBeTruthy();
  });

  it('presses while it is on its way, and one too many after it, change nothing', async () => {
    await toQuestion();
    const held = api.hold(SUBMIT, 'after');
    await press('Submit request');
    for (let n = 0; n < 4; n += 1)
      await fireEvent.press(screen.getByRole('button', { name: 'Submit request' }));
    await act(async () => held.release());
    await title('Request received');
    await fireEvent.press(screen.getByRole('button', { name: 'Back to Profile' }));
    expect(screen.getByLabelText(new RegExp(REFERENCE))).toBeTruthy();
    expect(api.count(SUBMIT)).toBe(1);
  });

  it('the session ends meanwhile: nothing of it is left for the next customer', async () => {
    await toQuestion();
    Object.assign(api.latest, { accessExpired: true, atRefreshLimit: true });
    await press('Submit request');
    expect(await screen.findByText(t('en', 'signIn.signInAgain'))).toBeTruthy();
    expect(screen.queryByText(new RegExp(REFERENCE))).toBeNull();
    expect(server.records).toBe(0);
  });

  it('ended from elsewhere: nothing is recorded, and a new sign-in is asked for', async () => {
    await toQuestion();
    api.latest.revoked = 'sign_out';
    await press('Submit request');
    // The sign-in page itself, not a page that only says so (decision 77, C43-F02).
    expect(await screen.findByText(t('en', 'signIn.signInAgain'))).toBeTruthy();
    expect(screen.getByTestId('phone-field')).toBeTruthy();
    expect(screen.queryByText(t('en', 'error.unauthenticated'))).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit request' })).toBeNull();
    expect(server.records).toBe(0);
  });
});
