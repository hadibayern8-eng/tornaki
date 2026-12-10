import * as SecureStore from 'expo-secure-store';

/**
 * Session tokens on the device. They are stored only in the operating system's protected
 * storage (iOS Keychain, Android Keystore-backed storage), never in plain storage or logs
 * (docs/security/security-privacy.md: "Mobile secrets belong in OS-protected storage").
 */
const KEY = 'tornaki.session.v1';

export interface StoredSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  displayName: string | null;
}

export async function saveSession(session: StoredSession): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function loadSession(): Promise<StoredSession | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    await clearSession();
    return null;
  }
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
