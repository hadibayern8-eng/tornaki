import {
  decodeSession,
  decodeTermination,
  encodeSession,
  SESSION_KEY,
  TERMINATION_KEY,
  type SecureKeyValue,
  type StoredSession,
} from '../../src/credential-format';
import { LANGUAGE_KEY, WELCOME_KEY, type SettingStore } from '../../src/device-settings';
import type { Deadline } from '../../src/refresh';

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

/**
 * The storage operations, by entry: the tokens (`load`, `save`, `clear`), the termination marker
 * (`readMark`, `mark`, `unmark`), and the phone's own settings, which nothing may delete.
 */
export type StorageOp =
  | 'load'
  | 'save'
  | 'clear'
  | 'readMark'
  | 'mark'
  | 'unmark'
  | 'readLanguage'
  | 'keepLanguage'
  | 'readWelcome'
  | 'keepWelcome';

const KEYED: Record<string, { get: StorageOp; set: StorageOp; delete?: StorageOp }> = {
  [SESSION_KEY]: { get: 'load', set: 'save', delete: 'clear' },
  [TERMINATION_KEY]: { get: 'readMark', set: 'mark', delete: 'unmark' },
  [LANGUAGE_KEY]: { get: 'readLanguage', set: 'keepLanguage' },
  [WELCOME_KEY]: { get: 'readWelcome', set: 'keepWelcome' },
};

/**
 * The device's secure storage, as raw strings per key, like expo-secure-store. It outlives the
 * app modules: a restart is staged by building a new refresher and sign-in flow over the same
 * instance, with nothing carried over in memory (ST-06). Operations can be held part-way (a write
 * that has started but not landed) or made to fail. A write takes effect when it completes, as on
 * a device; a held operation that is never released is one the app was closed during.
 *
 * This models the storage contract the app relies on, not the Keychain or the Android Keystore:
 * their own failure modes (locked device, key invalidation, partial platform errors) are not
 * reproduced here.
 */
export class ControlledStorage implements SecureKeyValue {
  entries = new Map<string, string>();
  /** Writes and deletes in the order they completed: "save s-1 tkr_1_0", "clear", "mark s-1", "unmark". */
  log: string[] = [];
  /** Remaining operations of each kind that will fail (a Keystore error). */
  failures: Partial<Record<StorageOp, number>> = {};
  private holds = new Map<StorageOp, ReturnType<typeof gate>[]>();

  /** The stored tokens, decoded (null when absent or malformed). */
  get value(): StoredSession | null {
    const decoded = decodeSession(this.entries.get(SESSION_KEY) ?? null);
    return decoded === 'malformed' ? null : decoded;
  }

  set value(session: StoredSession | null) {
    if (session) this.entries.set(SESSION_KEY, encodeSession(session));
    else this.entries.delete(SESSION_KEY);
  }

  /** The raw termination marker, if any. */
  get marker(): string | null {
    return this.entries.get(TERMINATION_KEY) ?? null;
  }

  /** Remaining token deletions that will fail. */
  set failClears(count: number) {
    this.failures.clear = count;
  }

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
    const left = this.failures[op] ?? 0;
    if (left > 0) {
      this.failures[op] = left - 1;
      if (op !== 'load' && !op.startsWith('read')) this.log.push(`${op} failed`);
      throw new Error('keystore unavailable');
    }
  }

  private ops(key: string) {
    const ops = KEYED[key];
    if (!ops) throw new Error(`unexpected secure-storage key ${key}`);
    return ops;
  }

  get = async (key: string): Promise<string | null> => {
    await this.pass(this.ops(key).get);
    return this.entries.get(key) ?? null;
  };

  set = async (key: string, value: string): Promise<void> => {
    const op = this.ops(key).set;
    await this.pass(op);
    this.entries.set(key, value);
    if (op === 'save') {
      const session = decodeSession(value);
      this.log.push(
        session && session !== 'malformed' ? `save ${session.sessionId} ${session.refreshToken}` : 'save ?',
      );
    } else if (op !== 'mark') {
      this.log.push(`${op} ${value}`);
    } else {
      this.log.push(`mark ${decodeTermination(value)?.sessionId ?? '*'}`);
    }
  };

  delete = async (key: string): Promise<void> => {
    const op = this.ops(key).delete;
    if (!op) throw new Error(`${key} must never be deleted`);
    await this.pass(op);
    this.entries.delete(key);
    this.log.push(op);
  };
}

/** The storage of a phone on which the app was used before, in this language: no welcome page is due. */
export function usedPhone(language: 'en' | 'ar' = 'en'): ControlledStorage {
  const storage = new ControlledStorage();
  storage.entries.set(LANGUAGE_KEY, language);
  storage.entries.set(WELCOME_KEY, 'passed');
  return storage;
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

/**
 * Android's storage as expo-secure-store shows it (owner decision 71, seen on the emulator): a write the disk
 * refuses resolves all the same and is read back until the process ends. Only `written` tells, and it first
 * writes what is still waiting.
 */
export class AndroidStorage implements SettingStore {
  private memory = new Map<string, string>();
  constructor(readonly disk = new Map<string, string>()) {
    this.memory = new Map(disk);
  }
  /** The disk takes nothing. */
  refuses = false;

  async get(key: string) {
    return this.memory.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.memory.set(key, value);
    if (!this.refuses) await this.written();
  }
  async written() {
    if (this.refuses) throw new Error('synthetic: not written');
    for (const [key, value] of this.memory) this.disk.set(key, value);
  }
  /** The process ended: only the disk is left. */
  restarted() {
    return new AndroidStorage(this.disk);
  }
}
