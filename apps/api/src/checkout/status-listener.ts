import type { ListenerClient } from '@tornaki/db';

/**
 * Long-poll wake-ups through PostgreSQL LISTEN/NOTIFY (business flow: "At Launch and Growth,
 * publish a sale-ID/status-version event with PostgreSQL LISTEN/NOTIFY after commit ... Subscribe,
 * then re-read status to close the race. A missed event is recovered by a version check on timeout
 * or reconnect"; docs/decisions/0017).
 *
 * One dedicated listener connection per API process. The sales trigger notifies `sale_status`
 * with `<saleId>:<version>` inside each writing transaction, so PostgreSQL delivers it only when
 * that transaction commits. A notification is a hint, never the state: a woken waiter re-reads the
 * committed sale. On a lost connection every waiter is woken (they re-read; nothing is missed) and
 * the listener reconnects with backoff. Waiting holds no pool connection and no transaction.
 */
export const SALE_STATUS_CHANNEL = 'sale_status';

type Waiter = () => void;

export class SaleStatusListener {
  readonly #waiters = new Map<string, Set<Waiter>>();
  #client: ListenerClient | null = null;
  #stopped = false;
  #retryMs = 250;
  #timer: NodeJS.Timeout | null = null;
  #connected = false;

  constructor(
    private readonly connect: () => ListenerClient,
    private readonly maxWaiters = 5_000,
  ) {}

  get connected(): boolean {
    return this.#connected;
  }

  get waiting(): number {
    let count = 0;
    for (const set of this.#waiters.values()) count += set.size;
    return count;
  }

  async start(): Promise<void> {
    this.#stopped = false;
    await this.#open();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    const client = this.#client;
    this.#client = null;
    this.#connected = false;
    this.#wakeAll();
    if (client) {
      client.removeAllListeners();
      await client.end().catch(() => undefined);
    }
  }

  async #open(): Promise<void> {
    if (this.#stopped) return;
    const client = this.connect();
    client.on('notification', (message) => {
      if (message.channel !== SALE_STATUS_CHANNEL || !message.payload) return;
      const saleId = message.payload.split(':')[0];
      if (saleId) this.#wake(saleId);
    });
    const lost = () => {
      if (this.#client !== client) return;
      this.#client = null;
      this.#connected = false;
      client.removeAllListeners();
      void client.end().catch(() => undefined);
      // Anything notified while disconnected is recovered by the waiters' re-read.
      this.#wakeAll();
      this.#schedule();
    };
    client.on('error', lost);
    client.on('end', lost);
    try {
      await client.connect();
      await client.query(`LISTEN ${SALE_STATUS_CHANNEL}`);
      this.#client = client;
      this.#connected = true;
      this.#retryMs = 250;
      // Waiters that subscribed while disconnected may have missed an event: let them re-read.
      this.#wakeAll();
    } catch {
      client.removeAllListeners();
      await client.end().catch(() => undefined);
      this.#schedule();
    }
  }

  #schedule() {
    if (this.#stopped || this.#timer) return;
    const delay = this.#retryMs + Math.floor(Math.random() * this.#retryMs);
    this.#retryMs = Math.min(this.#retryMs * 2, 10_000);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#open();
    }, delay);
    this.#timer.unref();
  }

  #wake(saleId: string) {
    const set = this.#waiters.get(saleId);
    if (!set) return;
    this.#waiters.delete(saleId);
    for (const waiter of set) waiter();
  }

  #wakeAll() {
    const all = [...this.#waiters.values()];
    this.#waiters.clear();
    for (const set of all) for (const waiter of set) waiter();
  }

  /**
   * Subscribe to one sale's next notification. Returns a promise that resolves on a notification,
   * a reconnect, `timeoutMs` or `signal` abort (whichever is first), and an unsubscribe. The caller
   * subscribes first, then re-reads the committed version, so a change between the two is never
   * missed. Refuses when too many waiters are open (bounded memory).
   */
  subscribe(
    saleId: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): { wait: Promise<'woken' | 'timeout'>; cancel: () => void } | null {
    if (this.waiting >= this.maxWaiters) return null;
    let finish: (value: 'woken' | 'timeout') => void = () => undefined;
    const wait = new Promise<'woken' | 'timeout'>((resolve) => {
      finish = resolve;
    });
    let set = this.#waiters.get(saleId);
    if (!set) {
      set = new Set();
      this.#waiters.set(saleId, set);
    }
    const waiter: Waiter = () => done('woken');
    set.add(waiter);
    const timer = setTimeout(() => done('timeout'), timeoutMs);
    timer.unref();
    const onAbort = () => done('timeout');
    signal?.addEventListener('abort', onAbort, { once: true });
    const remove = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const current = this.#waiters.get(saleId);
      current?.delete(waiter);
      if (current && current.size === 0) this.#waiters.delete(saleId);
    };
    let settled = false;
    function done(value: 'woken' | 'timeout') {
      if (settled) return;
      settled = true;
      remove();
      finish(value);
    }
    return { wait, cancel: () => done('timeout') };
  }
}
