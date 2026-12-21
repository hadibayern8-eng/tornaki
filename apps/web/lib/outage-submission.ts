/**
 * One outage submission (docs/decisions/0020, section 3), sent as a `PendingOperation`. Kept in memory
 * only: it holds the proof, which is never written to browser storage.
 */
export interface OutageRequest {
  shopId: string;
  purchasedAt: string;
  receiptReference: string;
  tillId?: string;
  evidence: { contentType: string; dataBase64: string };
}

/** Whether a successful answer really carries the claim; an empty or cut-off one proves nothing. */
export function isRecorded(answer: unknown): boolean {
  const claim = (answer as { claim?: { id?: unknown } } | null)?.claim;
  return typeof claim?.id === 'string';
}
