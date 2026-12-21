import type { FormProgram } from '@tornaki/domain/checkout';
import type { SpendCurrency } from '@tornaki/domain/programs';

/** The manager's outage review as the API answers it (docs/architecture/data-api.md, checkout API). */
export type ReviewView = 'pending' | 'support' | 'history';
export const REVIEW_VIEWS: readonly ReviewView[] = ['pending', 'support', 'history'];
export const REVIEW_PAGE = 20;

export interface OnlineSale {
  id: string;
  reference: string;
  status: string;
  resolution: 'credited' | 'unresolved' | 'unscanned' | 'voided' | 'expired';
  purchasedAt: string;
  receiptReference: string | null;
  tillId: string | null;
  match: 'receipt' | 'till_ambiguous' | 'claimant_no_receipt';
}

/** An unscanned online purchase near the claimed time: information, never a match (0020). */
export interface RelatedPurchase {
  id: string;
  reference: string;
  status: 'issued' | 'editing' | 'qr_expired';
  purchasedAt: string;
  receiptReference: string | null;
  tillId: string | null;
  total: { amountMinor: number; currency: SpendCurrency } | null;
}
export const RELATED_PAGE = 10;

export interface ReviewClaim {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_support';
  version: number;
  purchasedAt: string;
  submittedAt: string;
  receiptReference: string;
  tillId: string | null;
  evidenceStatus: 'quarantined' | 'clean' | 'rejected' | null;
  decisionReason: string | null;
  customer: { displayName: string | null };
  competingClaims: number;
  receiptCredits: { source: string; tillId: string | null; match: 'same' | 'ambiguous' }[];
  onlineSales: OnlineSale[];
  blocker:
    | 'receipt_already_credited'
    | 'receipt_ownership_contested'
    | 'receipt_till_ambiguous'
    | 'online_transaction_unresolved'
    | null;
}

export interface ReviewPage {
  claims: ReviewClaim[];
  nextCursor: string | null;
}

export interface ReviewOption {
  kind: 'sharing_set' | 'exclusive';
  programs: { programId: string; name: string; quantity: number }[];
}

export interface ReviewPreview {
  entitlement: 'eligible' | 'ineligible' | 'unresolved';
  /** Programs open at the original purchase time, with what to enter for each. */
  programs: (FormProgram & { name: string })[];
  selection: { options: ReviewOption[]; excluded: { programId: string; name: string }[] } | null;
}

export const optionIds = (option: ReviewOption) => option.programs.map((program) => program.programId);

/** A decision as it is sent, kept whole until its outcome is known (`PendingOperation`). */
export interface DecisionRequest {
  expectedVersion: number;
  decision: 'approve' | 'reject' | 'refer_to_support';
  reason: string;
  inputs?: unknown;
  programIds?: string[];
}

const DECIDED = new Set<unknown>(['approved', 'rejected', 'needs_support']);

/** The decided state a successful answer carries for this claim; null when it proves nothing. */
export function decidedStatus(answer: unknown, claimId: string): ReviewClaim['status'] | null {
  const claim = (answer as { claim?: { id?: unknown; status?: unknown } } | null)?.claim;
  return claim?.id === claimId && DECIDED.has(claim.status) ? (claim.status as ReviewClaim['status']) : null;
}
