import {
  isMarketingPage,
  preferenceAccepted,
  preferenceApplied,
  preferenceRequest,
  type MarketingPageView,
  type MarketingWordingView,
  type PreferenceCommand,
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

const MAX_CHECK_PAGES = 50;

/**
 * The app's marketing preferences (owner decision 61; docs/ux/screens.md, Profile · Preferences). React-free,
 * one per signed-in session (created by the customer area, which the sign-in screen keys by session), so a
 * language switch, a tab switch or a return from the background keeps an unresolved change. The rules are
 * the web's: explicit desired states under one operation key; an unknown outcome keeps the exact request
 * for Retry and offers Check (an authoritative read); a confirmation is accepted only when the answer names
 * the requested brand or program in the requested state. Held in memory only: closing the app forgets an
 * unresolved change (documented limitation, as decision 61, D6, accepts for the existing page-bound commands).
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
    patch({ status: 'loading', error: null });
    try {
      const page = await readPage(null);
      if (closed || at !== generation) return;
      patch({
        status: 'ready',
        brands: page.brands,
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
    patch({ loadingMore: true, error: null });
    try {
      const page = await readPage(nextCursor);
      if (closed || at !== generation) return;
      const known = new Set(store.get().brands.map((brand) => brand.brandId));
      patch({
        loadingMore: false,
        brands: [...store.get().brands, ...page.brands.filter((brand) => !known.has(brand.brandId))],
        nextCursor: page.nextCursor,
      });
    } catch (failure) {
      if (closed || at !== generation) return;
      patch({ loadingMore: false, error: errorInfo(failure) });
    }
  }

  /** Apply a confirmed answer to the brand shown. */
  function apply(command: PreferenceCommand, value: unknown) {
    const answer = value as {
      brand?: { consented: boolean; consentedAt: string | null; brandMuted: boolean };
      program?: { programId: string; muted: boolean };
    };
    patch({
      brands: store.get().brands.map((brand) => {
        if (brand.brandId !== command.brandId) return brand;
        if (answer.brand)
          return {
            ...brand,
            consented: answer.brand.consented,
            consentedAt: answer.brand.consentedAt,
            brandMuted: answer.brand.brandMuted,
          };
        return {
          ...brand,
          programs: brand.programs.map((program) =>
            program.programId === answer.program?.programId
              ? { ...program, muted: answer.program.muted }
              : program,
          ),
        };
      }),
    });
  }

  function savedNotice(command: PreferenceCommand, changed: boolean): PreferencesNotice {
    const params = {
      brand: 'brandName' in command ? command.brandName : '',
      program: command.kind === 'programMute' ? command.programName : '',
    };
    if (!changed)
      return {
        kind: 'success',
        key: 'prefs.saved.unchanged',
        params: { ...params, brand: params.brand || params.program },
      };
    const key: MessageKey =
      command.kind === 'consent'
        ? command.granted
          ? 'prefs.saved.consentOn'
          : 'prefs.saved.consentOff'
        : command.kind === 'brandMute'
          ? command.muted
            ? 'prefs.saved.brandMuted'
            : 'prefs.saved.brandUnmuted'
          : command.muted
            ? 'prefs.saved.programMuted'
            : 'prefs.saved.programUnmuted';
    return { kind: 'success', key, params };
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
      apply(command, value);
      patch({ pending: null, notice: savedNotice(command, (value as { changed: boolean }).changed) });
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

  async function check() {
    const pending = store.get().pending;
    if (!pending || pending.status !== 'unknown') return;
    const sent = operation;
    patch({ pending: { ...pending, status: 'checking' }, notice: null });
    try {
      let cursor: string | null = null;
      let applied: boolean | null = null;
      for (let pages = 0; pages < MAX_CHECK_PAGES; pages += 1) {
        const page: MarketingPageView = await readPage(cursor);
        applied = preferenceApplied(pending.command, page.brands);
        if (applied !== null || !page.nextCursor) break;
        cursor = page.nextCursor;
      }
      if (closed || operation !== sent) return;
      if (applied) {
        operation = null;
        patch({ pending: null, notice: { kind: 'success', key: 'prefs.checked.applied' } });
        await load();
        return;
      }
      patch({
        pending: { ...pending, status: 'unknown', checked: applied === false ? 'not_applied' : 'not_found' },
        notice: { kind: 'info', key: 'prefs.checked.notApplied' },
      });
    } catch (failure) {
      if (closed || operation !== sent) return;
      patch({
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
