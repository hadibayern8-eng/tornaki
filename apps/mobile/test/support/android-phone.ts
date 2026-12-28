/**
 * An Android phone's secure storage as expo-secure-store 58.0.4 really behaves (owner decisions 71 and 71A), at the
 * level of its native functions, so that the app's own session.ts runs above it. From SecureStoreModule.kt and
 * Android's SharedPreferencesImpl:
 * - every entry lies in one file. A commit writes the whole of what the process holds in memory, or nothing:
 *   a refused write leaves the earlier file as it was;
 * - a write changes the memory first. If the disk then refuses, `setItemAsync` resolves all the same, and the
 *   value is read back until the process ends;
 * - a delete also changes the memory first, but rejects if the disk refuses. Asked again, it writes what waits.
 * The values are not encrypted here, and the Keystore's own failures are given by `throwOnSet`.
 */
export class AndroidPhone {
  disk = new Map<string, string>();
  private memory = new Map<string, string>();
  /** The disk takes nothing, as when it is full. */
  refuses = false;
  /** How many commits the disk refuses before it works again. */
  refuseNext = 0;
  /** The Keystore refuses to encrypt: nothing changes, and the write rejects. */
  throwOnSet = false;

  private commit(): boolean {
    if (this.refuses) return false;
    if (this.refuseNext > 0) {
      this.refuseNext -= 1;
      return false;
    }
    this.disk = new Map(this.memory);
    return true;
  }

  getItemAsync = async (key: string) => this.memory.get(key) ?? null;

  setItemAsync = async (key: string, value: string) => {
    if (this.throwOnSet) throw new Error('synthetic: the Keystore refused');
    this.memory.set(key, value);
    this.commit();
  };

  deleteItemAsync = async (key: string) => {
    this.memory.delete(key);
    if (!this.commit()) throw new Error('synthetic: could not delete');
  };

  /** Android ends the app's process: only the disk is left. */
  kill() {
    this.memory = new Map(this.disk);
  }
}
