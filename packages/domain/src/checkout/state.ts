/**
 * The purchase (sale) state machine (business flow: Cashier checkout, Customer signup and checkout,
 * Promotional sale settlement; checkout rules 1 to 5; docs/decisions/0017-checkout-transactions.md).
 * Pure: the API decides with it inside its transaction, and the database trigger
 * `sales_progression_guard` (migration 0009) enforces the same transitions.
 *
 * Statuses
 * - issued: a live purchase QR waits for its first scan (five minutes).
 * - editing: Edit invalidated the QR; the entered values are kept for correction.
 * - qr_expired: the first-scan window ended unscanned; a fresh QR may be generated.
 * - scanned: the first scan was registered and a private pending claim is open. An ordinary
 *   purchase releases the cashier here. A promotional purchase waits for the offer outcome.
 * - parked: a promotional sale set aside while the shopper signs in (POS can suspend the bill).
 * - approved: Offer approved Â· awaiting payment. The slot is held; credit is provisional.
 * - claimed (final): an ordinary claim recorded the customer's credit.
 * - settled (final): Confirm paid settled a promotional sale; its credit became usable.
 * - voided (final): cancelled before settlement (payment failed or the POS bill was cancelled).
 * - expired (final): the pending claim's deadline passed, or an unapproved parked attempt ended.
 *
 * "Closed without offer" is not a status: it is the offer outcome of a sale that continues on the
 * ordinary path (`offer_status = 'closed_without_offer'`). "Settlement pending" is a client state
 * while a Confirm paid outcome is unknown; the server only ever holds committed states.
 */
export const SALE_STATUSES = [
  'issued',
  'editing',
  'qr_expired',
  'scanned',
  'parked',
  'approved',
  'claimed',
  'settled',
  'voided',
  'expired',
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const FINAL_SALE_STATUSES: readonly SaleStatus[] = ['claimed', 'settled', 'voided', 'expired'];

export type OfferOutcome =
  'none' | 'open' | 'approved' | 'settled' | 'released' | 'closed_without_offer' | 'lapsed';

/** Every allowed change of status (same-status updates of open sales are allowed too). */
const TRANSITIONS: Readonly<Record<SaleStatus, readonly SaleStatus[]>> = {
  issued: ['editing', 'qr_expired', 'scanned', 'voided'],
  editing: ['issued', 'voided'],
  qr_expired: ['issued', 'editing', 'voided'],
  scanned: ['parked', 'approved', 'claimed', 'expired', 'voided'],
  parked: ['scanned', 'approved', 'expired', 'voided'],
  approved: ['settled', 'voided'],
  claimed: [],
  settled: [],
  voided: [],
  expired: [],
};

/**
 * The states only a purchase nobody ever scanned can be in: a first scan leaves them for good. A
 * lapsed QR alone proves nothing, since a scanned purchase can expire too.
 */
export const NEVER_SCANNED_STATUSES: readonly SaleStatus[] = ['issued', 'editing', 'qr_expired'];

export function isFinalSale(status: SaleStatus): boolean {
  return FINAL_SALE_STATUSES.includes(status);
}

export function canSaleTransition(from: SaleStatus, to: SaleStatus): boolean {
  if (from === to) return !isFinalSale(from);
  return TRANSITIONS[from].includes(to);
}

/**
 * What an open status reads as once its time is over, before a sweep has written it (`effectiveStatus` in
 * the API). The stored sale and its version have not changed then.
 */
export const LAPSED_STATUS: Partial<Record<SaleStatus, SaleStatus>> = {
  issued: 'qr_expired',
  scanned: 'expired',
  parked: 'expired',
};

/** The commands a cashier (or manager) sends about one sale. */
export type SaleCommand =
  'edit' | 'issue_qr' | 'park' | 'resume' | 'confirm_paid' | 'void' | 'finish_without_offer';

export interface SaleFacts {
  status: SaleStatus;
  offerStatus: OfferOutcome;
  posCanPark: boolean;
  /** Its receipt was credited through an outage claim (owner decision 43): the sale is closed. */
  reconciledByOutage: boolean;
}

export type CommandRefusal =
  | 'sale_final'
  | 'sale_reconciled_by_outage'
  | 'sale_state_conflict'
  | 'parking_unavailable'
  | 'offer_not_open'
  | 'not_promotional';

/**
 * Whether a command may run on a sale in this state, and the status it leads to. A refusal is a
 * conflict with the current committed state (409), never a reason to guess.
 */
export function commandOutcome(
  facts: SaleFacts,
  command: SaleCommand,
): { ok: true; next: SaleStatus } | { ok: false; reason: CommandRefusal } {
  const { status, offerStatus } = facts;
  if (isFinalSale(status)) return { ok: false, reason: 'sale_final' };
  // Every command, Void included: the purchase was paid and credited, so no void reason is true of it.
  if (facts.reconciledByOutage) return { ok: false, reason: 'sale_reconciled_by_outage' };
  const promotionalOpen = offerStatus === 'open';
  switch (command) {
    case 'edit':
      // Before the first scan only; a scanned purchase can no longer be corrected here.
      return status === 'issued' || status === 'qr_expired'
        ? { ok: true, next: 'editing' }
        : { ok: false, reason: 'sale_state_conflict' };
    case 'issue_qr':
      // After Edit, after an unscanned expiry, or to replace a live QR whose issuing response was
      // lost (the old token is invalidated in the same transaction; it was never shown).
      return status === 'editing' || status === 'qr_expired' || status === 'issued'
        ? { ok: true, next: 'issued' }
        : { ok: false, reason: 'sale_state_conflict' };
    case 'park':
      if (status !== 'scanned') return { ok: false, reason: 'sale_state_conflict' };
      if (!promotionalOpen) return { ok: false, reason: 'not_promotional' };
      if (!facts.posCanPark) return { ok: false, reason: 'parking_unavailable' };
      return { ok: true, next: 'parked' };
    case 'resume':
      return status === 'parked'
        ? { ok: true, next: 'scanned' }
        : { ok: false, reason: 'sale_state_conflict' };
    case 'confirm_paid':
      return status === 'approved' && offerStatus === 'approved'
        ? { ok: true, next: 'settled' }
        : { ok: false, reason: 'sale_state_conflict' };
    case 'void':
      return { ok: true, next: 'voided' };
    case 'finish_without_offer':
      if (!promotionalOpen) return { ok: false, reason: 'offer_not_open' };
      if (status === 'approved') return { ok: false, reason: 'sale_state_conflict' };
      // A parked sale returns to the ordinary path: scanned, with the offer closed.
      return { ok: true, next: status === 'parked' ? 'scanned' : status };
  }
}

/** The offer outcomes each status can come with, by the commands above, the claim and the worker's sweeps. */
const BEFORE_APPROVAL: readonly OfferOutcome[] = ['none', 'open', 'closed_without_offer'];
const OFFER_OUTCOMES: Readonly<Record<SaleStatus, readonly OfferOutcome[]>> = {
  issued: BEFORE_APPROVAL,
  editing: BEFORE_APPROVAL,
  qr_expired: BEFORE_APPROVAL,
  scanned: BEFORE_APPROVAL,
  // Only a sale waiting for its offer is parked; closing the offer or approving it ends the parking.
  parked: ['open'],
  approved: ['approved'],
  // A claim with an open offer is an approval instead, and Confirm paid settles both together.
  claimed: ['none', 'closed_without_offer'],
  settled: ['settled'],
  voided: ['none', 'closed_without_offer', 'released'],
  // Still `open` while only the clock ended it; the sweep then writes `lapsed`.
  expired: [...BEFORE_APPROVAL, 'lapsed'],
};

/**
 * Whether these facts can be one committed sale (owner decision 65C, MDA-062). An outage claim never
 * closes a purchase that holds stock or credit, nor a voided one (`sales_outage_reconciled_check`).
 */
export function isPossibleSale(facts: Omit<SaleFacts, 'posCanPark'>): boolean {
  if (!OFFER_OUTCOMES[facts.status].includes(facts.offerStatus)) return false;
  return !facts.reconciledByOutage || !['approved', 'claimed', 'settled', 'voided'].includes(facts.status);
}

/**
 * What the cashier screen does with a committed state: release the cashier to the tiles, or keep
 * the sale on screen. An ordinary purchase releases once the first scan is registered; a
 * promotional one only after settlement (business flow, Customer signup and checkout, step 3).
 */
export function releasesCashier(facts: Omit<SaleFacts, 'posCanPark'>): boolean {
  if (isFinalSale(facts.status) || facts.reconciledByOutage) return true;
  if (facts.status === 'parked') return true;
  if (facts.status !== 'scanned') return false;
  return facts.offerStatus !== 'open';
}
