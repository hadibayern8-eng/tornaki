/** The work's result, or an error once `ms` have passed. The work itself goes on: see `Slot.run`. */
export async function within<T>(ms: number, work: Promise<T>, onLate?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onLate?.();
      reject(new Error('Timed out'));
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A fixed number of places for work with external services in this process (docs/decisions/0020,
 * section 1). A place counts the work itself, not the wait for it: giving up on a call never frees
 * its place, so calls that never end cannot pile up behind new ones. Nobody queues for a place: a
 * caller takes what is free now, or does without.
 */
export class ProofCapacity {
  #taken = 0;

  constructor(private readonly size: number) {}

  /** Every place that is free now, possibly none. The caller closes each one it takes. */
  takeFree(): Slot[] {
    const free = this.size - this.#taken;
    this.#taken = this.size;
    return Array.from({ length: free }, () => new Slot(() => (this.#taken -= 1)));
  }
}

/** One place: held until its owner closed it and every operation it started has really ended. */
export class Slot {
  #holders = 1;

  constructor(private readonly release: () => void) {}

  /**
   * Run an external operation and wait at most `ms` for it. At the deadline its signal is aborted: an
   * adapter that can cancel ends the operation then and the place is free; otherwise the place stays
   * taken until the operation ends by itself, however late.
   */
  async run<T>(ms: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    this.#holders += 1;
    const work = (async () => operation(controller.signal))();
    const ended = () => this.close();
    work.then(ended, ended);
    return within(ms, work, () => controller.abort());
  }

  /** The owner is done with the place. */
  close(): void {
    this.#holders -= 1;
    if (this.#holders === 0) this.release();
  }
}
