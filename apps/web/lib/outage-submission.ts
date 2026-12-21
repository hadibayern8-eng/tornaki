import type { ApiFailure } from './session-client';

/**
 * One outage submission and its operation key (docs/decisions/0020, section 3). The key belongs to one
 * exact request. While it is unknown whether that request was recorded, only that request can be sent
 * again, under its key: the server then answers with the claim it already has, even after the 48 hours.
 * Kept in memory only: it holds the proof, which is never written to browser storage.
 */
export interface OutageRequest {
  shopId: string;
  purchasedAt: string;
  receiptReference: string;
  tillId?: string;
  evidence: { contentType: string; dataBase64: string };
}

/**
 * - refused: the API judged this request and recorded nothing;
 * - not_sent: it was stopped before being judged (signed out, too many attempts);
 * - unknown: anything else. It may have been recorded.
 */
export type SubmissionFailure = 'refused' | 'not_sent' | 'unknown';

const NOT_JUDGED = new Set([401, 403, 429]);

export function submissionFailure(failure: unknown): SubmissionFailure {
  const { status, code } = (failure ?? {}) as ApiFailure;
  // The session client's own answer: the session ended before the request could be repeated.
  if (status === undefined) return code === 'unauthenticated' ? 'not_sent' : 'unknown';
  // Without the API's own code the answer is a gateway's, which cannot know what the API did.
  if (typeof code !== 'string' || status < 400 || status >= 500) return 'unknown';
  return NOT_JUDGED.has(status) ? 'not_sent' : 'refused';
}

/** Whether a successful answer really carries the claim; an empty or cut-off one proves nothing. */
export function isRecorded(answer: unknown): boolean {
  const claim = (answer as { claim?: { id?: unknown } } | null)?.claim;
  return typeof claim?.id === 'string';
}

export class OutageSubmission {
  #current: { key: string; request: OutageRequest; unknown: boolean } | null = null;

  constructor(private readonly newKey: () => string) {}

  /** The request whose outcome is unknown: the only one that may be sent until it is settled. */
  get unresolved(): OutageRequest | null {
    return this.#current?.unknown ? this.#current.request : null;
  }

  /** What to send: the unresolved request if there is one, else this one, with a new key if it changed. */
  prepare(request: OutageRequest): { key: string; request: OutageRequest } {
    if (!this.#current?.unknown && JSON.stringify(this.#current?.request) !== JSON.stringify(request))
      this.#current = { key: this.newKey(), request, unknown: false };
    return this.#current as { key: string; request: OutageRequest };
  }

  /** Apply a failure. An unknown outcome stays unknown when a retry was stopped before being judged. */
  failed(outcome: SubmissionFailure): void {
    if (outcome === 'refused') this.#current = null;
    else if (outcome === 'unknown' && this.#current) this.#current.unknown = true;
  }

  /** Recorded, or given up by the shopper: whatever comes next is a new operation. */
  close(): void {
    this.#current = null;
  }
}
