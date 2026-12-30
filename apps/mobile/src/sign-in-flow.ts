import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import { readClocks, type ClockReading } from './clocks';
import { errorInfo, type ErrorInfo } from './error-info';
import type {
  RefreshOutcome,
  ServerSignOut,
  SessionRefresher,
  SignedOutReason,
  StoredSession,
  StoredState,
} from './refresh';
import { inTime, REQUEST_MS, withDeadline } from './request-deadline';
import {
  isLimited,
  readChallenge,
  standingAfterCheck,
  standingAfterResend,
  type Challenge,
  type CodeStanding,
} from './sign-in/challenge';
import {
  behindCode,
  countryWith,
  DEFAULT_COUNTRY,
  type CountryOrigin,
  type PhoneCountry,
} from './sign-in/countries';
import { waitAfterCode, waitAfterRefusal, waitLeft, type Wait } from './sign-in/resend-wait';
import { createStore } from './store';

export type { Challenge } from './sign-in/challenge';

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
   * Tokens nobody may use are still to be deleted: secure storage refused, now or before the app was
   * last closed. Nothing signed-in is shown or allowed, and sign-in is not offered; the screen offers
   * to finish the cleanup. `notice` is what to say once the tokens are gone.
   */
  | { kind: 'cleanup'; cause: CleanupCause; notice: Notice | null }
  /**
   * At start, secure storage could not be read, so an unfinished sign-out cannot be ruled out.
   * Nothing is restored and sign-in is not offered; the screen offers to try again.
   */
  | { kind: 'storageUnreadable' };

/**
 * What left the tokens behind (owner decision 71B, C3-04): a new sign-in or a renewed session that this device
 * could not save, or the customer's own sign-out. `other` is everything else, and above all a cleanup found at the
 * start of the app: what is stored does not tell its cause, so none is named.
 */
export type CleanupCause = 'signIn' | 'refresh' | 'signOut' | 'other';

/**
 * `signedOutUnconfirmed`: signed out on this device, and the server did not confirm that the
 * session ended there. `signInAgain`: the session can no longer be used on this device (the
 * server refused its refresh token), so the user signs in again; it says nothing about the
 * server's side, which a refusal does not establish (ST-05). `sessionNotSaved`: this device could not
 * keep the renewed session, which says nothing about the server's side either. Only a 204 from DELETE /v1/session
 * confirms a revocation, and that needs no notice (owner decisions 31 and 36). `methodRemoved`: the server confirmed
 * that the sign-in method of this session was removed, which ends the session. `removalUnknown`: the session ended
 * while nobody knew whether a removal had been made; it names no cause (owner decision 78).
 */
export type Notice =
  'signedOutUnconfirmed' | 'signInAgain' | 'sessionNotSaved' | 'methodRemoved' | 'removalUnknown';
/** What the signed-in pages may know about the end of their session. */
export type EndingNotice = Extract<Notice, 'methodRemoved' | 'removalUnknown'>;
export interface SessionEnding {
  /** The server confirmed that it ended this session. */
  ended: (notice: EndingNotice) => void;
  /** What to say if it turns out to have ended. */
  expect: (notice: EndingNotice | null) => void;
}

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
  unsaved: 'sessionNotSaved',
  superseded: 'signedOutUnconfirmed',
};

export interface SignInState {
  config: AuthConfig | null;
  configLoading: boolean;
  /** Why the configuration could not be read; the start step offers a retry. */
  configError: ErrorInfo | null;
  step: Step;
  phone: string;
  /** Whose prefix a number typed without one gets. A number typed with its own chooses its country itself. */
  country: PhoneCountry;
  /** Who put that country there. Like the country it belongs to the number, and is not kept. */
  countryFrom: CountryOrigin;
  code: string;
  /** What is known about the code asked for, and how long until another may be. */
  standing: CodeStanding;
  wait: Wait | null;
  /** The last sign-in action's failure. */
  error: ErrorInfo | null;
  notice: Notice | null;
  busy: boolean;
  /** The action in progress asks for another code. */
  resending: boolean;
}

export interface SignInDeps {
  call: ApiCall;
  /** The only owner of the stored tokens: every read, write and delete goes through it. */
  refresher: SessionRefresher;
  clocks?: () => ClockReading;
}

/** A code belongs to one challenge: each one starts without any. */
const NEW_CODE = { code: '', standing: 'open', wait: null } satisfies Partial<SignInState>;

/**
 * No number and no code. Both belong to the customer signing in: they end with the sign-in, with
 * the session on this device and when the number entry is left, so the next person never sees them
 * (owner decisions 64A and 64B).
 */
const NOTHING_ENTERED = {
  phone: '',
  country: DEFAULT_COUNTRY,
  countryFrom: 'default',
  ...NEW_CODE,
} satisfies Partial<SignInState>;

const CHALLENGES = '/v1/auth/phone/challenges';

/** The server did not take the access token, so it did nothing. Any other refusal is an operation's own. */
const accessRefused = ({ code }: ApiError): boolean =>
  code === 'session_expired' || code === 'unauthenticated';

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
    resending: false,
  });
  const clocks = deps.clocks ?? readClocks;
  const state = store.get;
  const update = (patch: Partial<SignInState>) => store.set({ ...state(), ...patch });
  let started = false;
  /**
   * Bumped when a signed-in session ends on this device (sign-out, or a refresh the server
   * refused). Work begun under an earlier value never changes the screen afterwards.
   */
  let epoch = 0;
  /** What to say if the server refuses this session from now on. It ends with the session. */
  let expected: EndingNotice | null = null;

  /** Every request before the signed-in area has a deadline: past it, its answer counts as lost. */
  const ask = <T>(method: string, path: string, body?: unknown, token?: string): Promise<T> =>
    withDeadline(
      (...[verb, to, headers, content, signal]) => deps.call(verb, to, content, token, headers, signal),
      () => REQUEST_MS,
    )<T>(method, path, undefined, body);

  async function loadConfig() {
    update({ configLoading: true, configError: null });
    try {
      const config = await ask<AuthConfig>('GET', '/v1/auth/config');
      update({ config, configLoading: false });
    } catch (failure) {
      update({ configLoading: false, configError: errorInfo(failure) });
    }
  }

  /** Where a session that a refresh ended on this device leaves the screen. */
  function endedStep(reason: SignedOutReason): { step: Step; notice: Notice | null } {
    const notice = (reason === 'refused' && expected) || ENDED_NOTICE[reason];
    if (!deps.refresher.clearPending()) return { step: { kind: 'start' }, notice };
    const cause: CleanupCause = reason === 'unsaved' ? 'refresh' : 'other';
    return { step: { kind: 'cleanup', cause, notice }, notice: null };
  }

  /**
   * At start. An unfinished sign-out on this device is resolved first (refresh.ts): its tokens
   * are never restored. A stored session then counts only if the server still accepts it: after
   * a revocation (sign out elsewhere, removed staff access does not end the session, but
   * sign-out-all does) the stored tokens are deleted.
   *
   * No wait here is without end: storage that does not answer counts as unreadable, and a server that does
   * not as unreachable. Neither ever counts as signed out.
   */
  async function restore(): Promise<{ step: Step; notice: Notice | null }> {
    const unreadable: StoredState = { kind: 'unreadable' };
    const found = await inTime(
      deps.refresher.current().catch(() => unreadable),
      REQUEST_MS,
      unreadable,
    );
    if (found.kind === 'none') return { step: { kind: 'start' }, notice: null };
    if (found.kind === 'cleanupPending')
      return { step: { kind: 'cleanup', cause: 'other', notice: null }, notice: null };
    if (found.kind === 'unreadable') return { step: { kind: 'storageUnreadable' }, notice: null };
    const stored = found.session;
    const done = (session: StoredSession) => ({ step: { kind: 'done', session } as Step, notice: null });
    try {
      await ask('GET', '/v1/session', undefined, stored.accessToken);
      return done(stored);
    } catch (failure) {
      if ((failure as ApiError).code === 'network') return done(stored);
    }
    // Single flight, with lost-response handling (src/refresh.ts).
    const refreshing = deps.refresher.refresh();
    const outcome = await inTime(refreshing, REQUEST_MS, null);
    if (!outcome) void refreshing.then(refreshedLate);
    if (outcome?.kind === 'ok') return done(outcome.session);
    if (!outcome || outcome.kind === 'unavailable') return done(stored);
    return endedStep(outcome.reason);
  }

  /** The refresh the start no longer waited for has ended, while its session is still the one shown. */
  function refreshedLate(outcome: RefreshOutcome) {
    if (epoch !== 0 || state().step.kind !== 'done') return;
    if (outcome.kind === 'ok') update({ step: { kind: 'done', session: outcome.session } });
    if (outcome.kind === 'signed_out') endedOnDevice(outcome);
  }

  /** Asks for a code for the number entered, and reads the answer. */
  async function requestCode(locale: Locale, replaced: Challenge | null): Promise<Partial<SignInState>> {
    const { phone, country } = state();
    const sent = clocks();
    const answer = await ask<unknown>('POST', CHALLENGES, {
      phone: toAsciiDigits(phone),
      country,
      locale,
    });
    const challenge = readChallenge(answer, replaced);
    return {
      ...NEW_CODE,
      step: { kind: 'code', challenge },
      wait: waitAfterCode(challenge.resendAvailableAt, sent, clocks()),
    };
  }

  /** One sign-in action at a time; its failure is kept as a code, not as text. */
  async function run(action: (begunIn: number) => Promise<void>, resending = false) {
    if (state().busy) return;
    const begunIn = epoch;
    update({ busy: true, resending, error: null, notice: null });
    try {
      await action(begunIn);
    } catch (failure) {
      if (begunIn === epoch) update({ error: errorInfo(failure) });
    } finally {
      if (begunIn === epoch) update({ busy: false, resending: false });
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
    try {
      await deps.refresher.adopt(session);
    } catch {
      // Not kept, so nobody is signed in: what a restart would not find is never shown as a session.
      if (begunIn !== epoch) return;
      if (!deps.refresher.clearPending()) throw { code: 'sign_in_not_kept' } satisfies ApiError;
      update({ ...NOTHING_ENTERED, step: { kind: 'cleanup', cause: 'signIn', notice: null } });
      return;
    }
    update({ ...NOTHING_ENTERED, step: { kind: 'done', session } });
  }

  /** Back to the start step after the session ended on this device. */
  function leave(notice: Notice | null) {
    expected = null;
    update({ ...NOTHING_ENTERED, step: { kind: 'start' }, busy: false, error: null, notice });
    if (!state().config && !state().configLoading) void loadConfig();
  }

  /**
   * A refresh ended this device's session; the refresher has already recorded that durably and
   * asked secure storage to delete the tokens. Nothing here claims the server ended it.
   */
  function endedOnDevice(outcome: Extract<RefreshOutcome, { kind: 'signed_out' }>) {
    epoch += 1;
    const { step, notice } = endedStep(outcome.reason);
    if (step.kind === 'cleanup') {
      expected = null;
      update({ ...NOTHING_ENTERED, step, busy: false, error: null, notice });
      return;
    }
    leave(notice);
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,

    /** Once per app start: the configuration and the stored session, neither waiting for the other. */
    async start() {
      if (started) return;
      started = true;
      await Promise.all([loadConfig(), restore().then(update)]);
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
      const { step, busy, country, countryFrom } = state();
      if (step.kind === 'start' && !busy) update({ phone, ...countryWith(phone, country, countryFrom) });
    },

    /**
     * The country somebody chose, also when it stood there already. What was typed stays, but for another prefix,
     * which the chosen one replaces.
     */
    setCountry(country: PhoneCountry) {
      const { step, busy, phone } = state();
      if (step.kind !== 'start' || busy) return;
      update({ country, countryFrom: 'chosen', phone: behindCode(phone, country), error: null });
    },

    /** For the open challenge only, and not while a request is pending. */
    setCode(value: string) {
      const { step, busy, standing } = state();
      if (step.kind !== 'code' || busy || standing !== 'open') return;
      update({ code: toAsciiDigits(value).replace(/\D/g, '').slice(0, 6) });
    },

    choose(method: Method) {
      return run(async (begunIn) => {
        const { personas } = await ask<{ personas: Persona[] }>('GET', '/v1/auth/fake/personas');
        if (begunIn !== epoch) return;
        update({
          step: { kind: 'personas', personas: personas.filter((persona) => persona.method === method) },
        });
      });
    },

    signInAs(persona: Persona) {
      return run(async (begunIn) =>
        finish(
          await ask<Issued>('POST', '/v1/auth/sessions', {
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
        const opened = await requestCode(locale, null);
        if (begunIn === epoch) update(opened);
      });
    },

    /**
     * Another code for the same number, only when the customer asks (owner decision 70, D7). The endpoint
     * offers no way to repeat a request or to ask what became of it, so a lost answer is never repeated by
     * itself: the earlier code is then given up, and the next request is again the customer's.
     */
    resendCode(locale: Locale) {
      const { step, wait } = state();
      if (step.kind !== 'code' || waitLeft(wait, clocks()) > 0) return Promise.resolve();
      return run(async (begunIn) => {
        const sent = clocks();
        try {
          const opened = await requestCode(locale, step.challenge);
          if (begunIn === epoch) update(opened);
        } catch (failure) {
          if (begunIn !== epoch) return;
          const standing = standingAfterResend(failure, state().standing);
          const seconds = (failure as ApiError).retryAfterSeconds;
          update({
            standing,
            code: standing === 'open' ? state().code : '',
            // Without an answer the server may have counted the request from the moment it left.
            wait: waitAfterRefusal(seconds, seconds === undefined ? sent : clocks()),
          });
          throw isLimited(failure) ? { code: 'resend_limited' } : failure;
        }
      }, true);
    },

    verify() {
      const { step, code, standing } = state();
      if (step.kind !== 'code' || standing !== 'open') return Promise.resolve();
      return run(async (begunIn) => {
        const path = `${CHALLENGES}/${step.challenge.challengeId}/verify`;
        const issued = await ask<Issued>('POST', path, { code, client: 'mobile' }).catch(
          (failure: ApiError) => {
            if (begunIn === epoch) update({ standing: standingAfterCheck(failure.code) });
            throw failure;
          },
        );
        await finish(issued, begunIn);
      });
    },

    /**
     * Back to the start step; not while an action is pending, so its result cannot land later. The
     * failure of the step that is left stays behind with it (owner decision 64), and so does a code:
     * its challenge is abandoned. From the code the number stays, for correction; from anywhere else
     * it is abandoned too, so the next person never sees it (owner decision 64B, D2).
     */
    back() {
      const { step, busy, phone, country, countryFrom } = state();
      if (busy) return;
      update({
        ...NOTHING_ENTERED,
        ...(step.kind === 'code' ? { phone, country, countryFrom } : {}),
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
      const notice = (result.server === 'refused' && expected) || SIGN_OUT_NOTICE[result.server];
      if (!result.localCleared) {
        expected = null;
        update({ step: { kind: 'cleanup', cause: 'signOut', notice }, busy: false });
        return;
      }
      leave(notice);
    },

    /** What to say if the server refuses this session from now on; null when there is nothing special to say. */
    expectEnd(notice: EndingNotice | null) {
      if (state().step.kind === 'done') expected = notice;
    },

    /**
     * The server confirmed that this session is over, because its sign-in method was removed (owner decision 78). The
     * signed-in screens close at once, and the tokens are deleted as at every ending. Nothing is asked of the server:
     * it would refuse, and that refusal would read as a sign-out that could not be confirmed (C43-F13).
     */
    async endedByServer(notice: EndingNotice) {
      if (state().step.kind !== 'done') return;
      epoch += 1;
      expected = null;
      update({ ...NOTHING_ENTERED, step: { kind: 'signingOut' }, busy: true, error: null, notice: null });
      if (await deps.refresher.endedByServer()) leave(notice);
      else update({ step: { kind: 'cleanup', cause: 'other', notice }, busy: false });
    },

    /** After secure storage refused to delete the tokens: try once more. It asks the server nothing. */
    async retryCleanup() {
      const { step, busy } = state();
      if (step.kind !== 'cleanup' || busy) return;
      update({ busy: true });
      if (await deps.refresher.retryClear()) leave(step.notice);
      else update({ busy: false });
    },

    /**
     * Authenticated calls for the signed-in screens, with the current tokens: one coordinated
     * refresh on an access token the server no longer takes, then one retry with the same headers (so
     * the same operation's Idempotency-Key). A stable function, so the screens that use it never
     * restart when the tokens rotate.
     *
     * The server says `session_expired` when only the access token ran out, and `unauthenticated` when it
     * does not know the token at all: the session was ended elsewhere or reached its longest life, or
     * the token was renewed meanwhile (owner decision 77, C43-F02). The answer alone does not tell which,
     * so it never signs anybody out. The refresh does: only when the server refuses that too has the
     * session ended here. Both answers mean that nothing was done, so the one retry repeats no change. Every
     * other refusal, also with status 401 (a provider's credential, a sign-in that must be recent),
     * belongs to its operation and changes nothing here.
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
      const used = step.session.accessToken;
      try {
        return await deps.call<T>(method, path, body, used, headers, signal);
      } catch (failure) {
        if (!accessRefused(failure as ApiError) || begunIn !== epoch) throw failure;
        const now = state().step;
        // Renewed while this request was on its way: the newer token answers, without another refresh.
        if ((failure as ApiError).code === 'unauthenticated' && now.kind === 'done') {
          const { accessToken } = now.session;
          if (accessToken !== used && !signal?.aborted)
            return deps.call<T>(method, path, body, accessToken, headers, signal);
        }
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
