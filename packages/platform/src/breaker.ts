import type { Clock } from './clock.js';

/**
 * Per-process circuit breaker for provider calls
 * (docs/decisions/0007-provider-failure-handling.md).
 *
 * closed    → calls pass; consecutive failures are counted.
 * open      → calls fail immediately with BreakerOpenError until openMs has elapsed.
 * half_open → exactly one probe call passes; success closes, failure reopens.
 */
export type BreakerState = 'closed' | 'open' | 'half_open';

export interface BreakerOptions {
  name: string;
  clock: Clock;
  /** Consecutive failures that open the breaker. */
  failureThreshold: number;
  /** How long the breaker stays open before allowing one probe. */
  openMs: number;
}

export class BreakerOpenError extends Error {
  constructor(name: string) {
    super(`${name} is temporarily unavailable (circuit open)`);
    this.name = 'BreakerOpenError';
  }
}

export class CircuitBreaker {
  #state: BreakerState = 'closed';
  #failures = 0;
  #openedAt = 0;
  #probeInFlight = false;

  constructor(private readonly options: BreakerOptions) {
    if (!Number.isInteger(options.failureThreshold) || options.failureThreshold < 1) {
      throw new Error('CircuitBreaker: failureThreshold must be a positive integer');
    }
    if (!Number.isFinite(options.openMs) || options.openMs <= 0) {
      throw new Error('CircuitBreaker: openMs must be positive');
    }
  }

  get state(): BreakerState {
    if (
      this.#state === 'open' &&
      this.options.clock.now().getTime() - this.#openedAt >= this.options.openMs
    ) {
      return 'half_open';
    }
    return this.#state;
  }

  /**
   * Run a provider call. `isFailure` decides which outcomes count toward opening the
   * breaker; by default every thrown error does. A returned value can also count as a
   * failure (for example a timeout outcome), through `resultIsFailure`.
   */
  async run<T>(
    call: () => Promise<T>,
    resultIsFailure: (result: T) => boolean = () => false,
    isFailure: (error: unknown) => boolean = () => true,
  ): Promise<T> {
    const state = this.state;
    if (state === 'open') throw new BreakerOpenError(this.options.name);
    if (state === 'half_open') {
      if (this.#probeInFlight) throw new BreakerOpenError(this.options.name);
      this.#probeInFlight = true;
    }
    try {
      const result = await call();
      if (resultIsFailure(result)) this.#recordFailure();
      else this.#recordSuccess();
      return result;
    } catch (error) {
      if (isFailure(error)) this.#recordFailure();
      else this.#recordSuccess();
      throw error;
    } finally {
      if (state === 'half_open') this.#probeInFlight = false;
    }
  }

  #recordSuccess(): void {
    this.#state = 'closed';
    this.#failures = 0;
  }

  #recordFailure(): void {
    this.#failures += 1;
    if (this.state === 'half_open' || this.#failures >= this.options.failureThreshold) {
      this.#state = 'open';
      this.#openedAt = this.options.clock.now().getTime();
      this.#failures = 0;
    }
  }
}
