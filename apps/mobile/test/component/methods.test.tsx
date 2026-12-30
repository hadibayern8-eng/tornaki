import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, BackHandler } from 'react-native';
import type { ProofMethod } from '@tornaki/domain/rewards';
import { isolateLtr, isolateName, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY } from '../../src/device-settings';
import { SignInScreen } from '../../src/SignInScreen';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';
import { Finger } from '../support/finger';
import {
  idOf,
  LINK,
  MASKED,
  ME,
  MethodsServer,
  PROVE,
  READ_PROOF,
  removalOf,
} from '../support/methods-server';

/**
 * Owner decision 78, Stage C4.3.2, as rendered in the whole app: *Account access*, *Link a sign-in method*, *Control
 * check*, the WhatsApp code, the local provider and the question before a removal (CUS-01-070, 011 and 012). Which
 * request is sent when is in methods-flow.test.ts. Synthetic data only.
 */
const mockDevice = { api: new FakeApi(), storage: usedPhone() };
jest.mock('../../src/transport', () => ({
  ...jest.requireActual<object>('../../src/transport'),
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
let server: MethodsServer;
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
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const pass = (ms = BACK_REPEAT_MS) => act(async () => void jest.advanceTimersByTime(ms));
const title = (name: string) => screen.findByRole('header', { name });
const buttons = () => screen.queryAllByRole('button').map(({ props }) => props.accessibilityLabel as string);
/** A deliberate press: the page has been there for a moment. */
async function press(name: string | RegExp) {
  await screen.findByRole('button', { name });
  await pass();
  await fireEvent.press(screen.getByRole('button', { name }));
}
const back = async () => {
  await pass();
  await act(async () => void phoneBack?.());
};
const returnToApp = () => act(async () => foreground.forEach((listener) => listener('active')));
const everything = () => JSON.stringify(screen.toJSON());

/** The app, signed in to an account with these methods, on *Account access*. The first one is in use. */
async function open(l: Locale, ...methods: ProofMethod[]) {
  server = new MethodsServer(api, ...methods);
  server.resendAvailableAt = new Date(Date.now() + 60_000).toISOString();
  mockDevice.storage.entries.set(LANGUAGE_KEY, l);
  mockDevice.storage.entries.set(
    SESSION_KEY,
    encodeSession(FakeApi.stored(api.issue(), 'Synthetic Customer 1')),
  );
  await render(
    <BackProvider>
      <SignInScreen />
    </BackProvider>,
  );
  await fireEvent.press(await screen.findByRole('tab', { name: t(l, 'customer.tab.profile') }));
  await press(t(l, 'profile.access'));
  await screen.findByRole('button', { name: t(l, 'methods.link') });
}
const typeCode = async (l: Locale = 'en') =>
  fireEvent.changeText(await screen.findByLabelText(t(l, 'signIn.code.field')), '123456');

describe.each(LOCALES)('the pages (%s)', (l) => {
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(l, key, params);
  const about = (key: MessageKey, name: string) => text(key, { provider: isolateName(l, name) });
  const date = l === 'en' ? '14 Dec 2026' : '14 كانون الأول 2026';
  const removeButton = (name: string) =>
    text('methods.remove.name', { provider: isolateName(l, name), date });
  const linked = text('access.linked', { date });

  it('Account access: each method with its date, the one in use, and what can be done', async () => {
    await open(l, 'google', 'apple', 'phone');
    expect(screen.getByLabelText(`Google, ${linked}, ${text('methods.current')}`)).toBeTruthy();
    expect(screen.getByLabelText(`Apple, ${linked}`)).toBeTruthy();
    expect(
      screen.getByLabelText(`${text('access.method.whatsapp')}, ${linked}, ${text('methods.whatsappStays')}`),
    ).toBeTruthy();
    expect(buttons()).toEqual([
      text('signIn.cancel'),
      removeButton('Google'),
      removeButton('Apple'),
      text('methods.link'),
    ]);
    expect(screen.queryByText(text('methods.currentUnknown'))).toBeNull();
    // Recovery is not built, so it is not offered.
    expect(everything()).not.toMatch(/Recover|استعادة|0000-4000/);
  });

  it('adds a method: the check, the code, the provider, and the result', async () => {
    await open(l, 'google', 'phone');
    await press(text('methods.link'));
    await title(text('methods.add.title'));
    expect(screen.getByText(text('methods.add.lead'))).toBeTruthy();
    await screen.findByRole('button', { name: about('methods.add.provider', 'Apple') });
    expect(buttons().slice(1)).toEqual([
      about('methods.add.provider', 'Apple'),
      about('methods.add.provider', 'Facebook'),
      text('common.cancel'),
    ]);
    await press(about('methods.add.provider', 'Apple'));

    await title(text('methods.control.title'));
    expect(screen.getByText(text('methods.control.lead'))).toBeTruthy();
    expect(await screen.findByLabelText(text('methods.control.accountPending'))).toBeTruthy();
    expect(screen.getByLabelText(about('methods.control.pending', 'Apple'))).toBeTruthy();
    await press(text('deletion.verify.phone', { number: isolateLtr(MASKED) }));
    await title(text('deletion.verify.title'));
    expect(everything()).toContain(text('methods.control.nothing'));
    await typeCode(l);
    await press(text('deletion.verify.submit'));

    await title(text('methods.control.title'));
    expect(await screen.findByLabelText(text('methods.control.account'))).toBeTruthy();
    expect(api.count(LINK)).toBe(0);
    await press(about('deletion.verify.provider', 'Apple'));
    await title(text('signIn.local.title'));
    await press('Synthetic Apple');

    expect(await screen.findByText(about('methods.added', 'Apple'))).toBeTruthy();
    expect(screen.getByLabelText(`Apple, ${linked}`)).toBeTruthy();
    expect(server.made).toEqual(['add apple']);
  });

  it('removes another method: the question, the check, the question again, the result', async () => {
    await open(l, 'google', 'apple');
    await press(removeButton('Apple'));
    await title(about('methods.question.title', 'Apple'));
    for (const key of [
      'methods.question.lead',
      'methods.question.stays',
      'methods.question.newAccount',
    ] as const)
      expect(screen.getByText(about(key, 'Apple'))).toBeTruthy();
    expect(screen.queryByText(about('methods.question.current', 'Apple'))).toBeNull();
    await screen.findByRole('button', { name: text('deletion.verifyIdentity') });
    expect(buttons().slice(1)).toEqual([text('deletion.verifyIdentity'), text('common.cancel')]);
    await press(text('deletion.verifyIdentity'));
    await title(text('methods.control.title'));
    expect(screen.getByText(text('methods.control.leadRemove'))).toBeTruthy();
    await press(about('deletion.verify.provider', 'Google'));
    await press('Synthetic Google');
    await title(about('methods.question.title', 'Apple'));
    expect(server.made).toEqual([]);
    await press(about('methods.question.submit', 'Apple'));
    expect(await screen.findByText(about('methods.removed', 'Apple'))).toBeTruthy();
    expect(screen.queryByLabelText(`Apple, ${linked}`)).toBeNull();
    expect(screen.getByText(text('methods.only'), { exact: false })).toBeTruthy();
    expect(server.made).toEqual(['remove apple']);
  });

  it('removes the method in use: warned first, then on the sign-in page, which says why', async () => {
    await open(l, 'google', 'apple');
    server.recent = true;
    await press(removeButton('Google'));
    expect(await screen.findByText(about('methods.question.current', 'Google'))).toBeTruthy();
    await press(about('methods.question.submit', 'Google'));
    await title(text('entry.title'));
    expect(screen.getByText(text('signIn.methodRemoved'))).toBeTruthy();
    expect(mockDevice.storage.value).toBeNull();
    // Nothing the server would refuse is asked after it.
    expect(api.count('DELETE /v1/session')).toBe(0);
    expect(api.requests.filter((key) => key.endsWith('/refresh'))).toEqual([]);
  });

  it('a removal without an answer: neither claimed; checking settles it', async () => {
    await open(l, 'google', 'apple');
    server.recent = true;
    await press(removeButton('Apple'));
    api.loseResponse(removalOf(2));
    api.dropRequest(ME);
    await press(about('methods.question.submit', 'Apple'));
    expect(await screen.findByText(about('methods.unknown.remove', 'Apple'))).toBeTruthy();
    expect(buttons().slice(1)).toEqual([text('methods.unknown.check')]);
    await press(text('methods.unknown.check'));
    expect(await screen.findByText(about('methods.gone', 'Apple'))).toBeTruthy();
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('an addition that is not on the list: in doubt, not failed; checking only reads; a press sends it again', async () => {
    await open(l, 'google');
    server.recent = true;
    await press(text('methods.link'));
    await press(about('methods.add.provider', 'Apple'));
    await press(about('deletion.verify.provider', 'Apple'));
    api.dropRequest(LINK);
    await press('Synthetic Apple');
    expect(await screen.findByText(about('methods.control.unconfirmed', 'Apple'))).toBeTruthy();
    await screen.findByRole('button', { name: text('signIn.retry') });
    expect(buttons().slice(1)).toEqual([
      text('signIn.retry'),
      text('methods.unknown.check'),
      text('common.cancel'),
    ]);
    await press(text('methods.unknown.check'));
    expect(await screen.findByText(about('methods.control.unconfirmed', 'Apple'))).toBeTruthy();
    expect(api.count(LINK)).toBe(1);
    await press(text('signIn.retry'));
    expect(await screen.findByText(about('methods.added', 'Apple'))).toBeTruthy();
    expect(api.count(LINK)).toBe(2);
  });

  it('a removal still on the list: in doubt; cancelled, that is said; made late, it is found', async () => {
    await open(l, 'google', 'apple');
    server.recent = true;
    await press(removeButton('Apple'));
    api.dropRequest(removalOf(2));
    await press(about('methods.question.submit', 'Apple'));
    expect(await screen.findByText(about('methods.question.unconfirmed', 'Apple'))).toBeTruthy();
    await screen.findByRole('button', { name: about('methods.question.submit', 'Apple') });
    expect(buttons().slice(1)).toEqual([
      about('methods.question.submit', 'Apple'),
      text('methods.unknown.check'),
      text('common.cancel'),
    ]);
    await press(text('common.cancel'));
    expect(await screen.findByText(text('methods.unconfirmed'))).toBeTruthy();
    expect(screen.queryByText(text('methods.unchanged'))).toBeNull();
    server.remove(idOf(2));
    await returnToApp();
    expect(await screen.findByText(about('methods.gone', 'Apple'))).toBeTruthy();
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('in doubt, and meanwhile the last method: no way to remove it, and why', async () => {
    await open(l, 'google', 'apple');
    server.recent = true;
    await press(removeButton('Google'));
    api.dropRequest(removalOf(1));
    await press(about('methods.question.submit', 'Google'));
    await screen.findByText(about('methods.question.unconfirmed', 'Google'));
    server.remove(idOf(2));
    await press(text('methods.unknown.check'));
    expect(await screen.findByText(about('methods.kept', 'Google'))).toBeTruthy();
    expect(screen.getByText(text('methods.only'), { exact: false })).toBeTruthy();
    expect(buttons()).toEqual([text('signIn.cancel'), text('methods.link')]);
    expect(api.count(removalOf(1))).toBe(1);
  });

  it('an addition whose answer was lost is found on the list, without a claim whose it was', async () => {
    await open(l, 'google');
    server.recent = true;
    await press(text('methods.link'));
    await press(about('methods.add.provider', 'Apple'));
    await press(about('deletion.verify.provider', 'Apple'));
    api.loseResponse(LINK);
    await press('Synthetic Apple');
    expect(await screen.findByText(about('methods.present', 'Apple'))).toBeTruthy();
    expect(screen.queryByText(about('methods.added', 'Apple'))).toBeNull();
  });
});

describe.each(LOCALES)(
  'a new confirmation is wanted while a change is in doubt (78B, C43.2-R04; %s)',
  (l) => {
    const text = (key: MessageKey, params?: Record<string, string | number>) => t(l, key, params);
    const about = (key: MessageKey, name: string) => text(key, { provider: isolateName(l, name) });
    const date = l === 'en' ? '14 Dec 2026' : '14 كانون الأول 2026';
    const removeButton = (name: string) =>
      text('methods.remove.name', { provider: isolateName(l, name), date });
    const byCode = () => press(text('deletion.verify.phone', { number: isolateLtr(MASKED) }));
    // The words the owner approved, as they are.
    const VERIFY =
      l === 'en'
        ? 'We couldn’t verify the result of your previous request.'
        : 'تعذّر علينا التحقق من نتيجة طلبك السابق.';
    const EXPIRED =
      l === 'en'
        ? `Your confirmation has expired. Please confirm again. ${VERIFY}`
        : `انتهت صلاحية التأكيد. يرجى تأكيد هويتك مجددًا. ${VERIFY}`;
    const UNCHANGED = l === 'en' ? /Nothing (was|has been)/ : /لم يتغيّر شيء/;

    it('adding: said on the check, with the code and after it, until the server answers', async () => {
      await open(l, 'google', 'phone');
      server.recent = true;
      await press(text('methods.link'));
      await press(about('methods.add.provider', 'Apple'));
      await press(about('deletion.verify.provider', 'Apple'));
      api.dropRequest(LINK);
      await press('Synthetic Apple');
      await screen.findByText(about('methods.control.unconfirmed', 'Apple'));
      server.recent = false;
      await press(text('signIn.retry'));

      expect(await screen.findByText(EXPIRED)).toBeTruthy();
      expect(everything()).not.toMatch(UNCHANGED);
      await byCode();
      await title(text('deletion.verify.title'));
      expect(everything()).toContain(VERIFY);
      expect(everything()).not.toMatch(UNCHANGED);
      await typeCode(l);
      await press(text('deletion.verify.submit'));
      expect(await screen.findByLabelText(text('methods.control.account'))).toBeTruthy();
      expect(screen.getByText(VERIFY)).toBeTruthy();

      await press(about('deletion.verify.provider', 'Apple'));
      await press('Synthetic Apple');
      expect(await screen.findByText(about('methods.added', 'Apple'))).toBeTruthy();
      expect(everything()).not.toContain(VERIFY);
    });

    it('removing: said on the question, with the code and after it; another method inherits nothing', async () => {
      await open(l, 'google', 'apple', 'phone', 'facebook');
      server.recent = true;
      await press(removeButton('Apple'));
      api.dropRequest(removalOf(2));
      await press(about('methods.question.submit', 'Apple'));
      await screen.findByText(about('methods.question.unconfirmed', 'Apple'));
      server.recent = false;
      await press(about('methods.question.submit', 'Apple'));

      expect(await screen.findByText(EXPIRED)).toBeTruthy();
      expect(everything()).not.toMatch(UNCHANGED);
      await press(text('deletion.verifyIdentity'));
      await byCode();
      await title(text('deletion.verify.title'));
      expect(everything()).toContain(VERIFY);
      expect(everything()).not.toMatch(UNCHANGED);
      await typeCode(l);
      await press(text('deletion.verify.submit'));
      await title(about('methods.question.title', 'Apple'));
      expect(screen.getByText(VERIFY)).toBeTruthy();

      await press(text('common.cancel'));
      expect(await screen.findByText(text('methods.unconfirmed'))).toBeTruthy();
      await press(removeButton('Facebook'));
      await press(text('deletion.verifyIdentity'));
      await title(text('methods.control.title'));
      expect(everything()).not.toContain(VERIFY);
      await byCode();
      await title(text('deletion.verify.title'));
      expect(everything()).toContain(text('methods.control.nothing'));
      expect(everything()).not.toContain(VERIFY);
    });

    it('without an earlier doubt the ordinary words stay', async () => {
      await open(l, 'google', 'apple');
      server.recent = true;
      await press(removeButton('Apple'));
      await screen.findByRole('button', { name: about('methods.question.submit', 'Apple') });
      server.recent = false;
      await press(about('methods.question.submit', 'Apple'));
      expect(await screen.findByText(text('methods.control.expired'))).toBeTruthy();
      expect(everything()).not.toContain(VERIFY);
    });
  },
);

describe('what is shown of the methods', () => {
  it('the only one stays, and says why', async () => {
    await open('en', 'google');
    expect(screen.getByLabelText(/^Google, .*only way to sign in/)).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Link a method']);
  });

  it('without the word of the server none is marked, and that is said', async () => {
    await open('en', 'google', 'apple');
    server.namesCurrent = false;
    await returnToApp();
    expect(await screen.findByText(t('en', 'methods.currentUnknown'))).toBeTruthy();
    expect(screen.queryByText('In use now')).toBeNull();
    await press(/^Remove Google/);
    expect(await screen.findByText(t('en', 'methods.question.currentUnknown'))).toBeTruthy();
  });

  it('two of one provider are told apart by their time, and the question names the right one', async () => {
    await open('en', 'google');
    server.has('google', '2026-12-14T10:15:00.000Z', 'second-google');
    await returnToApp();
    const names = buttons().filter((name) => name.startsWith('Remove Google'));
    expect(new Set(names).size).toBe(2);
    expect(names.every((name) => /\d\d:\d\d/.test(name))).toBe(true);
    server.recent = true;
    await press(names[1] ?? '');
    expect(await screen.findByText(/^Only this Google sign-in is removed/)).toBeTruthy();
    await press('Remove Google');
    await waitFor(() => expect(server.identities.map(({ id }) => id)).toEqual([idOf(1)]));
  });

  it('out of date, nothing can be begun until it is read again', async () => {
    await open('en', 'google', 'apple');
    api.dropRequest(ME);
    await returnToApp();
    expect(await screen.findByText(/^This may be out of date\./)).toBeTruthy();
    for (const name of [/^Remove Apple/, 'Link a method'])
      expect(screen.getByRole('button', { name }).props.accessibilityState).toMatchObject({ disabled: true });
    await press('Try again');
    await press(/^Remove Apple/);
    await title('Remove Apple?');
  });

  it('all providers linked: nothing to add; none to ask: said so', async () => {
    await open('en', 'google', 'apple', 'facebook');
    await press('Link a method');
    expect(await screen.findByText(t('en', 'methods.add.none'))).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Cancel']);
    server.remove(idOf(3));
    await press('Cancel');
    await returnToApp();
    api.answer('GET /v1/auth/config', 200, { authMode: 'disabled' });
    await press('Link a method');
    expect(await screen.findByText(t('en', 'methods.add.unavailable'))).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Cancel']);
  });
});

describe('failures', () => {
  it.each([
    ['identity_linked_to_another_account', 409],
    ['confirmation_already_used', 409],
    ['stale_credential', 401],
    ['identity_provider_unavailable', 503],
  ])('%s: explained on the check, and nothing is claimed', async (code, status) => {
    await open('en', 'google');
    server.recent = true;
    await press('Link a method');
    await press('Add Apple');
    server.refuse(LINK, status, code);
    await press(/Apple$/);
    await press('Synthetic Apple');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/is now linked/)).toBeNull();
    expect(server.made).toEqual([]);
  });

  it('the confirmation cannot be read: Try again, and no way past it', async () => {
    await open('en', 'google', 'apple');
    api.dropRequest(READ_PROOF);
    await press(/^Remove Apple/);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(buttons()).toEqual(['Back', 'Try again', 'Cancel']);
    await press('Try again');
    expect(await screen.findByRole('button', { name: t('en', 'deletion.verifyIdentity') })).toBeTruthy();
  });

  it('a confirmation that ended before the removal: said, and confirmed again', async () => {
    await open('en', 'google', 'apple');
    server.recent = true;
    await press(/^Remove Apple/);
    await screen.findByRole('button', { name: 'Remove Apple' });
    server.recent = false;
    await press('Remove Apple');
    expect(await screen.findByText(t('en', 'methods.control.expired'))).toBeTruthy();
    expect(await screen.findByRole('button', { name: t('en', 'deletion.verifyIdentity') })).toBeTruthy();
    expect(server.made).toEqual([]);
  });

  it('a code that is wrong, then right; and Back from it keeps the change', async () => {
    await open('en', 'google', 'phone');
    await press(/^Remove Google/);
    await press(t('en', 'deletion.verifyIdentity'));
    await press(/WhatsApp/);
    await fireEvent.changeText(await screen.findByLabelText(t('en', 'signIn.code.field')), '000000');
    await press(t('en', 'deletion.verify.submit'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await back();
    await title('Control check');
    await press(/WhatsApp/);
    expect(server.codes).toBe(1);
    await typeCode();
    await press(t('en', 'deletion.verify.submit'));
    await title('Remove Google?');
  });
});

describe('the deciding press', () => {
  it('a gesture that began on the page before does not answer the question; two presses remove once', async () => {
    await open('en', 'google', 'apple');
    server.recent = true;
    await press(/^Remove Apple/);
    const button = await screen.findByRole('button', { name: 'Remove Apple' });
    const early = new Finger(button);
    await early.down();
    await pass();
    await early.up();
    expect(server.made).toEqual([]);
    const held = api.hold(removalOf(2));
    for (let n = 0; n < 2; n += 1) {
      const finger = new Finger(screen.getByRole('button', { name: 'Remove Apple' }));
      await finger.down();
      await finger.up();
    }
    await act(async () => held.release());
    await screen.findByText(/sign-in was removed/);
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('opening, Cancel and Back change nothing', async () => {
    await open('en', 'google', 'apple');
    server.recent = true;
    for (const leave of [() => press('Cancel'), back]) {
      await press(/^Remove Apple/);
      await title('Remove Apple?');
      await leave();
      expect(await screen.findByText(t('en', 'methods.unchanged'))).toBeTruthy();
    }
    await back();
    await title('Your profile');
    expect(server.made).toEqual([]);
    expect(api.count(PROVE)).toBe(0);
  });
});

describe('leaving while a change is on its way', () => {
  it('signed out meanwhile: the late answer reaches neither the page nor the next customer', async () => {
    await open('en', 'google', 'apple');
    server.recent = true;
    await press(/^Remove Google/);
    const held = api.hold(removalOf(1), 'after');
    await press('Remove Google');
    await held.reached;
    await back();
    await press('Sign out');
    await title('Sign out?');
    await press('Sign out');
    await title('Sign in');
    await press('Continue with Google');
    await press('Synthetic Google');
    await screen.findByRole('tab', { name: 'Profile' });
    server.usedBy.set(api.latest.id, idOf(2));
    await act(async () => held.release());
    await fireEvent.press(screen.getByRole('tab', { name: 'Profile' }));
    await press('Account access');
    await screen.findByText('Apple');
    expect(screen.queryByText(/removed|could not confirm/)).toBeNull();
    expect(mockDevice.storage.value?.sessionId).toBe(api.latest.id);
  });

  it('nothing about a change is kept on the phone or logged', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level),
    );
    await open('en', 'google', 'phone');
    const before = [...mockDevice.storage.entries];
    await press('Link a method');
    await press('Add Apple');
    await press(/WhatsApp/);
    await typeCode();
    await press(t('en', 'deletion.verify.submit'));
    await press(/Apple$/);
    await press('Synthetic Apple');
    await screen.findByText(/is now linked/);
    expect([...mockDevice.storage.entries]).toEqual(before);
    expect(JSON.stringify(logs.flatMap(({ mock }) => mock.calls))).not.toMatch(/123456|fake-|0000-4000/);
  });
});
