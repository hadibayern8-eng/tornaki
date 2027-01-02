import {
  isCount,
  isInstant,
  isListOf,
  isNullableInstant,
  isNullableText,
  isObject,
  isText,
  isUuid,
  linkToken,
  oneOf,
  same,
} from '../answer-checks.js';
import { SPEND_CURRENCIES, type SpendCurrency } from '../programs/terms.js';
import {
  isFinalSale,
  isPossibleSale,
  LAPSED_STATUS,
  releasesCashier,
  SALE_STATUSES,
  type OfferOutcome,
  type SaleStatus,
} from './state.js';

/**
 * The successful answers of the cashier's checkout, read before the app uses one or ends the operation that
 * asked for it (owner decision 65B, MDA-059; docs/architecture/data-api.md, "Phase 04 API"). As with
 * the rewards (`rewards/answers.ts`), a status of 200 or 201 says that the request was judged, not that
 * the client can read what was decided. An empty, cut-off, malformed or foreign body is no answer: `null`
 * here. The caller then keeps the operation's key and exact request, or what it last knew.
 *
 * Every field below is one `cashierViews` always sends and the app uses. Fields only the server uses are
 * not asked for, and a field the contract lets be `null` may be.
 *
 * Fields that are valid one by one must also agree (owner decision 65C): the sale is of the shop the cashier
 * works in (MDA-061), and its status, offer and release are ones the state machine (`state.ts`) can produce
 * together (MDA-062). An answer that contradicts itself is refused, never repaired.
 */

/** A purchase as the cashier's app sees it (`cashierViews` in the API). */
export interface SaleView {
  id: string;
  reference: string;
  shopId: string;
  status: SaleStatus;
  version: number;
  purchasedAt: string;
  offerStatus: OfferOutcome;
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
  inputs: {
    currency?: SpendCurrency;
    transactionSpendMinor?: number;
    programs: { programId: string; itemCount?: number; eligibleSpendMinor?: number }[];
  };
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

export interface PurchaseQr {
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
  /** With its value, tells whether the payment needs a receipt (receipt.ts). One the app does not know says nothing. */
  kind?: string;
}

const OFFER_OUTCOMES = [
  'none',
  'open',
  'approved',
  'settled',
  'released',
  'closed_without_offer',
  'lapsed',
] as const;

const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const isCurrency = (value: unknown) => oneOf(value, SPEND_CURRENCIES);
const isFlag = (value: unknown) => typeof value === 'boolean';

/** The purchase as it was entered: a correction starts from it. */
const isInputs = (value: unknown) =>
  isObject(value) &&
  optional(value.currency, isCurrency) &&
  optional(value.transactionSpendMinor, isCount) &&
  isListOf(
    value.programs,
    (entry) =>
      isObject(entry) &&
      isText(entry.programId) &&
      optional(entry.itemCount, isCount) &&
      optional(entry.eligibleSpendMinor, isCount),
  );

const isProgramQuantity = (value: unknown) =>
  isObject(value) && isText(value.programId) && typeof value.name === 'string' && isCount(value.quantity);

const isSelection = (value: unknown) =>
  isObject(value) &&
  isListOf(
    value.options,
    (option) => isObject(option) && isText(option.kind) && isListOf(option.programs, isProgramQuantity),
  );

const isOfferFacts = (value: unknown) =>
  isObject(value) &&
  isText(value.id) &&
  typeof value.title === 'string' &&
  isCount(value.valueMinor) &&
  isCurrency(value.currency) &&
  isFlag(value.earnsLoyalty);

/** The last valid state of a sale, as far as a later answer about it is bound by it. */
export type KnownSale = Pick<
  SaleView,
  'id' | 'reference' | 'version' | 'status' | 'offerStatus' | 'reconciledByOutage'
>;

/** What the asker already knows about the sale an answer must describe. */
export interface ExpectedSale {
  /** The shop the cashier works in: always known, so always asked for. */
  shopId: string;
  /** The sale asked about. A new purchase has none: its ID is the server's to give. */
  saleId?: string;
  /** That sale as it was last read. */
  known?: KnownSale;
}

type Facts = Pick<SaleView, 'status' | 'offerStatus' | 'reconciledByOutage'>;
const factsOf = (sale: Facts) => ({
  status: sale.status,
  offerStatus: sale.offerStatus,
  reconciledByOutage: sale.reconciledByOutage === true,
});

/** The parts of a sale, each valid by now, agree with each other as the API derives them. */
function agrees(sale: SaleView): boolean {
  const facts = factsOf(sale);
  return (
    isPossibleSale(facts) &&
    // The sale names its offer exactly when it has one (`sales_offer_consistency_check`).
    (sale.offer === null) === (sale.offerStatus === 'none') &&
    sale.releasesCashier === releasesCashier(facts)
  );
}

/**
 * The same sale, not an earlier state of it. Every change raises the version, so at the version already
 * known only the clock can have moved it.
 */
function follows(sale: SaleView, known: KnownSale): boolean {
  if (sale.id !== known.id || sale.reference !== known.reference || sale.version < known.version)
    return false;
  if (sale.version > known.version) return true;
  const [now, before] = [factsOf(sale), factsOf(known)];
  return (
    (now.status === before.status || now.status === LAPSED_STATUS[before.status]) &&
    now.offerStatus === before.offerStatus &&
    now.reconciledByOutage === before.reconciledByOutage
  );
}

function isSale(value: unknown, expect: ExpectedSale): value is SaleView {
  return (
    isSaleShape(value) &&
    value.shopId === expect.shopId &&
    same(value.id, expect.saleId) &&
    agrees(value) &&
    (expect.known === undefined || follows(value, expect.known))
  );
}

function isSaleShape(value: unknown): value is SaleView {
  return (
    isObject(value) &&
    isUuid(value.id) &&
    isText(value.shopId) &&
    isText(value.reference) &&
    oneOf(value.status, SALE_STATUSES) &&
    isCount(value.version) &&
    value.version >= 1 &&
    isInstant(value.purchasedAt) &&
    oneOf(value.offerStatus, OFFER_OUTCOMES) &&
    isNullableText(value.offerRefusal) &&
    (value.offer === null || isOfferFacts(value.offer)) &&
    isFlag(value.posCanPark) &&
    isNullableInstant(value.parkExpiresAt) &&
    isNullableInstant(value.qrDeadline) &&
    isNullableInstant(value.pendingClaimExpiresAt) &&
    isFlag(value.receiptRequired) &&
    isNullableText(value.receiptReference) &&
    isNullableText(value.tillId) &&
    isInputs(value.inputs) &&
    optional(value.selection, isSelection) &&
    isListOf(
      value.credits,
      (credit) => isProgramQuantity(credit) && isObject(credit) && isText(credit.status),
    ) &&
    isNullableText(value.voidReason) &&
    optional(value.reconciledByOutage, isFlag) &&
    isFlag(value.releasesCashier) &&
    isInstant(value.serverTime)
  );
}

/** One sale: a read, a long poll, or the current state a refusal carries (`{ sale }`). */
export function readSale(answer: unknown, expect: ExpectedSale): SaleView | null {
  return isObject(answer) && isSale(answer.sale, expect) ? answer.sale : null;
}

const PURCHASE_TOKEN = /^tq_[A-Za-z0-9_-]{43}$/;

/** A QR the shopper's camera can open, for exactly this token, that ends when its sale says. */
const isPurchaseQr = (value: unknown, sale: SaleView) =>
  isObject(value) &&
  typeof value.token === 'string' &&
  PURCHASE_TOKEN.test(value.token) &&
  linkToken(value.claimUrl, '/c/') === value.token &&
  isInstant(value.deadline) &&
  value.deadline === sale.qrDeadline;

/**
 * A sale whose QR was asked for. The first answer carries the QR and the sale waits for its scan. A
 * replay (`replayed: true`) carries `qr: null`, since only the token's digest is kept, and the sale as it
 * is now. Anything between the two, such as a first answer without its QR, is incomplete.
 */
function readIssued(answer: unknown, expect: ExpectedSale): { sale: SaleView; qr: PurchaseQr | null } | null {
  const sale = readSale(answer, expect);
  if (!sale || !isObject(answer)) return null;
  if (answer.replayed === true) return answer.qr === null ? { sale, qr: null } : null;
  if (answer.replayed !== false || sale.status !== 'issued' || !isPurchaseQr(answer.qr, sale)) return null;
  return { sale, qr: answer.qr as unknown as PurchaseQr };
}

/** POST /v1/shops/{shopId}/sales: the new purchase with its QR, or the one this key already created. */
export const readCreatedSale = (answer: unknown, shopId: string) => readIssued(answer, { shopId });

/** A status as a command writes it, or as it reads once its time is over. */
const written = (status: SaleStatus): readonly SaleStatus[] => {
  const lapsed = LAPSED_STATUS[status];
  return lapsed ? [status, lapsed] : [status];
};
/**
 * The status each command writes, by the last part of its address. Finishing without the offer keeps the
 * status, or returns a parked sale to its scan.
 */
const WRITES = {
  qr: written('issued'),
  edit: written('editing'),
  park: written('parked'),
  resume: written('scanned'),
  'finish-without-offer': [...written('issued'), 'editing', ...written('scanned')],
  'confirm-paid': written('settled'),
  void: written('voided'),
} as const satisfies Record<string, readonly SaleStatus[]>;
export type SaleCommandName = keyof typeof WRITES;

/** The offer outcome each command leaves: only finishing, paying and voiding touch it. */
function offerAfter(command: SaleCommandName, before: OfferOutcome): OfferOutcome {
  if (command === 'finish-without-offer') return 'closed_without_offer';
  if (command === 'confirm-paid') return 'settled';
  if (command === 'void' && (before === 'open' || before === 'approved')) return 'released';
  return before;
}

/**
 * POST /v1/sales/{saleId}/{command}: that sale, moved on by the command. Each command raises the version
 * by exactly one, so the version after the one it was sent for is its own work, with the status and offer
 * outcome it writes. Only a replay may find a later version, moved on by something else, and never after a
 * payment or a void: nothing follows those. An answer that still reads as before does not report it.
 */
export function readCommandAnswer(
  answer: unknown,
  sent: {
    command: SaleCommandName;
    shopId: string;
    /** The sale the command was sent for, at the version it named. */
    sale: KnownSale;
  },
): { sale: SaleView; qr: PurchaseQr | null } | null {
  const { command, sale: before } = sent;
  const expect = { shopId: sent.shopId, known: before };
  const sale = readSale(answer, expect);
  if (!sale || !isObject(answer) || !isFlag(answer.replayed) || sale.version <= before.version) return null;
  const writes: readonly SaleStatus[] = WRITES[command];
  if (sale.version === before.version + 1) {
    if (!writes.includes(sale.status) || sale.offerStatus !== offerAfter(command, before.offerStatus))
      return null;
  } else if (!answer.replayed || writes.every(isFinalSale)) return null;
  return command === 'qr' ? readIssued(answer, expect) : { sale, qr: null };
}

/** GET /v1/shops/{shopId}/sales: one page of that shop's sales, every one of them usable. */
export function readSaleList(
  answer: unknown,
  shopId: string,
): { sales: SaleView[]; nextCursor: string | null } | null {
  if (!isObject(answer) || !isNullableText(answer.nextCursor)) return null;
  if (!isListOf(answer.sales, (sale) => isSale(sale, { shopId }))) return null;
  return { sales: answer.sales as SaleView[], nextCursor: answer.nextCursor as string | null };
}

/** GET /v1/shops/{shopId}/offers: what the cashier can attach now. */
export function readOffers(answer: unknown): OfferOption[] | null {
  if (!isObject(answer)) return null;
  const usable = (offer: unknown) =>
    isOfferFacts(offer) && isObject(offer) && isCount(offer.remainingAtShop) && optional(offer.kind, isText);
  return isListOf(answer.offers, usable) ? (answer.offers as OfferOption[]) : null;
}
