import { ATTEMPT_AFTER, isAttemptAnswer, readQrAnswer } from '@tornaki/domain/rewards';
import { errorInfo, operationEnds, operationOutcome, UNUSABLE, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { REQUEST_MS, withDeadline } from './request-deadline';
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
 * - Until then nothing replaces it: the screen cannot be left, by any control, and no other command is
 *   sent (owner decision 65A, MDA-057). A reserved reward is left only by cancelling or finishing it, or
 *   when its reservation ends. `dispose` (sign-out, another session) always works.
 * - A QR whose answer was lost cannot be shown again (only its digest exists): the screen says so and
 *   offers a fresh one, which invalidates the old one.
 * - Countdowns use the server's expiry and clock (skew-corrected); the server decides expiry.
 * - The status is polled every two seconds while a QR is shown and the app is in the foreground. A
 *   reservation is read again when its time is up, so that a lapsed one does not hold the screen.
 * - Every read is checked before it changes anything, as a command's answer is: one that is empty, cut off,
 *   incomplete, contradictory or about another attempt or shop is a failed read, never an outcome. The
 *   last valid attempt stays, with its unanswered command, and the next poll asks again (owner decisions
 *   65B, MDA-060, and 65C, MDA-061).
 * - Answers that arrive after the screen closed or a newer action began are dropped, and so is a read
 *   overtaken by a newer read or by a command's answer. An attempt has no version: this order is the
 *   app's own, of when it asked, not the server's.
 */
export interface AttemptView {
  attemptId: string;
  shopId: string;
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
      /** The code was sent and its answer lost: only the same verification is sent again. */
      unconfirmed: boolean;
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
      /** The command whose answer was lost: only the same one is sent again. */
      unconfirmed: Command | null;
      note: string;
    };

const isOpen = (status: AttemptView['status']) => status === 'reserved' || status === 'qr_issued';

/**
 * Whether the screen may be left at all, by any control (owner decision 65A): not while a request or an
 * unanswered command is out, nor while the reward is reserved or being collected.
 */
export function collectionCanClose(state: CollectionState): boolean {
  if (state.kind === 'closed') return true;
  if (state.busy || state.unconfirmed) return false;
  return state.kind === 'entry' || !isOpen(state.attempt.status);
}

/**
 * Whether Back returns to the tiles, the same for the control on screen and the phone's own (owner
 * decision 65). After a QR lapsed unscanned "customer left without confirming" may still be needed:
 * there Back stays, and only the screen's own button leaves.
 */
export function collectionCanGoBack(state: CollectionState): boolean {
  if (state.kind === 'closed') return false;
  const mayReport =
    state.kind === 'attempt' &&
    state.attempt.status === 'expired' &&
    state.attempt.endReason === 'qr_expired';
  return collectionCanClose(state) && !mayReport;
}

/** Whether a note for the manager would be lost by leaving. */
export const noteWritten = (state: CollectionState) =>
  state.kind === 'attempt' && state.attempt.status === 'expired' && state.note.trim() !== '';

const POLL_MS = 2_000;

export type CollectionFlow = ReturnType<typeof createCollectionFlow>;

export function createCollectionFlow(input: {
  call: CheckoutCall;
  shopId: string;
  newId?: () => string;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  /** Per request (default 15 s). */
  deadlineMs?: number;
}) {
  const { shopId } = input;
  const call = withDeadline(input.call, () => input.deadlineMs ?? REQUEST_MS);
  const newId = input.newId ?? newOperationId;
  const now = input.now ?? (() => Date.now());
  const setTimer = input.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = input.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const store = createStore<CollectionState>({ kind: 'closed' });
  let generation = 0;
  let closed = false;
  let foreground = true;
  let poll: unknown = null;
  /** Raised by every read sent and every attempt shown: an answer to an earlier read is out of date. */
  let reads = 0;
  /** The pending action, exactly as it was sent: resent by Try again while its outcome is unknown. */
  let pending: { command: Command; key: string; path: string; body: unknown } | null = null;

  const live = (at: number) => !closed && at === generation;
  const skewOf = (serverTime: string) => now() - new Date(serverTime).getTime();

  function stopPolling() {
    if (poll !== null) clearTimer(poll);
    poll = null;
  }

  function schedulePoll() {
    stopPolling();
    const state = store.get();
    if (closed || !foreground || state.kind !== 'attempt' || !isOpen(state.attempt.status)) return;
    const at = generation;
    const lapses = new Date(state.attempt.activeUntil).getTime() + state.skewMs - now();
    const wait = state.attempt.status === 'reserved' ? Math.max(POLL_MS, lapses) : POLL_MS;
    poll = setTimer(async () => {
      poll = null;
      await read(state.attempt.attemptId, at);
      if (live(at)) schedulePoll();
    }, wait);
  }

  /** Ask what the attempt is now. A read that fails or cannot be used is never an outcome. */
  async function read(attemptId: string, at: number) {
    const mine = (reads += 1);
    const state = store.get();
    // An attempt never returns to a mere reservation once its QR was issued.
    const statuses =
      state.kind === 'attempt' && state.attempt.status !== 'reserved' ? ATTEMPT_AFTER.qr : undefined;
    const expect = { shopId, attemptId, ...(statuses ? { statuses } : {}) };
    try {
      const view = await call<unknown>('GET', `/v1/reward-collections/${attemptId}`);
      if (live(at) && mine === reads && isAttemptAnswer(view, expect)) showRead(view as AttemptView);
    } catch {
      // What is on screen stays: the next poll or action asks again.
    }
  }

  /**
   * The attempt as the server reads now. Once it ended, an unanswered command can change nothing more and
   * is settled; only a handover report may still follow a QR that lapsed.
   */
  function showRead(view: AttemptView) {
    const current = store.get();
    if (current.kind !== 'attempt') return;
    const settled =
      pending !== null &&
      !isOpen(view.status) &&
      !(view.status === 'expired' && pending.command === 'report');
    if (settled) pending = null;
    store.set({
      ...current,
      attempt: view,
      qr: view.status === 'qr_issued' ? current.qr : null,
      skewMs: skewOf(view.serverTime),
      ...(settled ? { error: null, unconfirmed: null } : {}),
    });
  }

  function showAttempt(view: AttemptView, qr: { url: string; expiresAt: string } | null, qrLost = false) {
    const current = store.get();
    reads += 1;
    store.set({
      kind: 'attempt',
      attempt: view,
      qr,
      qrLost,
      skewMs: skewOf(view.serverTime),
      busy: null,
      error: null,
      unconfirmed: null,
      note: current.kind === 'attempt' ? current.note : '',
    });
    schedulePoll();
  }

  function fail(failure: unknown) {
    const current = store.get();
    const error = errorInfo(failure);
    if (current.kind === 'entry')
      store.set({ ...current, busy: false, error, unconfirmed: pending !== null });
    else if (current.kind === 'attempt')
      store.set({ ...current, busy: null, error, unconfirmed: pending?.command ?? null });
  }

  /** A failure whose outcome is unknown keeps the pending action; a definite one ends it. */
  const settle = (sent: typeof pending, failure: unknown, unknown: boolean) => {
    if (operationEnds(operationOutcome(failure), unknown) && pending === sent) pending = null;
  };

  async function verify() {
    const state = store.get();
    if (state.kind !== 'entry' || state.busy) return;
    // While a verification's outcome is unknown, only it is sent again, with the code it carried.
    if (pending?.command !== 'verify')
      pending = {
        command: 'verify',
        key: newId(),
        path: `/v1/shops/${shopId}/reward-collections`,
        body: { code: state.code },
      };
    const sent = pending;
    const at = ++generation;
    store.set({ ...state, busy: true, error: null });
    try {
      const view = await call<unknown>('POST', sent.path, { 'idempotency-key': sent.key }, sent.body);
      if (!isAttemptAnswer(view, { shopId })) throw UNUSABLE;
      if (pending === sent) pending = null;
      if (!live(at)) return;
      showAttempt(view as AttemptView, null);
    } catch (failure) {
      settle(sent, failure, state.unconfirmed);
      if (!live(at)) return;
      fail(failure);
    }
  }

  async function command(name: Exclude<Command, 'verify'>, path: string, body?: unknown) {
    const state = store.get();
    if (state.kind !== 'attempt' || state.busy) return;
    // A command whose outcome is unknown is settled first: no other one replaces it.
    if (state.unconfirmed && state.unconfirmed !== name) return;
    const attemptId = state.attempt.attemptId;
    pending ??= {
      command: name,
      key: newId(),
      path: `/v1/reward-collections/${attemptId}/${path}`,
      body,
    };
    const sent = pending;
    const at = ++generation;
    stopPolling();
    store.set({ ...state, busy: name, error: null });
    try {
      const answer = await call<unknown>('POST', sent.path, { 'idempotency-key': sent.key }, sent.body);
      // The attempt it was sent for; a QR answer with its link, or the note that it cannot be shown again.
      const expect = { shopId, attemptId };
      const qr = name === 'qr' ? readQrAnswer(answer, expect) : null;
      if (name === 'qr' ? !qr : !isAttemptAnswer(answer, { ...expect, statuses: ATTEMPT_AFTER[name] }))
        throw UNUSABLE;
      if (pending === sent) pending = null;
      if (!live(at)) return;
      showAttempt(answer as AttemptView, qr?.qr ?? null, qr?.lost ?? false);
    } catch (failure) {
      settle(sent, failure, state.unconfirmed !== null);
      if (!live(at)) return;
      fail(failure);
      // After a refusal: show what the attempt is now, and keep the refusal's message.
      if (pending === null) await read(attemptId, at);
      if (live(at)) schedulePoll();
    }
  }

  /** Back to the tiles, or nothing while the screen may not be left (collectionCanClose). */
  function close() {
    if (!collectionCanClose(store.get())) return;
    generation += 1;
    stopPolling();
    store.set({ kind: 'closed' });
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    /** The cashier opened collection from a program tile. */
    open(programId: string) {
      if (closed || !collectionCanClose(store.get())) return;
      generation += 1;
      stopPolling();
      store.set({ kind: 'entry', programId, code: '', busy: false, error: null, unconfirmed: false });
    },
    setCode(code: string) {
      const state = store.get();
      // A verification on its way, or whose outcome is unknown, keeps the code it was sent with (P05-15).
      if (state.kind === 'entry' && !state.busy && !state.unconfirmed)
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
      if (state.kind === 'attempt' && !state.busy && state.unconfirmed !== 'report')
        store.set({ ...state, note: note.slice(0, 500) });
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
      generation += 1;
      pending = null;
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
