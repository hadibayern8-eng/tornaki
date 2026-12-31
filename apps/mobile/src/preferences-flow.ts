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
import type { Locale, MessageKey } from '@tornaki/i18n';
import type { CheckoutCall } from './checkout-flow';
import { errorInfo, operationOutcome, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { createStore } from './store';

export type BrandRow = MarketingPageView['brands'][number];

/**
 * What the page says after a change: a message key and its (untranslated) parameters, or an error code; and which
 * change it was `about`, so that it stands beside its control and nowhere else (decision 80, C5-F03 and F08).
 */
export type PreferencesNotice = { about?: PreferenceCommand } & (
  | { kind: 'success' | 'info'; key: MessageKey; params?: Record<string, string> }
  | { kind: 'error'; error: ErrorInfo }
);

/** The page shown within *Messages from shops*. The one about the phone may lie over a brand's. */
export type PreferencesPage =
  { kind: 'list' } | { kind: 'brand'; brandId: string } | { kind: 'device'; over: string | null };

export interface PreferencesState {
  /** The last read of the list: on its way, answered, or failed. The brands and wordings of the one before stay. */
  status: 'loading' | 'ready' | 'failed';
  error: ErrorInfo | null;
  brands: BrandRow[];
  nextCursor: string | null;
  loadingMore: boolean;
  /** *Show more brands* failed: the brands stay, and the same page can be asked for again (C5-F04). */
  moreError: ErrorInfo | null;
  wordings: MarketingWordingView[];
  consentAvailable: boolean;
  /** Wordings the server refused: never agreed to again (C5-F06). */
  refusedWordings: readonly string[];
  page: PreferencesPage;
  /** The one change awaited or without a definite answer; nothing else can be sent meanwhile. */
  pending: {
    command: PreferenceCommand;
    status: 'sending' | 'unknown' | 'checking';
    checked: 'not_applied' | 'not_found' | null;
    /** Sent again after it had no answer: until this one comes, it is as much in doubt as before. */
    repeated?: boolean;
  } | null;
  notice: PreferencesNotice | null;
}

/** Check reads at most this many pages of 20 brands; beyond them it says that it did not find the brand. */
const MAX_CHECK_PAGES = 50;
/** The API's longest page. Brands already loaded are read again in pages of this size, not of 20. */
const LONGEST_PAGE = 50;
/** So many requests at most to read loaded brands again; the rest comes back with *Show more brands*. */
const MAX_RELOAD_PAGES = 4;

const WORDING_REFUSALS = new Set(['wording_unknown', 'wording_not_approved']);

export type ConsentWording =
  /** Read just now, in this language: the only state in which consent can be given. */
  | { status: 'current'; wording: MarketingWordingView }
  /** Being read again. The one shown before may stay in view, and cannot be agreed to. */
  | { status: 'checking'; wording: MarketingWordingView | null }
  /** Could not be read, was refused by the server, or none may be used here. */
  | { status: 'failed' | 'refused' | 'unavailable'; wording: null };

/** The wording to agree to in `language`, and whether it may be agreed to now (decision 80, C5-F01). */
export function consentWording(state: PreferencesState, language: Locale): ConsentWording {
  const wording =
    (state.consentAvailable && state.wordings.find((candidate) => candidate.language === language)) || null;
  const refused = wording !== null && state.refusedWordings.includes(wording.id);
  if (state.status === 'loading') return { status: 'checking', wording: refused ? null : wording };
  if (state.status === 'failed') return { status: 'failed', wording: null };
  if (refused) return { status: 'refused', wording: null };
  return wording ? { status: 'current', wording } : { status: 'unavailable', wording: null };
}

/**
 * The app's marketing preferences (owner decision 61; docs/ux/screens.md, *Messages from shops*). React-free,
 * one per signed-in session (created by the customer area, which the sign-in screen keys by session), so a
 * language switch, a tab switch or a return from the background keeps an unresolved change. The rules are
 * the web's: explicit desired states under one operation key; an unknown outcome keeps the exact request
 * for Retry and offers Check (an authoritative read); a confirmation is accepted only when the answer names
 * the requested brand or program. The screen always shows the newest state known here (preference-view.ts,
 * owner decision 62, P06-11): a retry that a newer change replaced shows that newer state and says so. Held in
 * memory only: closing the app forgets an unresolved change (production requirement, release-readiness.md).
 *
 * Decision 80: it also owns which page is open, reads the list at every visit, and lets nobody agree to a wording that
 * was not just read. No read runs while a change is unresolved, except Check; one that was due runs afterwards.
 *
 * Decision 80A: every answer that lists brands, Check's too, brings the wordings with it, and the read that began last
 * decides; consent needs the wording of the language on the screen; a result ends once a read contradicts it.
 */
export function createPreferencesFlow(input: { call: CheckoutCall; newId?: () => string }) {
  const newId = input.newId ?? newOperationId;
  const store = createStore<PreferencesState>({
    status: 'loading',
    error: null,
    brands: [],
    nextCursor: null,
    loadingMore: false,
    moreError: null,
    wordings: [],
    consentAvailable: false,
    refusedWordings: [],
    page: { kind: 'list' },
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

  /** Orders the wordings shown by the read they came with, as the brands are. */
  let wordingsAt = 0;
  /** The language in which the pages are on the screen; null while they are not. */
  let presented: Locale | null = null;

  /** The read of the list on its way, if this visit started it: another visit reads for itself (C5-03). */
  let reading: Promise<void> | null = null;
  /** A read was due while a change was unresolved. */
  let due = false;

  /** The brand whose page is open, also under the page about the phone. */
  const openBrandId = () => {
    const { page } = store.get();
    return page.kind === 'brand' ? page.brandId : page.kind === 'device' ? page.over : null;
  };

  async function readPage(cursor: string | null, limit = 20): Promise<MarketingPageView> {
    const value = await input.call<unknown>(
      'GET',
      `/v1/me/marketing?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    if (!isMarketingPage(value)) throw {};
    return value;
  }

  /** What an answer says about consent, unless a read that began later has already said it (C5-01). */
  function wordingsOf(page: MarketingPageView, at: number): Partial<PreferencesState> {
    if (at < wordingsAt) return {};
    wordingsAt = at;
    return { wordings: page.wordings, consentAvailable: page.consentAvailable };
  }

  /** A result, as long as what is known now does not contradict it: another device may have been there since (C5-02). */
  function stillTrue(notice: PreferencesNotice | null, brands: BrandRow[]) {
    if (!notice?.about || notice.kind === 'error') return notice;
    // A success says that the change is in force; the others say that it is not.
    const contradicted = notice.kind !== 'success';
    return preferenceApplied(notice.about, brands) === contradicted ? null : notice;
  }

  /** The list from its start, as far as it was loaded before, and as far as the brand whose page is open. */
  async function readLoaded(current: () => boolean) {
    const wanted = listed.length;
    const rows = new Map<string, (typeof listed)[number]>();
    const found = () => {
      const open = openBrandId();
      return open === null || rows.has(open);
    };
    let last: { page: MarketingPageView; at: number } | null = null;
    let cursor: string | null = null;
    for (let pages = 0; pages < MAX_CHECK_PAGES; pages += 1) {
      const at = ++order;
      const limit = Math.min(LONGEST_PAGE, Math.max(20, wanted - rows.size));
      const page = await readPage(cursor, limit);
      if (!current()) return null;
      last = { page, at };
      for (const brand of page.brands) if (!rows.has(brand.brandId)) rows.set(brand.brandId, { at, brand });
      cursor = page.nextCursor;
      if (!cursor || ((rows.size >= wanted || pages + 1 >= MAX_RELOAD_PAGES) && found())) break;
    }
    return last && { last, rows: [...rows.values()], cursor };
  }

  /**
   * Read the list. What an earlier change left on the page: `clear` it now, as somebody asked for a new read; let it
   * go once this read has `ended`, since it may then contradict what is shown; or `keep` it, as it is the answer to
   * the change that this read waited for, unless the read fails or contradicts it.
   */
  function read(notice: 'clear' | 'ended' | 'keep'): Promise<void> {
    const at = ++generation;
    const current = () => !closed && at === generation;
    due = false;
    patch({
      status: 'loading',
      loadingMore: false,
      error: null,
      moreError: null,
      ...(notice === 'clear' ? { notice: null } : {}),
    });
    const before = store.get().notice;
    /** The message left from before this read. One that came meanwhile stays. */
    const remaining = (succeeded: boolean) => {
      const now = store.get().notice;
      if (now === null || now !== before) return now;
      // A refusal of the wording is over once the current wording is there. Any other refusal still tells something.
      const over =
        now.kind === 'error'
          ? notice === 'ended' && succeeded && WORDING_REFUSALS.has(now.error.code ?? '')
          : notice === 'ended' || !succeeded;
      return over ? null : now;
    };
    const run = async () => {
      try {
        const answer = await readLoaded(current);
        if (!answer) return;
        const open = openBrandId();
        const gone = open !== null && !answer.rows.some(({ brand }) => brand.brandId === open);
        const name = listed.find(({ brand }) => brand.brandId === open)?.brand.brandName ?? '';
        listed = answer.rows;
        const brands = shown();
        patch({
          status: 'ready',
          brands,
          nextCursor: answer.cursor,
          ...wordingsOf(answer.last.page, answer.last.at),
          notice: stillTrue(remaining(true), brands),
          ...(gone && !store.get().pending
            ? {
                page: { kind: 'list' },
                notice: { kind: 'info', key: 'messages.brand.gone', params: { brand: name } },
              }
            : {}),
        });
      } catch (failure) {
        if (current()) patch({ status: 'failed', error: errorInfo(failure), notice: remaining(false) });
      }
    };
    const started = run().finally(() => {
      if (reading === started) reading = null;
    });
    reading = started;
    return started;
  }

  const load = () => read('clear');

  async function more() {
    const { nextCursor, loadingMore, status, moreError } = store.get();
    if (!nextCursor || loadingMore || status === 'loading') return;
    // The brand the next page follows is no longer the customer's: only a new list has a place to go on from.
    if (moreError?.code === 'invalid_request') return load();
    const at = generation;
    const readAt = ++order;
    patch({ loadingMore: true, moreError: null });
    try {
      const page = await readPage(nextCursor);
      if (closed || at !== generation) return;
      const known = new Set(listed.map(({ brand }) => brand.brandId));
      for (const brand of page.brands) if (!known.has(brand.brandId)) listed.push({ at: readAt, brand });
      const brands = shown();
      patch({
        loadingMore: false,
        brands,
        nextCursor: page.nextCursor,
        ...wordingsOf(page, readAt),
        notice: stillTrue(store.get().notice, brands),
      });
    } catch (failure) {
      if (closed || at !== generation) return;
      patch({ loadingMore: false, moreError: errorInfo(failure) });
    }
  }

  /** The change is settled: the read it held up runs now. */
  function settled() {
    if (due) void read('keep');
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
      return {
        kind: 'success',
        key: 'prefs.saved.unchanged',
        params: { brand: brand || program, program },
        about: command,
      };
    return {
      kind: outcome === 'superseded' ? 'info' : 'success',
      key: `prefs.${outcome}.${state}`,
      params: { brand, program },
      about: command,
    };
  }

  /**
   * Consent is given only to a wording of the last read, which has to have succeeded and be over (C5-F01), and only to
   * the one in the language of the page (C5-04).
   */
  function mayAgreeTo(wordingId: string) {
    const found = presented && consentWording(store.get(), presented);
    return found?.status === 'current' && found.wording.id === wordingId;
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
    // Judged when the customer acts, whatever the page offered. A repeated change was judged when it was first sent.
    if (!current && command.kind === 'consent' && command.granted && !mayAgreeTo(command.wordingId)) return;
    if (!operation) operation = { key: newId(), request };
    const sent = operation;
    patch({
      pending: { command, status: 'sending', checked: null, repeated: current !== null },
      notice: null,
    });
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
      settled();
    } catch (failure) {
      if (closed || operation !== sent) return;
      const outcome = operationOutcome(failure);
      const wasUnknown = current?.status === 'unknown';
      if (outcome === 'unknown' || (outcome === 'not_sent' && wasUnknown)) {
        patch({
          pending: { command, status: 'unknown', checked: null },
          notice: outcome === 'unknown' ? null : { kind: 'error', error: errorInfo(failure), about: command },
        });
        return;
      }
      operation = null;
      const error = errorInfo(failure);
      const refused =
        command.kind === 'consent' && command.granted && WORDING_REFUSALS.has(error.code ?? '')
          ? [command.wordingId]
          : [];
      patch({
        pending: null,
        refusedWordings: [...store.get().refusedWordings, ...refused],
        notice: { kind: 'error', error, about: command },
      });
      settled();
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
        patch(wordingsOf(page, readAt));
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
          notice: { kind: 'success', key: 'prefs.checked.applied', about: pending.command },
        });
        settled();
        return;
      }
      const found = applied === false;
      patch({
        pending: { ...pending, status: 'unknown', checked: found ? 'not_applied' : 'not_found' },
        brands: shown(),
        notice: {
          kind: 'info',
          key: found ? 'prefs.checked.notApplied' : 'prefs.checked.notFound',
          about: pending.command,
        },
      });
    } catch (failure) {
      if (closed || operation !== sent) return;
      patch({
        brands: shown(),
        pending: { ...pending, status: 'unknown' },
        notice: { kind: 'error', error: errorInfo(failure), about: pending.command },
      });
    }
  }

  /** Another page. A result that was read is not repeated there, except on the page of the brand it is about. */
  function show(page: PreferencesPage) {
    const { notice, pending, page: from } = store.get();
    // What came while the page about the phone was open has not been seen yet.
    const keep =
      from.kind === 'device' ||
      pending !== null ||
      (page.kind === 'brand' && notice?.about?.brandId === page.brandId);
    patch({ page, notice: keep ? notice : null });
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
    /** The language in which the pages are drawn now, or null once they are gone: consent is given to its wording. */
    present(language: Locale | null) {
      presented = language;
    },
    /** A new visit: what is saved now, perhaps changed on another device (C5-F02). */
    open() {
      if (store.get().pending) {
        due = true;
        return Promise.resolve();
      }
      // What an earlier visit showed went with it: a message still here came after it and was not seen.
      return reading ?? read('keep');
    },
    /**
     * The customer went elsewhere: the next visit begins with the list, and reads for itself, so that no read of this
     * one serves it or is still due (C5-03). An unresolved change stays.
     */
    leave() {
      reading = null;
      due = false;
      show({ kind: 'list' });
    },
    openBrand(brandId: string) {
      if (listed.some(({ brand }) => brand.brandId === brandId)) show({ kind: 'brand', brandId });
    },
    openDevice: () => show({ kind: 'device', over: openBrandId() }),
    /** One step back within these pages; false on the first one. */
    back(): boolean {
      const { page } = store.get();
      if (page.kind === 'list') return false;
      const under = page.kind === 'device' ? page.over : null;
      show(under ? { kind: 'brand', brandId: under } : { kind: 'list' });
      return true;
    },
    /** Back from the background: read again, once no change is unresolved (its controls stay as they are). */
    refresh() {
      if (store.get().pending) {
        due = true;
        return Promise.resolve();
      }
      return read('ended');
    },
    dispose() {
      closed = true;
    },
  };
}

export type PreferencesFlow = ReturnType<typeof createPreferencesFlow>;
