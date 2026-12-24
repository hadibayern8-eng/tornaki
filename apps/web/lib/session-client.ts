/**
 * Web session coordination (docs/decisions/0005-identity-sessions-and-phone-verification.md,
 * section 5). The session lives in HttpOnly cookies the page cannot read; the page holds only
 * the CSRF token, in memory. No credential is ever written to localStorage or sessionStorage: the one
 * entry this client writes is the non-secret marker of a given-up refresh, below.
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
 * - Refreshes never answered (owner decision 47, P04-20): each request and each wait for the lock is
 *   given up after `LIMIT_MS`, which cancels it and frees the lock. A refresh given up may still reach
 *   the server, so it is never repeated by itself, here or by a tab that was waiting: only a later call,
 *   or the person's own retry, sends another one.
 * - That give-up is known to waiting tabs without relying on the notification's timing (owner decision
 *   53, P04-21): before it frees the lock, the tab writes a marker to the origin's shared storage (a
 *   random ID and the time, nothing else). A tab compares the marker when it asks for a refresh and again
 *   once it holds the lock; a different marker means a refresh was given up meanwhile, so it sends nothing.
 *   The notification still serves tabs where storage is unavailable. It names its marker and the one that
 *   marker replaced, so a tab that hears it late can tell a give-up from before its own call, which changes
 *   nothing, from one after it (owner decision 62A, P06-R07; CI run 51546205690: a late notice cancelled a
 *   Try again). One it cannot place stops that call, once. The marker only ever stops a refresh
 *   that was already waiting when it was written, so it cannot lock anyone out; it is removed at sign-in
 *   and sign-out, and the server, not the marker, decides every session.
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
  /** `signal` ends only the wait: a lock already granted is kept until the callback ends. */
  request<T>(name: string, options: { signal?: AbortSignal }, callback: () => Promise<T>): Promise<T>;
}

/** The origin's shared storage (`localStorage`); any call may throw when storage is unavailable. */
export interface SharedStoreLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The shared marker of a given-up refresh (owner decision 53, P04-21): `{ id, at }`, never a credential. */
export const UNANSWERED_KEY = 'tornaki.session.refresh-unanswered.v1';

export interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(): void;
}

type Message =
  | { type: 'session'; state: SessionState }
  | { type: 'signed-out' }
  | { type: 'who-has-session' }
  /**
   * A refresh was given up without an answer. Tabs waiting for their turn must not send the same token. `id`
   * and `replaced` are marker IDs (random, not secret); a tab of an earlier release sends neither.
   */
  | { type: 'refresh-unanswered'; id?: unknown; replaced?: unknown };

/** What a call knew of given-up refreshes when it began: the shared marker, and the IDs heard or read. */
interface GivenUp {
  marker: string | null;
  ids: ReadonlySet<string>;
}

export const REFRESH_LOCK = 'tornaki-session-refresh';
export const SESSION_CHANNEL = 'tornaki-session';
const REFRESH_PATH = '/v1/auth/sessions/refresh';
const SESSION_PATH = '/v1/session';
/**
 * How long the session question, a refresh and the wait for the refresh lock may each take, to the last
 * byte of the answer. One never answered must not keep the lock, or no retry could ever ask again.
 */
export const LIMIT_MS = 8_000;
/**
 * How long a tab that gave up a refresh keeps the lock after saying so, so that a tab waiting for it hears
 * that first, instead of sending the same token while the first request may still be on its way.
 */
export const QUIET_MS = 1_000;

export interface SessionClientOptions {
  transport: Transport;
  locks?: LockManagerLike | null;
  channel?: ChannelLike | null;
  /** Shared storage for the given-up marker; without it, the notification alone tells other tabs. */
  shared?: SharedStoreLike | null;
  /** How long a reloaded tab waits for another tab to share the session. */
  peerWaitMs?: number;
  limitMs?: number;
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

/**
 * `rejected`: the API's own refusal. `ambiguous`: it failed, so the server may or may not have rotated.
 * `unanswered`: given up, so it may even still be on its way.
 */
type Attempt =
  { kind: 'ok'; state: SessionState } | { kind: 'rejected' } | { kind: 'ambiguous' } | { kind: 'unanswered' };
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
  /** Cancels the refresh request on its way, if there is one. */
  #attempting: AbortController | null = null;
  /** Refreshes given up, here or in another tab: the marker's ID, and the ID of the marker it replaced. */
  readonly #giveUps = new Map<string, string | null>();
  /** Whether the rotation under way gave up a request. */
  #gaveUp = false;
  readonly #transport: Transport;
  readonly #locks: LockManagerLike | null;
  readonly #channel: ChannelLike | null;
  readonly #shared: SharedStoreLike | null;
  readonly #peerWaitMs: number;
  readonly #limitMs: number;
  readonly #listeners = new Set<(state: SessionState | null) => void>();
  readonly #peerWaiters = new Set<(state: SessionState) => void>();

  constructor(options: SessionClientOptions) {
    this.#transport = options.transport;
    this.#locks = options.locks ?? null;
    this.#channel = options.channel ?? null;
    this.#shared = options.shared ?? null;
    this.#peerWaitMs = options.peerWaitMs ?? 150;
    this.#limitMs = options.limitMs ?? LIMIT_MS;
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
    // An earlier session's late answer would put its cookies back over the new ones.
    this.#attempting?.abort();
    // A new sign-in begins with no given-up refresh of the earlier session on record (P04-21). Its ID stays
    // known here, so that a late notice of it does not stop the new session's refresh (P06-R07).
    this.#givenUp();
    this.#store(null);
    this.#restored = true;
    this.#set(state, true);
  }

  /**
   * After a page load: take the session from another tab, or refresh to get a CSRF token.
   * Runs once per page; later calls return the current state. Without an answer it fails, and the next
   * call asks again: nobody is taken for signed out because the connection was lost.
   */
  restore(): Promise<SessionState | null> {
    if (this.#restored) return Promise.resolve(this.#state);
    this.#restoring ??= this.#restore()
      .then((state) => {
        this.#restored = true;
        return state;
      })
      .finally(() => {
        this.#restoring = null;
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
    // A refresh this question leads to continues it: one given up meanwhile stops it too (P04-21).
    const since = this.#givenUp();
    try {
      // Under the refresh lock: a rotation in another tab would make live cookies look unknown.
      const probe = await this.#withLock(() => this.#probe());
      if (probe.kind === 'unknown') return 'unknown';
      if (probe.kind === 'usable' && probe.userId !== undefined && probe.userId !== account)
        await this.#replaced(account);
      else if (probe.kind !== 'usable' || probe.userId === undefined) await this.#refresh(since);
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

  /**
   * Rotate the session once, however many callers ask at the same time. Always ends: a refresh without
   * an answer fails with NetworkError and changes nothing, so the person can try again.
   */
  refresh(): Promise<SessionState | null> {
    return this.#refresh(this.#givenUp());
  }

  /** What is known now of refreshes given up: the shared marker, and every ID heard or read so far. */
  #givenUp(): GivenUp {
    const marker = this.#marker();
    const id = markerId(marker);
    if (id !== null && !this.#giveUps.has(id)) this.#giveUps.set(id, null);
    return { marker, ids: new Set(this.#giveUps.keys()) };
  }

  /**
   * Whether a refresh was given up after `since`, by either channel. The marker changes at each give-up. A
   * notice may come late or out of order, so hearing one now does not mean it happened now: one that was
   * known at `since`, or that a marker known at `since` replaced (directly or through others), came before.
   */
  #givenUpAfter(since: GivenUp): boolean {
    if (this.#marker() !== since.marker) return true;
    const before = new Set(since.ids);
    // A Set visits what is added while it is walked, so this follows each chain to its end.
    for (const id of before) {
      const replaced = this.#giveUps.get(id);
      if (replaced) before.add(replaced);
    }
    return [...this.#giveUps.keys()].some((id) => !before.has(id));
  }

  /**
   * The single flight, for a call that began when `since` was current: a refresh given up after that
   * (heard of by either channel) stops it, because that request may still reach the server (P04-21).
   */
  #refresh(since: GivenUp): Promise<SessionState | null> {
    if (!this.#inflight) {
      const seen = this.#generation;
      this.#inflight = this.#withLock(async () => {
        // Another tab refreshed while this one waited for the lock: use its result.
        if (this.#generation !== seen) return this.#state;
        // It got no answer instead: its request may still arrive, so the same token is not sent again now.
        // Known from the shared marker, or else from the notification (P04-21).
        if (this.#givenUpAfter(since)) throw new NetworkError();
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
    const since = this.#givenUp();
    let response = await send();
    const failure = failureOf(response);
    if (
      (response.status === 401 && failure.code === 'session_expired') ||
      (response.status === 403 && failure.code === 'csrf_rejected')
    ) {
      if (!(await this.#refresh(since))) throw { code: 'unauthenticated' } satisfies ApiFailure;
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
    this.#attempting?.abort();
    this.#store(null);
    this.#set(null, true);
  }

  close(): void {
    this.#channel?.close();
  }

  async #rotate(): Promise<SessionState | null> {
    const began = this.#generation;
    this.#gaveUp = false;
    // Signed out, or signed in again, meanwhile: whatever this refresh learns is about an earlier session
    // and must not bring it back or end the newer one, here or in other tabs.
    const moved = () => this.#generation !== began;
    const settle = (next: SessionState | null) =>
      moved() && (next === null || this.#state?.user.id !== next.user.id)
        ? this.#state
        : this.#set(next, true);
    // A request given up may still reach the server, whatever else happened meanwhile: other tabs are
    // told before anything else, even when the session moved (owner decision 53, P04-21; CI run
    // 51158662641: a late same-account message moved the session and the give-up went unannounced).
    const quiet = () =>
      this.#gaveUp ? new Promise((resolve) => setTimeout(resolve, QUIET_MS)) : Promise.resolve();
    const failed = async () => {
      await quiet();
      return new NetworkError();
    };
    const first = await this.#attempt();
    if (first.kind === 'ok') return settle(first.state);
    if (first.kind === 'rejected') return settle(null);
    if (first.kind === 'unanswered') this.#giveUp();
    if (moved()) {
      await quiet();
      return this.#state;
    }

    const probe = await this.#probe();
    if (moved()) {
      await quiet();
      return this.#state;
    }
    if (probe.kind === 'usable' && first.kind === 'ambiguous') {
      const second = await this.#attempt();
      if (second.kind === 'ok') return settle(second.state);
      if (second.kind === 'rejected') return settle(null);
      if (second.kind === 'unanswered') this.#giveUp();
      if (moved()) {
        await quiet();
        return this.#state;
      }
      throw await failed();
    }
    if (probe.kind === 'unrecognized') {
      // A rotation took effect whose cookies never reached this browser. Replaying the old
      // token on purpose makes the server revoke that orphaned session.
      await this.#attempt();
      return settle(null);
    }
    throw await failed();
  }

  #giveUp(): void {
    this.#gaveUp = true;
    const id = nonce();
    const replaced = markerId(this.#marker());
    this.#giveUps.set(id, replaced);
    // First where every tab reads it under the lock, then the notification (P04-21).
    this.#store(JSON.stringify({ id, at: new Date().toISOString() }));
    this.#post({ type: 'refresh-unanswered', id, replaced });
  }

  /** The shared given-up marker as it is now; null when there is none or storage is unavailable. */
  #marker(): string | null {
    try {
      return this.#shared?.getItem(UNANSWERED_KEY) ?? null;
    } catch {
      return null;
    }
  }

  /** Write the marker, or remove it (null). Unavailable storage leaves the notification alone. */
  #store(value: string | null): void {
    try {
      if (value === null) this.#shared?.removeItem(UNANSWERED_KEY);
      else this.#shared?.setItem(UNANSWERED_KEY, value);
    } catch {
      // Storage refused: other tabs still hear the notification.
    }
  }

  async #attempt(): Promise<Attempt> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), this.#limitMs);
    this.#attempting = limit;
    let response: TransportResponse;
    try {
      response = await this.#transport('POST', REFRESH_PATH, { body: {}, signal: limit.signal });
    } catch {
      return { kind: limit.signal.aborted ? 'unanswered' : 'ambiguous' };
    } finally {
      clearTimeout(timer);
      this.#attempting = null;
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
    // Only the API's own code is a refusal: a gateway's 401 or 403 says nothing about the session.
    const refused = response.status === 401 || response.status === 403;
    return { kind: refused && typeof failureOf(response).code === 'string' ? 'rejected' : 'ambiguous' };
  }

  /** Do the cookies this browser holds still name a live session? */
  async #probe(): Promise<Probe> {
    try {
      const response = await this.#transport('GET', SESSION_PATH, {
        signal: AbortSignal.timeout(this.#limitMs),
      });
      if (response.status === 200) {
        const { userId } = (response.body ?? {}) as { userId?: unknown };
        return { kind: 'usable', ...(typeof userId === 'string' ? { userId } : {}) };
      }
      const { code } = failureOf(response);
      if (response.status === 401 && typeof code === 'string')
        return { kind: code === 'session_expired' ? 'usable' : 'unrecognized' };
      return { kind: 'unknown' };
    } catch {
      return { kind: 'unknown' };
    }
  }

  /** Fails when the lock is not free in time, for example held by a tab of an earlier release. */
  async #withLock<T>(task: () => Promise<T>): Promise<T> {
    if (!this.#locks) return task();
    let granted = false;
    const work = () => {
      granted = true;
      return task();
    };
    try {
      return await this.#locks.request(REFRESH_LOCK, { signal: AbortSignal.timeout(this.#limitMs) }, work);
    } catch (failure) {
      throw granted ? failure : new NetworkError();
    }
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
    if (message?.type === 'refresh-unanswered') {
      // Without an ID (an earlier release) it cannot be placed, so it counts as a give-up of its own.
      const id = typeof message.id === 'string' ? message.id : nonce();
      const replaced = typeof message.replaced === 'string' ? message.replaced : null;
      this.#giveUps.set(id, replaced ?? this.#giveUps.get(id) ?? null);
      return;
    }
    if (message?.type === 'session' && isSessionState(message.state)) {
      this.#leave(message.state.user.id);
      this.#set(message.state, false);
      for (const waiter of [...this.#peerWaiters]) waiter(message.state);
      return;
    }
    if (message?.type === 'signed-out') {
      this.#leave(undefined);
      this.#set(null, false);
    }
  }

  /** Another tab ended or replaced this account: a refresh still on its way was for the earlier one. */
  #leave(next: string | undefined): void {
    const account = this.#state?.user.id;
    if (account !== undefined && account !== next) this.#attempting?.abort();
  }

  #set(state: SessionState | null, broadcast: boolean): SessionState | null {
    this.#state = state;
    this.#generation += 1;
    if (broadcast) this.#post(state ? { type: 'session', state } : { type: 'signed-out' });
    for (const listener of [...this.#listeners]) listener(state);
    return state;
  }
}

/** The ID in a stored marker; null without a marker or a readable one. */
function markerId(marker: string | null): string | null {
  if (marker === null) return null;
  const id = (parsed(marker) as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : null;
}

/** A random, non-secret ID for the given-up marker. */
function nonce(): string {
  const crypto = globalThis.crypto as Crypto | undefined;
  return typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The origin's localStorage, or null where the page may not use it (reading it can throw). */
function originStorage(): SharedStoreLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** A complete answer that is not JSON, such as a gateway's page or an empty 204, says nothing. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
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
    try {
      const response = await fetch(`${apiBase}${path}`, {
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
      // An answer cut off on its way, or given up, is no answer: never a shorter file or an empty refusal.
      if (file && response.ok) return { status: response.status, body: await response.blob() };
      const text = await response.text();
      return { status: response.status, body: parsed(text) };
    } catch {
      throw new NetworkError();
    }
  };
  const locks = typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SESSION_CHANNEL) : null;
  const client = new SessionClient({
    transport,
    locks: locks as LockManagerLike | null,
    channel: channel as ChannelLike | null,
    shared: originStorage(),
  });
  clients.set(apiBase, client);
  return client;
}
