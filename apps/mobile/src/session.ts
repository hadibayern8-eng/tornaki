import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { SecureKeyValue } from './credential-format';

export type { StoredSession } from './credential-format';

/**
 * The device's secure storage for the session (credential-format.ts lists what is kept). Only the
 * operating system's protected storage is used (iOS Keychain, Android Keystore-backed storage),
 * never plain storage or logs (docs/security/security-privacy.md: "Mobile secrets belong in
 * OS-protected storage"). Only the credential owner in refresh.ts uses it.
 *
 * Reads and deletes pass no options, exactly as before this file stored a second entry, so a
 * session saved by an earlier version of the app is found where it was written.
 */
export const secureStorage: SecureKeyValue = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  delete: (key) => SecureStore.deleteItemAsync(key),
};

/** Never written. Deleting it changes nothing. */
const NOTHING_KEY = 'tornaki.nothing.v1';

/**
 * Fails unless everything this app has written is really on the phone (owner decision 71, C3-R01). On Android
 * `setItemAsync` resolves even when the file could not be written, and the value can still be read until the
 * app's process ends (expo-secure-store 58.0.4 ignores the answer of `commit`; seen on the emulator). A delete
 * does pass that answer on, and Android first writes whatever is still waiting. On iOS the Keychain's refusal
 * already fails the write. For the phone's settings; the credential owner does not use it.
 */
export const writtenToDisk = async (): Promise<void> => {
  if (Platform.OS === 'android') await SecureStore.deleteItemAsync(NOTHING_KEY);
};
