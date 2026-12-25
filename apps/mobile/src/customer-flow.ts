import {
  isComplaintAnswer,
  isDeletionAnswer,
  isHandoverAnswer,
  readIssuedCode,
} from '@tornaki/domain/rewards';
import { errorInfo, operationOutcome, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { createStore } from './store';
import type { CheckoutCall } from './checkout-flow';

/**
 * The customer's area of the app (phase 05; owner decision 51, D14 and D15; docs/decisions/0021), free
 * of React Native so it runs in unit tests. Wallet, reward record with its short code, the answer to a
 * cashier's handover report, refusal reports and their escalation, history, notices and the deletion
 * request. Everything shown is what the API answered; the server decides every state and deadline.
 *
 * - One flow per signed-in session (the screen is keyed by the session): another account never sees
 *   this one's data, and an answer for the previous account is dropped.
 * - A command is captured, when it is first sent, as one immutable operation: its key, method, path and
 *   body, and the reward, shop, complaint, review and answer it names (owner decision 53, P05-15). While
 *   its outcome is unknown (a lost or late answer, a timeout, a reset connection, any 5xx, an answer that
 *   cannot be read), that exact operation is the only one its slot can send: Try again, or the same
 *   button pressed again, on any later visit, resends it; nothing is rebuilt from the screen or the form,
 *   and a contradictory command (another answer, another report) waits until it is resolved. A definite
 *   answer, read and checked against the request (P05-16, `@tornaki/domain/rewards`), ends it; the next
 *   press is a new, intentional operation (P05-09, P05-11).
 * - A command never blocks the app: every request has a deadline; leaving its screen, or a re-read on
 *   return from the background, keeps its operation; its answer changes only its own slot, and shows
 *   on the screen and visit it belongs to, never over a newer command (P05-09, P05-15).
 * - What is shown is never older than what was shown before it (owner decision 54, P05-21). Each record
 *   on screen (a reward, a complaint, the deletion status) remembers when the request that produced it
 *   was sent; an answer sent earlier than that is dropped. A command's answer replaces the record only
 *   when no read of it started after the command was sent; otherwise the record is read again, so a
 *   late answer never undoes what a newer read showed. A command's answer changes only the screen it
 *   was sent from (a filed report opens its complaint, which is read afresh, only from its own form). A
 *   delayed short code is still shown on its reward (it cannot be shown again later), but never for a
 *   reward the screen shows as no longer available.
 * - Operations live in memory for this signed-in session only: nothing about them is stored on the
 *   device, and another account starts with none.
 * - Every list is read page by page to its end (P05-08); every visible Try again does what it says.
 */
export type Loadable<T> =
  { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: ErrorInfo };

export interface RewardSummary {
  id: string;
  programId: string;
  programName: string;
  description: string;
  kind: 'item' | 'discount';
  percent: number | null;
  amountMinor: number | null;
  currency: 'USD' | 'LBP' | null;
  state: 'available' | 'paused' | 'collected' | 'expired';
  earnedAt: string;
  /** The effective deadline: the later of the program's end and an individual deadline. */
  deadline: string;
  individualDeadline: string | null;
  /** Set only when an individual deadline really extends the program's end (owner decision 52, P05-10). */
  extendedUntil: string | null;
  timeZone: string;
  collectedAt: string | null;
  handoverPending: boolean;
  /** The exceptional review the customer answers; the answer names it (owner decision 52, P05-07). */
  handover: { reviewId: string; reportedAt: string; shop: string | null } | null;
  complaint: { id: string; status: string; reference: string } | null;
}

export interface WalletView {
  programs: {
    id: string;
    name: string;
    brand: string;
    emblem: string;
    balance: number;
    threshold: number;
    status: 'active' | 'ended';
    completed: boolean;
    endsAt: string;
    timeZone: string;
    reward: string;
  }[];
  rewards: RewardSummary[];
  nextCursor: string | null;
  serverTime: string;
}

export interface RewardDetail extends RewardSummary {
  collectedShop: string | null;
  shops: { id: string; name: string }[];
  cases: { id: string; kind: string; status: string; outcome: string | null; reason: string | null }[];
  serverTime: string;
}

export interface ComplaintView {
  id: string;
  reference: string;
  status: 'open' | 'rejected' | 'upheld' | 'closed';
  outcome: string | null;
  handledBy: 'retailer' | 'support' | null;
  shop: { id: string; name: string };
  reward: { id: string; programName: string; description: string; state: string; deadline: string };
  filedAt: string;
  firstResponseDueAt: string;
  firstRespondedAt: string | null;
  decisionReason: string | null;
  description: string;
  canEscalate: boolean;
  escalationAllowedUntil: string | null;
  actions: { kind: string; by: string; message: string | null; at: string }[];
}

export interface HistoryItem {
  kind: string;
  id: string;
  at: string;
  shop: string | null;
  program: string | null;
  detail: string | null;
  reference: string | null;
}

export interface NoticeView {
  id: string;
  kind: string;
  deliveredAt: string;
  /** A pickup notice: the reward's effective deadline now (owner decision 52, P05-10). */
  pickupUntil: string | null;
  timeZone: string | null;
  complaintReference: string | null;
}

export interface DeletionStatus {
  request: { reference: string; status: string; channel: string; receivedAt: string } | null;
  pending: { pendingRewards: number; openComplaints: number; pendingOutageClaims: number };
  processing: string;
  recentlyAuthenticated: boolean;
}

/** A list read page by page: what is shown, where the next page starts, and the state of the next read. */
export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
  loading: boolean;
  error: ErrorInfo | null;
  /** The first page has been read (an empty list is then really empty). */
  loaded: boolean;
}

/** preferences is read by its own flow (preferences-flow.ts), which outlives the tab. */
export type Tab = 'wallet' | 'history' | 'notices' | 'account' | 'preferences';

export type Screen =
  | { kind: 'tabs' }
  | { kind: 'reward'; rewardId: string }
  | { kind: 'complaintForm'; rewardId: string }
  /** `rewardId`: opened from that reward, not from the account. */
  | { kind: 'complaint'; complaintId: string; rewardId?: string };

/** The tab above another in the hierarchy; the wallet is the first screen. */
const PARENT_TAB: Partial<Record<Tab, Tab>> = {
  history: 'wallet',
  notices: 'wallet',
  account: 'wallet',
  preferences: 'account',
};

/** Whether Back stays in the app: on the first screen it is the phone's own (owner decision 65). */
export const customerCanGoBack = ({ screen, tab }: Pick<CustomerState, 'screen' | 'tab'>) =>
  screen.kind !== 'tabs' || tab !== 'wallet';

export type CommandName = 'code' | 'handover' | 'complaint' | 'escalate' | 'deletion';

/**
 * The request a command's operation sent, as the screen may show it: what the customer chose when it
 * was first sent (owner decision 53, P05-15). Never secrets: no code, no token.
 */
export interface HeldRequest {
  name: CommandName;
  /** Still on its way, or sent without a definite answer. */
  sending: boolean;
  rewardId?: string;
  reviewId?: string;
  answer?: 'received' | 'not_received';
  shopId?: string;
  description?: string;
  complaintId?: string;
}

export interface CustomerState {
  tab: Tab;
  screen: Screen;
  wallet: Paged<WalletView['programs'][number]> & { rewards: RewardSummary[]; serverTime: string | null };
  reward: Loadable<RewardDetail> | null;
  /** The short code on screen, or `recovered` when a retried request had issued one that cannot be shown. */
  code: { code: string; expiresAt: string; skewMs: number } | { recovered: true } | null;
  complaint: Loadable<ComplaintView> | null;
  complaints: Paged<ComplaintView>;
  history: Paged<HistoryItem>;
  notices: Paged<NoticeView>;
  deletion: Loadable<DeletionStatus>;
  /** A command of this screen on its way. */
  busy: CommandName | null;
  error: ErrorInfo | null;
  /** A command of this screen whose outcome is unknown: Try again resends it, exactly, with its key. */
  uncertain: CommandName | null;
  /** The unresolved commands of this screen, as they were sent; their slots accept nothing else. */
  held: HeldRequest[];
  /** Shown after a command succeeded (a sent report, a released hold, a received request). */
  done: CommandName | null;
  form: { shopId: string; description: string };
}

export type CustomerFlow = ReturnType<typeof createCustomerFlow>;

const emptyPage = <T>(): Paged<T> => ({
  items: [],
  nextCursor: null,
  loading: false,
  error: null,
  loaded: false,
});

/**
 * One command as it was first sent (owner decision 53, P05-15): fixed when it is created, resent as it
 * is. `slot` names what it acts on (`code:<reward>`, `handover:<reward>`, `complaint:<reward>`,
 * `escalate:<complaint>`, `deletion`); one operation per slot at a time.
 */
interface Operation {
  readonly name: CommandName;
  readonly slot: string;
  /** The screen it acts from (`reward:<id>`, `complaintForm:<id>`, `complaint:<id>`, `tabs:account`). */
  readonly screen: string;
  readonly key: string;
  readonly method: 'POST';
  readonly path: string;
  readonly body: unknown;
  /** Whether a successful answer is this request's (P05-16); anything else is no answer. */
  readonly accept: (value: unknown) => boolean;
  readonly held: Omit<HeldRequest, 'sending'>;
  /** The visit that sent it last: only that visit shows its notice or error. */
  visit: number;
  /** When it was sent last: a read of its record started later is newer than its answer (P05-21). */
  sentAt: number;
  sending: boolean;
  unknown: boolean;
}

/** How long a request may take to its last byte: past it, it is aborted and its answer counts as lost. */
const REQUEST_MS = 15_000;

const PAGE = 20;
const withCursor = (path: string, cursor: string | null) =>
  `${path}${path.includes('?') ? '&' : '?'}limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

export function createCustomerFlow(input: {
  call: CheckoutCall;
  channel?: 'app';
  newId?: () => string;
  now?: () => number;
  /** Per request (default 15 s). */
  deadlineMs?: number;
}) {
  const deadlineMs = input.deadlineMs ?? REQUEST_MS;
  /**
   * Every request has a deadline, as in the cashier's flows: React Native's fetch has none, and a request
   * that never ends would leave its command busy for ever. Past it the request is aborted and its answer
   * counts as lost (`network`): a command becomes uncertain, never a success or a failure.
   */
  const call: CheckoutCall = <T>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) =>
    new Promise<T>((resolve, reject) => {
      const abort = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => {
        abort?.abort();
        reject({ code: 'network' });
      }, deadlineMs);
      input.call<T>(method, path, headers, body, abort?.signal).then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  const newId = input.newId ?? newOperationId;
  const now = input.now ?? (() => Date.now());
  const store = createStore<CustomerState>({
    tab: 'wallet',
    screen: { kind: 'tabs' },
    wallet: { ...emptyPage(), rewards: [], serverTime: null },
    reward: null,
    code: null,
    complaint: null,
    complaints: emptyPage(),
    history: emptyPage(),
    notices: emptyPage(),
    deletion: { status: 'loading' },
    busy: null,
    error: null,
    uncertain: null,
    held: [],
    done: null,
    form: { shopId: '', description: '' },
  });
  let closed = false;
  /** Incremented by every read and navigation: a read answered after another one started is dropped. */
  let screenGeneration = 0;
  /** Incremented by every navigation and re-read: a separate visit of the same screen is another visit. */
  let visit = 0;
  /**
   * Request order (owner decision 54, P05-21): every request takes the next tick when it is sent. For each
   * record on screen (`reward:<id>`, `complaint:<id>`, `deletion`), `shownAt` is the tick of the request
   * whose answer is shown and `readAt` the tick of the latest read started.
   */
  let tick = 0;
  const shownAt = new Map<string, number>();
  const readAt = new Map<string, number>();
  /** A read of `record` starts now. */
  const beginRead = (record: string) => {
    tick += 1;
    readAt.set(record, tick);
    return tick;
  };
  /** Whether an answer to a request sent at `at` may replace `record` (it is not older than what is shown). */
  const newer = (record: string, at: number) => {
    if (at < (shownAt.get(record) ?? 0)) return false;
    shownAt.set(record, at);
    return true;
  };
  /** The unresolved operation of each slot (P05-15). */
  const operations = new Map<string, Operation>();
  const state = () => store.get();
  /** Which screen a state shows: a command's answer changes what is shown only there. */
  const screenOf = (shown: CustomerState) => {
    const screen = shown.screen;
    if (screen.kind === 'tabs') return `tabs:${shown.tab}`;
    if (screen.kind === 'complaint') return `complaint:${screen.complaintId}`;
    return `${screen.kind}:${screen.rewardId}`;
  };
  const screenKey = () => screenOf(state());
  /** The command state of the screen shown, from its slots' operations. */
  const commandsOf = (shown: CustomerState): Pick<CustomerState, 'busy' | 'uncertain' | 'held'> => {
    const here = [...operations.values()].filter((operation) => operation.screen === screenOf(shown));
    return {
      busy: here.find((operation) => operation.sending)?.name ?? null,
      uncertain: here.find((operation) => operation.unknown && !operation.sending)?.name ?? null,
      held: here.map((operation) => ({ ...operation.held, sending: operation.sending })),
    };
  };
  const patch = (next: Partial<CustomerState>) => {
    if (closed) return;
    const merged = { ...store.get(), ...next };
    store.set({ ...merged, ...commandsOf(merged) });
  };
  /** Leaving or re-reading a screen: its commands go on, but this is a new visit. */
  const leave = () => {
    screenGeneration += 1;
    visit += 1;
  };

  async function load<T>(path: string): Promise<Loadable<T>> {
    try {
      return { status: 'ready', value: await call<T>('GET', path) };
    } catch (failure) {
      return { status: 'error', error: errorInfo(failure) };
    }
  }

  /** Read one page of a list (the first one when `fresh`); a failed page keeps what is shown. */
  async function page<T, K extends 'complaints' | 'history' | 'notices' | 'wallet'>(
    list: K,
    path: string,
    pick: (body: Record<string, unknown>) => {
      items: T[];
      nextCursor: string | null;
      extra?: Partial<CustomerState[K]>;
    },
    fresh: boolean,
  ) {
    const at = screenGeneration;
    const current = state()[list] as unknown as Paged<T>;
    if (!fresh && (current.loading || !current.nextCursor)) return;
    const cursor = fresh ? null : current.nextCursor;
    patch({
      [list]: {
        ...current,
        ...(fresh ? { items: [], nextCursor: null, loaded: false } : {}),
        loading: true,
        error: null,
      },
    } as Partial<CustomerState>);
    try {
      const body = await call<Record<string, unknown>>('GET', withCursor(path, cursor));
      if (at !== screenGeneration) return;
      const read = pick(body);
      const before = state()[list] as unknown as Paged<T> & Record<string, unknown>;
      const kept = fresh ? [] : before.items;
      const known = new Set(kept.map((item) => (item as { id: string }).id));
      patch({
        [list]: {
          ...before,
          ...read.extra,
          items: [...kept, ...read.items.filter((item) => !known.has((item as { id: string }).id))],
          nextCursor: read.nextCursor,
          loading: false,
          error: null,
          loaded: true,
        },
      } as Partial<CustomerState>);
    } catch (failure) {
      if (at !== screenGeneration) return;
      const before = state()[list] as unknown as Paged<T>;
      patch({ [list]: { ...before, loading: false, error: errorInfo(failure) } } as Partial<CustomerState>);
    }
  }

  const walletPage = (fresh: boolean) =>
    page(
      'wallet',
      '/v1/me/wallet',
      (body) => {
        const view = body as unknown as WalletView;
        const kept = fresh ? [] : state().wallet.rewards;
        const known = new Set(kept.map((reward) => reward.id));
        return {
          items: view.programs,
          nextCursor: view.nextCursor ?? null,
          extra: {
            rewards: [...kept, ...view.rewards.filter((reward) => !known.has(reward.id))],
            serverTime: view.serverTime,
          },
        };
      },
      fresh,
    );
  const historyPage = (fresh: boolean) =>
    page(
      'history',
      '/v1/me/history',
      (body) => body as unknown as { items: HistoryItem[]; nextCursor: string | null },
      fresh,
    );
  const noticesPage = (fresh: boolean) =>
    page(
      'notices',
      '/v1/me/notices',
      (body) => ({
        items: body.notices as NoticeView[],
        nextCursor: (body.nextCursor as string | null) ?? null,
      }),
      fresh,
    );
  const complaintsPage = (fresh: boolean) =>
    page(
      'complaints',
      '/v1/me/complaints',
      (body) => ({
        items: body.complaints as ComplaintView[],
        nextCursor: (body.nextCursor as string | null) ?? null,
      }),
      fresh,
    );

  async function loadTab(tab: Tab) {
    if (tab === 'wallet') return walletPage(true);
    if (tab === 'history') return historyPage(true);
    if (tab === 'notices') return noticesPage(true);
    if (tab === 'preferences') return;
    const at = screenGeneration;
    patch({ deletion: { status: 'loading' } });
    const [deletion] = await Promise.all([readDeletion(), complaintsPage(true)]);
    if (at === screenGeneration && newer('deletion', deletion.sent)) patch({ deletion: deletion.value });
  }

  /** The deletion status, with when it was asked for. */
  async function readDeletion() {
    const sent = beginRead('deletion');
    return { sent, value: await load<DeletionStatus>('/v1/me/deletion-request') };
  }

  /** Read the deletion status on screen again, without a new visit (after a command's late answer). */
  async function rereadDeletion() {
    const at = screenGeneration;
    const deletion = await readDeletion();
    if (at === screenGeneration && screenKey() === 'tabs:account' && newer('deletion', deletion.sent))
      patch({ deletion: deletion.value });
  }

  /** Show a reward read: a short code goes with it only while the reward is available. */
  const showReward = (reward: Loadable<RewardDetail>) =>
    patch(
      reward.status === 'ready' && reward.value.state !== 'available' ? { reward, code: null } : { reward },
    );

  /** A reward, with when it was asked for. */
  async function readReward(rewardId: string) {
    const sent = beginRead(`reward:${rewardId}`);
    return { sent, value: await load<RewardDetail>(`/v1/me/rewards/${rewardId}`) };
  }

  async function openReward(rewardId: string) {
    leave();
    const at = screenGeneration;
    patch({
      screen: { kind: 'reward', rewardId },
      reward: { status: 'loading' },
      ...(state().screen.kind === 'reward' && screenKey() === `reward:${rewardId}` ? {} : { code: null }),
      error: null,
      done: null,
    });
    const reward = await readReward(rewardId);
    if (at === screenGeneration && newer(`reward:${rewardId}`, reward.sent)) showReward(reward.value);
  }

  /** Read the reward on screen again, without a new visit (after an answer that changed it). */
  async function rereadReward(rewardId: string) {
    const at = screenGeneration;
    const reward = await readReward(rewardId);
    if (
      at === screenGeneration &&
      screenKey() === `reward:${rewardId}` &&
      newer(`reward:${rewardId}`, reward.sent)
    )
      showReward(reward.value);
  }

  /** A complaint, with when it was asked for. */
  async function readComplaint(complaintId: string) {
    const sent = beginRead(`complaint:${complaintId}`);
    return { sent, value: await load<ComplaintView>(`/v1/me/complaints/${complaintId}`) };
  }

  async function openComplaint(complaintId: string, done: CommandName | null = null) {
    const from = state().screen;
    const rewardId = 'rewardId' in from ? from.rewardId : undefined;
    leave();
    const at = screenGeneration;
    patch({
      screen: { kind: 'complaint', complaintId, ...(rewardId ? { rewardId } : {}) },
      complaint: { status: 'loading' },
      error: null,
      done,
    });
    const complaint = await readComplaint(complaintId);
    if (at === screenGeneration && newer(`complaint:${complaintId}`, complaint.sent))
      patch({ complaint: complaint.value });
  }

  /** Read the complaint on screen again, without a new visit (after a command's late answer). */
  async function rereadComplaint(complaintId: string) {
    const at = screenGeneration;
    const complaint = await readComplaint(complaintId);
    if (
      at === screenGeneration &&
      screenKey() === `complaint:${complaintId}` &&
      newer(`complaint:${complaintId}`, complaint.sent)
    )
      patch({ complaint: complaint.value });
  }

  /**
   * Send a command of `slot` (owner decision 53, P05-15). With an unresolved operation in the slot, that
   * operation is sent again exactly as it was (or nothing, while it is on its way); otherwise `create`
   * makes a new one, with a new key, from what the customer chose now. An answer the command cannot have
   * given counts as lost (P05-16). An unknown outcome keeps the operation; a definite answer ends it.
   */
  async function send(
    slot: string,
    create: (key: string) => Omit<Operation, 'key' | 'visit' | 'sentAt' | 'sending' | 'unknown' | 'slot'>,
    after: (value: unknown, operation: Operation) => void,
  ) {
    let operation = operations.get(slot);
    if (operation?.sending) return;
    if (!operation) {
      const key = newId();
      operation = { ...create(key), slot, key, visit, sentAt: 0, sending: false, unknown: false };
      operations.set(slot, operation);
    }
    const sent = operation;
    sent.sending = true;
    sent.visit = visit;
    tick += 1;
    sent.sentAt = tick;
    patch({ error: null, done: null });
    try {
      const value = await call<unknown>(sent.method, sent.path, { 'idempotency-key': sent.key }, sent.body);
      // Only a whole answer, about what the command was sent for, resolves it (P05-16, P05-20).
      if (!sent.accept(value)) throw { unreadable: true };
      operations.delete(slot);
      if (closed) return;
      const here = screenKey() === sent.screen;
      patch(sent.visit === visit ? { done: sent.name } : {});
      // The answer is applied to its own screen only; `after` decides whether it is still the newest.
      if (here) after(value, sent);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      sent.sending = false;
      if (outcome === 'unknown') sent.unknown = true;
      // Never judged: a first attempt ends; one whose earlier outcome is unknown stays unknown.
      else if (outcome === 'refused' || !sent.unknown) operations.delete(slot);
      if (closed) return;
      patch(sent.visit === visit ? { error: outcome === 'unknown' ? {} : errorInfo(failure) } : {});
    }
  }

  /**
   * Whether a command's answer may replace `record`: no read of it started after the command was last
   * sent, so nothing shown is newer than the answer (P05-21). If so, it is marked as shown now: reads
   * still on their way, sent before it, are older and are dropped.
   */
  const answerIsNewest = (record: string, operation: Operation) => {
    if ((readAt.get(record) ?? 0) > operation.sentAt) return false;
    tick += 1;
    shownAt.set(record, tick);
    return true;
  };

  const rewardScreen = () => {
    const screen = state().screen;
    return screen.kind === 'reward' ? screen.rewardId : null;
  };

  /** The held request of `slot`, if one is unresolved. */
  const heldIn = (slot: string) => operations.get(slot)?.held;

  function selectTab(tab: Tab) {
    leave();
    patch({ tab, screen: { kind: 'tabs' }, error: null, done: null, code: null });
    void loadTab(tab);
  }

  const flow = {
    getState: store.get,
    subscribe: store.subscribe,
    start: () => loadTab('wallet'),
    selectTab,
    /** Re-read what is on screen (pull to refresh, back from the background); commands go on. */
    refresh() {
      const screen = state().screen;
      if (screen.kind === 'reward') return openReward(screen.rewardId);
      if (screen.kind === 'complaint') return openComplaint(screen.complaintId);
      if (screen.kind === 'tabs') {
        leave();
        return loadTab(state().tab);
      }
      if (screen.kind === 'complaintForm') {
        leave();
        patch({ error: null, done: null });
      }
      return Promise.resolve();
    },
    /**
     * One step back, the same for the control on screen and the phone's own (owner decision 65): it only
     * reads. A command on its way goes on and is shown again on its screen.
     */
    back() {
      const { screen, tab } = state();
      if (screen.kind === 'complaintForm') return void openReward(screen.rewardId);
      if (screen.kind === 'complaint' && screen.rewardId) return void openReward(screen.rewardId);
      const to = screen.kind === 'tabs' ? PARENT_TAB[tab] : tab;
      if (to) selectTab(to);
    },
    openReward,
    openComplaint,
    moreWallet: () => walletPage(false),
    moreHistory: () => historyPage(false),
    moreNotices: () => noticesPage(false),
    moreComplaints: () => complaintsPage(false),
    /** Try a failed page of a list again (the first page when nothing was shown). */
    retryList(list: 'wallet' | 'history' | 'notices' | 'complaints') {
      const fresh = !state()[list].loaded;
      if (list === 'wallet') return walletPage(fresh);
      if (list === 'history') return historyPage(fresh);
      if (list === 'notices') return noticesPage(fresh);
      return complaintsPage(fresh);
    },
    /**
     * A short code for the reward on screen. One operation per deliberate press: while a request's outcome
     * is unknown, the press sends that request again, and the server answers `code: null` when it had
     * already issued a code it cannot show again; the next press asks for a new one (P05-11). Only a
     * fresh or a recovered answer ends the operation (P05-16).
     */
    showCode() {
      const rewardId = rewardScreen();
      if (!rewardId) return Promise.resolve();
      return send(
        `code:${rewardId}`,
        () => ({
          name: 'code',
          screen: `reward:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/code`,
          body: undefined,
          accept: (value) => readIssuedCode(value) !== null,
          held: { name: 'code', rewardId },
        }),
        (value, operation) => {
          const issued = readIssuedCode(value);
          if (!issued) return;
          // A code can be shown only now (only its digest is kept), so a late one is still shown on its
          // reward, unless a newer read shows that reward as no longer available; the reward is then read
          // again, and a reward no longer available takes the code away (P05-21).
          if ((readAt.get(`reward:${rewardId}`) ?? 0) > operation.sentAt) {
            const shown = state().reward;
            void rereadReward(rewardId);
            if (shown?.status === 'ready' && shown.value.state !== 'available') return;
          }
          patch({
            code:
              issued.kind === 'recovered'
                ? { recovered: true }
                : {
                    code: issued.code,
                    expiresAt: issued.expiresAt,
                    skewMs: now() - new Date(issued.serverTime).getTime(),
                  },
          });
        },
      );
    },
    /**
     * The customer's answer to the cashier's handover report shown on this reward (P05-07). Once sent, the
     * answer stays bound to the review it was sent for: while its outcome is unknown, either button resends
     * that answer to that review, even if a re-read now shows another review (P05-15).
     */
    answerHandover(answer: 'received' | 'not_received') {
      const rewardId = rewardScreen();
      const reward = state().reward;
      const held = rewardId ? heldIn(`handover:${rewardId}`) : undefined;
      if (!rewardId || (!held && (reward?.status !== 'ready' || !reward.value.handover)))
        return Promise.resolve();
      const reviewId = held?.reviewId ?? (reward as { value: RewardDetail }).value.handover?.reviewId ?? '';
      return send(
        `handover:${rewardId}`,
        () => ({
          name: 'handover',
          screen: `reward:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/handover`,
          body: { reviewId, answer },
          accept: (value) => isHandoverAnswer(value, { rewardId, reviewId, answer }),
          held: { name: 'handover', rewardId, reviewId, answer },
        }),
        () => void rereadReward(rewardId),
      );
    },
    openComplaintForm() {
      const rewardId = rewardScreen();
      if (!rewardId || state().reward?.status !== 'ready') return;
      const reward = (state().reward as { value: RewardDetail }).value;
      const held = heldIn(`complaint:${rewardId}`);
      leave();
      patch({
        screen: { kind: 'complaintForm', rewardId },
        // A report whose outcome is unknown is shown as it was sent, and cannot be edited (P05-15).
        form: held
          ? { shopId: held.shopId ?? '', description: held.description ?? '' }
          : { shopId: reward.shops[0]?.id ?? '', description: '' },
        error: null,
        done: null,
      });
    },
    setForm(form: Partial<CustomerState['form']>) {
      const screen = state().screen;
      if (screen.kind === 'complaintForm' && operations.has(`complaint:${screen.rewardId}`)) return;
      patch({ form: { ...state().form, ...form } });
    },
    fileComplaint() {
      const screen = state().screen;
      if (screen.kind !== 'complaintForm') return Promise.resolve();
      const rewardId = screen.rewardId;
      const slot = `complaint:${rewardId}`;
      const form = state().form;
      const shopId = form.shopId;
      const description = form.description.trim();
      if (!operations.has(slot) && (!shopId || !description)) return Promise.resolve();
      return send(
        slot,
        () => ({
          name: 'complaint',
          screen: `complaintForm:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/complaints`,
          body: { shopId, description },
          accept: (value) => isComplaintAnswer(value, { audience: 'customer', rewardId, shopId }),
          held: { name: 'complaint', rewardId, shopId, description },
        }),
        // From its own form only (`send`): the complaint is then read afresh.
        (value) => void openComplaint((value as { id: string }).id, 'complaint'),
      );
    },
    escalate() {
      const screen = state().screen;
      if (screen.kind !== 'complaint') return Promise.resolve();
      const complaintId = screen.complaintId;
      return send(
        `escalate:${complaintId}`,
        () => ({
          name: 'escalate',
          screen: `complaint:${complaintId}`,
          method: 'POST',
          path: `/v1/me/complaints/${complaintId}/escalation`,
          body: undefined,
          accept: (value) => isComplaintAnswer(value, { audience: 'customer', complaintId }),
          held: { name: 'escalate', complaintId },
        }),
        (value, operation) => {
          // A newer read of this complaint (for example after support resolved it) is never undone by a
          // late answer: the complaint is read again instead (P05-21).
          if (answerIsNewest(`complaint:${complaintId}`, operation))
            patch({ complaint: { status: 'ready', value: value as ComplaintView } });
          else void rereadComplaint(complaintId);
        },
      );
    },
    requestDeletion() {
      return send(
        'deletion',
        () => ({
          name: 'deletion',
          screen: 'tabs:account',
          method: 'POST',
          path: '/v1/me/deletion-request',
          body: { confirm: true, channel: 'app' },
          accept: isDeletionAnswer,
          held: { name: 'deletion' },
        }),
        (value, operation) => {
          if (answerIsNewest('deletion', operation))
            patch({ deletion: { status: 'ready', value: value as DeletionStatus } });
          else void rereadDeletion();
        },
      );
    },
    /**
     * Try again: the unresolved command of this screen, exactly as it was sent, with its key; else the
     * screen is read again.
     */
    retry() {
      const failed = [...operations.values()].find(
        (operation) => operation.screen === screenKey() && operation.unknown && !operation.sending,
      );
      if (!failed) return flow.refresh();
      if (failed.name === 'code') return flow.showCode();
      if (failed.name === 'handover') return flow.answerHandover(failed.held.answer ?? 'received');
      if (failed.name === 'complaint') return flow.fileComplaint();
      if (failed.name === 'escalate') return flow.escalate();
      return flow.requestDeletion();
    },
    /** The session ended or changed: drop every answer still on its way. */
    dispose() {
      closed = true;
    },
  };
  return flow;
}
