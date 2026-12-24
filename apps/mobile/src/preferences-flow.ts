import {
  NOTHING_CONFIRMED,
  confirmPreferences,
  isMarketingPage,
  latestPreference,
  preferenceAccepted,
  preferenceApplied,
  preferenceRequest,
  preferenceResult,
  type BrandPreferenceView,
  type MarketingPageView,
  type MarketingWordingView,
  type PreferenceCommand,
  type ProgramPreferenceView,
} from '@tornaki/domain/messaging';
import type { MessageKey } from '@tornaki/i18n';
import type { CheckoutCall } from './checkout-flow';
import { errorInfo, operationOutcome, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { createStore } from './store';

export type BrandRow = MarketingPageView['brands'][number];

/** What the screen says after a change: a message key and its (untranslated) parameters, or an error code. */
export type PreferencesNotice =
  | { kind: 'success' | 'info'; key: MessageKey; params?: Record<string, string> }
  | { kind: 'error'; error: ErrorInfo };

export interface PreferencesState {
  status: 'loading' | 'ready' | 'failed';
  error: ErrorInfo | null;
  brands: BrandRow[];
  nextCursor: string | null;
  loadingMore: boolean;
  wordings: MarketingWordingView[];
  consentAvailable: boolean;
  /** The one change awaited or without a definite answer; nothing else can be sent meanwhile. */
  pending: {
    command: PreferenceCommand;
    status: 'sending' | 'unknown' | 'checking';
    checked: 'not_applied' | 'not_found' | null;
  } | null;
  notice: PreferencesNotice | null;
}

/** Check reads at most this many pages of 20 brands; beyond them it says that it did not find the brand. */
const MAX_CHECK_PAGES = 50;

/**
 * The app's marketing preferences (owner decision 61; docs/ux/screens.md, Profile · Preferences). React-free,
 * one per signed-in session (created by the customer area, which the sign-in screen keys by session), so a
 * language switch, a tab switch or a return from the background keeps an unresolved change. The rules are
 * the web's: explicit desired states under one operation key; an unknown outcome keeps the exact request
 * for Retry and offers Check (an authoritative read); a confirmation is accepted only when the answer names
 * the requested brand or program. The screen always shows the newest state known here (preference-view.ts,
 * owner decision 62, P06-11): a retry that a newer change replaced shows that newer state and says so. Held in
 * memory only: closing the app forgets an unresolved change (production requirement, release-readiness.md).
 */
export function createPreferencesFlow(input: { call: CheckoutCall; newId?: () => string }) {
  const newId = input.newId ?? newOperationId;
  const store = createStore<PreferencesState>({
    status: 'loading',
    error: null,
    brands: [],
    nextCursor: null,
    loadingMore: false,
    wordings: [],
    consentAvailable: false,
    pending: null,
    notice: null,
  });
  const patch = (next: Partial<PreferencesState>) => store.set({ ...store.get(), ...next });
  let operation: { key: string; request: ReturnType<typeof preferenceRequest> } | null = null;
  let generation = 0;
  let closed = false;
  /** Orders this session's list reads (when they begin) and confirmed answers (when they arrive). */
  let order = 0;
  let confirmed = NOTHING_CONFIRMED;
  /** The brands as each list read returned them, with the order of that read. */
  let listed: { at: number; brand: BrandRow }[] = [];
  const shown = () => listed.map(({ at, brand }) => latestPreference(brand, at, confirmed));

  async function readPage(cursor: string | null): Promise<MarketingPageView> {
    const value = await input.call<unknown>(
      'GET',
      `/v1/me/marketing?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    if (!isMarketingPage(value)) throw {};
    return value;
  }

  async function load() {
    const at = ++generation;
    const readAt = ++order;
    patch({ status: 'loading', loadingMore: false, error: null });
    try {
      const page = await readPage(null);
      if (closed || at !== generation) return;
      listed = page.brands.map((brand) => ({ at: readAt, brand }));
      patch({
        status: 'ready',
        brands: shown(),
        nextCursor: page.nextCursor,
        wordings: page.wordings,
        consentAvailable: page.consentAvailable,
      });
    } catch (failure) {
      if (closed || at !== generation) return;
      patch({ status: 'failed', error: errorInfo(failure) });
    }
  }

  async function more() {
    const { nextCursor, loadingMore } = store.get();
    if (!nextCursor || loadingMore) return;
    const at = generation;
    const readAt = ++order;
    patch({ loadingMore: true, error: null });
    try {
      const page = await readPage(nextCursor);
      if (closed || at !== generation) return;
      const known = new Set(listed.map(({ brand }) => brand.brandId));
      for (const brand of page.brands) if (!known.has(brand.brandId)) listed.push({ at: readAt, brand });
      patch({
        loadingMore: false,
        brands: shown(),
        nextCursor: page.nextCursor,
      });
    } catch (failure) {
      if (closed || at !== generation) return;
      patch({ loadingMore: false, error: errorInfo(failure) });
    }
  }

  type Answer = {
    brand?: BrandPreferenceView;
    program?: ProgramPreferenceView;
    changed: boolean;
    superseded: boolean;
  };

  function answerNotice(command: PreferenceCommand, answer: Answer): PreferencesNotice {
    const brand = 'brandName' in command ? command.brandName : '';
    const program = command.kind === 'programMute' ? command.programName : '';
    const { outcome, state } = preferenceResult(command, answer);
    if (outcome === 'unchanged')
      return { kind: 'success', key: 'prefs.saved.unchanged', params: { brand: brand || program, program } };
    return {
      kind: outcome === 'superseded' ? 'info' : 'success',
      key: `prefs.${outcome}.${state}`,
      params: { brand, program },
    };
  }

  async function send(command: PreferenceCommand) {
    const current = store.get().pending;
    const request = preferenceRequest(command);
    // Only the unresolved request itself may be sent again; nothing else meanwhile.
    if (
      current &&
      !(
        current.status === 'unknown' &&
        operation &&
        JSON.stringify(operation.request) === JSON.stringify(request)
      )
    )
      return;
    if (!operation) operation = { key: newId(), request };
    const sent = operation;
    patch({ pending: { command, status: 'sending', checked: null }, notice: null });
    try {
      const value = await input.call<unknown>(
        'POST',
        sent.request.path,
        { 'idempotency-key': sent.key },
        sent.request.body,
      );
      if (!preferenceAccepted(command, value)) throw {};
      if (closed || operation !== sent) return;
      operation = null;
      const answer = value as Answer;
      confirmed = confirmPreferences(
        confirmed,
        {
          ...(answer.brand ? { brand: answer.brand } : {}),
          ...(answer.program ? { programs: [answer.program] } : {}),
        },
        ++order,
      );
      patch({ pending: null, brands: shown(), notice: answerNotice(command, answer) });
    } catch (failure) {
      if (closed || operation !== sent) return;
      const outcome = operationOutcome(failure);
      const wasUnknown = current?.status === 'unknown';
      if (outcome === 'unknown' || (outcome === 'not_sent' && wasUnknown)) {
        patch({
          pending: { command, status: 'unknown', checked: null },
          notice: outcome === 'unknown' ? null : { kind: 'error', error: errorInfo(failure) },
        });
        return;
      }
      operation = null;
      patch({ pending: null, notice: { kind: 'error', error: errorInfo(failure) } });
    }
  }

  /** Read what is saved until the brand is found, show it, and settle the unknown change if it matches. */
  async function check() {
    const pending = store.get().pending;
    if (!pending || pending.status !== 'unknown') return;
    const sent = operation;
    patch({ pending: { ...pending, status: 'checking' }, notice: null });
    try {
      let cursor: string | null = null;
      let applied: boolean | null = null;
      for (let pages = 0; pages < MAX_CHECK_PAGES; pages += 1) {
        const readAt = ++order;
        const page: MarketingPageView = await readPage(cursor);
        if (closed || operation !== sent) return;
        for (const brand of page.brands)
          confirmed = confirmPreferences(confirmed, { brand, programs: brand.programs }, readAt);
        applied = preferenceApplied(pending.command, page.brands);
        if (applied !== null || !page.nextCursor) break;
        cursor = page.nextCursor;
      }
      if (applied) {
        operation = null;
        patch({
          pending: null,
          brands: shown(),
          notice: { kind: 'success', key: 'prefs.checked.applied' },
        });
        return;
      }
      const found = applied === false;
      patch({
        pending: { ...pending, status: 'unknown', checked: found ? 'not_applied' : 'not_found' },
        brands: shown(),
        notice: { kind: 'info', key: found ? 'prefs.checked.notApplied' : 'prefs.checked.notFound' },
      });
    } catch (failure) {
      if (closed || operation !== sent) return;
      patch({
        brands: shown(),
        pending: { ...pending, status: 'unknown' },
        notice: { kind: 'error', error: errorInfo(failure) },
      });
    }
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    load,
    more,
    send,
    retry() {
      const pending = store.get().pending;
      if (pending?.status === 'unknown') return send(pending.command);
      return Promise.resolve();
    },
    check,
    /** Give up an unconfirmed change after a check: the next press is a new operation. */
    dismiss() {
      const pending = store.get().pending;
      if (!pending || pending.status !== 'unknown' || !pending.checked) return;
      operation = null;
      patch({ pending: null, notice: null });
      void load();
    },
    /** Back from the background: read again, unless a change is unresolved (its controls stay as they are). */
    refresh() {
      if (store.get().pending) return Promise.resolve();
      return load();
    },
    dispose() {
      closed = true;
    },
  };
}

export type PreferencesFlow = ReturnType<typeof createPreferencesFlow>;
