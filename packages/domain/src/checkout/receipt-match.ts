import type { SaleStatus } from './state.js';

/**
 * How one receipt relates to another record at the same retailer, shop, business date and receipt
 * reference (owner decision 41, D3; docs/decisions/0017, section 8, and 0018). The same rule as the
 * database's till guard on credited receipts, for records that are not credited yet:
 * - the same till, or both without a till: the same receipt;
 * - one with a till and one without: it cannot be told apart, so it is treated as a possible match;
 * - two different tills: two legitimate receipts that share a reference.
 */
export type TillMatch = 'same' | 'ambiguous' | 'different';

export function matchTill(one: string | null, other: string | null): TillMatch {
  if (one === other) return 'same';
  return one === null || other === null ? 'ambiguous' : 'different';
}

/**
 * What an online purchase matching an outage receipt means for the manager's approval:
 * - credited: its loyalty is already recorded;
 * - unresolved: it can still end in a credit, so it is reconciled first (business flow: "Reconcile
 *   any pending transaction first");
 * - unscanned: no shopper ever scanned it and it has no live QR. Nobody holds a claim on it, so it
 *   does not block (owner decision 43); the approval closes it, so no later QR can credit it again;
 * - voided, expired: final without credit.
 * The caller passes the status as server time reads it (a lapsed claim is `expired`).
 */
export type OnlineResolution = 'credited' | 'unresolved' | 'unscanned' | 'voided' | 'expired';

const RESOLUTION: Readonly<Record<SaleStatus, OnlineResolution>> = {
  issued: 'unresolved',
  editing: 'unscanned',
  qr_expired: 'unscanned',
  scanned: 'unresolved',
  parked: 'unresolved',
  approved: 'unresolved',
  claimed: 'credited',
  settled: 'credited',
  voided: 'voided',
  expired: 'expired',
};

export function onlineResolution(status: SaleStatus): OnlineResolution {
  return RESOLUTION[status];
}
