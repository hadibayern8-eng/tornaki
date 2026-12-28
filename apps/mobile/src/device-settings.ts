/**
 * What this phone remembers apart from any session (owner decision 70, D3 to D5): the language somebody chose
 * and that the welcome page was passed. Neither is a secret or belongs to an account. They lie in the app's
 * only storage under keys of their own, so signing out never touches them, and nothing here reads, writes or
 * deletes the session or the installation's identity.
 */
export const LANGUAGE_KEY = 'tornaki.language.v1';
export const WELCOME_KEY = 'tornaki.welcome.v1';

/** How long the first page waits for a setting before it goes on without it. */
export const SETTING_DEADLINE_MS = 1500;

/** The app's storage, as the settings use it. Failures throw. */
export interface SettingStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /**
   * Fails unless everything written so far is really on the phone, for a storage whose `set` does not tell
   * (session.ts, `writtenToDisk`). Left out where a refused `set` fails by itself.
   */
  written?(): Promise<void>;
}

/** `absent` is an answer: nothing was ever kept. `failed` is none: something may be there. */
export type Reading = { kind: 'stored'; value: string } | { kind: 'absent' } | { kind: 'failed' };

export interface Setting {
  read(): Promise<Reading>;
  /**
   * Keeps the value, if the phone lets it. Of several, the last one stays. Never throws; tells whether the
   * newest value is on the phone now.
   */
  save(value: string): Promise<boolean>;
  /**
   * Whether a restart will read the value last read or saved. One the phone refused is written once more; one
   * that was only read is checked, because Android also reads back what it never wrote.
   */
  keep(): Promise<boolean>;
}

export function createSetting(store: SettingStore, key: string): Setting {
  /** The newest value the phone has not confirmed. A refused one stays here for the next attempt. */
  let wanted: string | null = null;
  let writing: Promise<void> | null = null;
  /** A value was read, and nobody has asked yet whether it is really on the phone. */
  let unchecked = false;

  // One write at a time, so that a slow earlier one can never land on top of a later choice.
  async function write() {
    let refused: string | null = null;
    while (wanted !== null && wanted !== refused) {
      const value: string = wanted;
      try {
        await store.set(key, value);
        await store.written?.();
        unchecked = false;
        if (wanted === value) wanted = null;
      } catch {
        // Not kept: it still counts while the app runs. A newer value is tried at once, the same one later.
        refused = value;
      }
    }
    writing = null;
  }

  async function keep() {
    if (wanted !== null) {
      writing ??= write();
      await writing;
    } else if (unchecked) {
      try {
        await store.written?.();
        unchecked = false;
      } catch {
        return false;
      }
    }
    return wanted === null;
  }

  return {
    async read() {
      try {
        const value = await store.get(key);
        if (value === null) return { kind: 'absent' };
        unchecked = true;
        return { kind: 'stored', value };
      } catch {
        return { kind: 'failed' };
      }
    },
    save(value) {
      wanted = value;
      return keep();
    },
    keep,
  };
}
