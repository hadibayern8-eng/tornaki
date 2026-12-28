import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { SecureKeyValue } from './credential-format';

export type { StoredSession } from './credential-format';

/** Never written. Deleting it changes nothing. */
const NOTHING_KEY = 'tornaki.nothing.v1';

/**
 * Fails unless everything this app has written is really on the phone (owner decisions 71 and 71A). On Android
 * `setItemAsync` resolves even when the file could not be written, and the value can still be read until the
 * app's process ends: expo-secure-store 58.0.4 ignores the answer of `commit`. Reading it back proves nothing.
 * A delete does pass that answer on, and Android then first writes the whole of what is still waiting, or
 * answers at once when nothing is. On iOS the Keychain's refusal already fails the write.
 *
 * This rests on that version of the package and on Android's SharedPreferences; check both at an update
 * (docs/decisions/0005, section 5, *What Android's storage confirms*).
 */
export const writtenToDisk = async (): Promise<void> => {
  if (Platform.OS === 'android') await SecureStore.deleteItemAsync(NOTHING_KEY);
};

/**
 * The device's secure storage for the session (credential-format.ts lists what is kept). Only the
 * operating system's protected storage is used (iOS Keychain, Android Keystore-backed storage),
 * never plain storage or logs (docs/security/security-privacy.md: "Mobile secrets belong in
 * OS-protected storage"). Only the credential owner in refresh.ts uses it for the session.
 *
 * A write resolves only once it is on the phone. One that fails may still be read back, and on Android a later
 * write may bring it to the disk: whoever must not keep it deletes it.
 *
 * Reads and deletes pass no options, exactly as before this file stored a second entry, so a
 * session saved by an earlier version of the app is found where it was written.
 */
export const secureStorage: SecureKeyValue = {
  get: (key) => SecureStore.getItemAsync(key),
  async set(key, value) {
    await SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    await writtenToDisk();
  },
  delete: (key) => SecureStore.deleteItemAsync(key),
};
