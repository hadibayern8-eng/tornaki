import {
  buildPurchaseInputs,
  isOfTheMoment,
  readCommandAnswer,
  readCreatedSale,
  readOffers,
  readPurchasePreview,
  readSale,
  readSaleList,
  reusableFrom,
  type FormProgram,
  type KnownSale,
  type OfferOption,
  type PurchasePreview,
  type PurchaseQr,
  type SaleCommandName,
  type SaleView,
} from '@tornaki/domain/checkout';
import type { PurchaseInputs, SpendCurrency } from '@tornaki/domain/programs';
import { errorInfo, operationEnds, operationOutcome, UNUSABLE, type ErrorInfo } from './error-info';
import { newOperationId } from './operation-id';
import { REQUEST_MS, withDeadline } from './request-deadline';
import { createStore } from './store';

/**
 * The cashier's checkout at the selected shop (phase 04; docs/decisions/0017), free of React Native
 * so it runs in unit tests. The screen creates one flow per signed-in panel; the language is not an
 * input, so switching it never repeats a request.
 *
 * - Status-driven: every screen renders the server's committed sale (status and version); the only
 *   client states are "a request is out" and "Settlement pending" after a lost answer.
 * - One operation ID per intentional action, kept across transport resends, the refresh retry and
 *   Try again; a new deliberate action gets a new one. A lost answer is followed by a read of the
 *   committed sale; the same request is resent only if the sale has not moved.
 * - The long poll runs only while a sale is on screen and the app is in the foreground. Parking,
 *   leaving, backgrounding, sign-out or a newer operation stops it; resuming reads the current state.
 *   Network failures retry with jittered backoff and are never taken as an outcome.
 * - Answers that arrive after the panel closed or a newer operation began are dropped.
 * - A command without a definite answer is remembered with its sale, so leaving the sale, reopening it or a
 *   pause never gives the same action a second identity (owner decision 65). The panel keeps these for the
 *   whole session, so neither does a shop change (owner decision 65A).
 * - A purchase or a correction without a definite answer keeps the form as it was sent: it cannot be left,
 *   edited or replaced, by any control, until the server answers (owner decision 65A, MDA-056).
 * - A successful status is not an answer by itself. Every answer is read with `@tornaki/domain/checkout`
 *   first: one that is empty, cut off, incomplete, about another sale or older than what is known counts
 *   as lost. It ends no operation and replaces nothing on screen (owner decision 65B, MDA-059). So does one
 *   of another shop or one that contradicts itself (owner decision 65C, MDA-061 and MDA-062).
 * - Two paged lists open a sale: the cashier's parked and awaiting-payment sales, and the manager's
 *   shift-close reconciliation (the API refuses it to a cashier). A sale opened from the second goes
 *   back to it. Lists only read: every change is one of the commands above.
 * - A purchase is entered, then reviewed (owner decision 89). The review asks the server what these details can
 *   earn. That answer is advice: it belongs to exactly the inputs it was asked for, an edit or a newer question
 *   drops it, and without it the QR can still be generated.
 * - Once an ordinary purchase is scanned the cashier is back at the programs, with what became of it. Never
 *   while an offer, a payment or an unanswered command is open, nor from a sale opened on purpose (D88-F02).
 * - A customer who will not scan is let go by ending the QR with the existing `edit` command (D88-F06). The sale
 *   then stays unscanned on the server: it is not cancelled, paid or credited, and the app does not say so.
 */
export type CheckoutCall = <T>(
  method: string,
  path: string,
  headers?: Record<string, string>,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;

export type { SaleView };

export interface FormFields {
  /** Per program: typed item count or eligible spend. */
  programs: Record<string, string>;
  /** Transaction total typed per currency. */
  transactionSpend: Partial<Record<SpendCurrency, string>>;
  offerId: string | null;
  receiptReference: string;
  tillId: string;
}

export type SaleCommand = SaleCommandName;

/** A command as it was sent: resent with this key and body until its outcome is known. */
export interface SentCommand {
  command: SaleCommand;
  key: string;
  version: number;
  body: Record<string, unknown>;
}

/** A program as the purchase form asks for it. `name` is set for one only a sale being corrected knows. */
export type TillProgram = FormProgram & { name?: string };

/** What the reviewed details can earn, as far as the server said. */
export type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; value: PurchasePreview }
  /** Not known; `error` when the server refused to say or could not be reached. */
  | { status: 'unavailable'; error: ErrorInfo | null };

/** How the sale before this one ended for the cashier: shown over the programs. */
export interface LastSale {
  saleId: string;
  reference: string;
  /** `unscanned`: its QR no longer works and nobody scanned it. */
  outcome: 'scanned' | 'claimed' | 'unscanned';
  /** It is being opened again. */
  busy: boolean;
  error: ErrorInfo | null;
}

export type CheckoutState =
  | { kind: 'closed'; last?: LastSale }
  | {
      kind: 'form';
      step: 'entry' | 'review';
      /** The programs as they were when the form opened: a later tile read never changes an open purchase. */
      programs: readonly TillProgram[];
      /** The programs of this purchase, in the order they were added. */
      shown: readonly string[];
      /** On review: exactly what is sent, whatever the language is by then. */
      reviewed: PurchaseInputs | null;
      preview: PreviewState | null;
      /** The tile the cashier opened (its field first). */
      programId: string;
      fields: FormFields;
      /** The fields as the form opened: only a difference from them can be lost. */
      initial: FormFields;
      offers: OfferOption[];
      problems: Record<string, string>;
      busy: boolean;
      error: ErrorInfo | null;
      /** The purchase or correction was sent and its answer lost: Try again sends the same request. */
      unconfirmed: boolean;
      /** After Edit: the sale whose QR is being corrected. */
      editing: SaleView | null;
    }
  | {
      kind: 'sale';
      sale: SaleView;
      qr: PurchaseQr | null;
      /** Client time minus server time, for countdowns only. */
      skewMs: number;
      busy: SaleCommand | null;
      error: ErrorInfo | null;
      /** A command whose answer was lost: shown as pending; Try again resends the same operation. */
      uncertain: SentCommand | null;
      /** The customer will not scan: the cashier leaves as soon as the server ended the QR. */
      leaving: boolean;
      connection: 'live' | 'retrying' | 'paused';
      /** The list the sale was opened from: going back returns there. */
      openedFrom: ListScope | null;
    }
  | {
      kind: 'list';
      scope: ListScope;
      sales: SaleView[];
      /** Where the next page starts; null when every sale is shown. */
      nextCursor: string | null;
      error: ErrorInfo | null;
      busy: boolean;
    };

/** The cashier's open sales, or the manager's shift-close reconciliation. */
export type ListScope = 'open' | 'reconciliation';

const FINAL = new Set<SaleView['status']>(['claimed', 'settled', 'voided', 'expired']);
/** Nothing more happens to this sale. */
export const isFinal = (sale: SaleView) => sale.reconciledByOutage === true || FINAL.has(sale.status);

/**
 * Where Back leads, the same for the control on screen and the phone's own (owner decision 65,
 * docs/architecture/mobile-navigation.md). It never abandons a request on its way, a purchase whose
 * creation is unconfirmed, or a sale the server still keeps the cashier on; those stay on screen, and
 * the deliberate buttons decide.
 */
export function checkoutBack(state: CheckoutState): 'tiles' | 'entry' | ListScope | 'held' {
  if (state.kind === 'form') {
    if (state.busy || state.unconfirmed) return 'held';
    if (state.step === 'review') return 'entry';
    return state.editing ? 'held' : 'tiles';
  }
  if (state.kind !== 'sale') return 'tiles';
  if (state.busy) return 'held';
  if (state.openedFrom === 'reconciliation') return 'reconciliation';
  return isFinal(state.sale) || state.sale.releasesCashier ? (state.openedFrom ?? 'tiles') : 'held';
}

/**
 * Whether the screen may be left at all, by any control (owner decision 65A). A correction that is not on
 * its way can be left with its own button, although Back does not leave it.
 */
export function checkoutCanLeave(state: CheckoutState): boolean {
  if (state.kind === 'form') return !state.busy && !state.unconfirmed;
  return checkoutBack(state) !== 'held';
}

/** Refusals which say that the programs on the tiles are no longer as the server has them. */
const OUTDATED_TILES = new Set(['selection_inputs_invalid', 'nothing_to_credit', 'purchase_qr_unavailable']);

/** Whether the form holds something typed or chosen that leaving would lose. */
export function purchaseFormChanged({ fields, initial }: { fields: FormFields; initial: FormFields }) {
  const entered = (values: Partial<Record<string, string>>) =>
    JSON.stringify(
      Object.entries(values)
        .map(([key, value]) => [key, (value ?? '').trim()])
        .filter(([, value]) => value !== '')
        .sort(),
    );
  return (
    entered(fields.programs) !== entered(initial.programs) ||
    entered(fields.transactionSpend) !== entered(initial.transactionSpend) ||
    fields.offerId !== initial.offerId ||
    fields.receiptReference.trim() !== initial.receiptReference.trim() ||
    fields.tillId.trim() !== initial.tillId.trim()
  );
}

const AUTH_END = new Set(['unauthenticated', 'forbidden']);

export interface CheckoutDeps {
  call: CheckoutCall;
  shopId: string;
  /** The programs that can be sold now; read whenever a form opens. */
  programs: readonly FormProgram[] | (() => readonly FormProgram[]);
  /** The server showed that the tiles are out of date. */
  onOutdated?: () => void;
  locale: () => 'en' | 'ar';
  newId?: () => string;
  /** Long-poll backoff after failures: base delay, jittered. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  /** Deadlines (ms) after which an unanswered request counts as a lost answer. */
  deadlines?: { request: number; poll: number };
  /**
   * Per sale, the command whose outcome is unknown, in memory only. The signed-in panel passes one map
   * to the flow of every shop it opens, and it ends with that panel: never with another person.
   */
  unresolved?: Map<string, SentCommand>;
}

export type CheckoutFlow = ReturnType<typeof createCheckoutFlow>;

const emptyFields = (): FormFields => ({
  programs: {},
  transactionSpend: {},
  offerId: null,
  receiptReference: '',
  tillId: '',
});

/** An answer once it is read; one that cannot be used counts as lost. */
function usable<T>(read: T | null): T {
  if (read === null) throw UNUSABLE;
  return read;
}

/** The sale as it is now, when a refusal carries it and it can be used; the refusal counts either way. */
const saleOf = (failure: unknown, shopId: string, known: KnownSale) =>
  readSale((failure as { details?: unknown } | null)?.details, { shopId, known });

export function createCheckoutFlow(deps: CheckoutDeps) {
  const { shopId } = deps;
  const newId = deps.newId ?? newOperationId;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;
  const deadlines = deps.deadlines ?? { request: REQUEST_MS, poll: 35_000 };
  const call = withDeadline(deps.call, (path) =>
    path.includes('/status?since=') ? deadlines.poll : deadlines.request,
  );
  const store = createStore<CheckoutState>({ kind: 'closed' });
  /** Every new screen, operation, pause or close raises the generation; older answers are dropped. */
  let generation = 0;
  let closed = false;
  let visible = true;
  /** The purchase or correction of the form on screen, as sent, until the server answers definitely. */
  let pendingPurchase: { key: string; path: string; body: unknown } | null = null;
  let openedFrom: ListScope | null = null;
  /** The sale on screen was opened on purpose, not issued in this visit: it is left only on purpose. */
  let reopened = false;
  let leaving = false;
  let last: LastSale | null = null;
  /** Raised by every question about the review: an answer to an earlier one is dropped. */
  let previews = 0;
  const currentPrograms = () => (typeof deps.programs === 'function' ? deps.programs() : deps.programs);
  const unresolved = deps.unresolved ?? new Map<string, SentCommand>();
  const live = (gen: number) => !closed && gen === generation;

  const skewOf = (sale: SaleView) => now() - Date.parse(sale.serverTime);

  /** The command still unresolved on `sale`: a later version means the server decided. */
  function unresolvedOn(sale: SaleView): SentCommand | null {
    const sent = unresolved.get(sale.id);
    if (!sent) return null;
    if (sale.version <= sent.version) return sent;
    unresolved.delete(sale.id);
    return null;
  }

  function resolve(saleId: string, sent: SentCommand) {
    if (unresolved.get(saleId) === sent) unresolved.delete(saleId);
  }

  function close() {
    generation += 1;
    previews += 1;
    openedFrom = null;
    leaving = false;
    store.set({ kind: 'closed', ...(last ? { last } : {}) });
  }

  function closeWith(sale: SaleView, outcome: LastSale['outcome']) {
    last = { saleId: sale.id, reference: sale.reference, outcome, busy: false, error: null };
    close();
  }

  /**
   * Back to the programs by itself, when the server says there is nothing left to do here: an ordinary purchase
   * that was scanned, or a QR that ended because the customer would not scan. Returns whether it left.
   */
  function returned(): boolean {
    const state = store.get();
    if (state.kind !== 'sale' || state.busy || state.uncertain) return false;
    const { sale } = state;
    if (leaving && sale.status === 'editing') {
      closeWith(sale, 'unscanned');
      return true;
    }
    if (leaving && sale.status !== 'issued' && sale.status !== 'qr_expired') {
      // The scan came first. An offer or a payment is then still to be finished here.
      leaving = false;
      patchSale({ leaving });
    }
    const scanned = sale.status === 'scanned' || sale.status === 'claimed';
    if (!scanned || sale.offerStatus !== 'none' || sale.reconciledByOutage) return false;
    if (reopened || openedFrom) return false;
    closeWith(sale, sale.status === 'claimed' ? 'claimed' : 'scanned');
    return true;
  }

  function setSale(sale: SaleView, qr: PurchaseQr | null) {
    const current = store.get();
    const keepQr =
      current.kind === 'sale' && current.sale.id === sale.id && sale.status === 'issued' ? current.qr : null;
    store.set({
      kind: 'sale',
      sale,
      qr: qr ?? (sale.status === 'issued' ? keepQr : null),
      skewMs: skewOf(sale),
      busy: null,
      error: null,
      uncertain: unresolvedOn(sale),
      leaving,
      connection: visible ? 'live' : 'paused',
      openedFrom,
    });
  }

  function showSale(sale: SaleView, qr: PurchaseQr | null, gen: number) {
    setSale(sale, qr);
    void pollLoop(gen);
  }

  function patchSale(patch: Partial<Extract<CheckoutState, { kind: 'sale' }>>) {
    const current = store.get();
    if (current.kind === 'sale') store.set({ ...current, ...patch });
  }

  /** Long poll while the sale is on screen and the app is in the foreground. */
  async function pollLoop(gen: number) {
    let failures = 0;
    for (;;) {
      const current = store.get();
      if (!live(gen) || !visible || current.kind !== 'sale') return;
      const sale = current.sale;
      if (FINAL.has(sale.status) || sale.releasesCashier) return;
      try {
        const answer = await call<unknown>('GET', `/v1/sales/${sale.id}/status?since=${sale.version}`);
        if (!live(gen)) return;
        const after = store.get();
        if (after.kind !== 'sale' || after.sale.id !== sale.id) return;
        // An unusable read is a failed one: the sale stays as it was, and the next read waits its turn.
        const read = usable(readSale(answer, { shopId, known: after.sale }));
        failures = 0;
        // A lost command the server committed is no longer pending, nor is its connection error.
        const committed = after.uncertain !== null && unresolvedOn(read) === null;
        store.set({
          ...after,
          sale: read,
          qr: read.status === 'issued' ? after.qr : null,
          skewMs: skewOf(read),
          connection: 'live',
          uncertain: committed ? null : after.uncertain,
          error: committed ? null : after.error,
        });
        if (returned()) return;
      } catch (failure) {
        if (!live(gen)) return;
        const info = errorInfo(failure);
        if (AUTH_END.has(info.code ?? '')) {
          patchSale({ error: info, connection: 'paused' });
          return;
        }
        failures += 1;
        patchSale({ connection: 'retrying' });
        const base = Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5));
        await sleep(base / 2 + random() * (base / 2));
      }
    }
  }

  async function loadOffers(gen: number) {
    try {
      const offers = usable(readOffers(await call<unknown>('GET', `/v1/shops/${shopId}/offers`)));
      const current = store.get();
      if (live(gen) && current.kind === 'form') store.set({ ...current, offers });
    } catch {
      // Offers are optional: the purchase can still be issued without one.
    }
  }

  /** Read the committed sale after a lost answer; resend only if nothing moved. */
  async function reread(gen: number, saleId: string) {
    try {
      const answer = await call<unknown>('GET', `/v1/sales/${saleId}`);
      const current = store.get();
      if (!live(gen) || current.kind !== 'sale') return;
      const sale = usable(readSale(answer, { shopId, known: current.sale }));
      const uncertain = unresolvedOn(sale);
      if (current.uncertain && !uncertain) setSale(sale, null);
      else store.set({ ...current, sale, skewMs: skewOf(sale), busy: null, uncertain });
      returned();
    } catch {
      if (!live(gen)) return;
      patchSale({ busy: null, connection: 'retrying', uncertain: unresolved.get(saleId) ?? null });
    }
  }

  async function command(name: SaleCommand, body: Record<string, unknown> = {}) {
    const current = store.get();
    if (current.kind !== 'sale' || current.busy) return;
    // A payment whose outcome is unknown is settled first: nothing else may be done to its sale.
    if (current.uncertain?.command === 'confirm-paid' && name !== 'confirm-paid') return;
    const gen = ++generation;
    const sale = current.sale;
    const reuse =
      current.uncertain && current.uncertain.command === name && current.uncertain.version === sale.version
        ? current.uncertain
        : null;
    const sent: SentCommand = reuse ?? {
      command: name,
      key: newId(),
      version: sale.version,
      body: { expectedVersion: sale.version, ...body },
    };
    unresolved.set(sale.id, sent);
    store.set({ ...current, busy: name, error: null });
    try {
      const answer = await call<unknown>(
        'POST',
        `/v1/sales/${sale.id}/${name}`,
        { 'idempotency-key': sent.key },
        sent.body,
      );
      const done = usable(readCommandAnswer(answer, { command: name, shopId, sale }));
      resolve(sale.id, sent);
      if (!live(gen)) return;
      // A replay may find the sale already moved on: then there is nothing left to correct.
      if (name === 'edit' && done.sale.status === 'editing')
        return leaving ? closeWith(done.sale, 'unscanned') : openCorrection(done.sale);
      setSale(done.sale, done.qr);
      if (leaving && returned()) return;
      void pollLoop(gen);
      // A replayed issue never repeats the token: issue a fresh one (a new operation).
      if (name === 'qr' && done.sale.status === 'issued' && !done.qr) await command('qr', {});
    } catch (failure) {
      const info = errorInfo(failure);
      const outcome = operationOutcome(failure);
      const ended = operationEnds(outcome, reuse !== null);
      if (ended) resolve(sale.id, sent);
      if (!live(gen)) return;
      if (!ended && outcome === 'not_sent') {
        patchSale({ busy: null, error: info, uncertain: sent });
        void pollLoop(gen);
        return;
      }
      if (!ended) {
        patchSale({ busy: null, error: info, uncertain: sent });
        await reread(gen, sale.id);
        void pollLoop(gen);
        return;
      }
      // A definite answer (here a refusal) ends any uncertainty about this command: its message
      // is shown, and a new attempt is a new operation (found on the Android emulator, where a
      // refusal stayed hidden behind Settlement pending).
      const now = saleOf(failure, shopId, sale);
      if (now) setSale(now, null);
      patchSale({ busy: null, uncertain: null });
      // The scan won against "Customer won't scan": that is the outcome, not a failure.
      if (leaving && returned()) return;
      leaving = false;
      patchSale({ error: info, leaving });
      void pollLoop(gen);
    }
  }

  /** The form of a sale the server opened for correction. */
  function openCorrection(sale: SaleView) {
    const programs = programsOf(sale);
    const fields = fieldsFromSale(sale, programs);
    const currency = sale.inputs.transactionSpendMinor === undefined ? undefined : sale.inputs.currency;
    store.set({
      kind: 'form',
      step: 'entry',
      programs,
      shown: programs
        .filter(
          ({ programId, input }) =>
            fields.programs[programId] !== undefined ||
            (input.kind === 'transaction_spend' && input.currency === currency),
        )
        .map(({ programId }) => programId),
      reviewed: null,
      preview: null,
      programId: '',
      fields,
      initial: fields,
      offers: [],
      problems: {},
      busy: false,
      error: null,
      unconfirmed: false,
      editing: sale,
    });
  }

  /**
   * The programs of a correction: those on the tiles, and those only the sale still names, such as one that
   * ended since. Without them its values would be dropped from the corrected purchase without a word.
   */
  function programsOf(sale: SaleView): TillProgram[] {
    const programs: TillProgram[] = [...currentPrograms()];
    const { currency } = sale.inputs;
    const names = new Map(
      sale.selection?.options.flatMap((option) => option.programs.map((one) => [one.programId, one.name])),
    );
    for (const { programId, itemCount, eligibleSpendMinor } of sale.inputs.programs) {
      if (programs.some((program) => program.programId === programId)) continue;
      const name = names.get(programId);
      const own = { programId, ...(name ? { name } : {}) };
      if (itemCount !== undefined)
        programs.push({ ...own, input: { kind: 'item_quantity', qualifyingItem: null, reuseKey: null } });
      else if (eligibleSpendMinor !== undefined && currency)
        programs.push({ ...own, input: { kind: 'eligible_spend', currency } });
    }
    return programs;
  }

  function fieldsFromSale(sale: SaleView, programs: readonly TillProgram[]): FormFields {
    const { inputs } = sale;
    const fields = emptyFields();
    for (const entry of inputs.programs) {
      const program = programs.find((candidate) => candidate.programId === entry.programId);
      if (entry.itemCount !== undefined) fields.programs[entry.programId] = String(entry.itemCount);
      if (entry.eligibleSpendMinor !== undefined && program?.input.kind === 'eligible_spend')
        fields.programs[entry.programId] = majorText(entry.eligibleSpendMinor, program.input.currency);
    }
    if (inputs.currency && inputs.transactionSpendMinor !== undefined)
      fields.transactionSpend[inputs.currency] = majorText(inputs.transactionSpendMinor, inputs.currency);
    fields.receiptReference = sale.receiptReference ?? '';
    fields.tillId = sale.tillId ?? '';
    fields.offerId = sale.offer?.id ?? null;
    return fields;
  }

  function majorText(minor: number, currency: SpendCurrency): string {
    if (currency === 'LBP') return String(minor);
    const whole = Math.floor(minor / 100);
    // The decimal mark the field's own grammar reads (parseMoneyInput): a comma in Arabic.
    return `${whole}${deps.locale() === 'ar' ? ',' : '.'}${String(minor % 100).padStart(2, '0')}`;
  }

  function formInputs({ fields, programs }: Extract<CheckoutState, { kind: 'form' }>) {
    return buildPurchaseInputs(
      programs,
      { programs: fields.programs, transactionSpend: fields.transactionSpend },
      // Amounts are typed with ASCII separators in the app's field grammar of the current language.
      deps.locale(),
    );
  }

  /** The request a filled form stands for, with its new identity. */
  function purchaseRequest({ editing, fields }: Extract<CheckoutState, { kind: 'form' }>, inputs: object) {
    const receipt = fields.receiptReference.trim();
    const till = fields.tillId.trim();
    const details = {
      ...inputs,
      ...(receipt ? { receiptReference: receipt } : {}),
      ...(till ? { tillId: till } : {}),
    };
    return editing
      ? {
          key: newId(),
          path: `/v1/sales/${editing.id}/qr`,
          body: { expectedVersion: editing.version, inputs: details },
        }
      : {
          key: newId(),
          path: `/v1/shops/${shopId}/sales`,
          body: { ...details, ...(fields.offerId ? { offerId: fields.offerId } : {}) },
        };
  }

  function outdatedBy(code: string | undefined) {
    if (OUTDATED_TILES.has(code ?? '')) deps.onOutdated?.();
  }

  /** Ask what the reviewed details can earn. It changes nothing, here or on the server. */
  async function loadPreview() {
    const asked = store.get();
    if (asked.kind !== 'form' || asked.step !== 'review' || !asked.reviewed) return;
    const mine = (previews += 1);
    const { reviewed: inputs, programs, editing } = asked;
    store.set({ ...asked, preview: { status: 'loading' } });
    const show = (preview: PreviewState) => {
      const state = store.get();
      if (closed || mine !== previews || state.kind !== 'form' || state.reviewed !== inputs) return;
      store.set({ ...state, preview });
    };
    try {
      const answer = await call<unknown>('POST', `/v1/shops/${shopId}/program-selection`, {}, inputs);
      const value = usable(readPurchasePreview(answer, { inputs, programs }));
      const entered = new Set(inputs.programs?.map(({ programId }) => programId));
      const moment = value.excluded.some(
        ({ programId, reason }) => entered.has(programId) && isOfTheMoment(reason),
      );
      if (moment && !editing && mine === previews) deps.onOutdated?.();
      // A correction is judged at the time of its purchase, which this answer is not about.
      show(moment && editing ? { status: 'unavailable', error: null } : { status: 'ready', value });
    } catch (failure) {
      const error = errorInfo(failure);
      if (mine === previews) outdatedBy(error.code);
      show({ status: 'unavailable', error });
    }
  }

  /** From the review back to the details; what was asked about them no longer counts. */
  function toEntry() {
    const state = store.get();
    if (state.kind !== 'form' || state.busy || state.unconfirmed || state.step !== 'review') return;
    previews += 1;
    store.set({ ...state, step: 'entry', reviewed: null, preview: null, error: null });
  }

  /** Read a list from its start, or add its next page. A page never repeats a sale already shown. */
  async function loadList(scope: ListScope, more: boolean) {
    if (closed) return;
    const before = store.get();
    if (!checkoutCanLeave(before)) return;
    const shown = more && before.kind === 'list' && before.scope === scope ? before : null;
    if (more && (!shown?.nextCursor || shown.busy)) return;
    const gen = ++generation;
    const base = {
      kind: 'list' as const,
      scope,
      sales: shown?.sales ?? [],
      nextCursor: shown?.nextCursor ?? null,
    };
    store.set({ ...base, error: null, busy: true });
    try {
      const answer = await call<unknown>(
        'GET',
        `/v1/shops/${shopId}/sales?scope=${scope}${shown ? `&cursor=${shown.nextCursor}` : ''}`,
      );
      const page = usable(readSaleList(answer, shopId));
      if (!live(gen)) return;
      const known = new Set(base.sales.map((sale) => sale.id));
      store.set({
        ...base,
        sales: [...base.sales, ...page.sales.filter((sale) => !known.has(sale.id))],
        nextCursor: page.nextCursor,
        error: null,
        busy: false,
      });
    } catch (failure) {
      if (live(gen)) store.set({ ...base, error: errorInfo(failure), busy: false });
    }
  }

  function formFailed(error: ErrorInfo) {
    const current = store.get();
    if (current.kind === 'form')
      store.set({ ...current, busy: false, error, unconfirmed: pendingPurchase !== null });
  }

  function leave() {
    if (checkoutCanLeave(store.get())) close();
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,

    /** Open the purchase form from a program tile. */
    open(programId: string) {
      if (closed || !checkoutCanLeave(store.get())) return;
      const gen = ++generation;
      openedFrom = null;
      reopened = false;
      leaving = false;
      const fields = emptyFields();
      const programs = currentPrograms();
      store.set({
        kind: 'form',
        step: 'entry',
        programs,
        shown: programs.some((program) => program.programId === programId) ? [programId] : [],
        reviewed: null,
        preview: null,
        programId,
        fields,
        initial: fields,
        offers: [],
        problems: {},
        busy: false,
        error: null,
        unconfirmed: false,
        editing: null,
      });
      void loadOffers(gen);
    },

    setField(update: (fields: FormFields) => FormFields) {
      const current = store.get();
      // A purchase whose answer is missing is shown as it was sent, until the server answers.
      if (current.kind !== 'form' || current.busy || current.unconfirmed) return;
      // What was reviewed is no longer what is entered.
      previews += 1;
      store.set({
        ...current,
        step: 'entry',
        reviewed: null,
        preview: null,
        fields: update(current.fields),
        problems: {},
      });
    },

    /** The purchase also counts for this program. A value already typed for the same item is offered in it. */
    addProgram(programId: string) {
      const current = store.get();
      if (current.kind !== 'form' || current.busy || current.unconfirmed) return;
      if (current.shown.includes(programId)) return;
      if (!current.programs.some((program) => program.programId === programId)) return;
      const { programs } = current.fields;
      const source = reusableFrom(current.programs, programId, programs);
      const fields = source
        ? { ...current.fields, programs: { ...programs, [programId]: programs[source] ?? '' } }
        : current.fields;
      store.set({ ...current, fields, shown: [...current.shown, programId], problems: {} });
    },

    /** The purchase no longer counts for this program: its value goes with it. */
    removeProgram(programId: string) {
      const current = store.get();
      if (current.kind !== 'form' || current.busy || current.unconfirmed) return;
      const shown = current.shown.filter((other) => other !== programId);
      const { [programId]: _removed, ...programs } = current.fields.programs;
      const transactionSpend = { ...current.fields.transactionSpend };
      const inputOf = (id: string) => current.programs.find((program) => program.programId === id)?.input;
      const input = inputOf(programId);
      if (input?.kind === 'transaction_spend') {
        const shared = shown.some((id) => {
          const other = inputOf(id);
          return other?.kind === 'transaction_spend' && other.currency === input.currency;
        });
        if (!shared) transactionSpend[input.currency] = '';
      }
      store.set({
        ...current,
        shown,
        fields: { ...current.fields, programs, transactionSpend },
        problems: {},
      });
    },

    /** Check the details and show them once more, with what they can earn, before anything is issued. */
    async review() {
      const current = store.get();
      if (current.kind !== 'form' || current.busy || current.unconfirmed) return;
      const built = formInputs(current);
      if (!built.ok) {
        store.set({ ...current, problems: built.problems as Record<string, string> });
        return;
      }
      store.set({ ...current, step: 'review', reviewed: built.inputs, problems: {}, error: null });
      await loadPreview();
    },
    /** Ask again what the reviewed details can earn, after a failure. */
    retryPreview: loadPreview,
    /** From the review back to the details. */
    change: toEntry,

    /**
     * Generate the QR: create the purchase, or issue the corrected QR after Edit. While an earlier one is
     * unanswered, that request is sent again exactly as it was, whatever the language is now.
     */
    async submit() {
      const current = store.get();
      if (current.kind !== 'form' || current.busy) return;
      if (!pendingPurchase) {
        const built = current.reviewed
          ? { ok: true as const, inputs: current.reviewed }
          : formInputs(current);
        if (!built.ok) {
          store.set({ ...current, problems: built.problems as Record<string, string> });
          return;
        }
        pendingPurchase = purchaseRequest(current, built.inputs);
      }
      const sent = pendingPurchase;
      const gen = ++generation;
      store.set({ ...current, busy: true, error: null });
      try {
        const answer = await call<unknown>('POST', sent.path, { 'idempotency-key': sent.key }, sent.body);
        const { editing } = current;
        const done = usable(
          editing
            ? readCommandAnswer(answer, { command: 'qr', shopId, sale: editing })
            : readCreatedSale(answer, shopId),
        );
        if (pendingPurchase === sent) pendingPurchase = null;
        if (!live(gen)) return;
        showSale(done.sale, done.qr, gen);
        // The first answer was lost: the purchase exists, its token was never shown. Replace it.
        if (!done.qr && done.sale.status === 'issued') await command('qr', {});
      } catch (failure) {
        if (operationEnds(operationOutcome(failure), current.unconfirmed) && pendingPurchase === sent)
          pendingPurchase = null;
        outdatedBy(errorInfo(failure).code);
        if (!live(gen)) return;
        // Closed by an outage approval meanwhile: show the sale, there is nothing left to correct.
        const committed = current.editing && saleOf(failure, shopId, current.editing);
        if (committed?.reconciledByOutage) return showSale(committed, null, gen);
        formFailed(errorInfo(failure));
      }
    },

    /** Open the sale for correction. One the server already opened (a lost answer) needs no request. */
    async edit() {
      const current = store.get();
      if (current.kind !== 'sale' || current.sale.status !== 'editing') return command('edit');
      if (current.busy || current.uncertain) return;
      generation += 1;
      openCorrection(current.sale);
    },
    /**
     * The customer will not scan. A QR that may still work is ended first, by the server; only then is the next
     * customer served. One the server already ended needs no request.
     */
    async decline() {
      const current = store.get();
      if (current.kind !== 'sale' || current.busy || current.uncertain) return;
      const { sale } = current;
      if (sale.reconciledByOutage) return;
      if (sale.status === 'qr_expired' || sale.status === 'editing') return closeWith(sale, 'unscanned');
      if (sale.status !== 'issued') return;
      leaving = true;
      patchSale({ leaving });
      await command('edit');
    },
    regenerate: () => command('qr', {}),
    park: () => command('park'),
    resume: () => command('resume'),
    finishWithoutOffer: () => command('finish-without-offer'),
    confirmPaid(receiptReference: string, tillId: string) {
      const receipt = receiptReference.trim();
      const till = tillId.trim();
      return command('confirm-paid', {
        ...(receipt ? { receiptReference: receipt } : {}),
        ...(till ? { tillId: till } : {}),
      });
    },
    voidSale: (reason: 'payment_failed' | 'bill_cancelled') => command('void', { reason }),
    /** Resend the command whose answer was lost (same operation), after a fresh read. */
    retry() {
      const current = store.get();
      if (current.kind !== 'sale' || !current.uncertain) return Promise.resolve();
      return command(current.uncertain.command);
    },

    /** The shop's parked and awaiting-payment sales, to resume by reference. */
    openParked: () => loadList('open', false),
    /** The manager's shift-close list: scanned, parked and approved sales still unresolved. */
    openReconciliation: () => loadList('reconciliation', false),
    /** The next page of the list on screen. */
    showMore() {
      const current = store.get();
      return current.kind === 'list' ? loadList(current.scope, true) : Promise.resolve();
    },
    /** Read the list on screen again from its start (after a failure). */
    reloadList() {
      const current = store.get();
      return current.kind === 'list' ? loadList(current.scope, false) : Promise.resolve();
    },

    /** Show one sale (a parked one to resume, or one awaiting payment) with its committed state. */
    async show(saleId: string) {
      const list = store.get();
      if (closed || !checkoutCanLeave(list)) return;
      const gen = ++generation;
      const origin = list.kind === 'list' ? list.scope : null;
      if (list.kind === 'closed' && last) {
        last = { ...last, busy: true, error: null };
        store.set({ kind: 'closed', last });
      }
      const known = list.kind === 'list' ? list.sales.find(({ id }) => id === saleId) : undefined;
      const expect = { shopId, saleId, ...(known ? { known } : {}) };
      try {
        const sale = usable(readSale(await call<unknown>('GET', `/v1/sales/${saleId}`), expect));
        if (!live(gen)) return;
        openedFrom = origin;
        reopened = true;
        leaving = false;
        last = null;
        showSale(sale, null, gen);
      } catch (failure) {
        const current = store.get();
        if (!live(gen)) return;
        if (current.kind === 'list') store.set({ ...current, error: errorInfo(failure) });
        else if (current.kind === 'closed' && last) {
          last = { ...last, busy: false, error: errorInfo(failure) };
          store.set({ kind: 'closed', last });
        }
      }
    },

    /** Back to the tiles (Done, or leaving the screen), or nothing while it may not be left. */
    leave,

    /** Done with the sale on screen: back to the shift-close list it came from, or to the tiles. */
    done() {
      if (openedFrom !== 'reconciliation') return leave();
      if (!checkoutCanLeave(store.get())) return;
      openedFrom = null;
      void loadList('reconciliation', false);
    },

    /** One step back (checkoutBack), or nothing while the screen may not be left. It only reads. */
    back() {
      const to = checkoutBack(store.get());
      if (to === 'held') return;
      if (to === 'entry') return toEntry();
      if (to === 'tiles') return leave();
      openedFrom = null;
      void loadList(to, false);
    },

    /** The app went to the background: stop polling. */
    pause() {
      if (!visible) return;
      visible = false;
      // Only a sale on screen has a poll to stop; a form or list keeps its request (found on the
      // Android emulator: AppState events must not discard unrelated answers).
      if (store.get().kind !== 'sale') return;
      generation += 1;
      patchSale({ connection: 'paused' });
    },

    /** The app came back: read the current state once, then poll again. */
    resumeVisible() {
      // Android repeats 'active' while already in the foreground: nothing to resume then.
      if (visible) return;
      visible = true;
      const current = store.get();
      if (current.kind !== 'sale') return;
      const gen = ++generation;
      void reread(gen, current.sale.id).then(() => pollLoop(gen));
    },

    /** Sign-out or a new session: drop everything still on its way. */
    close() {
      closed = true;
      generation += 1;
    },
  };
}
