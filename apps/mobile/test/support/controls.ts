import type { Deadline, StoredSession } from '../../src/refresh';

/**
 * Deterministic concurrency controls for the session tests (owner decision 31): every race is
 * staged by holding an operation at a gate and releasing it in a chosen order, never by timing.
 */
export interface Gate {
  /** Resolves when the held operation has started and is waiting at the gate. */
  reached: Promise<void>;
  /** Lets the held operation finish. */
  release(): void;
}

export function gate(): Gate & { arrive(): void; opened: Promise<void> } {
  let release!: () => void;
  let arrive!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<void>((resolve) => (arrive = resolve));
  return { reached, release, arrive, opened };
}

/** Lets every queued promise continuation run (no I/O is pending in these tests). */
export const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

type StorageOp = 'load' | 'save' | 'clear';

/**
 * Secure storage whose operations can be held part-way (a write that has started but not
 * landed) or made to fail. A write takes effect when it completes, as on a device.
 */
export class ControlledStorage {
  value: StoredSession | null = null;
  /** Operations in the order they completed, e.g. "save s-1", "clear". */
  log: string[] = [];
  /** Remaining deletions that will fail (a Keystore error). */
  failClears = 0;
  private holds = new Map<StorageOp, ReturnType<typeof gate>[]>();

  /** Hold the next operation of this kind at a gate. */
  hold(op: StorageOp): Gate {
    const held = gate();
    this.holds.set(op, [...(this.holds.get(op) ?? []), held]);
    return held;
  }

  private async pass(op: StorageOp) {
    const queue = this.holds.get(op);
    const held = queue?.shift();
    if (held) {
      held.arrive();
      await held.opened;
    }
  }

  load = async (): Promise<StoredSession | null> => {
    await this.pass('load');
    return this.value;
  };

  save = async (session: StoredSession): Promise<void> => {
    await this.pass('save');
    this.value = session;
    this.log.push(`save ${session.sessionId} ${session.refreshToken}`);
  };

  clear = async (): Promise<void> => {
    await this.pass('clear');
    if (this.failClears > 0) {
      this.failClears -= 1;
      this.log.push('clear failed');
      throw new Error('keystore unavailable');
    }
    this.value = null;
    this.log.push('clear');
  };
}

/** The sign-out deadline, expired only when the test says so. */
export class ManualDeadline {
  started = 0;
  private pending: (() => void)[] = [];

  start = (): Deadline => {
    this.started += 1;
    let expire!: () => void;
    const expired = new Promise<void>((resolve) => (expire = resolve));
    this.pending.push(expire);
    return { expired, cancel: () => undefined };
  };

  expire() {
    for (const expire of this.pending.splice(0)) expire();
  }
}
