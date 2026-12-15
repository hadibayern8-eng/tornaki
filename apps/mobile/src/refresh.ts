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
 *   continue on this device, so the old refresh token is sent once on purpose, which makes
 *   the server revoke the orphaned session, and the app signs out.
 *
 * Sign-out (owner decision 31). From the moment it starts, no new refresh begins for the
 * departing session. It lets a refresh already in flight settle, then sends DELETE /v1/session
 * with the newest access token. If that token expired, or the server no longer recognizes it, it
 * makes one coordinated refresh and sends DELETE once more. All of this is bounded by one
 * deadline. Then the tokens are deleted on the device, whatever the server answered. Only a 204
 * from DELETE counts as a confirmed revocation; a refresh the server refuses shows the session had
 * already ended; anything else is unconfirmed.
 */

export interface StoredSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  displayName: string | null;
}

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
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
  /** Starts the sign-out deadline. Defaults to SIGN_OUT_DEADLINE_MS on a real timer. */
  signOutDeadline?: () => Deadline;
}

/**
 * Why a refresh did not produce tokens and the session cannot continue:
 * - `refused`: the server answered and refused this device's refresh token, so the session can no
 *   longer be continued (revoked, expired, replayed, or the user disabled).
 * - `orphaned`: a rotation's response was lost and the deliberate replay got no answer either.
 *   The session cannot continue on this device; whether the server ended it is unknown.
 * - `superseded`: this refresh belonged to a session that was signed out or replaced on this
 *   device meanwhile, or nothing was stored. The server was not asked about it.
 */
export type SignedOutReason = 'refused' | 'orphaned' | 'superseded';

export type RefreshOutcome =
  | { kind: 'ok'; session: StoredSession }
  | { kind: 'signed_out'; reason: SignedOutReason }
  /** Not known yet (offline). The stored session is kept; try again later. */
  | { kind: 'unavailable' };

/**
 * What the server's side of a sign-out came to:
 * - `revoked`: DELETE /v1/session answered 204. The only confirmed revocation.
 * - `ended`: the server refused the session's refresh token, so it had already ended there (or
 *   ended it on a deliberate replay). Not reported as a revocation by this sign-out.
 * - `unconfirmed`: no answer, an error, the deadline, or an answer that proves nothing (such as
 *   `unauthenticated` for an access token, which a rotation also produces).
 */
export type ServerSignOut = 'revoked' | 'ended' | 'unconfirmed';

export interface SignOutResult {
  server: ServerSignOut;
  /** False when secure storage refused to delete the tokens; see `retryClear`. */
  localCleared: boolean;
}

type Attempt =
  { kind: 'ok'; accessToken: string; refreshToken: string } | { kind: 'rejected' } | { kind: 'ambiguous' };

type Revocation = 'revoked' | 'expired' | 'unrecognized' | 'unconfirmed';

export interface SessionRefresher {
  /** The stored session, read in turn with every other storage operation. */
  current(): Promise<StoredSession | null>;
  /** A new sign-in on this device: from now on only work for this session may touch storage. */
  adopt(session: StoredSession): Promise<void>;
  refresh(): Promise<RefreshOutcome>;
  /** Sign this device out (see the module comment). A second call joins the first. */
  signOut(): Promise<SignOutResult>;
  /** Delete the tokens again after secure storage refused to. True once they are gone. */
  retryClear(): Promise<boolean>;
  /** True while tokens a sign-out asked to delete may still be in secure storage. */
  clearPending(): boolean;
}

function timerDeadline(ms: number): Deadline {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    handle = setTimeout(resolve, ms);
  });
  return { expired, cancel: () => clearTimeout(handle) };
}

export function createSessionRefresher(deps: RefresherDeps): SessionRefresher {
  /** The session that owns secure storage now. Work for an earlier one may not touch it. */
  let generation = 0;
  let inflight: { generation: number; promise: Promise<RefreshOutcome> } | null = null;
  /** The generation a sign-out is ending; no new refresh starts for it. */
  let departing: number | null = null;
  let signingOut: Promise<SignOutResult> | null = null;
  /** A delete was asked for and has not succeeded: never hand out what is still stored. */
  let pendingClear = false;
  /** The storage queue: one operation at a time, in the order they were asked for. */
  let tail: Promise<unknown> = Promise.resolve();

  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  }

  /** Inside the queue only. */
  async function clearNow(): Promise<boolean> {
    try {
      await deps.clear();
      pendingClear = false;
      return true;
    } catch {
      pendingClear = true;
      return false;
    }
  }

  function readStored(): Promise<StoredSession | null> {
    return exclusive(async () => {
      if (pendingClear) {
        await clearNow();
        return null;
      }
      return deps.load();
    });
  }

  /**
   * End the session of `owner` on this device if it still owns storage: later work for it is
   * void at once, and the tokens are deleted after any storage operation already queued.
   * Resolves to whether the tokens are gone.
   */
  function end(owner: number): Promise<boolean> {
    if (owner !== generation) return Promise.resolve(!pendingClear);
    generation += 1;
    inflight = null;
    pendingClear = true;
    return exclusive(clearNow);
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

  /** Save new tokens, in the queue, only if their session still owns storage. */
  function accept(
    stored: StoredSession,
    result: Extract<Attempt, { kind: 'ok' }>,
    startedIn: number,
  ): Promise<RefreshOutcome> {
    return exclusive(async () => {
      if (startedIn !== generation) return superseded;
      const session = { ...stored, accessToken: result.accessToken, refreshToken: result.refreshToken };
      await deps.save(session);
      // A sign-out that began during the write has queued its delete behind it.
      return startedIn === generation ? { kind: 'ok', session } : superseded;
    });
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
    if (state === 'unrecognized') {
      // Revoke the orphaned rotation on purpose, then sign out.
      const replay = await attempt(stored.refreshToken);
      return signedOut(startedIn, replay.kind === 'rejected' ? 'refused' : 'orphaned');
    }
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
    return outcome.kind === 'signed_out' && outcome.reason === 'refused' ? 'ended' : 'unconfirmed';
  }

  /** The server side of signing out `owner`. At most one refresh and two DELETE requests. */
  async function revoke(owner: number): Promise<ServerSignOut> {
    // A refresh already in flight rotates the tokens: wait for the newest ones.
    if (inflight && inflight.generation === owner) {
      const settled = fromRefresh(await inflight.promise);
      if (settled === 'ended') return settled;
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
    current: readStored,

    adopt(session) {
      generation += 1;
      inflight = null;
      departing = null;
      return exclusive(async () => {
        await deps.save(session);
        pendingClear = false;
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
        return { server, localCleared };
      })().finally(() => {
        signingOut = null;
        if (departing === owner) departing = null;
      });
      signingOut = outcome;
      return outcome;
    },

    retryClear() {
      return exclusive(clearNow);
    },

    clearPending: () => pendingClear,
  };
}
