import type { ApiFailure } from './session-client';

/**
 * Commands whose answer can be lost after the server committed them (docs/decisions/0020, section 3;
 * owner decision 45, P04-14). An operation key belongs to one exact request. From the moment that
 * request is sent until a definite answer arrives, only it can be sent again, under its key: the server
 * then answers with what it already recorded. Shared by the outage submission and the manager's
 * decision, both kept in memory only. The purchase claim, which survives a reload and may start without
 * an account, keeps its own state (`claim-model.ts`) and shares only `operationOutcome`.
 */

/**
 * - refused: the API judged this request and recorded nothing;
 * - not_sent: it was stopped before being judged (session, account, permission, too many attempts);
 * - unknown: anything else. It may have been recorded.
 */
export type OperationOutcome = 'refused' | 'not_sent' | 'unknown';

/** The session client's own refusals to send, which carry no status. */
const NEVER_SENT = new Set(['unauthenticated', 'account_changed']);
const NOT_JUDGED = new Set([401, 403, 429]);
/** A 403 that judges the request itself, after looking for what its key already recorded. */
const JUDGED_403 = new Set(['self_claim_forbidden', 'self_review_forbidden']);

export function operationOutcome(failure: unknown): OperationOutcome {
  const { status, code } = (failure ?? {}) as ApiFailure;
  // Without the API's own code the answer is a gateway's, which cannot know what the API did.
  if (typeof code !== 'string') return 'unknown';
  if (status === undefined) return NEVER_SENT.has(code) ? 'not_sent' : 'unknown';
  if (status < 400 || status >= 500) return 'unknown';
  return NOT_JUDGED.has(status) && !JUDGED_403.has(code) ? 'not_sent' : 'refused';
}

/**
 * A successful status whose body is not this command's answer: empty, cut off, malformed, or about
 * another record (owner decision 53, P05-16). The session client reads such a body as `{}`, so only the
 * command can tell. Thrown as a failure with no code, it is an unknown outcome: the operation keeps its
 * key and exact request until a usable answer arrives.
 */
export function checked<T>(value: unknown, accept: (value: unknown) => boolean): T {
  if (!accept(value)) throw {};
  return value as T;
}

export class PendingOperation<Request> {
  #current: { key: string; request: Request; sending: boolean; unknown: boolean } | null = null;

  constructor(private readonly newKey: () => string) {}

  /** Whether an attempt already ended without a definite answer. */
  get unknown(): boolean {
    return this.#current?.unknown ?? false;
  }

  /** The request on its way or without a definite answer: the only one that may be sent now. */
  get unresolved(): Request | null {
    return this.#current && (this.#current.sending || this.#current.unknown) ? this.#current.request : null;
  }

  /** What to send now: the unresolved request if there is one, else this one, with a new key if it changed. */
  prepare(request: Request): { key: string; request: Request } {
    let current = this.#current;
    if (!current || (!this.unresolved && JSON.stringify(current.request) !== JSON.stringify(request)))
      current = { key: this.newKey(), request, sending: false, unknown: false };
    current.sending = true;
    this.#current = current;
    return { key: current.key, request: current.request };
  }

  /** Apply a failure. An unknown outcome stays unknown when a retry was stopped before being judged. */
  failed(outcome: OperationOutcome): void {
    if (!this.#current) return;
    this.#current.sending = false;
    if (outcome === 'refused') this.#current = null;
    else if (outcome === 'unknown') this.#current.unknown = true;
  }

  /** Recorded, or given up by the person: whatever comes next is a new operation. */
  close(): void {
    this.#current = null;
  }
}
