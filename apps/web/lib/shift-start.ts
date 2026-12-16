/**
 * Shift starts from the web staff page (ST-08, owner decision 38), with no React in it so it can
 * be tested directly. One logical shift start is one operation key (ST-04, decision 37;
 * docs/architecture/data-api.md#shift-start-st-04).
 *
 * - **One at a time.** While a start is being sent, every other start is refused at once
 *   (`busy`), synchronously, before any await. A double click, or a click on another shop in the
 *   same tick, therefore never sends a second request or replaces the pending key.
 * - **Same key on retry.** A start whose answer is uncertain (network failure, lost answer,
 *   server error) stays pending: pressing the same shop again resends its key. A success, a
 *   start the server will not replay (`shift_superseded`, `idempotency_key_reused`) or a press on
 *   another shop begins a new operation with a new key.
 * - **Only its own results.** A result changes only the state of the operation that sent it.
 *   After `reset()` (the signed-in user changed, or the page closed) earlier results are
 *   `stale`; the request still settles before the next start can be sent.
 *
 * This guards only this page. Other tabs and API clients are serialized by the server
 * (StaffService.startShift locks the session for its update).
 */
export type ShiftStartResult<T> =
  | { kind: 'started'; shopId: string; value: T }
  | { kind: 'failed'; shopId: string; error: unknown }
  | { kind: 'busy' }
  | { kind: 'stale' };

/** The server refused to replay the key: the next press must be a new operation. */
const NOT_REPLAYABLE = new Set(['shift_superseded', 'idempotency_key_reused']);

interface Operation {
  readonly shopId: string;
  readonly key: string;
}

export class ShiftStarts {
  readonly #newKey: () => string;
  readonly #onChange: () => void;
  /** The start awaiting a confirmed answer, kept across failures for a retry with its key. */
  #pending: Operation | null = null;
  /** The request being sent now, if any. */
  #sending: { operation: Operation; generation: number } | null = null;
  #generation = 0;

  constructor(newKey: () => string, onChange: () => void = () => undefined) {
    this.#newKey = newKey;
    this.#onChange = onChange;
  }

  /** True while a start is being sent: every start control is disabled. */
  get busy(): boolean {
    return this.#sending !== null;
  }

  /** The shop whose start is being sent, for the page's progress message. */
  get sendingShopId(): string | null {
    return this.#sending?.operation.shopId ?? null;
  }

  /** The key a retry for this shop would send, if one is pending (for tests). */
  pendingKey(shopId: string): string | null {
    return this.#pending?.shopId === shopId ? this.#pending.key : null;
  }

  async start<T>(shopId: string, send: (key: string) => Promise<T>): Promise<ShiftStartResult<T>> {
    if (this.#sending) return { kind: 'busy' };
    const operation = this.#pending?.shopId === shopId ? this.#pending : { shopId, key: this.#newKey() };
    this.#pending = operation;
    const sending = { operation, generation: this.#generation };
    this.#sending = sending;
    this.#onChange();
    try {
      const value = await send(operation.key);
      if (sending.generation !== this.#generation) return { kind: 'stale' };
      if (this.#pending === operation) this.#pending = null;
      return { kind: 'started', shopId, value };
    } catch (error) {
      if (sending.generation !== this.#generation) return { kind: 'stale' };
      const code = (error as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && NOT_REPLAYABLE.has(code) && this.#pending === operation) {
        this.#pending = null;
      }
      return { kind: 'failed', shopId, error };
    } finally {
      if (this.#sending === sending) this.#sending = null;
      this.#onChange();
    }
  }

  /**
   * Forget the pending operation and make the results of earlier requests stale. A request
   * still being sent keeps the page busy until it settles, so starts never overlap.
   */
  reset(): void {
    this.#generation += 1;
    this.#pending = null;
  }
}
