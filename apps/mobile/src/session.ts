import * as SecureStore from 'expo-secure-store';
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
