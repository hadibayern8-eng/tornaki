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
 * - Each command has one operation ID, kept for Try again while its outcome is unknown (a lost answer),
 *   so a report, an escalation or a deletion request is never recorded twice.
 * - Returning to the foreground re-reads the screen on view; nothing is cached as truth.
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
  deadline: string;
  individualDeadline: string | null;
  timeZone: string;
  collectedAt: string | null;
  handoverPending: boolean;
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

export interface DeletionStatus {
  request: { reference: string; status: string; channel: string; receivedAt: string } | null;
  pending: { pendingRewards: number; openComplaints: number; pendingOutageClaims: number };
  processing: string;
  recentlyAuthenticated: boolean;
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
  wallet: Loadable<WalletView>;
  reward: Loadable<RewardDetail> | null;
  code: { code: string; expiresAt: string; skewMs: number } | null;
  complaint: Loadable<ComplaintView> | null;
  complaints: Loadable<ComplaintView[]>;
  history: { items: HistoryItem[]; nextCursor: string | null; loading: boolean; error: ErrorInfo | null };
  notices: Loadable<
    {
      id: string;
      kind: string;
      deliveredAt: string;
      pickupUntil: string | null;
      complaintReference: string | null;
    }[]
  >;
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
    wallet: { status: 'loading' },
    reward: null,
    code: null,
    complaint: null,
    complaints: { status: 'loading' },
    history: { items: [], nextCursor: null, loading: false, error: null },
    notices: { status: 'loading' },
    deletion: { status: 'loading' },
    busy: null,
    error: null,
    uncertain: null,
    done: null,
    form: { shopId: '', description: '' },
  });
  let closed = false;
  let screenGeneration = 0;
  const keys = new Map<string, string>();
  const patch = (next: Partial<CustomerState>) => {
    if (!closed) store.set({ ...store.get(), ...next });
  };

  async function load<T>(path: string): Promise<Loadable<T>> {
    try {
      return { status: 'ready', value: await call<T>('GET', path) };
    } catch (failure) {
      return { status: 'error', error: errorInfo(failure) };
    }
  }

  async function loadTab(tab: Tab) {
    const at = screenGeneration;
    if (tab === 'wallet') {
      patch({ wallet: { status: 'loading' } });
      const wallet = await load<WalletView>('/v1/me/wallet');
      if (at === screenGeneration) patch({ wallet });
    } else if (tab === 'history') {
      patch({ history: { items: [], nextCursor: null, loading: true, error: null } });
      await moreHistory(true, at);
    } else if (tab === 'notices') {
      patch({ notices: { status: 'loading' } });
      const notices = await load<{ notices: CustomerState['notices'] extends Loadable<infer U> ? U : never }>(
        '/v1/me/notices',
      );
      if (at === screenGeneration)
        patch({
          notices: notices.status === 'ready' ? { status: 'ready', value: notices.value.notices } : notices,
        });
    } else {
      patch({ deletion: { status: 'loading' }, complaints: { status: 'loading' } });
      const [deletion, complaints] = await Promise.all([
        load<DeletionStatus>('/v1/me/deletion-request'),
        load<{ complaints: ComplaintView[] }>('/v1/me/complaints'),
      ]);
      if (at === screenGeneration)
        patch({
          deletion,
          complaints:
            complaints.status === 'ready'
              ? { status: 'ready', value: complaints.value.complaints }
              : complaints,
        });
    }
  }

  async function moreHistory(fresh = false, at = screenGeneration) {
    const state = store.get().history;
    const cursor = fresh ? null : state.nextCursor;
    patch({ history: { ...state, items: fresh ? [] : state.items, loading: true, error: null } });
    try {
      const page = await call<{ items: HistoryItem[]; nextCursor: string | null }>(
        'GET',
        `/v1/me/history?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      if (at !== screenGeneration) return;
      const items = fresh ? page.items : [...store.get().history.items, ...page.items];
      patch({ history: { items, nextCursor: page.nextCursor, loading: false, error: null } });
    } catch (failure) {
      if (at === screenGeneration)
        patch({ history: { ...store.get().history, loading: false, error: errorInfo(failure) } });
    }
  }

  async function openReward(rewardId: string) {
    const at = ++screenGeneration;
    patch({
      screen: { kind: 'reward', rewardId },
      reward: { status: 'loading' },
      code: null,
      error: null,
      done: null,
      uncertain: null,
    });
    const reward = await load<RewardDetail>(`/v1/me/rewards/${rewardId}`);
    if (at === screenGeneration) patch({ reward });
  }

  async function openComplaint(complaintId: string, done: CommandName | null = null) {
    const at = ++screenGeneration;
    patch({
      screen: { kind: 'complaint', complaintId },
      complaint: { status: 'loading' },
      error: null,
      done,
      uncertain: null,
    });
    const complaint = await load<ComplaintView>(`/v1/me/complaints/${complaintId}`);
    if (at === screenGeneration) patch({ complaint });
  }

  /** Run one command with its operation key; a lost answer keeps the key for Try again. */
  async function run<T>(
    name: CommandName,
    scope: string,
    send: (key: string) => Promise<T>,
    after: (value: T) => void,
  ) {
    if (store.get().busy) return;
    const id = `${name}:${scope}`;
    const key = keys.get(id) ?? newId();
    keys.set(id, key);
    const at = screenGeneration;
    patch({ busy: name, error: null, done: null });
    try {
      const value = await send(key);
      keys.delete(id);
      if (closed || at !== screenGeneration) return;
      patch({ busy: null, uncertain: null, done: name });
      after(value);
    } catch (failure) {
      const error = errorInfo(failure);
      const unknown = error.code === 'network' || error.code === undefined;
      if (!unknown) keys.delete(id);
      if (!closed && at === screenGeneration) patch({ busy: null, error, uncertain: unknown ? name : null });
    }
  }

  const state = () => store.get();

  const flow = {
    getState: store.get,
    subscribe: store.subscribe,
    start: () => loadTab('wallet'),
    selectTab(tab: Tab) {
      screenGeneration += 1;
      patch({ tab, screen: { kind: 'tabs' }, error: null, done: null, uncertain: null, code: null });
      void loadTab(tab);
    },
    /** Re-read what is on screen (pull to refresh, back from the background). */
    refresh() {
      const screen = state().screen;
      if (screen.kind === 'reward') return openReward(screen.rewardId);
      if (screen.kind === 'complaint') return openComplaint(screen.complaintId);
      if (screen.kind === 'tabs') return loadTab(state().tab);
      return Promise.resolve();
    },
    back() {
      screenGeneration += 1;
      patch({ screen: { kind: 'tabs' }, code: null, error: null, done: null, uncertain: null });
      void loadTab(state().tab);
    },
    openReward,
    openComplaint,
    moreHistory: () => moreHistory(false),
    /** A fresh short code for the reward on screen (the previous one stops working). */
    showCode() {
      const screen = state().screen;
      if (screen.kind !== 'reward') return Promise.resolve();
      return run(
        'code',
        `${screen.rewardId}:${Date.now()}`,
        (key) =>
          call<{ code: string; expiresAt: string; serverTime: string }>(
            'POST',
            `/v1/me/rewards/${screen.rewardId}/code`,
            { 'idempotency-key': key },
          ),
        (value) =>
          patch({
            code: {
              code: value.code,
              expiresAt: value.expiresAt,
              skewMs: now() - new Date(value.serverTime).getTime(),
            },
          }),
      );
    },
    /** The customer's answer to a cashier's handover report. */
    answerHandover(answer: 'received' | 'not_received') {
      const screen = state().screen;
      if (screen.kind !== 'reward') return Promise.resolve();
      return run(
        'handover',
        `${screen.rewardId}:${answer}`,
        (key) =>
          call('POST', `/v1/me/rewards/${screen.rewardId}/handover`, { 'idempotency-key': key }, { answer }),
        () => void openReward(screen.rewardId),
      );
    },
    openComplaintForm() {
      const screen = state().screen;
      if (screen.kind !== 'reward' || state().reward?.status !== 'ready') return;
      const reward = (state().reward as { value: RewardDetail }).value;
      screenGeneration += 1;
      patch({
        screen: { kind: 'complaintForm', rewardId: screen.rewardId },
        form: { shopId: reward.shops[0]?.id ?? '', description: '' },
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
      return run(
        'complaint',
        `${screen.rewardId}:${form.shopId}:${form.description.trim()}`,
        (key) =>
          call<ComplaintView>(
            'POST',
            `/v1/me/rewards/${screen.rewardId}/complaints`,
            { 'idempotency-key': key },
            {
              shopId: form.shopId,
              description: form.description.trim(),
            },
          ),
        (complaint) => void openComplaint(complaint.id, 'complaint'),
      );
    },
    escalate() {
      const screen = state().screen;
      if (screen.kind !== 'complaint') return Promise.resolve();
      return run(
        'escalate',
        screen.complaintId,
        (key) =>
          call<ComplaintView>('POST', `/v1/me/complaints/${screen.complaintId}/escalation`, {
            'idempotency-key': key,
          }),
        (complaint) => patch({ complaint: { status: 'ready', value: complaint } }),
      );
    },
    requestDeletion() {
      return run(
        'deletion',
        'request',
        (key) =>
          call<DeletionStatus>(
            'POST',
            '/v1/me/deletion-request',
            { 'idempotency-key': key },
            { confirm: true, channel: 'app' },
          ),
        (deletion) => patch({ deletion: { status: 'ready', value: deletion } }),
      );
    },
    /** Try again: the same command, with the same key when its outcome is unknown. */
    retry() {
      const failed = state().uncertain;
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
