import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import { errorInfo, type ErrorInfo } from './error-info';
import type { SessionRefresher, StoredSession } from './refresh';
import { createStore } from './store';

/**
 * The sign-in screen's authentication lifecycle, kept free of React Native so it runs in unit
 * tests: configuration, session restore, the sign-in steps, sign-out and authenticated calls for
 * the signed-in screens. The language is presentation state held by the screen; it is not an input
 * here (only the phone challenge sends it, as the server's message language), so switching
 * language re-renders the screen without repeating or cancelling any of this work. Errors are kept
 * as codes and numbers (error-info.ts) and translated when rendered.
 *
 * The server decides every outcome; this only follows it (docs/decisions/0005, section 5).
 */
export type Method = 'google' | 'apple' | 'facebook';
export type Persona = { id: string; displayName: string; method: string; hasAccount: boolean };
export type Challenge = {
  challengeId: string;
  maskedPhone: string;
  resendAvailableAt: string;
  delivery: 'sent' | 'uncertain';
};
export type AuthConfig = { authMode: 'fake' | 'cognito' | 'disabled'; apiPhoneSignIn: boolean };
type Issued = {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  user: { displayName: string | null };
};
export type ApiError = { code?: string; retryAfterSeconds?: number; attemptsRemaining?: number };

/** One API call. Throws the API's error body, or `{ code: 'network' }` when nothing came back. */
export type ApiCall = <T>(method: string, path: string, body?: unknown, token?: string) => Promise<T>;

export type Step =
  | { kind: 'loading' }
  | { kind: 'start' }
  | { kind: 'personas'; personas: Persona[] }
  | { kind: 'code'; challenge: Challenge }
  | { kind: 'done'; session: StoredSession };

/**
 * After a sign-out the server did not confirm, or a refresh the server refused. Never says the
 * server ended a session unless it answered.
 */
export type Notice = 'signedOutUnconfirmed' | 'sessionEnded';

export interface SignInState {
  config: AuthConfig | null;
  configLoading: boolean;
  /** Why the configuration could not be read; the start step offers a retry. */
  configError: ErrorInfo | null;
  step: Step;
  phone: string;
  code: string;
  /** The last sign-in action's failure. */
  error: ErrorInfo | null;
  notice: Notice | null;
  busy: boolean;
}

export interface SignInDeps {
  call: ApiCall;
  loadSession(): Promise<StoredSession | null>;
  saveSession(session: StoredSession): Promise<void>;
  refresher: SessionRefresher;
}

export type SignInFlow = ReturnType<typeof createSignInFlow>;

export function createSignInFlow(deps: SignInDeps) {
  const store = createStore<SignInState>({
    config: null,
    configLoading: false,
    configError: null,
    step: { kind: 'loading' },
    phone: '',
    code: '',
    error: null,
    notice: null,
    busy: false,
  });
  const state = store.get;
  const update = (patch: Partial<SignInState>) => store.set({ ...state(), ...patch });
  let started = false;
  /**
   * Bumped when a signed-in session ends on this device (sign-out, or a refresh the server
   * refused). Work begun under an earlier value never changes the screen afterwards.
   */
  let epoch = 0;

  async function loadConfig() {
    update({ configLoading: true, configError: null });
    try {
      const config = await deps.call<AuthConfig>('GET', '/v1/auth/config');
      update({ config, configLoading: false });
    } catch (failure) {
      update({ configLoading: false, configError: errorInfo(failure) });
    }
  }

  /**
   * A stored session counts only if the server still accepts it: after a revocation (sign
   * out elsewhere, removed staff access does not end the session, but sign-out-all does)
   * the stored tokens are deleted.
   */
  async function restore(): Promise<Step | null> {
    const stored = await deps.loadSession().catch(() => null);
    if (!stored) return null;
    try {
      await deps.call('GET', '/v1/session', undefined, stored.accessToken);
      return { kind: 'done', session: stored };
    } catch (failure) {
      if ((failure as ApiError).code === 'network') return { kind: 'done', session: stored };
    }
    // Single flight, with lost-response handling (src/refresh.ts).
    const outcome = await deps.refresher.refresh();
    if (outcome.kind === 'ok') return { kind: 'done', session: outcome.session };
    if (outcome.kind === 'unavailable') return { kind: 'done', session: stored };
    return null;
  }

  /** One sign-in action at a time; its failure is kept as a code, not as text. */
  async function run(action: (begunIn: number) => Promise<void>) {
    if (state().busy) return;
    const begunIn = epoch;
    update({ busy: true, error: null, notice: null });
    try {
      await action(begunIn);
    } catch (failure) {
      if (begunIn === epoch) update({ error: errorInfo(failure) });
    } finally {
      if (begunIn === epoch) update({ busy: false });
    }
  }

  async function finish(issued: Issued, begunIn: number) {
    const session: StoredSession = {
      sessionId: issued.sessionId,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      displayName: issued.user.displayName,
    };
    if (begunIn !== epoch) return;
    await deps.saveSession(session);
    update({ code: '', step: { kind: 'done', session } });
  }

  /** The server refused this device's session: the stored tokens are already deleted. */
  function sessionEnded() {
    epoch += 1;
    update({ step: { kind: 'start' }, code: '', busy: false, error: null, notice: 'sessionEnded' });
    if (!state().config && !state().configLoading) void loadConfig();
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,

    /** Once per app start: configuration, then the stored session. */
    async start() {
      if (started) return;
      started = true;
      await loadConfig();
      const restored = await restore();
      update({ step: restored ?? { kind: 'start' } });
    },

    /** Read the sign-in configuration again, for example when the connection is back. */
    retryConfig() {
      if (!state().configLoading) void loadConfig();
    },

    setPhone(phone: string) {
      update({ phone });
    },

    setCode(value: string) {
      update({ code: toAsciiDigits(value).replace(/\D/g, '').slice(0, 6) });
    },

    choose(method: Method) {
      return run(async (begunIn) => {
        const { personas } = await deps.call<{ personas: Persona[] }>('GET', '/v1/auth/fake/personas');
        if (begunIn !== epoch) return;
        update({
          step: { kind: 'personas', personas: personas.filter((persona) => persona.method === method) },
        });
      });
    },

    signInAs(persona: Persona) {
      return run(async (begunIn) =>
        finish(
          await deps.call<Issued>('POST', '/v1/auth/sessions', {
            credential: `fake-${persona.id}`,
            client: 'mobile',
          }),
          begunIn,
        ),
      );
    },

    /** `locale` is the language of the WhatsApp message, read when the user asks for a code. */
    sendCode(locale: Locale) {
      return run(async (begunIn) => {
        const challenge = await deps.call<Challenge>('POST', '/v1/auth/phone/challenges', {
          phone: toAsciiDigits(state().phone),
          locale,
        });
        if (begunIn !== epoch) return;
        update({ step: { kind: 'code', challenge } });
      });
    },

    verify() {
      const { step, code } = state();
      if (step.kind !== 'code') return Promise.resolve();
      return run(async (begunIn) =>
        finish(
          await deps.call<Issued>('POST', `/v1/auth/phone/challenges/${step.challenge.challengeId}/verify`, {
            code,
            client: 'mobile',
          }),
          begunIn,
        ),
      );
    },

    /** Back to the start step; not while an action is pending, so its result cannot land later. */
    back() {
      if (!state().busy) update({ step: { kind: 'start' } });
    },

    /**
     * Local sign-out (unchanged semantics): ask the server to end the session, then delete the
     * stored tokens whatever it answered. Only the server's answer may say the session ended
     * there; otherwise the screen says that it could not confirm it.
     */
    async signOut() {
      const { step, busy } = state();
      if (step.kind !== 'done' || busy) return;
      epoch += 1;
      update({ busy: true, error: null, notice: null });
      let confirmed = true;
      try {
        await deps.call('DELETE', '/v1/session', undefined, step.session.accessToken);
      } catch (failure) {
        // `unauthenticated`: the server no longer has a live session for this token.
        confirmed = errorInfo(failure).code === 'unauthenticated';
      }
      try {
        await deps.refresher.discard();
      } catch (failure) {
        update({ busy: false, error: errorInfo(failure) });
        return;
      }
      update({
        step: { kind: 'start' },
        code: '',
        busy: false,
        notice: confirmed ? null : 'signedOutUnconfirmed',
      });
      if (!state().config && !state().configLoading) void loadConfig();
    },

    /**
     * Authenticated calls for the signed-in screens, with the current tokens: one coordinated
     * refresh on an expired access token, then one retry. A stable function, so the screens
     * that use it never restart when the tokens rotate.
     */
    async authed<T>(method: string, path: string): Promise<T> {
      const begunIn = epoch;
      const { step } = state();
      if (step.kind !== 'done') throw { code: 'unauthenticated' } satisfies ApiError;
      try {
        return await deps.call<T>(method, path, undefined, step.session.accessToken);
      } catch (failure) {
        if ((failure as ApiError).code !== 'session_expired' || begunIn !== epoch) throw failure;
        const outcome = await deps.refresher.refresh();
        if (begunIn !== epoch) throw { code: 'unauthenticated' } satisfies ApiError;
        if (outcome.kind === 'signed_out') {
          sessionEnded();
          throw failure;
        }
        if (outcome.kind !== 'ok') throw failure;
        update({ step: { kind: 'done', session: outcome.session } });
        return deps.call<T>(method, path, undefined, outcome.session.accessToken);
      }
    },
  };
}
