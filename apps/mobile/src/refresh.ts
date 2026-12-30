/**
 * The mobile session's credentials: the one owner of the tokens in secure storage, their refresh
 * and sign-out (docs/decisions/0005-identity-sessions-and-phone-verification.md, section 5). Kept
 * free of React Native imports so it runs in unit tests.
 *
 * Ownership. Nothing else reads, writes or deletes the stored tokens. Every storage operation
 * runs in one queue, one at a time, and each session on this device has a generation: a sign-in
 * (`adopt`), a sign-out or a refused refresh starts a new one. Work begun for one generation
 * checks it inside the queue, right before it touches storage, so it can never write over or
 * delete another session's tokens, whatever order the storage operations finish in.
 *
 * Refresh. The API treats any second use of a rotated refresh token as a replay and ends the
 * session, with no grace period, so the app never sends two refreshes for one token:
 * - Single flight: every caller shares one refresh per generation until it settles, and the new
 *   tokens are written to secure storage before any caller continues.
 * - Lost responses: after a network error or 5xx the app cannot know whether the server
 *   rotated. It asks GET /v1/session with the access token it holds. If that token still
 *   works (or only expired), the server did not rotate and one retry is safe. If it is no
 *   longer recognized, a rotation happened whose response never arrived: the session cannot
 *   continue on this device, so the old refresh token is sent once on purpose, which the replay
 *   rule makes the server revoke, and the app signs out. The app cannot see whether it did.
 *
 * What a refusal proves (ST-05). The API answers 401 to a refresh token for many reasons: the
 * session was revoked, expired or replayed, the user was disabled, or the session reached its
 * refresh limit, which leaves it open (`SESSION_POLICY.maxRefreshes`). So a refused refresh only
 * proves that this device must sign in again. Only a 204 from DELETE /v1/session confirms that
 * the server ended the session.
 *
 * Sign-out (owner decision 31). From the moment it starts, no new refresh begins for the
 * departing session. It lets a refresh already in flight settle, then sends DELETE /v1/session
 * with the newest access token. If that token expired, or the server no longer recognizes it, it
 * makes one coordinated refresh and sends DELETE once more. All of this is bounded by one
 * deadline. Then the tokens are deleted on the device, whatever the server answered.
 *
 * Durable local termination (ST-06, owner decision 36). Before the first request, sign-out
 * records a termination marker in secure storage (credential-format.ts); every other ending (a
 * refused refresh, an orphaned rotation) records it right before the delete. The tokens are then
 * deleted, then the marker. On every start, and before any stored token is used, the marker is
 * checked first: while it names the stored session, those tokens are never used again, and their
 * delete is retried. Secure storage offers no transaction across the two entries, so each step
 * is ordered to fail closed; the crash windows are listed in 0005, section 5.
 *
 * What counts as written (owner decision 71A). A write counts once secure storage confirms that a restart will
 * read it (session.ts); one that is not confirmed is a refused one. New tokens then never count as a session,
 * and a marker never as a durable sign-out.
 */
import {
  decodeSession,
  decodeTermination,
  encodeSession,
  encodeTermination,
  SESSION_KEY,
  TERMINATION_KEY,
  type SecureKeyValue,
  type StoredSession,
  type TerminationMarker,
} from './credential-format';

export type { SecureKeyValue, StoredSession } from './credential-format';

export interface HttpResponse {
  status: number;
  body: unknown;
}

/** One API call. Throws when nothing came back (network failure). */
export type Http = (
  method: string,
  path: string,
  options: { body?: unknown; token?: string },
) => Promise<HttpResponse>;

/** A started timer: `expired` resolves when the time is up; `cancel` stops it. */
export interface Deadline {
  expired: Promise<void>;
  cancel(): void;
}

/** How long sign-out waits for the server before it finishes on the device alone. */
export const SIGN_OUT_DEADLINE_MS = 10_000;

export interface RefresherDeps {
  http: Http;
  /** The device's secure storage (session.ts); only this module uses it. */
  storage: SecureKeyValue;
  /** Starts the sign-out deadline. Defaults to SIGN_OUT_DEADLINE_MS on a real timer. */
  signOutDeadline?: () => Deadline;
}

/**
 * Why a refresh did not produce tokens and the session cannot continue on this device:
 * - `refused`: the server answered and refused this device's refresh token. The user must sign
 *   in again. It does not prove that the server ended the session (see the module comment).
 * - `orphaned`: a rotation's response was lost. The old refresh token was sent once on purpose so
 *   that the server revokes the orphaned session; whether it did is unknown here.
 * - `unsaved`: the rotation arrived, and secure storage refused to save it. Otherwise as `orphaned`.
 * - `superseded`: this refresh belonged to a session that was signed out or replaced on this
 *   device meanwhile, or nothing usable was stored. The server was not asked about it.
 */
export type SignedOutReason = 'refused' | 'orphaned' | 'unsaved' | 'superseded';

export type RefreshOutcome =
  | { kind: 'ok'; session: StoredSession }
  | { kind: 'signed_out'; reason: SignedOutReason }
  /** Not known yet (offline, or a server failure). The stored session is kept; try again later. */
  | { kind: 'unavailable' };

/**
 * What the server's side of a sign-out came to:
 * - `revoked`: DELETE /v1/session answered 204. The only confirmed revocation.
 * - `refused`: the server refused the session's refresh token, so no valid access token could be
 *   sent. Not a confirmation: the session may still be open (for example at its refresh limit).
 * - `unconfirmed`: no answer, an error, the deadline, or an answer that proves nothing (such as
 *   `unauthenticated` for an access token, which a rotation also produces).
 */
export type ServerSignOut = 'revoked' | 'refused' | 'unconfirmed';

export interface SignOutResult {
  server: ServerSignOut;
  /** False when secure storage refused to delete the tokens; see `retryClear`. */
  localCleared: boolean;
  /**
   * True when the sign-out survives an app restart: the tokens are gone, or a termination marker
   * in secure storage makes the next start finish removing them. False only when secure storage
   * refused both the delete and every marker write; then only this app process keeps them unused.
   */
  durable: boolean;
}

/** What secure storage holds, read in turn with every other storage operation. */
export type StoredState =
  | { kind: 'session'; session: StoredSession }
  | { kind: 'none' }
  /** A termination on this device has not finished deleting the tokens: nothing may use them. */
  | { kind: 'cleanupPending' }
  /** Secure storage could not be read, so whether a termination is unfinished is unknown. */
  | { kind: 'unreadable' };

type Attempt =
  { kind: 'ok'; accessToken: string; refreshToken: string } | { kind: 'rejected' } | { kind: 'ambiguous' };

type Revocation = 'revoked' | 'expired' | 'unrecognized' | 'unconfirmed';

/** The termination marker of the session `owner` ended: written, refused, or not needed. */
interface Marking {
  owner: number;
  sessionId: string | null;
  state: 'written' | 'failed' | 'unneeded';
}

export interface SessionRefresher {
  /** The stored session, after any unfinished termination is resolved. */
  current(): Promise<StoredState>;
  /**
   * A new sign-in on this device: from now on only work for this session may touch storage. Fails when secure
   * storage does not keep it: then nobody is signed in, and `clearPending` tells whether it may still be there.
   */
  adopt(session: StoredSession): Promise<void>;
  refresh(): Promise<RefreshOutcome>;
  /** Sign this device out (see the module comment). A second call joins the first. */
  signOut(): Promise<SignOutResult>;
  /**
   * The server confirmed that it ended this session, with the method that opened it (owner decision 78): end it on
   * this device as every other ending, marker first, without asking the server anything. True once the tokens are gone.
   */
  endedByServer(): Promise<boolean>;
  /** Delete the tokens again after secure storage refused to. True once they are gone. */
  retryClear(): Promise<boolean>;
  /** True while tokens of an ended session may still be in secure storage. */
  clearPending(): boolean;
}

function timerDeadline(ms: number): Deadline {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    handle = setTimeout(resolve, ms);
  });
  return { expired, cancel: () => clearTimeout(handle) };
}

const NONE: StoredState = { kind: 'none' };

export function createSessionRefresher(deps: RefresherDeps): SessionRefresher {
  const { storage } = deps;
  /** The session that owns secure storage now. Work for an earlier one may not touch it. */
  let generation = 0;
  /** The generation whose tokens a sign-in last wrote (or a start found) in secure storage. */
  let storedOwner = 0;
  let inflight: { generation: number; promise: Promise<RefreshOutcome> } | null = null;
  /** The generation a sign-out is ending; no new refresh starts for it. */
  let departing: number | null = null;
  let signingOut: Promise<SignOutResult> | null = null;
  /** A delete was asked for and has not succeeded: never hand out what is still stored. */
  let pendingClear = false;
  let marking: Marking | null = null;
  /** Whether this process has checked secure storage for an unfinished termination. */
  let inspected = false;
  /** The storage queue: one operation at a time, in the order they were asked for. */
  let tail: Promise<unknown> = Promise.resolve();

  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  }

  // Everything below marked "inside the queue" runs only through `exclusive`.

  async function readSession(): Promise<StoredSession | null | 'malformed'> {
    return decodeSession(await storage.get(SESSION_KEY));
  }

  /** Inside the queue. Never throws: a refused write is remembered as `failed`. */
  async function writeMarker(owner: number, sessionId: string | null): Promise<void> {
    try {
      await storage.set(TERMINATION_KEY, encodeTermination({ sessionId }));
      marking = { owner, sessionId, state: 'written' };
    } catch {
      marking = { owner, sessionId, state: 'failed' };
    }
  }

  /**
   * Inside the queue. Record durably that the tokens of `owner` are ended, once. Never throws.
   * Names the stored session, so that a later sign-in's tokens are never taken for it.
   */
  async function markNow(owner: number): Promise<void> {
    // A newer sign-in already replaced those tokens: marking now would name the new session.
    if (owner < storedOwner) return;
    if (marking?.owner === owner) {
      if (marking.state === 'failed') await writeMarker(owner, marking.sessionId);
      return;
    }
    let stored: StoredSession | null | 'malformed' | 'failed';
    try {
      stored = await readSession();
    } catch {
      stored = 'failed';
    }
    if (stored === null) {
      marking = { owner, sessionId: null, state: 'unneeded' };
      return;
    }
    // Unknown or unreadable tokens: an unbound marker ends whatever is stored (fails closed).
    await writeMarker(owner, typeof stored === 'object' ? stored.sessionId : null);
    // This marker replaced any earlier one: this process must not take it for a leftover.
    if (marking?.state === 'written') inspected = true;
  }

  /** Inside the queue. Remove a marker whose tokens are gone or were replaced; best effort. */
  async function dropMarker(): Promise<void> {
    try {
      await storage.delete(TERMINATION_KEY);
    } catch {
      // Harmless: it names the ended session (or, unbound, is checked again at the next start).
    }
  }

  /** Inside the queue. Delete the ended tokens, then the marker. True once the tokens are gone. */
  async function finishCleanup(): Promise<boolean> {
    try {
      await storage.delete(SESSION_KEY);
    } catch {
      pendingClear = true;
      // Not yet recorded durably: try again, so a restart cannot bring these tokens back.
      if (marking?.state === 'failed') await writeMarker(marking.owner, marking.sessionId);
      return false;
    }
    pendingClear = false;
    marking = null;
    await dropMarker();
    return true;
  }

  function durable(): boolean {
    return !pendingClear || marking?.state === 'written';
  }

  /**
   * Inside the queue. What secure storage holds, the marker read first. An unfinished
   * termination of the stored session is finished here before anything can use its tokens.
   */
  async function inspectNow(): Promise<StoredState> {
    let found: TerminationMarker | null;
    try {
      found = decodeTermination(await storage.get(TERMINATION_KEY));
    } catch {
      return { kind: 'unreadable' };
    }
    let stored: StoredSession | null | 'malformed' | 'failed';
    try {
      stored = await readSession();
    } catch {
      stored = 'failed';
    }
    if (found) {
      // No tokens either: they are deleted all the same. Android also reads back a delete its disk refused.
      if (
        stored !== null &&
        typeof stored === 'object' &&
        found.sessionId !== null &&
        stored.sessionId !== found.sessionId
      ) {
        // A later sign-in replaced the ended session's tokens before the marker was removed.
        await dropMarker();
        inspected = true;
        storedOwner = generation;
        return { kind: 'session', session: stored };
      }
      // The ended session's tokens, or tokens that cannot be told apart from them: never used.
      generation += 1;
      inflight = null;
      pendingClear = true;
      marking = { owner: generation - 1, sessionId: found.sessionId, state: 'written' };
      return (await finishCleanup()) ? NONE : { kind: 'cleanupPending' };
    }
    inspected = true;
    // No marker: nothing says a sign-out is unfinished. Unreadable or malformed tokens are not a
    // session; sign-in stays possible, and its write replaces them.
    if (stored === 'failed' || stored === null) return NONE;
    if (stored === 'malformed') {
      try {
        await storage.delete(SESSION_KEY);
      } catch {
        // Malformed data never authenticates; the next sign-in overwrites it.
      }
      return NONE;
    }
    storedOwner = generation;
    return { kind: 'session', session: stored };
  }

  /** The stored tokens for this process's own work (refresh, revocation). */
  function readStored(): Promise<StoredSession | null> {
    return exclusive(async () => {
      if (pendingClear) {
        await finishCleanup();
        return null;
      }
      if (!inspected) {
        const state = await inspectNow();
        return state.kind === 'session' ? state.session : null;
      }
      try {
        const stored = await readSession();
        return stored === 'malformed' ? null : stored;
      } catch {
        return null;
      }
    });
  }

  /**
   * Inside the queue. A sign-in's tokens could not be kept, so nobody is signed in. They may lie in storage all
   * the same, or land there later: they are deleted, or else the marker ends whatever is stored, also what an
   * unfinished termination before left there.
   */
  async function giveUp(owner: number): Promise<void> {
    if (owner !== generation) return;
    generation += 1;
    inflight = null;
    marking = { owner, sessionId: null, state: 'failed' };
    inspected = true;
    await finishCleanup();
  }

  /**
   * End the session of `owner` on this device if it still owns storage: later work for it is
   * void at once; then, after any storage operation already queued, the marker is recorded (if
   * sign-out has not already), the tokens deleted and the marker removed.
   * Resolves to whether the tokens are gone.
   */
  function end(owner: number): Promise<boolean> {
    if (owner !== generation) return Promise.resolve(!pendingClear);
    generation += 1;
    inflight = null;
    pendingClear = true;
    return exclusive(async () => {
      await markNow(owner);
      return finishCleanup();
    });
  }

  async function attempt(refreshToken: string): Promise<Attempt> {
    let response: HttpResponse;
    try {
      response = await deps.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken } });
    } catch {
      return { kind: 'ambiguous' };
    }
    if (response.status === 200) {
      const body = response.body as { accessToken?: unknown; refreshToken?: unknown };
      return typeof body.accessToken === 'string' && typeof body.refreshToken === 'string'
        ? { kind: 'ok', accessToken: body.accessToken, refreshToken: body.refreshToken }
        : { kind: 'ambiguous' };
    }
    if (response.status === 401 || response.status === 403) return { kind: 'rejected' };
    return { kind: 'ambiguous' };
  }

  async function probe(accessToken: string): Promise<'usable' | 'unrecognized' | 'unknown'> {
    try {
      const response = await deps.http('GET', '/v1/session', { token: accessToken });
      if (response.status === 200) return 'usable';
      if (response.status === 401) {
        return (response.body as { code?: string } | null)?.code === 'session_expired'
          ? 'usable'
          : 'unrecognized';
      }
      return 'unknown';
    } catch {
      return 'unknown';
    }
  }

  const superseded: RefreshOutcome = { kind: 'signed_out', reason: 'superseded' };

  /**
   * Save new tokens, in the queue, only if their session still owns storage. If secure storage
   * refuses the write, the server has rotated and the device keeps only retired tokens: the
   * session cannot continue here, exactly as after a lost response (tokens are never kept
   * outside secure storage).
   */
  async function accept(
    stored: StoredSession,
    result: Extract<Attempt, { kind: 'ok' }>,
    startedIn: number,
  ): Promise<RefreshOutcome> {
    const saved = await exclusive(async (): Promise<RefreshOutcome | 'unsaved'> => {
      if (startedIn !== generation) return superseded;
      const session = { ...stored, accessToken: result.accessToken, refreshToken: result.refreshToken };
      try {
        await storage.set(SESSION_KEY, encodeSession(session));
      } catch {
        return 'unsaved';
      }
      // A sign-out that began during the write has queued its delete behind it.
      return startedIn === generation ? { kind: 'ok', session } : superseded;
    });
    if (saved !== 'unsaved') return saved;
    if (startedIn !== generation) return superseded;
    return orphan(stored, startedIn, 'unsaved');
  }

  /** Revoke an orphaned rotation on purpose (the replay rule), then sign out on the device. */
  async function orphan(
    stored: StoredSession,
    startedIn: number,
    reason: 'orphaned' | 'unsaved',
  ): Promise<RefreshOutcome> {
    // Whatever the replay is answered, the device cannot tell whether the server revoked it.
    await attempt(stored.refreshToken);
    return signedOut(startedIn, reason);
  }

  async function signedOut(startedIn: number, reason: SignedOutReason): Promise<RefreshOutcome> {
    await end(startedIn);
    return { kind: 'signed_out', reason };
  }

  async function run(startedIn: number): Promise<RefreshOutcome> {
    const stored = await readStored();
    if (!stored || startedIn !== generation) return superseded;
    const first = await attempt(stored.refreshToken);
    if (first.kind === 'ok') return accept(stored, first, startedIn);
    if (first.kind === 'rejected') return signedOut(startedIn, 'refused');

    // Every further request is for this session only: stop once it is no longer the owner.
    if (startedIn !== generation) return superseded;
    const state = await probe(stored.accessToken);
    if (startedIn !== generation) return superseded;
    if (state === 'usable') {
      const second = await attempt(stored.refreshToken);
      if (second.kind === 'ok') return accept(stored, second, startedIn);
      if (second.kind === 'rejected') return signedOut(startedIn, 'refused');
      return { kind: 'unavailable' };
    }
    if (state === 'unrecognized') return orphan(stored, startedIn, 'orphaned');
    return { kind: 'unavailable' };
  }

  /** The current generation's one refresh: joined if running, started otherwise. */
  function flight(): Promise<RefreshOutcome> {
    if (!inflight || inflight.generation !== generation) {
      const startedIn = generation;
      const promise: Promise<RefreshOutcome> = run(startedIn).finally(() => {
        if (inflight?.promise === promise) inflight = null;
      });
      inflight = { generation: startedIn, promise };
    }
    return inflight.promise;
  }

  async function deleteSession(accessToken: string): Promise<Revocation> {
    let response: HttpResponse;
    try {
      response = await deps.http('DELETE', '/v1/session', { token: accessToken });
    } catch {
      return 'unconfirmed';
    }
    if (response.status === 204) return 'revoked';
    if (response.status === 401) {
      return (response.body as { code?: string } | null)?.code === 'session_expired'
        ? 'expired'
        : 'unrecognized';
    }
    return 'unconfirmed';
  }

  function fromRefresh(outcome: RefreshOutcome): ServerSignOut | null {
    if (outcome.kind === 'ok') return null;
    return outcome.kind === 'signed_out' && outcome.reason === 'refused' ? 'refused' : 'unconfirmed';
  }

  /** The server side of signing out `owner`. At most one refresh and two DELETE requests. */
  async function revoke(owner: number): Promise<ServerSignOut> {
    // A refresh already in flight rotates the tokens: wait for the newest ones.
    if (inflight && inflight.generation === owner) {
      const settled = fromRefresh(await inflight.promise);
      if (settled === 'refused') return settled;
    }
    if (owner !== generation) return 'unconfirmed';
    const stored = await readStored();
    if (!stored || owner !== generation) return 'unconfirmed';
    const first = await deleteSession(stored.accessToken);
    if (first === 'revoked' || first === 'unconfirmed') return first;
    // Expired, or not recognized (a rotation this device never received, or a session already
    // ended): one coordinated refresh settles which, under the strict replay rule.
    if (owner !== generation) return 'unconfirmed';
    const outcome = await flight();
    const settled = fromRefresh(outcome);
    if (settled || outcome.kind !== 'ok') return settled ?? 'unconfirmed';
    if (owner !== generation) return 'unconfirmed';
    return (await deleteSession(outcome.session.accessToken)) === 'revoked' ? 'revoked' : 'unconfirmed';
  }

  return {
    current() {
      return exclusive(async () => {
        // A sign-out owns the departing session: its tokens are not handed out.
        if (departing !== null && departing === generation) return NONE;
        if (pendingClear) return (await finishCleanup()) ? NONE : { kind: 'cleanupPending' };
        return inspectNow();
      });
    },

    adopt(session) {
      generation += 1;
      inflight = null;
      departing = null;
      const owner = generation;
      return exclusive(async () => {
        try {
          await storage.set(SESSION_KEY, encodeSession(session));
        } catch (failure) {
          await giveUp(owner);
          // This device will never use that session. Nothing waits for the answer.
          void deleteSession(session.accessToken);
          throw failure;
        }
        // The new tokens replaced any ended ones in the one entry that holds tokens.
        storedOwner = owner;
        pendingClear = false;
        marking = null;
        inspected = true;
        await dropMarker();
      });
    },

    refresh() {
      // A sign-out owns the departing session: nothing may start for it anymore.
      if (departing === generation) return Promise.resolve(superseded);
      return flight();
    },

    signOut() {
      if (signingOut) return signingOut;
      const owner = generation;
      departing = owner;
      // Recorded before any request: closing the app from here on cannot bring this session back.
      // Any earlier marker is resolved first, so this process never takes its own for one.
      void exclusive(async () => {
        if (!inspected) await inspectNow();
        await markNow(owner);
      });
      const deadline = (deps.signOutDeadline ?? (() => timerDeadline(SIGN_OUT_DEADLINE_MS)))();
      const outcome = (async (): Promise<SignOutResult> => {
        let server: ServerSignOut;
        try {
          server = await Promise.race([revoke(owner), deadline.expired.then(() => 'unconfirmed' as const)]);
        } catch {
          server = 'unconfirmed';
        } finally {
          deadline.cancel();
        }
        // Whatever the server answered, the tokens go. If a refused refresh already ended this
        // session, or a new sign-in replaced it, only the outcome of that delete is reported.
        const localCleared = await end(owner);
        return { server, localCleared, durable: localCleared || durable() };
      })().finally(() => {
        signingOut = null;
        if (departing === owner) departing = null;
      });
      signingOut = outcome;
      return outcome;
    },

    endedByServer: () => end(generation),

    retryClear() {
      // Only while an ended session's tokens may remain: never after a newer sign-in.
      return exclusive(async () => (pendingClear ? finishCleanup() : true));
    },

    clearPending: () => pendingClear,
  };
}
