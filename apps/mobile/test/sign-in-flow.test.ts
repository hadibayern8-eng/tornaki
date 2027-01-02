import { describe, expect, it } from 'vitest';
import { CATALOGS, type Locale } from '@tornaki/i18n';
import { describeError } from '../src/error-info';
import { createSessionRefresher } from '../src/refresh';
import { CLEANUP_TEXT, NOTICE_TEXT } from '../src/sign-in/ending-text';
import { createSignInFlow, type Persona, type SignInState } from '../src/sign-in-flow';
import cashierTilesSource from '../src/CashierTiles.tsx?raw';
import signInScreenSource from '../src/SignInScreen.tsx?raw';
import { ControlledStorage, flush, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * The sign-in lifecycle behind SignInScreen. Decision 30: a language switch keeps every step and
 * sends nothing; errors are kept as codes and translated when shown; sign-out with the API
 * unreachable ends in a usable start screen; late answers never revive an ended session.
 * Decision 31: sign-out revokes the server session when it can, says so only when the server
 * confirmed it, and no obsolete work touches a newer session's tokens.
 * React Native component tests arrive with their runner in phase 04 (docs/decisions/0004), so
 * the screen's wiring is guarded structurally below and observed on the Android emulator.
 */
const REFRESH = 'POST /v1/auth/sessions/refresh';
const DELETE = 'DELETE /v1/session';
const CASHIER_A: Persona = {
  id: 'cashier-a',
  displayName: 'Synthetic Cashier A',
  method: 'google',
  hasAccount: true,
};

function setup(options: { stored?: boolean; online?: boolean } = {}) {
  const api = new FakeApi();
  api.online = options.online ?? true;
  const storage = new ControlledStorage();
  const deadline = new ManualDeadline();
  if (options.stored) storage.value = FakeApi.stored(api.issue());
  const refresher = createSessionRefresher({ http: api.http, storage, signOutDeadline: deadline.start });
  const flow = createSignInFlow({ call: api.call, refresher });
  return { api, flow, storage, deadline, refresher, stored: () => storage.value };
}

/**
 * What SignInScreen shows for this state in one language: every translated line comes from the
 * state and the locale only (the screen's `notice`, `error`, sign-out failure and `configError`
 * lines).
 */
function shown(state: SignInState, locale: Locale): string[] {
  const lines: string[] = [];
  if (state.notice) {
    lines.push(CATALOGS[locale][NOTICE_TEXT[state.notice]]);
  }
  if (state.error) lines.push(describeError(locale, state.error));
  if (state.step.kind === 'cleanup') {
    const { title, message, action } = CLEANUP_TEXT[state.step.cause];
    lines.push(CATALOGS[locale][title], CATALOGS[locale][message], CATALOGS[locale][action]);
  }
  if (state.step.kind === 'storageUnreadable') {
    lines.push(CATALOGS[locale]['signIn.storage.unreadable'], CATALOGS[locale]['signIn.retry']);
  }
  if (state.step.kind === 'start' && !state.config && !state.configLoading) {
    lines.push(
      describeError(locale, state.configError ?? { code: 'network' }),
      CATALOGS[locale]['signIn.retry'],
    );
  }
  return lines;
}

describe('sign-in flow: language switching keeps the authentication state', () => {
  it('keeps the active challenge, the entered number and code, and sends no request', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone('+961 71 123 401');
    await flow.sendCode('en');
    flow.setCode('12');
    const before = flow.getState();
    const sent = api.requests.length;

    // English → Arabic → English: the screen renders the same state in each language.
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);

    expect(flow.getState()).toBe(before);
    expect(api.requests.length).toBe(sent);
    expect(api.count('POST /v1/auth/phone/challenges')).toBe(1);
    expect(before.step).toEqual({
      kind: 'code',
      challenge: {
        challengeId: 'ch-1',
        maskedPhone: '+961•••••01',
        resendAvailableAt: '2026-12-15T10:01:00Z',
        delivery: 'sent',
      },
    });
    expect([before.phone, before.code]).toEqual(['+961 71 123 401', '12']);
  });

  it('keeps a pending code request: its answer lands once, in the step it was sent from', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone('+96171123401');
    const held = api.hold('POST /v1/auth/phone/challenges');
    const pending = flow.sendCode('ar');
    expect(flow.getState()).toMatchObject({ busy: true, step: { kind: 'start' } });
    // A second press while busy (or a re-render in English) sends nothing.
    await flow.sendCode('en');
    held.release();
    await pending;
    expect(api.count('POST /v1/auth/phone/challenges')).toBe(1);
    expect(api.challengeLocales).toEqual(['ar']);
    expect(flow.getState()).toMatchObject({ busy: false, step: { kind: 'code' } });
  });

  it('keeps the persona list and the signed-in session; start-up ran once', async () => {
    const { api, flow } = setup();
    await flow.start();
    await flow.start();
    await flow.choose('google');
    const personas = flow.getState();
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);
    expect(flow.getState()).toBe(personas);
    expect(personas.step.kind).toBe('personas');

    await flow.signInAs(CASHIER_A);
    const signedIn = flow.getState();
    const sent = api.requests.length;
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);
    expect(flow.getState()).toBe(signedIn);
    expect(api.requests.length).toBe(sent);
    expect(api.count('GET /v1/auth/config')).toBe(1);
    expect(signedIn.step.kind).toBe('done');
  });

  it('lets "Back" leave a step only when no request is pending', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone('+96171123401');
    await flow.sendCode('en');
    flow.setCode('123456');
    const held = api.hold('POST /v1/auth/phone/challenges/ch-1/verify');
    const pending = flow.verify();
    flow.back();
    expect(flow.getState().step.kind).toBe('code');
    held.release();
    await pending;
    expect(flow.getState().step.kind).toBe('done');
  });

  it('"Back" leaves the failure of the step behind', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone('12');
    api.answer('POST /v1/auth/phone/challenges', 400, { code: 'invalid_phone' });
    await flow.sendCode('en');
    expect(flow.getState().error).toEqual({ code: 'invalid_phone' });
    flow.back();
    // Leaving the number entry abandons the number too (decision 64B, D2).
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, error: null, phone: '' });
  });

  it('switching language while signing out sends nothing and keeps the sign-out going', async () => {
    const { api, flow } = setup({ stored: true });
    await flow.start();
    const held = api.hold(DELETE);
    const signingOut = flow.signOut();
    await held.reached;
    const during = flow.getState();
    const sent = api.requests.length;
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);
    expect(flow.getState()).toBe(during);
    expect(api.requests.length).toBe(sent);
    held.release();
    await signingOut;
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
  });
});

describe('sign-in flow: a code belongs to its challenge, and what was entered to its customer (decision 64A)', () => {
  const SEND = 'POST /v1/auth/phone/challenges';
  const VERIFY = 'POST /v1/auth/phone/challenges/ch-1/verify';
  const A = '+961 71 123 401';
  const B = '+961 71 123 402';
  const entered = (flow: ReturnType<typeof setup>['flow']) => {
    const { phone, code } = flow.getState();
    return { phone, code };
  };

  /** Customer A at the code step, with six digits entered. */
  async function atCode(digits = '123456') {
    const all = setup();
    await all.flow.start();
    all.flow.setPhone(A);
    await all.flow.sendCode('en');
    all.flow.setCode(digits);
    return all;
  }

  it.each([
    ['another number', B],
    ['the same number', A],
  ])('a replacement challenge for %s starts without the earlier code', async (_, next) => {
    const { api, flow } = await atCode();
    flow.back();
    // The number stays for correction; the abandoned challenge's code does not.
    expect(entered(flow)).toEqual({ phone: A, code: '' });
    flow.setPhone(next);
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, phone: next, code: '' });
    expect(api.count(VERIFY)).toBe(0);
  });

  it.each([
    ['a wrong code', 400, { code: 'invalid_code', attemptsRemaining: 3 }],
    ['an expired challenge', 410, { code: 'challenge_expired' }],
  ])('%s does not reach the challenge that replaces it', async (_, status, body) => {
    const { api, flow } = await atCode();
    api.answer(VERIFY, status, body);
    await flow.verify();
    expect(flow.getState()).toMatchObject({ error: { code: body.code }, code: '123456', busy: false });
    flow.back();
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, code: '', error: null });
  });

  it.each([
    ['refused', (api: FakeApi) => api.answer(SEND, 429, { code: 'rate_limited', retryAfterSeconds: 30 })],
    ['lost on the way', (api: FakeApi) => api.dropRequest(SEND)],
    ['applied, its answer lost', (api: FakeApi) => api.loseResponse(SEND)],
  ])('a replacement request that is %s keeps the number and brings no code back', async (_, fail) => {
    const { api, flow } = await atCode();
    flow.back();
    fail(api);
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, phone: A, code: '', busy: false });
    expect(flow.getState().error).not.toBeNull();
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, code: '', error: null });
  });

  it('a verification lost on the way keeps the challenge and its code for another try', async () => {
    const { api, flow } = await atCode();
    api.dropRequest(VERIFY);
    await flow.verify();
    expect(flow.getState()).toMatchObject({
      step: { kind: 'code' },
      phone: A,
      code: '123456',
      error: { code: 'network' },
    });
    await flow.verify();
    expect(flow.getState().step.kind).toBe('done');
  });

  it('a pending code request keeps its number, sends once, and allows changes again after a refusal', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone(A);
    const refused = api.hold(SEND);
    api.answer(SEND, 400, { code: 'invalid_phone' });
    const first = flow.sendCode('en');
    await refused.reached;
    flow.setPhone(B);
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ busy: true, phone: A });
    refused.release();
    await first;
    expect(api.count(SEND)).toBe(1);
    expect(flow.getState()).toMatchObject({ busy: false, phone: A, error: { code: 'invalid_phone' } });

    flow.setPhone(B);
    const accepted = api.hold(SEND, 'after');
    const second = flow.sendCode('en');
    await accepted.reached;
    flow.setPhone(A);
    accepted.release();
    await second;
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, phone: B, code: '' });
  });

  it('a pending verification keeps its code, sends once, and allows changes again after a wrong code', async () => {
    const { api, flow } = await atCode('000000');
    const held = api.hold(VERIFY);
    const pending = flow.verify();
    await held.reached;
    flow.setCode('123456');
    await flow.verify();
    expect(flow.getState()).toMatchObject({ busy: true, code: '000000' });
    held.release();
    await pending;
    expect(api.count(VERIFY)).toBe(1);
    expect(flow.getState()).toMatchObject({ busy: false, code: '000000', error: { code: 'invalid_code' } });

    flow.setCode('123456');
    const accepted = api.hold(VERIFY, 'after');
    const second = flow.verify();
    await accepted.reached;
    flow.setCode('999999');
    accepted.release();
    await second;
    expect(flow.getState().step.kind).toBe('done');
    expect(entered(flow)).toEqual({ phone: '', code: '' });
  });

  it('keeps nothing entered once signed in, and input that arrives late is refused', async () => {
    const { flow } = await atCode();
    await flow.verify();
    expect(flow.getState().step.kind).toBe('done');
    flow.setPhone(A);
    flow.setCode('123456');
    expect(entered(flow)).toEqual({ phone: '', code: '' });
    await flow.signOut();
    flow.setCode('123456'); // no challenge is open
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, phone: '', code: '' });
  });

  it('a number entered before signing in another way is not kept either', async () => {
    const { flow } = await atCode();
    flow.back();
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    expect(flow.getState().step.kind).toBe('done');
    expect(entered(flow)).toEqual({ phone: '', code: '' });
  });

  it('Back from the code keeps the number for correction; Back from the number clears it (decision 64B)', async () => {
    const { api, flow } = await atCode('000000');
    await flow.verify();
    expect(flow.getState().error).toMatchObject({ code: 'invalid_code' });
    flow.back();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, phone: A, code: '', error: null });
    flow.back();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, phone: '', code: '', error: null });
    // Nothing is asked of the server, and the next customer's number goes out alone.
    expect(api.count(SEND)).toBe(1);
    flow.setPhone(B);
    await flow.sendCode('en');
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, phone: B, code: '', error: null });
  });

  it('an abandoned number does not return through another sign-in method', async () => {
    const { flow } = setup();
    await flow.start();
    flow.setPhone(A);
    flow.back();
    await flow.choose('google');
    flow.back();
    expect(entered(flow)).toEqual({ phone: '', code: '' });
  });

  it.each([
    ['accepted', () => {}, { step: { kind: 'code' }, phone: A }],
    [
      'refused',
      (api: FakeApi) => api.answer(SEND, 400, { code: 'invalid_phone' }),
      { step: { kind: 'start' }, phone: A, error: { code: 'invalid_phone' } },
    ],
  ])('Back while a number is being sent does nothing; it is then %s', async (_, prepare, expected) => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone(A);
    prepare(api);
    const held = api.hold(SEND);
    const pending = flow.sendCode('en');
    flow.back();
    flow.setPhone(B);
    expect(flow.getState()).toMatchObject({ phone: A, busy: true });
    held.release();
    await pending;
    expect(flow.getState()).toMatchObject(expected);
  });

  it('a session the server ends leaves nothing of its customer', async () => {
    const { api, flow } = await atCode();
    await flow.verify();
    api.latest.accessExpired = true;
    api.latest.refresh = 'tkr_elsewhere';
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'session_expired' });
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(entered(flow)).toEqual({ phone: '', code: '' });
  });

  it('a storage failure at sign-out shows nothing entered and still offers only Try again', async () => {
    const { flow, storage } = await atCode();
    await flow.verify();
    storage.failClears = 2;
    await flow.signOut();
    expect(flow.getState()).toMatchObject({ step: { kind: 'cleanup' }, phone: '', code: '' });
    await flow.retryCleanup();
    expect(flow.getState().step.kind).toBe('cleanup');
    await flow.retryCleanup();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, phone: '', code: '' });
    expect(storage.value).toBeNull();
  });
});

describe('sign-in flow: errors follow the selected language', () => {
  it('keeps a wrong-code error as its code and attempts, translated in either language', async () => {
    const { flow } = setup();
    await flow.start();
    flow.setPhone('+96171123401');
    await flow.sendCode('en');
    flow.setCode('000000');
    await flow.verify();
    expect(flow.getState().error).toEqual({ code: 'invalid_code', attempts: 3 });
    expect(shown(flow.getState(), 'en')).toEqual(['That code is not right. Attempts left: 3.']);
    expect(shown(flow.getState(), 'ar')).toEqual(['الرمز غير صحيح. المحاولات المتبقية: 3.']);
    // The challenge and the entered code stay for the next attempt.
    expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, code: '000000' });
  });

  it('renders a retry delay with its seconds, and unknown codes with the generic message', () => {
    expect(describeError('en', { code: 'rate_limited', seconds: 42 })).toBe(
      'Too many attempts. Try again in 42 seconds.',
    );
    expect(describeError('ar', { code: 'rate_limited', seconds: 42 })).toBe(
      'محاولات كثيرة. حاول مجددًا بعد 42 ثانية.',
    );
    expect(describeError('ar', { code: 'something_new' })).toBe(CATALOGS.ar['error.generic']);
    expect(describeError('en', {})).toBe(CATALOGS.en['error.generic']);
  });

  it('shows an error that arrives after a switch in the language then selected', async () => {
    const { api, flow } = setup();
    await flow.start();
    flow.setPhone('+96171123401');
    await flow.sendCode('en');
    flow.setCode('000000');
    const held = api.hold('POST /v1/auth/phone/challenges/ch-1/verify');
    const pending = flow.verify(); // requested in English
    held.release(); // the user switched to Arabic meanwhile
    await pending;
    expect(shown(flow.getState(), 'ar')).toEqual(['الرمز غير صحيح. المحاولات المتبقية: 3.']);
  });
});

describe('sign-in flow: sign-out with the API unreachable', () => {
  it('reproduces the reported state: opened offline with a stored session, the configuration was never read', async () => {
    const { api, flow } = setup({ stored: true, online: false });
    await flow.start();
    expect(flow.getState()).toMatchObject({
      config: null,
      configError: { code: 'network' },
      step: { kind: 'done' },
    });
    expect(api.count('GET /v1/auth/config')).toBe(1);
  });

  it('clears the tokens, closes the signed-in screen, explains, and recovers when the API is back', async () => {
    const { api, flow, stored } = setup({ stored: true, online: false });
    await flow.start();
    await flow.signOut();
    await flush();

    expect(stored()).toBeNull();
    const state = flow.getState();
    expect(state.step).toEqual({ kind: 'start' });
    expect(state.notice).toBe('signedOutUnconfirmed');
    expect(shown(state, 'en')).toEqual([
      'You are signed out on this device, but Tornaki could not confirm that the session ended on its servers.',
      'We cannot reach Tornaki. Check your connection and try again.',
      'Try again',
    ]);
    expect(shown(state, 'ar')[0]).toBe(CATALOGS.ar['signIn.signedOut.unconfirmed']);
    expect(shown(state, 'ar')[1]).toBe(CATALOGS.ar['error.network']);
    // The server was not told; nothing says it was.
    expect(api.latest.revoked).toBeNull();

    api.online = true;
    flow.retryConfig();
    await flush();
    expect(flow.getState()).toMatchObject({
      config: { authMode: 'fake' },
      configError: null,
      step: { kind: 'start' },
    });
  });

  it('says nothing extra when the server confirmed the sign-out', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    await flow.signOut();
    expect(api.latest.revoked).toBe('sign_out');
    expect(api.count(REFRESH)).toBe(0); // a valid access token is not refreshed first
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({
      step: { kind: 'start' },
      notice: null,
      error: null,
      config: { authMode: 'fake' },
    });
  });
});

describe('sign-in flow: server sign-out and accurate notices (decision 31, ST-02 and ST-03)', () => {
  it('an expired access token: refreshed once, then the server session is revoked, and the screen says nothing extra', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    await flow.signOut();
    expect(api.latest.revoked).toBe('sign_out');
    expect(api.count(REFRESH)).toBe(1);
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
  });

  it('uses the newest stored tokens when another caller rotated them after the screen read its own', async () => {
    const { api, flow, refresher } = setup({ stored: true });
    await flow.start();
    await refresher.refresh(); // the screen still holds tka_1_0, which the server no longer knows
    await flow.signOut();
    expect(api.latest.revoked).toBe('sign_out');
    expect(flow.getState().notice).toBeNull();
  });

  it('an access token rotated away on the server is never taken as a confirmed sign-out', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.rotateUnseen(api.latest); // a refresh whose response this device never received
    await flow.signOut();
    // `unauthenticated` from DELETE and the refused refresh both prove nothing (ST-05), although
    // the server did revoke on the replay: the screen says the sign-out is unconfirmed.
    expect(api.latest.revoked).toBe('refresh_reuse');
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
    expect(shown(flow.getState(), 'ar')).toEqual([CATALOGS.ar['signIn.signedOut.unconfirmed']]);
  });

  it('a lost revocation response is reported as unconfirmed', async () => {
    const { api, flow } = setup({ stored: true });
    await flow.start();
    api.loseResponse(DELETE);
    await flow.signOut();
    expect(api.count(DELETE)).toBe(1);
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
  });

  it('closes the signed-in screen at once; a slow server cannot hold the sign-out', async () => {
    const { api, flow, deadline, stored } = setup({ stored: true });
    await flow.start();
    const held = api.hold(DELETE);
    const signingOut = flow.signOut();
    await held.reached;
    // No signed-in screen, no cashier panel, no authenticated call while the server is asked.
    expect(flow.getState()).toMatchObject({ step: { kind: 'signingOut' }, busy: true });
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'unauthenticated' });
    expect(api.count('GET /v1/me/assignments')).toBe(0);
    deadline.expire();
    await signingOut;
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
    held.release(); // the late answer changes nothing
    await flush();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
  });

  it('an authenticated request answered after sign-out began neither refreshes nor revives the session', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    const held = api.hold('GET /v1/me/assignments');
    const call = flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await held.reached;
    api.latest.accessExpired = true; // its answer will be `session_expired` or `unauthenticated`
    const signingOut = flow.signOut();
    held.release();
    await signingOut;
    await call;
    await flush();
    expect(api.count(REFRESH)).toBe(1); // only the sign-out's own refresh
    expect(api.latest.revoked).toBe('sign_out');
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
  });

  it('repeated sign-out presses send one revocation', async () => {
    const { api, flow } = setup({ stored: true });
    await flow.start();
    await Promise.all([flow.signOut(), flow.signOut(), flow.signOut()]);
    expect(api.count(DELETE)).toBe(1);
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
  });

  it('a secure-storage delete failure is not reported as a sign-out; nothing signed-in remains; Try again finishes it', async () => {
    const { api, flow, storage } = setup({ stored: true });
    await flow.start();
    storage.failClears = 2;
    await flow.signOut();
    expect(flow.getState()).toMatchObject({
      step: { kind: 'cleanup', cause: 'signOut', notice: null },
      busy: false,
    });
    expect(shown(flow.getState(), 'en')).toEqual([
      'Sign-out is not complete',
      'Tornaki could not remove your sign-in from this device. Keep the app open and try again.',
      'Try again',
    ]);
    expect(shown(flow.getState(), 'ar')[0]).toBe(CATALOGS.ar['signIn.cleanup.signOut.title']);
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'unauthenticated' });
    expect(api.latest.revoked).toBe('sign_out');

    await flow.retryCleanup(); // fails again: still not signed out
    expect(flow.getState().step.kind).toBe('cleanup');
    await flow.retryCleanup();
    expect(storage.value).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null, busy: false });
  });

  it('signing in again after sign-out works', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    await flow.signOut();
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(stored()?.sessionId).toBe('s-2');
    await flow.authed('GET', '/v1/me/assignments');
    expect(api.sessions[1]?.revoked).toBeNull();
  });
});

describe('sign-in flow: credential lifecycle across sign-out and the next sign-in (decision 31, ST-01)', () => {
  /** The user signs in again as soon as the screen offers it. */
  async function signInAgainIfOffered(flow: ReturnType<typeof setup>['flow']) {
    if (flow.getState().step.kind !== 'start' || flow.getState().busy) return;
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
  }

  it('an obsolete refresh still writing when sign-out ends cannot overwrite or delete the next sign-in', async () => {
    const { api, flow, storage, deadline } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    const write = storage.hold('save');
    const call = flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await write.reached; // the refresh's new tokens are being written
    const signingOut = flow.signOut();
    deadline.expire();
    await flush();
    await signInAgainIfOffered(flow);
    write.release();
    await signingOut;
    await call;
    await flush();
    await signInAgainIfOffered(flow);

    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(storage.value?.sessionId).toBe('s-2');
    expect(storage.log.slice(-2)).toEqual(['save s-2 tkr_2_0', 'unmark']);
    expect(storage.marker).toBeNull();
  });

  it('an obsolete refresh refused after the next sign-in cannot delete it', async () => {
    const { api, flow, storage, deadline } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    const held = api.hold(REFRESH);
    const call = flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await held.reached;
    api.latest.revoked = 'sign_out'; // ended elsewhere meanwhile; its tokens are refused from now on
    const signingOut = flow.signOut();
    deadline.expire();
    await signingOut;
    await signInAgainIfOffered(flow);
    held.release();
    await call;
    await flush();
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(storage.value?.sessionId).toBe('s-2');
  });

  it('a refresh still in flight at sign-out restores neither the tokens nor the signed-in screen', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    const held = api.hold(REFRESH);
    const call = flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await held.reached;
    const signingOut = flow.signOut();
    held.release();
    await signingOut;
    expect(await call).toEqual({ code: 'unauthenticated' });
    await flush();
    expect(stored()).toBeNull();
    expect(flow.getState().step).toEqual({ kind: 'start' });
    // The sign-out waited for that refresh and revoked the session with its new token.
    expect(api.latest.revoked).toBe('sign_out');
    expect(api.count(REFRESH)).toBe(1);
  });
});

describe('sign-in flow: session lifecycle and late answers', () => {
  it('refreshes an expired access token with a stable call function and keeps the screen', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    const authed = flow.authed;
    api.latest.accessExpired = true;
    await flow.authed('GET', '/v1/me/assignments');
    expect(flow.authed).toBe(authed);
    expect(api.count(REFRESH)).toBe(1);
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { accessToken: 'tka_1_1' } });
    expect(stored()?.refreshToken).toBe('tkr_1_1');
  });

  it('retries after the coordinated refresh with the same operation key (ST-04)', async () => {
    const { api, flow } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    const key = { 'idempotency-key': 'm-operation-0001' };
    await flow.authed('POST', '/v1/shops/s1/shift', key);
    const shifts = api.sent.filter((request) => request.key === 'POST /v1/shops/s1/shift');
    expect(shifts).toEqual([
      { key: 'POST /v1/shops/s1/shift', token: 'tka_1_0', headers: key },
      { key: 'POST /v1/shops/s1/shift', token: 'tka_1_1', headers: key },
    ]);
    expect(api.count(REFRESH)).toBe(1);
  });

  it('a refresh the server refuses ends the session on this device and asks to sign in again', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.latest.accessExpired = true;
    api.latest.refresh = 'tkr_elsewhere';
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'session_expired' });
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(shown(flow.getState(), 'ar')).toEqual([CATALOGS.ar['signIn.signInAgain']]);
  });

  it('refuses authenticated calls once signed out', async () => {
    const { flow } = setup({ stored: true });
    await flow.start();
    await flow.signOut();
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'unauthenticated' });
  });
});

describe('sign-in flow: a session that ended elsewhere (decision 77, C43-F02)', () => {
  const READ = 'GET /v1/me/assignments';
  const read = (flow: ReturnType<typeof setup>['flow']) =>
    flow.authed('GET', '/v1/me/assignments').then(
      () => 'read',
      (failure: { code?: string }) => failure.code,
    );
  const signedIn = async () => {
    const it = setup({ stored: true });
    await it.flow.start();
    return it;
  };

  it('leads to the sign-in page, says why, and leaves no tokens', async () => {
    const { api, flow, stored } = await signedIn();
    api.latest.revoked = 'sign_out'; // on another device
    expect(await read(flow)).toBe('unauthenticated');
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain', busy: false });
    expect(shown(flow.getState(), 'en')).toEqual([CATALOGS.en['signIn.signInAgain']]);
    // One question to the server, no second attempt of the request itself.
    expect([api.count(READ), api.count(REFRESH)]).toEqual([1, 1]);
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    expect(await read(flow)).toBe('read');
  });

  it('several requests at once end it once', async () => {
    const { api, flow } = await signedIn();
    api.latest.revoked = 'sign_out';
    expect(await Promise.all([read(flow), read(flow), read(flow)])).toEqual(Array(3).fill('unauthenticated'));
    expect(api.count(REFRESH)).toBe(1);
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
  });

  it('a refusal that belongs to an operation signs nobody out and asks nothing more', async () => {
    const { api, flow, stored } = await signedIn();
    const before = [flow.getState(), stored()];
    for (const [status, code] of [
      [401, 'reauthentication_required'],
      [401, 'stale_credential'],
      [401, 'invalid_credential'],
      [403, 'forbidden'],
      [503, 'identity_provider_unavailable'],
    ] as const) {
      api.answer(READ, status, { code });
      expect(await read(flow)).toBe(code);
    }
    expect(api.count(REFRESH)).toBe(0);
    expect([flow.getState(), stored()]).toEqual(before);
  });

  it('an unknown access token of a session that lives is renewed, and the request sent once more', async () => {
    const { api, flow } = await signedIn();
    const key = { 'idempotency-key': 'm-operation-0077' };
    api.answer('POST /v1/shops/s1/shift', 401, { code: 'unauthenticated' });
    await flow.authed('POST', '/v1/shops/s1/shift', key);
    expect(api.sent.filter((request) => request.key === 'POST /v1/shops/s1/shift')).toEqual([
      { key: 'POST /v1/shops/s1/shift', token: 'tka_1_0', headers: key },
      { key: 'POST /v1/shops/s1/shift', token: 'tka_1_1', headers: key },
    ]);
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { accessToken: 'tka_1_1' } });
  });

  it('still refused after a renewal: the failure is told, and nobody is signed out', async () => {
    const { api, flow } = await signedIn();
    api.answer(READ, 401, { code: 'unauthenticated' });
    api.answer(READ, 401, { code: 'unauthenticated' });
    expect(await read(flow)).toBe('unauthenticated');
    expect([api.count(READ), api.count(REFRESH)]).toEqual([2, 1]);
    expect(flow.getState().step.kind).toBe('done');
  });

  it('a request overtaken by a renewal uses the newer token, without a second renewal', async () => {
    const { api, flow } = await signedIn();
    const held = api.hold(READ);
    const slow = read(flow);
    await held.reached;
    api.latest.accessExpired = true;
    expect(await read(flow)).toBe('read');
    held.release(); // its token was replaced meanwhile: `unauthenticated`
    expect(await slow).toBe('read');
    expect(api.count(REFRESH)).toBe(1);
    expect(api.latest.revoked).toBeNull();
  });

  it('without a connection nothing is decided: the session is kept', async () => {
    const { api, flow, stored } = await signedIn();
    api.answer(READ, 401, { code: 'unauthenticated' });
    api.dropRequest(REFRESH);
    api.dropRequest('GET /v1/session');
    expect(await read(flow)).toBe('unauthenticated');
    expect(flow.getState()).toMatchObject({ step: { kind: 'done' }, notice: null });
    expect(stored()).not.toBeNull();
    // The next request settles it.
    expect(await read(flow)).toBe('read');
  });

  it('a late answer of an earlier session never ends the one that followed', async () => {
    const { api, flow, stored } = await signedIn();
    const held = api.hold(READ, 'after');
    api.answer(READ, 401, { code: 'unauthenticated' });
    const late = read(flow);
    await held.reached;
    await flow.signOut();
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    const before = [flow.getState(), stored()];
    held.release();
    expect(await late).toBe('unauthenticated');
    await flush();
    expect([flow.getState(), stored()]).toEqual(before);
    expect(api.latest.revoked).toBeNull();
    expect([api.count(READ), api.count(REFRESH)]).toEqual([1, 0]);
  });

  it('a renewal under way when the customer leaves does not end the next session either', async () => {
    const { api, flow, stored, deadline } = await signedIn();
    api.latest.revoked = 'sign_out';
    const held = api.hold(REFRESH, 'after');
    const late = read(flow);
    await held.reached;
    const leaving = flow.signOut();
    deadline.expire();
    await leaving;
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    const before = [flow.getState(), stored()];
    held.release();
    expect(await late).toBe('unauthenticated');
    await flush();
    expect([flow.getState(), stored()]).toEqual(before);
    expect(await read(flow)).toBe('read');
  });

  it('storage that keeps the ended tokens: the cleanup page, never the signed-in pages', async () => {
    const { api, flow, storage } = await signedIn();
    api.latest.revoked = 'sign_out';
    storage.failClears = 1;
    expect(await read(flow)).toBe('unauthenticated');
    expect(flow.getState().step).toMatchObject({ kind: 'cleanup', notice: 'signInAgain' });
    await flow.retryCleanup();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(storage.value).toBeNull();
  });
});

describe('sign-in flow: the sign-in method of this session was removed (decision 78)', () => {
  const signedIn = async () => {
    const it = setup({ stored: true });
    await it.flow.start();
    return it;
  };
  const read = (flow: ReturnType<typeof setup>['flow']) =>
    flow.authed('GET', '/v1/me/assignments').catch(() => undefined);

  it('confirmed: the pages close at once, no token stays, and the server is asked nothing', async () => {
    const { api, flow, storage } = await signedIn();
    const sent = api.requests.length;
    const ending = flow.endedByServer('methodRemoved');
    expect(flow.getState().step.kind).toBe('signingOut');
    await ending;
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'methodRemoved', busy: false });
    expect([storage.value, storage.marker]).toEqual([null, null]);
    expect(api.requests.slice(sent).filter((key) => key !== 'GET /v1/auth/config')).toEqual([]);
    expect(shown(flow.getState(), 'ar')).toEqual([CATALOGS.ar['signIn.methodRemoved']]);
    // Another method of the account signs in, and what was said is over.
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    expect(flow.getState()).toMatchObject({ step: { kind: 'done' }, notice: null });
    await flow.signOut();
    expect(flow.getState().notice).toBeNull();
  });

  it('storage that keeps the tokens: the cleanup page, and the same words after it', async () => {
    const { flow, storage } = await signedIn();
    storage.failClears = 1;
    await flow.endedByServer('methodRemoved');
    expect(flow.getState().step).toMatchObject({ kind: 'cleanup', notice: 'methodRemoved' });
    await flow.retryCleanup();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'methodRemoved' });
    expect(storage.value).toBeNull();
  });

  it('expected, and the server refuses the session: that nobody knows, and no cause', async () => {
    const { api, flow, storage } = await signedIn();
    flow.expectEnd('removalUnknown');
    api.latest.revoked = 'method_removed';
    await read(flow);
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'removalUnknown' });
    expect(storage.value).toBeNull();
    // It was about that session only.
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    api.latest.revoked = 'sign_out';
    await read(flow);
    expect(flow.getState().notice).toBe('signInAgain');
  });

  it('expected, and signed out by hand meanwhile: a refusal names no cause, a confirmation says nothing', async () => {
    const refused = await signedIn();
    refused.flow.expectEnd('removalUnknown');
    refused.api.latest.revoked = 'method_removed';
    await refused.flow.signOut();
    expect(refused.flow.getState().notice).toBe('removalUnknown');
    const confirmed = await signedIn();
    confirmed.flow.expectEnd('removalUnknown');
    await confirmed.flow.signOut();
    expect(confirmed.flow.getState().notice).toBeNull();
  });

  it('taken back, or told after the sign-out, it says nothing', async () => {
    const { api, flow } = await signedIn();
    flow.expectEnd('removalUnknown');
    flow.expectEnd(null);
    api.latest.revoked = 'sign_out';
    await read(flow);
    expect(flow.getState().notice).toBe('signInAgain');
    flow.expectEnd('removalUnknown');
    await flow.endedByServer('methodRemoved');
    expect(flow.getState().notice).toBe('signInAgain');
  });
});

describe('sign-in screen wiring (structural guard for findings F1 and F2)', () => {
  // Without a React Native renderer (phase 04), this guards the cause found on December 15: hooks
  // whose dependencies included the language re-ran sign-in and cashier start-up on a switch.
  const source = (file: string) => (file === 'SignInScreen.tsx' ? signInScreenSource : cashierTilesSource);

  it.each(['SignInScreen.tsx', 'CashierTiles.tsx'])(
    '%s starts its flow once, independent of the language',
    (file) => {
      const text = source(file);
      expect(text).not.toMatch(/useCallback|useMemo/);
      const effects = [...text.matchAll(/useEffect\(\(\) => \{[\s\S]*?\}, \[([^\]]*)\]\);/g)].map(
        (match) => match[1],
      );
      // The start-up effect depends on the flow alone. Phase 04's per-shop checkout flow in CashierTiles
      // follows the shop, never its tiles: reading them again must not end a sale (decision 89). Phase 05's
      // per-shop collection flow follows the shop. The unanswered commands are one map for the whole panel
      // (owner decision 65A). The tiles are read again once nothing is open (decision 89). No effect ever
      // depends on the language.
      expect(effects).toEqual(
        file === 'CashierTiles.tsx'
          ? ['call, flow, shopId, unresolved', 'call, shopId', 'flow', 'flow, idle']
          : ['flow'],
      );
      expect(effects.join(' ')).not.toMatch(/locale/);
      expect(text).toMatch(/useState\(\(\) =>\s+create(SignIn|Cashier)Flow\(/);
    },
  );

  it('the screen keeps no tokens of its own: secure storage is reached only through the refresher', () => {
    expect(signInScreenSource).toMatch(/createSignInFlow\(\{ call, refresher \}\)/);
    expect(signInScreenSource).toMatch(/createSessionRefresher\(\{ http, storage: secureStorage \}\)/);
    expect(signInScreenSource.match(/secureStorage/g)).toHaveLength(2); // import + refresher deps
    expect(signInScreenSource).not.toMatch(/expo-secure-store|SecureStore\./);
  });
});
