/**
 * Injected time source. Production code reads time only through a Clock so that
 * tests can control deadlines and schedules deterministically.
 */
export interface Clock {
  now(): Date;
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** Deterministic clock for tests. Time moves only when the test moves it. */
export class FakeClock implements Clock {
  #epochMs: number;

  constructor(start: Date | string = '2026-01-01T00:00:00.000Z') {
    this.#epochMs = new Date(start).getTime();
    if (Number.isNaN(this.#epochMs)) {
      throw new Error(`FakeClock: invalid start time "${String(start)}"`);
    }
  }

  now(): Date {
    return new Date(this.#epochMs);
  }

  set(instant: Date | string): void {
    const next = new Date(instant).getTime();
    if (Number.isNaN(next)) {
      throw new Error(`FakeClock: invalid time "${String(instant)}"`);
    }
    this.#epochMs = next;
  }

  advance(ms: number): Date {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new Error('FakeClock: advance needs a non-negative finite duration');
    }
    this.#epochMs += ms;
    return this.now();
  }
}
