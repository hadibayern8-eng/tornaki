import { errorInfo, type ErrorInfo } from './error-info';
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
 * - Each command has one operation ID per exact request, kept while its outcome is unknown (a lost
 *   answer, a timeout, a server error, an answer that cannot be read), so Try again, or the same button
 *   pressed again later, sends that request again and it is never recorded twice. A definite answer ends
 *   it; the next press is a new operation (owner decision 52, P05-09 and P05-11).
 * - A command never blocks the app: leaving its screen, or a re-read on return from the background, keeps
 *   its key and lets its answer apply only to the screen it was sent from; an older command's end never
 *   clears a newer one's busy state (P05-09).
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

export type Tab = 'wallet' | 'history' | 'notices' | 'account';

export type Screen =
  | { kind: 'tabs' }
  | { kind: 'reward'; rewardId: string }
  | { kind: 'complaintForm'; rewardId: string }
  | { kind: 'complaint'; complaintId: string };

type CommandName = 'code' | 'handover' | 'complaint' | 'escalate' | 'deletion';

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
  busy: CommandName | null;
  error: ErrorInfo | null;
  /** A command whose answer was lost: Try again resends it with the same key. */
  uncertain: CommandName | null;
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

/** A success whose body is not what the command answers is treated like a lost answer. */
class Unreadable extends Error {}
const ensure = <T>(value: unknown, ok: (value: Record<string, unknown>) => boolean): T => {
  if (!value || typeof value !== 'object' || !ok(value as Record<string, unknown>)) throw new Unreadable();
  return value as T;
};

const PAGE = 20;
const withCursor = (path: string, cursor: string | null) =>
  `${path}${path.includes('?') ? '&' : '?'}limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

export function createCustomerFlow(input: {
  call: CheckoutCall;
  channel?: 'app';
  newId?: () => string;
  now?: () => number;
}) {
  const call = input.call;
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
    done: null,
    form: { shopId: '', description: '' },
  });
  let closed = false;
  /** Incremented by every read and navigation: a read answered after another one started is dropped. */
  let screenGeneration = 0;
  /** Incremented by every command start and navigation: only the latest command clears `busy`. */
  let latestCommand = 0;
  const keys = new Map<string, string>();
  const inFlight = new Set<string>();
  /** The last handover answer sent: Try again after a lost answer resends exactly it. */
  let lastAnswer: 'received' | 'not_received' | null = null;
  const patch = (next: Partial<CustomerState>) => {
    if (!closed) store.set({ ...store.get(), ...next });
  };
  const state = () => store.get();
  /** Which screen a command belongs to: its answer is applied there only. */
  const screenKey = () => {
    const screen = state().screen;
    if (screen.kind === 'tabs') return `tabs:${state().tab}`;
    if (screen.kind === 'complaint') return `complaint:${screen.complaintId}`;
    return `${screen.kind}:${screen.rewardId}`;
  };
  /** Leaving a screen: its commands go on, but nothing on the next screen waits for them. */
  const leave = () => {
    screenGeneration += 1;
    latestCommand += 1;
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
    const at = screenGeneration;
    patch({ deletion: { status: 'loading' } });
    const [deletion] = await Promise.all([
      load<DeletionStatus>('/v1/me/deletion-request'),
      complaintsPage(true),
    ]);
    if (at === screenGeneration) patch({ deletion });
  }

  async function openReward(rewardId: string) {
    leave();
    const at = screenGeneration;
    patch({
      screen: { kind: 'reward', rewardId },
      reward: { status: 'loading' },
      ...(state().screen.kind === 'reward' && screenKey() === `reward:${rewardId}` ? {} : { code: null }),
      busy: null,
      error: null,
      done: null,
      uncertain: null,
    });
    const reward = await load<RewardDetail>(`/v1/me/rewards/${rewardId}`);
    if (at === screenGeneration) patch({ reward });
  }

  async function openComplaint(complaintId: string, done: CommandName | null = null) {
    leave();
    const at = screenGeneration;
    patch({
      screen: { kind: 'complaint', complaintId },
      complaint: { status: 'loading' },
      busy: null,
      error: null,
      done,
      uncertain: null,
    });
    const complaint = await load<ComplaintView>(`/v1/me/complaints/${complaintId}`);
    if (at === screenGeneration) patch({ complaint });
  }

  /**
   * Run one command with its operation key. The key belongs to the exact request (`scope` names it);
   * an unknown outcome keeps it for Try again. The answer applies to the screen it was sent from only;
   * `busy` is cleared by the latest command only, and never left set.
   */
  async function run<T>(
    name: CommandName,
    scope: string,
    send: (key: string) => Promise<unknown>,
    check: (value: Record<string, unknown>) => boolean,
    after: (value: T) => void,
  ) {
    const id = `${name}:${scope}`;
    // The same request already on its way is not sent twice; another command may go meanwhile.
    if (inFlight.has(id)) return;
    inFlight.add(id);
    const key = keys.get(id) ?? newId();
    keys.set(id, key);
    const token = ++latestCommand;
    const from = screenKey();
    patch({ busy: name, error: null, done: null });
    try {
      const value = ensure<T>(await send(key), check);
      keys.delete(id);
      if (closed) return;
      const here = screenKey() === from;
      patch({
        ...(token === latestCommand ? { busy: null } : {}),
        ...(here ? { uncertain: null, done: name } : {}),
      });
      if (here) after(value);
    } catch (failure) {
      const error: ErrorInfo = failure instanceof Unreadable ? {} : errorInfo(failure);
      const unknown = error.code === 'network' || error.code === undefined;
      if (!unknown) keys.delete(id);
      if (closed) return;
      const here = screenKey() === from;
      patch({
        ...(token === latestCommand ? { busy: null } : {}),
        ...(here ? { error, uncertain: unknown ? name : null } : {}),
      });
    } finally {
      inFlight.delete(id);
    }
  }

  const flow = {
    getState: store.get,
    subscribe: store.subscribe,
    start: () => loadTab('wallet'),
    selectTab(tab: Tab) {
      leave();
      patch({
        tab,
        screen: { kind: 'tabs' },
        busy: null,
        error: null,
        done: null,
        uncertain: null,
        code: null,
      });
      void loadTab(tab);
    },
    /** Re-read what is on screen (pull to refresh, back from the background); commands go on. */
    refresh() {
      const screen = state().screen;
      if (screen.kind === 'reward') return openReward(screen.rewardId);
      if (screen.kind === 'complaint') return openComplaint(screen.complaintId);
      if (screen.kind === 'tabs') {
        screenGeneration += 1;
        return loadTab(state().tab);
      }
      return Promise.resolve();
    },
    back() {
      leave();
      patch({ screen: { kind: 'tabs' }, code: null, busy: null, error: null, done: null, uncertain: null });
      void loadTab(state().tab);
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
     * A short code for the reward on screen. One operation per deliberate press: a press after a lost
     * answer sends the same request again, and the server answers `code: null` when that request had
     * already issued a code it cannot show again; the next press asks for a new one (P05-11).
     */
    showCode() {
      const screen = state().screen;
      if (screen.kind !== 'reward') return Promise.resolve();
      return run<{ code: string | null; expiresAt: string | null; serverTime: string }>(
        'code',
        screen.rewardId,
        (key) => call('POST', `/v1/me/rewards/${screen.rewardId}/code`, { 'idempotency-key': key }),
        (value) =>
          (typeof value.code === 'string' || value.code === null) && typeof value.serverTime === 'string',
        (value) =>
          patch({
            code:
              value.code === null || value.expiresAt === null
                ? { recovered: true }
                : {
                    code: value.code,
                    expiresAt: value.expiresAt,
                    skewMs: now() - new Date(value.serverTime).getTime(),
                  },
          }),
      );
    },
    /** The customer's answer to the cashier's handover report shown on this reward (P05-07). */
    answerHandover(answer: 'received' | 'not_received') {
      const screen = state().screen;
      const reward = state().reward;
      if (screen.kind !== 'reward' || reward?.status !== 'ready' || !reward.value.handover)
        return Promise.resolve();
      const reviewId = reward.value.handover.reviewId;
      lastAnswer = answer;
      return run(
        'handover',
        `${screen.rewardId}:${reviewId}:${answer}`,
        (key) =>
          call(
            'POST',
            `/v1/me/rewards/${screen.rewardId}/handover`,
            { 'idempotency-key': key },
            { reviewId, answer },
          ),
        (value) => value.state === 'confirmed' || value.state === 'released',
        () => void openReward(screen.rewardId),
      );
    },
    openComplaintForm() {
      const screen = state().screen;
      if (screen.kind !== 'reward' || state().reward?.status !== 'ready') return;
      const reward = (state().reward as { value: RewardDetail }).value;
      leave();
      patch({
        screen: { kind: 'complaintForm', rewardId: screen.rewardId },
        form: { shopId: reward.shops[0]?.id ?? '', description: '' },
        busy: null,
        error: null,
        done: null,
        uncertain: null,
      });
    },
    setForm(form: Partial<CustomerState['form']>) {
      patch({ form: { ...state().form, ...form } });
    },
    fileComplaint() {
      const screen = state().screen;
      const form = state().form;
      if (screen.kind !== 'complaintForm' || !form.shopId || !form.description.trim())
        return Promise.resolve();
      return run<ComplaintView>(
        'complaint',
        `${screen.rewardId}:${form.shopId}:${form.description.trim()}`,
        (key) =>
          call(
            'POST',
            `/v1/me/rewards/${screen.rewardId}/complaints`,
            { 'idempotency-key': key },
            { shopId: form.shopId, description: form.description.trim() },
          ),
        (value) => typeof value.id === 'string',
        (complaint) => void openComplaint(complaint.id, 'complaint'),
      );
    },
    escalate() {
      const screen = state().screen;
      if (screen.kind !== 'complaint') return Promise.resolve();
      return run<ComplaintView>(
        'escalate',
        screen.complaintId,
        (key) =>
          call('POST', `/v1/me/complaints/${screen.complaintId}/escalation`, { 'idempotency-key': key }),
        (value) => typeof value.id === 'string',
        (complaint) => patch({ complaint: { status: 'ready', value: complaint } }),
      );
    },
    requestDeletion() {
      return run<DeletionStatus>(
        'deletion',
        'request',
        (key) =>
          call(
            'POST',
            '/v1/me/deletion-request',
            { 'idempotency-key': key },
            { confirm: true, channel: 'app' },
          ),
        (value) => typeof value.pending === 'object' && value.pending !== null,
        (deletion) => patch({ deletion: { status: 'ready', value: deletion } }),
      );
    },
    /** Try again: the same command, with the same key when its outcome is unknown; else re-read. */
    retry() {
      const failed = state().uncertain;
      if (failed === 'code') return flow.showCode();
      // The answer is bound to its review and its key: the same answer to the same review is resent.
      if (failed === 'handover' && lastAnswer) return flow.answerHandover(lastAnswer);
      if (failed === 'complaint') return flow.fileComplaint();
      if (failed === 'escalate') return flow.escalate();
      if (failed === 'deletion') return flow.requestDeletion();
      return flow.refresh();
    },
    /** The session ended or changed: drop every answer still on its way. */
    dispose() {
      closed = true;
    },
  };
  return flow;
}
