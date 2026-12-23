/**
 * The app's notification boundary (owner decision 61, D14 and section 9 of the assignment). Tornaki runs in
 * Expo Go without `expo-notifications`, a native build or any push provider, so this build can neither ask
 * the operating system for notification permission nor obtain a push token. The adapter says so honestly:
 * the permission is `unavailable` and there is no token. It never reports `granted` without the operating
 * system saying so. A real adapter (expo-notifications, FCM, APNs) needs its own owner authorization and a
 * development build; it plugs in here without changing the registration or the screens.
 *
 * Opening the operating system's settings uses React Native's own `Linking.openSettings`, an existing
 * capability.
 */
export type OsPermission = 'granted' | 'denied' | 'unknown' | 'unavailable';

export interface NotificationAdapter {
  /** The operating system's notification permission for this app, as far as this build can tell. */
  permission(): Promise<OsPermission>;
  /** The provider token, or null when there is none (always null in this build). */
  token(): Promise<string | null>;
  /** Open this app's page in the operating system's settings, if the platform allows it. */
  openSettings(): Promise<void>;
}

export function unavailableNotifications(openSettings: () => Promise<void>): NotificationAdapter {
  return {
    permission: async () => 'unavailable',
    token: async () => null,
    openSettings,
  };
}

/** A local fake for tests: synthetic permissions and tokens only, never a real provider. */
export class FakeNotificationAdapter implements NotificationAdapter {
  opened = 0;
  constructor(
    public current: OsPermission = 'unknown',
    public currentToken: string | null = null,
  ) {}
  async permission(): Promise<OsPermission> {
    return this.current;
  }
  async token(): Promise<string | null> {
    return this.currentToken;
  }
  async openSettings(): Promise<void> {
    this.opened += 1;
  }
}
