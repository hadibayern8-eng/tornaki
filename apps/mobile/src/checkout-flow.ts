import { buildPurchaseInputs, type FormProgram } from '@tornaki/domain/checkout';
import type { SpendCurrency } from '@tornaki/domain/programs';
import { errorInfo, operationEnds, operationOutcome, type ErrorInfo } from './error-info';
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
 * - Two paged lists open a sale: the cashier's parked and awaiting-payment sales, and the manager's
 *   shift-close reconciliation (the API refuses it to a cashier). A sale opened from the second goes
 *   back to it. Lists only read: every change is one of the commands above.
 */
export type CheckoutCall = <T>(
  method: string,
  path: string,
  headers?: Record<string, string>,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;

export interface SaleView {
  id: string;
  reference: string;
  status:
    | 'issued'
    | 'editing'
    | 'qr_expired'
    | 'scanned'
    | 'parked'
    | 'approved'
    | 'claimed'
    | 'settled'
    | 'voided'
    | 'expired';
  version: number;
  purchasedAt: string;
  offerStatus: string;
  offerRefusal: string | null;
  offer: {
    id: string;
    title: string;
    valueMinor: number;
    currency: SpendCurrency;
    earnsLoyalty: boolean;
  } | null;
  posCanPark: boolean;
  parkExpiresAt: string | null;
  qrDeadline: string | null;
  pendingClaimExpiresAt: string | null;
  receiptRequired: boolean;
  receiptReference: string | null;
  tillId: string | null;
  inputs: unknown;
  /** What the entered details can earn, computed by the server (the purchase review). */
  selection?: {
    options: { kind: string; programs: { programId: string; name: string; quantity: number }[] }[];
  };
  credits: { programId: string; name: string; quantity: number; status: string }[];
  voidReason: string | null;
  /** Credited through an outage claim instead: nothing more to do with it here. */
  reconciledByOutage?: boolean;
  releasesCashier: boolean;
  serverTime: string;
}

export interface IssuedQr {
  token: string;
  claimUrl: string;
  deadline: string;
}

export interface OfferOption {
  id: string;
  title: string;
  valueMinor: number;
  currency: SpendCurrency;
  earnsLoyalty: boolean;
  remainingAtShop: number;
}

export interface FormFields {
  /** Per program: typed item count or eligible spend. */
  programs: Record<string, string>;
  /** Transaction total typed per currency. */
  transactionSpend: Partial<Record<SpendCurrency, string>>;
  offerId: string | null;
  receiptReference: string;
  tillId: string;
}

export type SaleCommand =
  'edit' | 'qr' | 'park' | 'resume' | 'finish-without-offer' | 'confirm-paid' | 'void';

/** A command as it was sent: resent with this key and body until its outcome is known. */
export interface SentCommand {
  command: SaleCommand;
  key: string;
  version: number;
  body: Record<string, unknown>;
}

export type CheckoutState =
  | { kind: 'closed' }
  | {
      kind: 'form';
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
      qr: IssuedQr | null;
      /** Client time minus server time, for countdowns only. */
      skewMs: number;
      busy: SaleCommand | null;
      error: ErrorInfo | null;
      /** A command whose answer was lost: shown as pending; Try again resends the same operation. */
      uncertain: SentCommand | null;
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
export function checkoutBack(state: CheckoutState): 'tiles' | ListScope | 'held' {
  if (state.kind === 'form') return state.busy || state.unconfirmed || state.editing ? 'held' : 'tiles';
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
  programs: readonly FormProgram[];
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

const COMMAND_PATH: Record<Exclude<SaleCommand, 'qr'>, string> = {
  edit: 'edit',
  park: 'park',
  resume: 'resume',
  'finish-without-offer': 'finish-without-offer',
  'confirm-paid': 'confirm-paid',
  void: 'void',
};

export function createCheckoutFlow(deps: CheckoutDeps) {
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

  function setSale(sale: SaleView, qr: IssuedQr | null) {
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
      connection: visible ? 'live' : 'paused',
      openedFrom,
    });
  }

  function showSale(sale: SaleView, qr: IssuedQr | null, gen: number) {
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
        const answer = await call<{ sale: SaleView }>(
          'GET',
          `/v1/sales/${sale.id}/status?since=${sale.version}`,
        );
        if (!live(gen)) return;
        failures = 0;
        const after = store.get();
        if (after.kind !== 'sale' || after.sale.id !== sale.id) return;
        if (answer.sale.version >= after.sale.version) {
          // A lost command the server committed is no longer pending, nor is its connection error.
          const committed = after.uncertain !== null && unresolvedOn(answer.sale) === null;
          store.set({
            ...after,
            sale: answer.sale,
            qr: answer.sale.status === 'issued' ? after.qr : null,
            skewMs: skewOf(answer.sale),
            connection: 'live',
            uncertain: committed ? null : after.uncertain,
            error: committed ? null : after.error,
          });
        }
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
      const answer = await call<{ offers: OfferOption[] }>('GET', `/v1/shops/${deps.shopId}/offers`);
      const current = store.get();
      if (live(gen) && current.kind === 'form') store.set({ ...current, offers: answer.offers });
    } catch {
      // Offers are optional: the purchase can still be issued without one.
    }
  }

  /** Read the committed sale after a lost answer; resend only if nothing moved. */
  async function reread(gen: number, saleId: string) {
    try {
      const answer = await call<{ sale: SaleView }>('GET', `/v1/sales/${saleId}`);
      const current = store.get();
      if (!live(gen) || current.kind !== 'sale') return;
      const uncertain = unresolvedOn(answer.sale);
      if (current.uncertain && !uncertain) setSale(answer.sale, null);
      else store.set({ ...current, sale: answer.sale, skewMs: skewOf(answer.sale), busy: null, uncertain });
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
    const path = name === 'qr' ? `/v1/sales/${sale.id}/qr` : `/v1/sales/${sale.id}/${COMMAND_PATH[name]}`;
    try {
      const answer = await call<{ sale: SaleView; qr?: IssuedQr | null }>(
        'POST',
        path,
        { 'idempotency-key': sent.key },
        sent.body,
      );
      resolve(sale.id, sent);
      if (!live(gen)) return;
      if (name === 'edit') return openCorrection(answer.sale);
      if (answer.sale.status === 'issued' && !answer.qr && name === 'qr') {
        // A replayed issue never repeats the token: issue a fresh one (a new operation).
        showSale(answer.sale, null, gen);
        await command('qr', {});
        return;
      }
      showSale(answer.sale, answer.qr ?? null, gen);
    } catch (failure) {
      const info = errorInfo(failure);
      const outcome = operationOutcome(failure);
      const ended = operationEnds(outcome, reuse !== null);
      if (ended) resolve(sale.id, sent);
      if (!live(gen)) return;
      const details = (failure as { details?: { sale?: SaleView } }).details;
      if (!ended && outcome === 'not_sent') return patchSale({ busy: null, error: info, uncertain: sent });
      if (!ended) {
        patchSale({ busy: null, error: info, uncertain: sent });
        await reread(gen, sale.id);
        void pollLoop(gen);
        return;
      }
      // A definite answer (here a refusal) ends any uncertainty about this command: its message
      // is shown, and a new attempt is a new operation (found on the Android emulator, where a
      // refusal stayed hidden behind Settlement pending).
      if (details?.sale) showSale(details.sale, null, gen);
      patchSale({ busy: null, error: info, uncertain: null });
    }
  }

  /** The form of a sale the server opened for correction. */
  function openCorrection(sale: SaleView) {
    const fields = fieldsFromSale(sale);
    store.set({
      kind: 'form',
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

  function fieldsFromSale(sale: SaleView): FormFields {
    const inputs = (sale.inputs ?? {}) as {
      currency?: SpendCurrency;
      transactionSpendMinor?: number;
      programs?: { programId: string; itemCount?: number; eligibleSpendMinor?: number }[];
    };
    const fields = emptyFields();
    for (const entry of inputs.programs ?? []) {
      const program = deps.programs.find((candidate) => candidate.programId === entry.programId);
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

  function formInputs(fields: FormFields) {
    return buildPurchaseInputs(
      deps.programs,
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
          path: `/v1/shops/${deps.shopId}/sales`,
          body: { ...details, ...(fields.offerId ? { offerId: fields.offerId } : {}) },
        };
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
      const answer = await call<{ sales: SaleView[]; nextCursor: string | null }>(
        'GET',
        `/v1/shops/${deps.shopId}/sales?scope=${scope}${shown ? `&cursor=${shown.nextCursor}` : ''}`,
      );
      if (!live(gen)) return;
      const known = new Set(base.sales.map((sale) => sale.id));
      store.set({
        ...base,
        sales: [...base.sales, ...answer.sales.filter((sale) => !known.has(sale.id))],
        nextCursor: answer.nextCursor,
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
    if (!checkoutCanLeave(store.get())) return;
    generation += 1;
    openedFrom = null;
    store.set({ kind: 'closed' });
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,

    /** Open the purchase form from a program tile. */
    open(programId: string) {
      if (closed || !checkoutCanLeave(store.get())) return;
      const gen = ++generation;
      openedFrom = null;
      const fields = emptyFields();
      store.set({
        kind: 'form',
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
      store.set({ ...current, fields: update(current.fields), problems: {} });
    },

    /**
     * Generate the QR: create the purchase, or issue the corrected QR after Edit. While an earlier one is
     * unanswered, that request is sent again exactly as it was, whatever the language is now.
     */
    async submit() {
      const current = store.get();
      if (current.kind !== 'form' || current.busy) return;
      if (!pendingPurchase) {
        const built = formInputs(current.fields);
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
        const answer = await call<{ sale: SaleView; qr: IssuedQr | null }>(
          'POST',
          sent.path,
          { 'idempotency-key': sent.key },
          sent.body,
        );
        if (pendingPurchase === sent) pendingPurchase = null;
        if (!live(gen)) return;
        showSale(answer.sale, answer.qr, gen);
        // The first answer was lost: the purchase exists, its token was never shown. Replace it.
        if (!answer.qr && answer.sale.status === 'issued') await command('qr', {});
      } catch (failure) {
        if (operationEnds(operationOutcome(failure), current.unconfirmed) && pendingPurchase === sent)
          pendingPurchase = null;
        if (!live(gen)) return;
        // Closed by an outage approval meanwhile: show the sale, there is nothing left to correct.
        const committed = (failure as { details?: { sale?: SaleView } }).details?.sale;
        if (current.editing && committed?.reconciledByOutage) return showSale(committed, null, gen);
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
      try {
        const answer = await call<{ sale: SaleView }>('GET', `/v1/sales/${saleId}`);
        if (!live(gen)) return;
        openedFrom = origin;
        showSale(answer.sale, null, gen);
      } catch (failure) {
        const current = store.get();
        if (live(gen) && current.kind === 'list') store.set({ ...current, error: errorInfo(failure) });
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
