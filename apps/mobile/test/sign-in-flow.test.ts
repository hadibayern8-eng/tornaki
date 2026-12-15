import { describe, expect, it } from 'vitest';
import { CATALOGS, type Locale } from '@tornaki/i18n';
import { describeError } from '../src/error-info';
import { createSessionRefresher, type Http, type StoredSession } from '../src/refresh';
import { createSignInFlow, type ApiCall, type SignInState } from '../src/sign-in-flow';
import cashierTilesSource from '../src/CashierTiles.tsx?raw';
import signInScreenSource from '../src/SignInScreen.tsx?raw';

/**
 * The sign-in lifecycle behind SignInScreen (decision 30): a language switch keeps every step and
 * sends nothing; errors are kept as codes and translated when shown; sign-out with the API
 * unreachable ends in a usable start screen; late answers never revive an ended session.
 * React Native component tests arrive with their runner in phase 04 (docs/decisions/0004), so
 * the screen's wiring is guarded structurally below and observed on the Android emulator.
 */
type Reply = { status: number; body: unknown };

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

class FakeApi {
  online = true;
  /** Every request that left the app, as "METHOD path". */
  requests: string[] = [];
  /** Hold the answer to the next request with this key until released. */
  held = new Map<string, Promise<void>>();
  generation = 0;
  access = 'tka_0';
  refreshToken = 'tkr_0';
  accessExpired = false;
  revoked = false;
  attemptsRemaining = 4;
  challengeLocales: string[] = [];

  hold(key: string) {
    const gate = deferred();
    this.held.set(key, gate.promise);
    return gate.release;
  }

  count(key: string) {
    return this.requests.filter((request) => request === key).length;
  }

  private async exchange(method: string, path: string, body: unknown, token?: string): Promise<Reply> {
    const key = `${method} ${path}`;
    this.requests.push(key);
    const gate = this.held.get(key);
    if (gate) {
      this.held.delete(key);
      await gate;
    }
    await Promise.resolve();
    if (!this.online) throw new Error('offline');
    return this.respond(method, path, body, token);
  }

  private authorize(token?: string): Reply | null {
    if (this.revoked || token !== this.access) return { status: 401, body: { code: 'unauthenticated' } };
    if (this.accessExpired) return { status: 401, body: { code: 'session_expired' } };
    return null;
  }

  private issue(): Reply {
    this.revoked = false;
    this.accessExpired = false;
    return {
      status: 201,
      body: {
        sessionId: 's-1',
        accessToken: this.access,
        refreshToken: this.refreshToken,
        user: { displayName: 'Synthetic Cashier A' },
      },
    };
  }

  private respond(method: string, path: string, body: unknown, token?: string): Reply {
    const key = `${method} ${path}`;
    if (key === 'GET /v1/auth/config')
      return { status: 200, body: { authMode: 'fake', apiPhoneSignIn: true } };
    if (key === 'GET /v1/auth/fake/personas') {
      return {
        status: 200,
        body: {
          personas: [
            { id: 'cashier-a', displayName: 'Synthetic Cashier A', method: 'google', hasAccount: true },
          ],
        },
      };
    }
    if (key === 'POST /v1/auth/sessions') return this.issue();
    if (key === 'POST /v1/auth/phone/challenges') {
      this.challengeLocales.push((body as { locale: string }).locale);
      return {
        status: 201,
        body: {
          challengeId: 'ch-1',
          maskedPhone: '+961•••••01',
          resendAvailableAt: '2026-12-15T10:01:00Z',
          delivery: 'sent',
        },
      };
    }
    if (key === 'POST /v1/auth/phone/challenges/ch-1/verify') {
      if ((body as { code: string }).code === '123456') return this.issue();
      this.attemptsRemaining -= 1;
      return { status: 400, body: { code: 'invalid_code', attemptsRemaining: this.attemptsRemaining } };
    }
    if (key === 'POST /v1/auth/sessions/refresh') {
      if (this.revoked || (body as { refreshToken: string }).refreshToken !== this.refreshToken) {
        return { status: 401, body: { code: 'unauthenticated' } };
      }
      this.generation += 1;
      this.access = `tka_${this.generation}`;
      this.refreshToken = `tkr_${this.generation}`;
      this.accessExpired = false;
      return { status: 200, body: { accessToken: this.access, refreshToken: this.refreshToken } };
    }
    const denied = this.authorize(token);
    if (denied) return denied;
    if (key === 'GET /v1/session') return { status: 200, body: {} };
    if (key === 'DELETE /v1/session') {
      this.revoked = true;
      return { status: 204, body: {} };
    }
    if (key === 'GET /v1/me/assignments') return { status: 200, body: { assignments: [] } };
    return { status: 404, body: { code: 'not_found' } };
  }

  /** The screen's call(): API errors are thrown as their body, a lost connection as `network`. */
  call: ApiCall = async <T>(method: string, path: string, body?: unknown, token?: string) => {
    let reply: Reply;
    try {
      reply = await this.exchange(method, path, body, token);
    } catch {
      throw { code: 'network' };
    }
    if (reply.status >= 400) throw reply.body;
    return reply.body as T;
  };

  /** The refresher's transport. */
  http: Http = async (method, path, { body, token }) => this.exchange(method, path, body, token);
}

function setup(options: { stored?: boolean; online?: boolean } = {}) {
  const api = new FakeApi();
  api.online = options.online ?? true;
  let stored: StoredSession | null = options.stored
    ? {
        sessionId: 's-1',
        accessToken: api.access,
        refreshToken: api.refreshToken,
        displayName: 'Synthetic Cashier A',
      }
    : null;
  const storage = {
    load: async () => stored,
    save: async (session: StoredSession) => {
      stored = session;
    },
    clear: async () => {
      stored = null;
    },
  };
  const refresher = createSessionRefresher({ http: api.http, ...storage });
  const flow = createSignInFlow({
    call: api.call,
    loadSession: storage.load,
    saveSession: storage.save,
    refresher,
  });
  return { api, flow, stored: () => stored };
}

/**
 * What SignInScreen shows for this state in one language: every translated line comes from the
 * state and the locale only (the screen's `notice`, `error` and `configError` lines).
 */
function shown(state: SignInState, locale: Locale): string[] {
  const lines: string[] = [];
  if (state.notice) {
    lines.push(
      CATALOGS[locale][
        state.notice === 'sessionEnded' ? 'signIn.sessionEnded' : 'signIn.signedOut.unconfirmed'
      ],
    );
  }
  if (state.error) lines.push(describeError(locale, state.error));
  if (state.step.kind === 'start' && !state.config && !state.configLoading) {
    lines.push(
      describeError(locale, state.configError ?? { code: 'network' }),
      CATALOGS[locale]['signIn.retry'],
    );
  }
  return lines;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
    const release = api.hold('POST /v1/auth/phone/challenges');
    const pending = flow.sendCode('ar');
    expect(flow.getState()).toMatchObject({ busy: true, step: { kind: 'start' } });
    // A second press while busy (or a re-render in English) sends nothing.
    await flow.sendCode('en');
    release();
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

    await flow.signInAs({
      id: 'cashier-a',
      displayName: 'Synthetic Cashier A',
      method: 'google',
      hasAccount: true,
    });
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
    const release = api.hold('POST /v1/auth/phone/challenges/ch-1/verify');
    const pending = flow.verify();
    flow.back();
    expect(flow.getState().step.kind).toBe('code');
    release();
    await pending;
    expect(flow.getState().step.kind).toBe('done');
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
    const release = api.hold('POST /v1/auth/phone/challenges/ch-1/verify');
    const pending = flow.verify(); // requested in English
    release(); // the user switched to Arabic meanwhile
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
    await settle();

    expect(stored()).toBeNull();
    const state = flow.getState();
    expect(state.step).toEqual({ kind: 'start' });
    expect(state.notice).toBe('signedOutUnconfirmed');
    expect(shown(state, 'en')).toEqual([
      'You are signed out on this device, but Tornaki could not confirm that the session ended on its servers.',
      'We cannot reach Tornaki. Check your connection and try again.',
      'Try again',
    ]);
    expect(shown(state, 'ar')[1]).toBe(CATALOGS.ar['error.network']);
    // The server was not told; nothing says it was.
    expect(api.revoked).toBe(false);

    api.online = true;
    flow.retryConfig();
    await settle();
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
    expect(api.revoked).toBe(true);
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({
      step: { kind: 'start' },
      notice: null,
      error: null,
      config: { authMode: 'fake' },
    });
  });
});

describe('sign-in flow: session lifecycle and late answers', () => {
  it('refreshes an expired access token with a stable call function and keeps the screen', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    const authed = flow.authed;
    api.accessExpired = true;
    await flow.authed('GET', '/v1/me/assignments');
    expect(flow.authed).toBe(authed);
    expect(api.count('POST /v1/auth/sessions/refresh')).toBe(1);
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { accessToken: 'tka_1' } });
    expect(stored()?.refreshToken).toBe('tkr_1');
  });

  it('a refresh still in flight at sign-out restores neither the tokens nor the signed-in screen', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.accessExpired = true;
    const release = api.hold('POST /v1/auth/sessions/refresh');
    const call = flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await settle();
    await flow.signOut();
    release();
    expect(await call).toEqual({ code: 'unauthenticated' });
    await settle();
    expect(stored()).toBeNull();
    expect(flow.getState().step).toEqual({ kind: 'start' });
  });

  it('a refresh the server refuses ends the session on this device and says so', async () => {
    const { api, flow, stored } = setup({ stored: true });
    await flow.start();
    api.accessExpired = true;
    api.refreshToken = 'tkr_elsewhere';
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'session_expired' });
    expect(stored()).toBeNull();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'sessionEnded' });
    expect(shown(flow.getState(), 'ar')).toEqual([CATALOGS.ar['signIn.sessionEnded']]);
  });

  it('refuses authenticated calls once signed out', async () => {
    const { flow } = setup({ stored: true });
    await flow.start();
    await flow.signOut();
    await expect(flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'unauthenticated' });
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
      expect(effects).toEqual(['flow']);
      expect(text).toMatch(/useState\(\(\) => create(SignIn|Cashier)Flow\(/);
    },
  );
});
