import { isDeviceAnswer } from '@tornaki/domain/messaging';
import type { CheckoutCall } from './checkout-flow';
import type { Installation } from './installation';
import type { NotificationAdapter } from './notifications';

/** At most one unchanged registration per day: enough for the server's 30-day zone freshness rule. */
export const REGISTRATION_HEARTBEAT_MS = 24 * 3_600_000;

export type RegistrationReason = 'sign_in' | 'start' | 'resume';
export type RegistrationResult = 'sent' | 'skipped' | 'failed' | 'closed';

/** The device's configured IANA zone, read now (never cached, never from an offline queue). */
export function deviceTimeZone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 ? zone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The app's device registration for one signed-in session (owner decision 61; decision 59 for zones;
 * docs/decisions/0022, sections 7.9 and 8.2). At sign-in, start-up and every return to the foreground it reads
 * the current state afresh: notification permission and token from the adapter, the configured time zone,
 * the app's language and version. It sends a registration only when something changed or a day has passed
 * (the device's clock only spaces these; it is never sent and never decides anything). A failed send is not
 * queued: the next lifecycle event reads everything again, so an obsolete zone is never replayed as new.
 * One registration at a time; a lifecycle event during one sends once more after it, if needed.
 *
 * The customer, session and retailer come from the session on the server, never from here.
 */
export function createDeviceRegistration(input: {
  call: CheckoutCall;
  installation: Installation;
  notifications: NotificationAdapter;
  platform: 'android' | 'ios';
  appVersion: string;
  language: () => 'en' | 'ar';
  timeZone?: () => string | undefined;
  now?: () => number;
}) {
  const zoneOf = input.timeZone ?? deviceTimeZone;
  const now = input.now ?? Date.now;
  let confirmed: { snapshot: string; at: number } | null = null;
  let running: Promise<RegistrationResult> | null = null;
  let again = false;
  let closed = false;

  async function once(): Promise<RegistrationResult> {
    const [osPermission, pushToken] = await Promise.all([
      input.notifications.permission(),
      input.notifications.token(),
    ]);
    const timeZone = zoneOf();
    const content = {
      platform: input.platform,
      pushToken,
      osPermission,
      ...(timeZone ? { timeZone } : {}),
      language: input.language(),
      appVersion: input.appVersion,
    };
    const snapshot = JSON.stringify(content);
    if (confirmed && confirmed.snapshot === snapshot && now() - confirmed.at < REGISTRATION_HEARTBEAT_MS)
      return 'skipped';
    if (closed) return 'closed';
    const identity = await input.installation.next();
    const answer = await input.call<unknown>('POST', '/v1/me/devices', {}, { ...identity, ...content });
    if (!isDeviceAnswer(answer, identity.installationId, identity.registrationSequence)) throw {};
    if (answer.stale) {
      // The server already holds a newer registration of this installation: continue above it, once.
      await input.installation.atLeast(answer.registrationSequence);
      throw { stale: true };
    }
    if (!closed) confirmed = { snapshot, at: now() };
    return 'sent';
  }

  async function run(): Promise<RegistrationResult> {
    let result: RegistrationResult;
    let staleRetries = 0;
    do {
      again = false;
      try {
        result = await once();
      } catch (failure) {
        result = 'failed';
        if ((failure as { stale?: boolean })?.stale && staleRetries < 1) {
          staleRetries += 1;
          again = true;
        }
      }
    } while (again && !closed);
    return closed ? 'closed' : result;
  }

  return {
    report(_reason: RegistrationReason): Promise<RegistrationResult> {
      if (closed) return Promise.resolve('closed');
      if (running) {
        again = true;
        return running;
      }
      running = run().finally(() => {
        running = null;
      });
      return running;
    },
    /** The session ended or another account signed in: nothing more is sent for it. */
    close() {
      closed = true;
    },
  };
}

export type DeviceRegistration = ReturnType<typeof createDeviceRegistration>;
