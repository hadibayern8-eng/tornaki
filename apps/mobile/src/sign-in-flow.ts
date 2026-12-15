import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import { errorInfo, type ErrorInfo } from './error-info';
import type { RefreshOutcome, ServerSignOut, SessionRefresher, StoredSession } from './refresh';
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
  | { kind: 'done'; session: StoredSession }
  /** Sign-out in progress: the signed-in screens are already closed. */
  | { kind: 'signingOut' }
  /**
   * Secure storage refused to delete the tokens. Nothing signed-in is shown or allowed; the
   * screen offers to try again. `notice` is what to say once the tokens are gone.
   */
  | { kind: 'signOutFailed'; notice: Notice | null };

/**
 * `signedOutUnconfirmed`: signed out on this device, and the server did not confirm that the
 * session ended there. `sessionEnded`: the server refused the session's refresh token, so it has
 * ended. Never says the server ended a session unless it answered (owner decision 31).
 */
export type Notice = 'signedOutUnconfirmed' | 'sessionEnded';

/** What the screen says after a sign-out; a confirmed revocation needs no notice. */
const SIGN_OUT_NOTICE: Record<ServerSignOut, Notice | null> = {
  revoked: null,
  ended: 'sessionEnded',
  unconfirmed: 'signedOutUnconfirmed',
};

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
  /** The only owner of the stored tokens: every read, write and delete goes through it. */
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
    const stored = await deps.refresher.current().catch(() => null);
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
    await deps.refresher.adopt(session);
    update({ code: '', step: { kind: 'done', session } });
  }

  /** Back to the start step after the session ended on this device. */
  function leave(notice: Notice | null) {
    update({ step: { kind: 'start' }, code: '', busy: false, error: null, notice });
    if (!state().config && !state().configLoading) void loadConfig();
  }

  /**
   * A refresh ended this device's session; the refresher has already asked secure storage to
   * delete the tokens. Only a refusal from the server says the session ended there.
   */
  function sessionEnded(outcome: Extract<RefreshOutcome, { kind: 'signed_out' }>) {
    epoch += 1;
    const notice: Notice = outcome.reason === 'refused' ? 'sessionEnded' : 'signedOutUnconfirmed';
    if (deps.refresher.clearPending()) {
      update({ step: { kind: 'signOutFailed', notice }, code: '', busy: false, error: null, notice: null });
      return;
    }
    leave(notice);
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
     * Sign this device out (owner decision 31). The signed-in screens close at once and no
     * authenticated work starts or lands afterwards; the refresher then revokes the session on
     * the server within a deadline and deletes the tokens whatever the server answered (refresh.ts).
     * The screen says the server ended the session only when it answered so.
     */
    async signOut() {
      const { step, busy } = state();
      if (step.kind !== 'done' || busy) return;
      epoch += 1;
      update({ step: { kind: 'signingOut' }, code: '', busy: true, error: null, notice: null });
      const result = await deps.refresher.signOut();
      const notice = SIGN_OUT_NOTICE[result.server];
      if (!result.localCleared) {
        update({ step: { kind: 'signOutFailed', notice }, busy: false });
        return;
      }
      leave(notice);
    },

    /** After secure storage refused to delete the tokens: try once more. */
    async retrySignOut() {
      const { step, busy } = state();
      if (step.kind !== 'signOutFailed' || busy) return;
      update({ busy: true });
      if (await deps.refresher.retryClear()) leave(step.notice);
      else update({ busy: false });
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
          sessionEnded(outcome);
          throw failure;
        }
        if (outcome.kind !== 'ok') throw failure;
        update({ step: { kind: 'done', session: outcome.session } });
        return deps.call<T>(method, path, undefined, outcome.session.accessToken);
      }
    },
  };
}
