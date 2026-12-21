/**
 * Web session coordination (docs/decisions/0005-identity-sessions-and-phone-verification.md,
 * section 5). The session lives in HttpOnly cookies the page cannot read; the page holds only
 * the CSRF token, in memory. Nothing is written to localStorage or sessionStorage.
 *
 * The API treats any second use of a rotated refresh token as a replay and ends the session,
 * with no grace period. So this client never sends two refreshes for one token:
 * - Single flight in the tab: concurrent callers share one refresh.
 * - Across tabs: refreshes run under one Web Lock. A tab that waited for the lock and saw
 *   another tab's result meanwhile (BroadcastChannel) uses it instead of refreshing again.
 *   Every tab shares the same cookies, so each refresh rotates the one session they share.
 * - Lost responses: after a network error or 5xx the client cannot know whether the server
 *   rotated. It asks GET /v1/session with the cookies it has. If they still work (or only
 *   the access token expired), no rotation took effect for this browser and one retry is
 *   safe. If they are no longer recognized, a rotation happened whose cookies never arrived:
 *   the session cannot continue in this browser, so the old token is sent once on purpose,
 *   which makes the server revoke that orphaned session, and the page signs out.
 * - After a reload the page restores the CSRF token from another open tab, or else by
 *   refreshing, which returns a new one.
 *
 * Every call belongs to one account (owner decision 45, P04-13; section 5, *One account per call*):
 * the user ID the API gave with the session, never a name or a token. Tabs share cookies, so another
 * tab can replace the account at any moment, with or without a notification. A call therefore names
 * its account to the API, which refuses it under any other; it is never sent, or repeated after a
 * refresh, once this client knows of another account; and an answer that arrives after a change is
 * dropped. A refresh of the same account changes none of this.
 */

export interface SessionState {
  csrf: string;
  /** `id` is the account's permanent identifier: it survives refreshes and differs between accounts. */
  user: { id: string; displayName: string | null };
}

/** Names the account a request belongs to. The API refuses it under any other (`account_changed`). */
export const ACCOUNT_HEADER = 'x-tornaki-account';

export interface ApiFailure {
  code?: string;
  /** The HTTP status of the refusal; absent when no answer to this request arrived. */
  status?: number;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
  /** Safe facts explaining a refusal, such as the latest allowed end date (phase 03). */
  details?: Record<string, unknown>;
}

export interface TransportResponse {
  status: number;
  body: unknown;
}

/** Sends one request with the browser's cookies. Throws NetworkError when nothing came back. */
export type Transport = (
  method: string,
  path: string,
  options: {
    body?: unknown;
    csrf?: string | null;
    account?: string;
    headers?: Record<string, string>;
    /** A successful answer is a file: `body` is its complete `Blob`. A refusal stays JSON. */
    file?: boolean;
    signal?: AbortSignal;
  },
) => Promise<TransportResponse>;

export class NetworkError extends Error {
  readonly code = 'network';
  constructor() {
    super('network');
  }
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(): void;
}

type Message =
  { type: 'session'; state: SessionState } | { type: 'signed-out' } | { type: 'who-has-session' };

export const REFRESH_LOCK = 'tornaki-session-refresh';
export const SESSION_CHANNEL = 'tornaki-session';
const REFRESH_PATH = '/v1/auth/sessions/refresh';
const SESSION_PATH = '/v1/session';
/** A question that is never answered must not keep the refresh lock, or no retry could ever ask again. */
const PROBE_MS = 8_000;

export interface SessionClientOptions {
  transport: Transport;
  locks?: LockManagerLike | null;
  channel?: ChannelLike | null;
  /** How long a reloaded tab waits for another tab to share the session. */
  peerWaitMs?: number;
  probeMs?: number;
  onChange?: (state: SessionState | null) => void;
}

function isSessionState(value: unknown): value is SessionState {
  const candidate = value as SessionState | null;
  return (
    typeof candidate?.csrf === 'string' &&
    typeof candidate.user === 'object' &&
    candidate.user !== null &&
    typeof candidate.user.id === 'string' &&
    (candidate.user.displayName === null || typeof candidate.user.displayName === 'string')
  );
}

function failureOf(response: TransportResponse): ApiFailure {
  return (response.body ?? {}) as ApiFailure;
}

type Attempt = { kind: 'ok'; state: SessionState } | { kind: 'rejected' } | { kind: 'ambiguous' };
/** What the browser's cookies name now; `userId` only when the API said whose session it is. */
type Probe = { kind: 'usable'; userId?: string } | { kind: 'unrecognized' } | { kind: 'unknown' };
/** Whether the browser still holds the account this page shows. */
export type Continuity = 'same' | 'changed' | 'unknown';

export class SessionClient {
  #state: SessionState | null = null;
  /** Increases whenever the session changes, here or in another tab. */
  #generation = 0;
  #inflight: Promise<SessionState | null> | null = null;
  #restoring: Promise<SessionState | null> | null = null;
  #restored = false;
  readonly #transport: Transport;
  readonly #locks: LockManagerLike | null;
  readonly #channel: ChannelLike | null;
  readonly #peerWaitMs: number;
  readonly #probeMs: number;
  readonly #listeners = new Set<(state: SessionState | null) => void>();
  readonly #peerWaiters = new Set<(state: SessionState) => void>();

  constructor(options: SessionClientOptions) {
    this.#transport = options.transport;
    this.#locks = options.locks ?? null;
    this.#channel = options.channel ?? null;
    this.#peerWaitMs = options.peerWaitMs ?? 150;
    this.#probeMs = options.probeMs ?? PROBE_MS;
    if (options.onChange) this.#listeners.add(options.onChange);
    this.#channel?.addEventListener('message', (event) => this.#receive(event.data as Message));
  }

  get state(): SessionState | null {
    return this.#state;
  }

  /** Be told whenever the session changes, here or in another tab. Returns the unsubscribe. */
  subscribe(listener: (state: SessionState | null) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Record a session just issued by sign-in, and share it with the other tabs. */
  adopt(state: SessionState): void {
    this.#set(state, true);
  }

  /**
   * After a page load: take the session from another tab, or refresh to get a CSRF token.
   * Runs once per page; later calls return the current state.
   */
  restore(): Promise<SessionState | null> {
    if (this.#restored) return Promise.resolve(this.#state);
    this.#restoring ??= this.#restore().finally(() => {
      this.#restored = true;
    });
    return this.#restoring;
  }

  async #restore(): Promise<SessionState | null> {
    const shared = await this.#askPeers();
    if (shared) {
      const probe = await this.#probe();
      // A tab that missed a change may have shared the account before it.
      if (probe.kind === 'usable' && (probe.userId ?? shared.user.id) === shared.user.id) return this.#state;
    }
    return this.refresh();
  }

  /**
   * Ask the API whose session the browser holds, for a page that may have slept through a sign-out or
   * another sign-in (P04-13). Needs no notification. An account that ended or was replaced leaves the
   * state at once, even if the new one cannot be read. `unknown`: no answer, so nothing is confirmed.
   */
  async confirm(): Promise<Continuity> {
    const account = this.#state?.user.id;
    try {
      // Under the refresh lock: a rotation in another tab would make live cookies look unknown.
      const probe = await this.#withLock(() => this.#probe());
      if (probe.kind === 'unknown') return 'unknown';
      if (probe.kind === 'usable' && probe.userId !== undefined && probe.userId !== account)
        await this.#replaced(account);
      else if (probe.kind !== 'usable' || probe.userId === undefined) await this.refresh();
    } catch {
      return 'unknown';
    }
    return this.#state?.user.id === account ? 'same' : 'changed';
  }

  /** The browser no longer holds this account: drop it first, then learn which one it holds. */
  async #replaced(account: string | undefined): Promise<void> {
    if (this.#state?.user.id !== account) return;
    this.#set(null, false);
    await this.refresh().catch(() => undefined);
  }

  /** Rotate the session once, however many callers ask at the same time. */
  refresh(): Promise<SessionState | null> {
    if (!this.#inflight) {
      const seen = this.#generation;
      this.#inflight = this.#withLock(async () => {
        // Another tab refreshed while this one waited for the lock: use its result.
        if (this.#generation !== seen) return this.#state;
        return this.#rotate();
      }).finally(() => {
        this.#inflight = null;
      });
    }
    return this.#inflight;
  }

  /**
   * An authenticated call, for the account signed in now or the one the caller names. An expired
   * access token or a stale CSRF token (another tab refreshed) triggers one coordinated refresh and
   * one retry, for the same account only.
   */
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    options: { account?: string; file?: boolean } = {},
  ): Promise<T> {
    const account = options.account ?? this.#state?.user.id;
    const send = () => this.#send(account, method, path, { body, headers, file: options.file });
    let response = await send();
    const failure = failureOf(response);
    if (
      (response.status === 401 && failure.code === 'session_expired') ||
      (response.status === 403 && failure.code === 'csrf_rejected')
    ) {
      if (!(await this.refresh())) throw { code: 'unauthenticated' } satisfies ApiFailure;
      response = await send();
    }
    if (response.status < 200 || response.status >= 300) {
      const refusal = { ...failureOf(response), status: response.status } satisfies ApiFailure;
      if (refusal.code === 'account_changed') await this.#replaced(account);
      // Signed out elsewhere, or only rotated meanwhile: the page must not keep an ended account.
      if (response.status === 401 && account !== undefined) await this.confirm();
      throw refusal;
    }
    return response.body as T;
  }

  async #send(
    account: string | undefined,
    method: string,
    path: string,
    content: { body?: unknown; headers?: Record<string, string>; file?: boolean },
  ): Promise<TransportResponse> {
    const held = () => account === undefined || this.#state?.user.id === account;
    if (!held()) throw { code: 'account_changed' } satisfies ApiFailure;
    const response = await this.#transport(method, path, {
      ...content,
      csrf: this.#state?.csrf,
      account,
    });
    // The request was sent, so nothing is known about its effect: only its answer is dropped.
    if (!held()) throw { code: 'answer_dropped' } satisfies ApiFailure;
    return response;
  }

  /**
   * A private file for one account (owner decision 46, P04-16). A file handed to the browser cannot be
   * taken back, so once it has arrived in full the API is asked again whose session this is: another
   * tab may have replaced the account without this one being told.
   */
  async download(path: string, account: string): Promise<Blob> {
    const file = await this.request<Blob>('GET', path, undefined, undefined, { account, file: true });
    const continuity = await this.confirm();
    if (this.#state?.user.id !== account) throw { code: 'answer_dropped' } satisfies ApiFailure;
    if (continuity === 'unknown') throw { code: 'account_unconfirmed' } satisfies ApiFailure;
    return file;
  }

  async signOut(): Promise<void> {
    await this.request('DELETE', SESSION_PATH);
    this.#set(null, true);
  }

  close(): void {
    this.#channel?.close();
  }

  async #rotate(): Promise<SessionState | null> {
    const account = this.#state?.user.id;
    // A late answer for an account that left meanwhile must not bring it back, here or in other tabs.
    const settle = (next: SessionState | null) => {
      const now = this.#state?.user.id;
      const left = account !== undefined && now !== account && now !== next?.user.id;
      return left ? this.#state : this.#set(next, true);
    };
    const first = await this.#attempt();
    if (first.kind === 'ok') return settle(first.state);
    if (first.kind === 'rejected') return settle(null);

    const probe = await this.#probe();
    if (probe.kind === 'usable') {
      const second = await this.#attempt();
      if (second.kind === 'ok') return settle(second.state);
      if (second.kind === 'rejected') return settle(null);
      throw new NetworkError();
    }
    if (probe.kind === 'unrecognized') {
      // A rotation took effect whose cookies never reached this browser. Replaying the old
      // token on purpose makes the server revoke that orphaned session.
      await this.#attempt().catch(() => undefined);
      return settle(null);
    }
    throw new NetworkError();
  }

  async #attempt(): Promise<Attempt> {
    let response: TransportResponse;
    try {
      response = await this.#transport('POST', REFRESH_PATH, { body: {} });
    } catch {
      return { kind: 'ambiguous' };
    }
    if (response.status === 200) {
      const body = response.body as {
        csrfToken?: unknown;
        user?: { id?: unknown; displayName?: unknown };
      };
      const state = {
        csrf: body.csrfToken,
        user: { id: body.user?.id, displayName: body.user?.displayName ?? null },
      };
      return isSessionState(state) ? { kind: 'ok', state } : { kind: 'ambiguous' };
    }
    if (response.status === 401 || response.status === 403) return { kind: 'rejected' };
    return { kind: 'ambiguous' };
  }

  /** Do the cookies this browser holds still name a live session? */
  async #probe(): Promise<Probe> {
    try {
      const response = await this.#transport('GET', SESSION_PATH, {
        signal: AbortSignal.timeout(this.#probeMs),
      });
      if (response.status === 200) {
        const { userId } = (response.body ?? {}) as { userId?: unknown };
        return { kind: 'usable', ...(typeof userId === 'string' ? { userId } : {}) };
      }
      if (response.status === 401)
        return { kind: failureOf(response).code === 'session_expired' ? 'usable' : 'unrecognized' };
      return { kind: 'unknown' };
    } catch {
      return { kind: 'unknown' };
    }
  }

  #withLock<T>(task: () => Promise<T>): Promise<T> {
    return this.#locks ? this.#locks.request(REFRESH_LOCK, task) : task();
  }

  async #askPeers(): Promise<SessionState | null> {
    if (!this.#channel || this.#peerWaitMs <= 0) return null;
    return new Promise((resolve) => {
      const done = (state: SessionState | null) => {
        clearTimeout(timer);
        this.#peerWaiters.delete(onState);
        resolve(state);
      };
      const onState = (state: SessionState) => done(state);
      const timer = setTimeout(() => done(null), this.#peerWaitMs);
      this.#peerWaiters.add(onState);
      this.#post({ type: 'who-has-session' });
    });
  }

  #post(message: Message): void {
    try {
      this.#channel?.postMessage(message);
    } catch {
      // A closed channel: this tab simply stops sharing.
    }
  }

  #receive(message: Message): void {
    if (message?.type === 'who-has-session') {
      if (this.#state) this.#post({ type: 'session', state: this.#state });
      return;
    }
    if (message?.type === 'session' && isSessionState(message.state)) {
      this.#set(message.state, false);
      for (const waiter of [...this.#peerWaiters]) waiter(message.state);
      return;
    }
    if (message?.type === 'signed-out') this.#set(null, false);
  }

  #set(state: SessionState | null, broadcast: boolean): SessionState | null {
    this.#state = state;
    this.#generation += 1;
    if (broadcast) this.#post(state ? { type: 'session', state } : { type: 'signed-out' });
    for (const listener of [...this.#listeners]) listener(state);
    return state;
  }
}

const clients = new Map<string, SessionClient>();

/**
 * The page's one session client for an API, wired to fetch with cookies, the Web Locks API
 * and a BroadcastChannel. One per page, so every component shares the single flight.
 */
export function browserSessionClient(apiBase: string): SessionClient {
  const existing = clients.get(apiBase);
  if (existing) return existing;
  const transport: Transport = async (method, path, { body, csrf, account, headers, file, signal }) => {
    let response: Response;
    try {
      response = await fetch(`${apiBase}${path}`, {
        method,
        credentials: 'include',
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(csrf ? { 'x-csrf-token': csrf } : {}),
          ...(account ? { [ACCOUNT_HEADER]: account } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
      // A file cut off on its way is no answer, never a shorter file.
      if (file && response.ok) return { status: response.status, body: await response.blob() };
    } catch {
      throw new NetworkError();
    }
    const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
    return { status: response.status, body: payload };
  };
  const locks = typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SESSION_CHANNEL) : null;
  const client = new SessionClient({
    transport,
    locks: locks as LockManagerLike | null,
    channel: channel as ChannelLike | null,
  });
  clients.set(apiBase, client);
  return client;
}
