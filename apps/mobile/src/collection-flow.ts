import { isAttemptAnswer, readQrAnswer } from '@tornaki/domain/rewards';
import { errorInfo, operationOutcome, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { createStore } from './store';
import type { CheckoutCall } from './checkout-flow';

/**
 * The cashier's reward collection (phase 05; owner decision 51, D7 and D8; docs/decisions/0021,
 * section 5), free of React Native so it runs in unit tests. Verify the customer's short code, see the
 * exact reward, hand it over and show the single-use QR the customer scans with their phone camera.
 * The cashier can never record the collection: only the customer's confirmation does.
 *
 * - One operation per deliberate action: its key and exact request, kept for Try again while its outcome
 *   is unknown (a lost answer, a 5xx, an answer that is not this command's), and resent as it was: a
 *   code edited meanwhile is not sent under the earlier key (owner decision 53, P05-15 and P05-16). A
 *   definite answer, checked with `@tornaki/domain/rewards`, ends it; a new action gets a new key.
 * - A QR whose answer was lost cannot be shown again (only its digest exists): the screen says so and
 *   offers a fresh one, which invalidates the old one.
 * - Countdowns use the server's expiry and clock (skew-corrected); the server decides expiry.
 * - The status is polled every two seconds while a QR is shown and the app is in the foreground.
 * - Answers that arrive after the screen closed or a newer action began are dropped.
 */
export interface AttemptView {
  attemptId: string;
  status:
    'reserved' | 'qr_issued' | 'confirmed' | 'expired' | 'cancelled' | 'handover_review' | 'review_closed';
  endReason: string | null;
  reward: {
    programName: string;
    description: string;
    kind: 'item' | 'discount';
    percent: number | null;
    amountMinor: number | null;
    currency: 'USD' | 'LBP' | null;
  };
  collectionDeadline: string;
  canReissue: boolean;
  activeUntil: string;
  qrExpiresAt: string | null;
  serverTime: string;
}

type Command = 'verify' | 'qr' | 'cancel' | 'report';

export type CollectionState =
  | { kind: 'closed' }
  | {
      kind: 'entry';
      programId: string;
      code: string;
      busy: boolean;
      error: ErrorInfo | null;
      /** The code was sent and its answer lost: only the same verification is sent again. */ unconfirmed: boolean;
    }
  | {
      kind: 'attempt';
      attempt: AttemptView;
      /** The QR to draw, only from the answer that issued it. */
      qr: { url: string; expiresAt: string } | null;
      /** The QR was issued but its answer was lost: offer a fresh one. */
      qrLost: boolean;
      skewMs: number;
      busy: Command | null;
      error: ErrorInfo | null;
      note: string;
    };

/**
 * Whether Back returns to the tiles, the same for the control on screen and the phone's own (owner
 * decision 65). Not while a request or an unconfirmed verification is out, nor while the reward is
 * reserved, being collected, or may still need "customer left without confirming"; there the
 * deliberate buttons decide.
 */
export function collectionCanGoBack(state: CollectionState): boolean {
  if (state.kind === 'closed') return false;
  if (state.kind === 'entry') return !state.busy && !state.unconfirmed;
  const { status, endReason } = state.attempt;
  const open = status === 'reserved' || status === 'qr_issued';
  return !state.busy && !open && !(status === 'expired' && endReason === 'qr_expired');
}

const POLL_MS = 2_000;

export type CollectionFlow = ReturnType<typeof createCollectionFlow>;

export function createCollectionFlow(input: {
  call: CheckoutCall;
  shopId: string;
  newId?: () => string;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}) {
  const call = input.call;
  const newId = input.newId ?? newOperationId;
  const now = input.now ?? (() => Date.now());
  const setTimer = input.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = input.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const store = createStore<CollectionState>({ kind: 'closed' });
  let generation = 0;
  let closed = false;
  let foreground = true;
  let poll: unknown = null;
  /** The pending action, exactly as it was sent: resent by Try again while its outcome is unknown. */
  let pending: { command: Command; key: string; path: string; body: unknown; attemptId?: string } | null =
    null;

  const live = (at: number) => !closed && at === generation;
  const skewOf = (serverTime: string) => now() - new Date(serverTime).getTime();

  function stopPolling() {
    if (poll !== null) clearTimer(poll);
    poll = null;
  }

  function schedulePoll() {
    stopPolling();
    const state = store.get();
    if (!foreground || state.kind !== 'attempt' || state.attempt.status !== 'qr_issued') return;
    const at = generation;
    poll = setTimer(async () => {
      poll = null;
      try {
        const view = await call<AttemptView>('GET', `/v1/reward-collections/${state.attempt.attemptId}`);
        if (!live(at)) return;
        const current = store.get();
        if (current.kind !== 'attempt') return;
        store.set({
          ...current,
          attempt: view,
          qr: view.status === 'qr_issued' ? current.qr : null,
          skewMs: skewOf(view.serverTime),
        });
      } catch {
        // A failed poll is never an outcome: the next one asks again.
      }
      if (live(at)) schedulePoll();
    }, POLL_MS);
  }

  function showAttempt(view: AttemptView, qr: { url: string; expiresAt: string } | null, qrLost = false) {
    const current = store.get();
    store.set({
      kind: 'attempt',
      attempt: view,
      qr,
      qrLost,
      skewMs: skewOf(view.serverTime),
      busy: null,
      error: null,
      note: current.kind === 'attempt' ? current.note : '',
    });
    schedulePoll();
  }

  function fail(failure: unknown) {
    const current = store.get();
    const error = errorInfo(failure);
    if (current.kind === 'entry')
      store.set({ ...current, busy: false, error, unconfirmed: pending !== null });
    else if (current.kind === 'attempt') store.set({ ...current, busy: null, error });
  }

  /** A failure whose outcome is unknown keeps the pending action; a definite one ends it. */
  const settle = (sent: typeof pending, failure: unknown) => {
    if (operationOutcome(failure) !== 'unknown' && pending === sent) pending = null;
  };
  /** A successful status whose answer is not this command's: no answer, as if it were lost (P05-16). */
  const UNUSABLE = { code: 'network' };

  async function verify() {
    const state = store.get();
    if (state.kind !== 'entry' || state.busy) return;
    // While a verification's outcome is unknown, only it is sent again, with the code it carried.
    if (pending?.command !== 'verify')
      pending = {
        command: 'verify',
        key: newId(),
        path: `/v1/shops/${input.shopId}/reward-collections`,
        body: { code: state.code },
      };
    const sent = pending;
    const at = ++generation;
    store.set({ ...state, busy: true, error: null });
    try {
      const view = await call<unknown>('POST', sent.path, { 'idempotency-key': sent.key }, sent.body);
      if (!isAttemptAnswer(view)) throw UNUSABLE;
      if (pending === sent) pending = null;
      if (!live(at)) return;
      showAttempt(view as AttemptView, null);
    } catch (failure) {
      settle(sent, failure);
      if (!live(at)) return;
      fail(failure);
    }
  }

  async function command(name: Exclude<Command, 'verify'>, path: string, body?: unknown) {
    const state = store.get();
    if (state.kind !== 'attempt' || state.busy) return;
    const attemptId = state.attempt.attemptId;
    if (pending?.command !== name || pending.attemptId !== attemptId)
      pending = {
        command: name,
        key: newId(),
        path: `/v1/reward-collections/${attemptId}/${path}`,
        body,
        attemptId,
      };
    const sent = pending;
    const at = ++generation;
    stopPolling();
    store.set({ ...state, busy: name, error: null });
    try {
      const answer = await call<unknown>('POST', sent.path, { 'idempotency-key': sent.key }, sent.body);
      // The attempt it was sent for; a QR answer with its link, or the note that it cannot be shown again.
      const qr = name === 'qr' ? readQrAnswer(answer, attemptId) : null;
      if (name === 'qr' ? !qr : !isAttemptAnswer(answer, { attemptId })) throw UNUSABLE;
      if (pending === sent) pending = null;
      if (!live(at)) return;
      showAttempt(answer as AttemptView, qr?.qr ?? null, qr?.lost ?? false);
    } catch (failure) {
      settle(sent, failure);
      if (!live(at)) return;
      fail(failure);
      schedulePoll();
    }
  }

  /** Back to the tiles (an attempt in progress stays on the server until it lapses or is cancelled). */
  function close() {
    generation += 1;
    pending = null;
    stopPolling();
    store.set({ kind: 'closed' });
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    /** The cashier opened collection from a program tile. */
    open(programId: string) {
      generation += 1;
      pending = null;
      stopPolling();
      store.set({ kind: 'entry', programId, code: '', busy: false, error: null, unconfirmed: false });
    },
    setCode(code: string) {
      const state = store.get();
      // A verification whose outcome is unknown keeps the code it was sent with (P05-15).
      if (pending?.command === 'verify') return;
      if (state.kind === 'entry')
        store.set({
          ...state,
          code: code
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
            .slice(0, 6),
        });
    },
    setNote(note: string) {
      const state = store.get();
      if (state.kind === 'attempt') store.set({ ...state, note: note.slice(0, 500) });
    },
    verify,
    issueQr: () => command('qr', 'qr'),
    cancel: () => command('cancel', 'cancel'),
    reportHandover: () => {
      const state = store.get();
      const note = state.kind === 'attempt' ? state.note.trim() : '';
      return command('report', 'handover-report', note ? { note } : {});
    },
    /** Repeat what failed: with the same key when its outcome is unknown. */
    retry() {
      const state = store.get();
      if (state.kind === 'entry') return verify();
      if (state.kind !== 'attempt' || !pending || pending.command === 'verify') return Promise.resolve();
      const map = { qr: 'qr', cancel: 'cancel', report: 'handover-report' } as const;
      return command(pending.command, map[pending.command], pending.body);
    },
    close,
    /** One step back, or nothing while the screen may not be left (collectionCanGoBack). */
    back() {
      if (collectionCanGoBack(store.get())) close();
    },
    /** The app went to the background or came back: polling stops, then resumes with a fresh read. */
    setForeground(active: boolean) {
      foreground = active;
      if (!active) stopPolling();
      else schedulePoll();
    },
    /** The panel closed (sign-out, another session): drop every answer still on its way. */
    dispose() {
      closed = true;
      stopPolling();
    },
  };
}

/** Whole seconds left on a countdown, from the server's expiry and the measured skew. */
export function secondsLeft(expiresAt: string, skewMs: number, nowMs: number = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() + skewMs - nowMs) / 1000));
}

/** mm:ss for a countdown (Western digits in both languages, owner decision 22). */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
