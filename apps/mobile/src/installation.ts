/**
 * This installation's identity (owner decision 61, section 9 of the assignment; docs/decisions/0022, section
 * 7.9): a random identifier the app creates on first start and keeps in the device's secure storage, with the
 * counter that numbers its registrations. It is an identifier only: it never authenticates anyone, and it is
 * not a hardware, advertising or telephone identifier. A reinstall (storage cleared) is a new installation.
 *
 * It lasts across accounts and restarts, so it comes from the platform's secure generator (owner decision 62,
 * P06-12), given by the caller (device-setup.ts). There is no weaker fallback: without the generator nothing
 * is stored or sent, registration fails, and the rest of the app works. A stored valid identity is kept.
 *
 * The counter is written before a registration is sent, so after a restart the next registration is always
 * newer than every earlier one, and the server can drop any older or delayed one. If storage refuses the
 * write, nothing is sent.
 */
export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

export const INSTALLATION_KEY = 'tornaki.installation.v1';
const ID = /^[A-Za-z0-9_-]{16,128}$/;

interface Stored {
  id: string;
  sequence: number;
}

function parse(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored>;
    if (
      typeof value.id === 'string' &&
      ID.test(value.id) &&
      Number.isSafeInteger(value.sequence) &&
      (value.sequence as number) >= 0
    )
      return { id: value.id, sequence: value.sequence as number };
  } catch {
    // An unreadable record is replaced by a new installation.
  }
  return null;
}

export interface Installation {
  /** The next registration's identity: the installation and a sequence higher than any used before. */
  next(): Promise<{ installationId: string; registrationSequence: number }>;
  /** After the server reported a newer stored sequence: continue above it. */
  atLeast(sequence: number): Promise<void>;
  /** The identifier, without using a sequence (null until created). */
  id(): Promise<string>;
}

export function createInstallation(store: KeyValueStore, newId: () => string): Installation {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };
  async function read(): Promise<Stored> {
    const stored = parse(await store.getItemAsync(INSTALLATION_KEY));
    if (stored) return stored;
    const created = { id: newId(), sequence: 0 };
    if (!ID.test(created.id)) throw new Error('The installation identity could not be generated');
    await store.setItemAsync(INSTALLATION_KEY, JSON.stringify(created));
    return created;
  }
  return {
    next: () =>
      serial(async () => {
        const stored = await read();
        const next = { id: stored.id, sequence: stored.sequence + 1 };
        // Never store a number that would read back as a corrupted record, and so as a new installation.
        if (!Number.isSafeInteger(next.sequence)) throw new Error('No registration number is left');
        await store.setItemAsync(INSTALLATION_KEY, JSON.stringify(next));
        return { installationId: next.id, registrationSequence: next.sequence };
      }),
    atLeast: (sequence: number) =>
      serial(async () => {
        const stored = await read();
        if (Number.isSafeInteger(sequence) && sequence > stored.sequence)
          await store.setItemAsync(INSTALLATION_KEY, JSON.stringify({ id: stored.id, sequence }));
      }),
    id: () => serial(async () => (await read()).id),
  };
}
