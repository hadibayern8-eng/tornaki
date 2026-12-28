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
}

/** `absent` is an answer: nothing was ever kept. `failed` is none: something may be there. */
export type Reading = { kind: 'stored'; value: string } | { kind: 'absent' } | { kind: 'failed' };

export interface Setting {
  read(): Promise<Reading>;
  /** Keeps the value, if the phone lets it. Of several, the last one stays. Never throws and never waits. */
  save(value: string): void;
}

export function createSetting(store: SettingStore, key: string): Setting {
  let wanted: string | null = null;
  let writing = false;

  // One write at a time, so that a slow earlier one can never land on top of a later choice.
  async function write() {
    writing = true;
    while (wanted !== null) {
      const value = wanted;
      wanted = null;
      try {
        await store.set(key, value);
      } catch {
        // Not kept: it still counts while the app runs, and the next choice is written again.
      }
    }
    writing = false;
  }

  return {
    async read() {
      try {
        const value = await store.get(key);
        return value === null ? { kind: 'absent' } : { kind: 'stored', value };
      } catch {
        return { kind: 'failed' };
      }
    },
    save(value) {
      wanted = value;
      if (!writing) void write();
    },
  };
}
