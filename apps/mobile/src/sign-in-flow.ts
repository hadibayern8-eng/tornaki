import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import { errorInfo, type ErrorInfo } from './error-info';
import type {
  RefreshOutcome,
  ServerSignOut,
  SessionRefresher,
  SignedOutReason,
  StoredSession,
  StoredState,
} from './refresh';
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
export type ApiError = {
  code?: string;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
  /** The HTTP status of the API's answer; absent when no answer arrived. */
  status?: number;
};

/**
 * One API call. Throws the API's error body, or `{ code: 'network' }` when nothing came back.
 * `headers` carries request metadata such as an operation's Idempotency-Key.
 */
export type ApiCall = <T>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  headers?: Record<string, string>,
  /** Aborts the request (its deadline passed): frees the connection; the answer counts as lost. */
  signal?: AbortSignal,
) => Promise<T>;

export type Step =
  | { kind: 'loading' }
  | { kind: 'start' }
  | { kind: 'personas'; personas: Persona[] }
  | { kind: 'code'; challenge: Challenge }
  | { kind: 'done'; session: StoredSession }
  /** Sign-out in progress: the signed-in screens are already closed. */
  | { kind: 'signingOut' }
  /**
   * A sign-out on this device has not finished: secure storage refused to delete the tokens, now
   * or before the app was last closed. Nothing signed-in is shown or allowed, and sign-in is not
   * offered; the screen offers to try again. `notice` is what to say once the tokens are gone.
   */
  | { kind: 'signOutFailed'; notice: Notice | null }
  /**
   * At start, secure storage could not be read, so an unfinished sign-out cannot be ruled out.
   * Nothing is restored and sign-in is not offered; the screen offers to try again.
   */
  | { kind: 'storageUnreadable' };

/**
 * `signedOutUnconfirmed`: signed out on this device, and the server did not confirm that the
 * session ended there. `signInAgain`: the session can no longer be used on this device (the
 * server refused its refresh token), so the user signs in again; it says nothing about the
 * server's side, which a refusal does not establish (ST-05). Only a 204 from DELETE /v1/session
 * confirms a revocation, and that needs no notice (owner decisions 31 and 36).
 */
export type Notice = 'signedOutUnconfirmed' | 'signInAgain';

/** What the screen says after a sign-out; a confirmed revocation needs no notice. */
const SIGN_OUT_NOTICE: Record<ServerSignOut, Notice | null> = {
  revoked: null,
  refused: 'signedOutUnconfirmed',
  unconfirmed: 'signedOutUnconfirmed',
};

/** What the screen says when a refresh ended the session on this device. */
const ENDED_NOTICE: Record<SignedOutReason, Notice> = {
  refused: 'signInAgain',
  orphaned: 'signedOutUnconfirmed',
  superseded: 'signedOutUnconfirmed',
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

/**
 * No number and no code. Both belong to the customer signing in: they end with the sign-in, with
 * the session on this device and when the number entry is left, so the next person never sees them
 * (owner decisions 64A and 64B).
 */
const NOTHING_ENTERED = { phone: '', code: '' } satisfies Partial<SignInState>;

export type SignInFlow = ReturnType<typeof createSignInFlow>;

export function createSignInFlow(deps: SignInDeps) {
  const store = createStore<SignInState>({
    config: null,
    configLoading: false,
    configError: null,
    step: { kind: 'loading' },
    ...NOTHING_ENTERED,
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

  /** Where a session that ended on this device leaves the screen. */
  function endedStep(notice: Notice | null): { step: Step; notice: Notice | null } {
    return deps.refresher.clearPending()
      ? { step: { kind: 'signOutFailed', notice }, notice: null }
      : { step: { kind: 'start' }, notice };
  }

  /**
   * At start. An unfinished sign-out on this device is resolved first (refresh.ts): its tokens
   * are never restored. A stored session then counts only if the server still accepts it: after
   * a revocation (sign out elsewhere, removed staff access does not end the session, but
   * sign-out-all does) the stored tokens are deleted.
   */
  async function restore(): Promise<{ step: Step; notice: Notice | null }> {
    const found = await deps.refresher.current().catch((): StoredState => ({ kind: 'unreadable' }));
    if (found.kind === 'none') return { step: { kind: 'start' }, notice: null };
    if (found.kind === 'cleanupPending')
      return { step: { kind: 'signOutFailed', notice: null }, notice: null };
    if (found.kind === 'unreadable') return { step: { kind: 'storageUnreadable' }, notice: null };
    const stored = found.session;
    const done = (session: StoredSession) => ({ step: { kind: 'done', session } as Step, notice: null });
    try {
      await deps.call('GET', '/v1/session', undefined, stored.accessToken);
      return done(stored);
    } catch (failure) {
      if ((failure as ApiError).code === 'network') return done(stored);
    }
    // Single flight, with lost-response handling (src/refresh.ts).
    const outcome = await deps.refresher.refresh();
    if (outcome.kind === 'ok') return done(outcome.session);
    if (outcome.kind === 'unavailable') return done(stored);
    return endedStep(ENDED_NOTICE[outcome.reason]);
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
    update({ ...NOTHING_ENTERED, step: { kind: 'done', session } });
  }

  /** Back to the start step after the session ended on this device. */
  function leave(notice: Notice | null) {
    update({ ...NOTHING_ENTERED, step: { kind: 'start' }, busy: false, error: null, notice });
    if (!state().config && !state().configLoading) void loadConfig();
  }

  /**
   * A refresh ended this device's session; the refresher has already recorded that durably and
   * asked secure storage to delete the tokens. Nothing here claims the server ended it.
   */
  function endedOnDevice(outcome: Extract<RefreshOutcome, { kind: 'signed_out' }>) {
    epoch += 1;
    const { step, notice } = endedStep(ENDED_NOTICE[outcome.reason]);
    if (step.kind === 'signOutFailed') {
      update({ ...NOTHING_ENTERED, step, busy: false, error: null, notice });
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
      update(await restore());
    },

    /** Secure storage could not be read at start: read it again (never restores on a failure). */
    async retryRestore() {
      const { step, busy } = state();
      if (step.kind !== 'storageUnreadable' || busy) return;
      update({ busy: true });
      update({ ...(await restore()), busy: false });
    },

    /** Read the sign-in configuration again, for example when the connection is back. */
    retryConfig() {
      if (!state().configLoading) void loadConfig();
    },

    /** Not while a request is pending: the number shown is the number that was sent. */
    setPhone(phone: string) {
      const { step, busy } = state();
      if (step.kind === 'start' && !busy) update({ phone });
    },

    /** For the open challenge only, and not while a request is pending. */
    setCode(value: string) {
      const { step, busy } = state();
      if (step.kind !== 'code' || busy) return;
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
        // A code belongs to one challenge: this one starts without any.
        update({ step: { kind: 'code', challenge }, code: '' });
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

    /**
     * Back to the start step; not while an action is pending, so its result cannot land later. The
     * failure of the step that is left stays behind with it (owner decision 64), and so does a code:
     * its challenge is abandoned. From the code the number stays, for correction; from anywhere else
     * it is abandoned too, so the next person never sees it (owner decision 64B, D2).
     */
    back() {
      const { step, busy, phone } = state();
      if (busy) return;
      update({
        ...NOTHING_ENTERED,
        phone: step.kind === 'code' ? phone : '',
        step: { kind: 'start' },
        error: null,
      });
    },

    /**
     * Sign this device out (owner decision 31). The signed-in screens close at once and no
     * authenticated work starts or lands afterwards; the refresher then revokes the session on
     * the server within a deadline and deletes the tokens whatever the server answered (refresh.ts),
     * having recorded the sign-out in secure storage first, so closing the app cannot undo it.
     * Without a notice only when the server confirmed the revocation (204).
     */
    async signOut() {
      const { step, busy } = state();
      if (step.kind !== 'done' || busy) return;
      epoch += 1;
      update({ ...NOTHING_ENTERED, step: { kind: 'signingOut' }, busy: true, error: null, notice: null });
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
     * refresh on an expired access token, then one retry with the same headers (so the same
     * operation's Idempotency-Key). A stable function, so the screens that use it never restart
     * when the tokens rotate.
     */
    async authed<T>(
      method: string,
      path: string,
      headers?: Record<string, string>,
      body?: unknown,
      signal?: AbortSignal,
    ): Promise<T> {
      const begunIn = epoch;
      const { step } = state();
      if (step.kind !== 'done') throw { code: 'unauthenticated' } satisfies ApiError;
      try {
        return await deps.call<T>(method, path, body, step.session.accessToken, headers, signal);
      } catch (failure) {
        if ((failure as ApiError).code !== 'session_expired' || begunIn !== epoch) throw failure;
        const outcome = await deps.refresher.refresh();
        if (begunIn !== epoch) throw { code: 'unauthenticated' } satisfies ApiError;
        if (outcome.kind === 'signed_out') {
          endedOnDevice(outcome);
          throw failure;
        }
        if (outcome.kind !== 'ok') throw failure;
        update({ step: { kind: 'done', session: outcome.session } });
        // Abandoned while the tokens were refreshed: the new tokens are kept, the request is not sent again.
        if (signal?.aborted) throw failure;
        return deps.call<T>(method, path, body, outcome.session.accessToken, headers, signal);
      }
    },
  };
}
