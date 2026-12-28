import { isDeviceAnswer } from '@tornaki/domain/messaging';
import type { CheckoutCall } from './checkout-flow';
import type { Installation } from './installation';
import type { NotificationAdapter } from './notifications';

/** At most one unchanged registration per day: enough for the server's 30-day zone freshness rule. */
export const REGISTRATION_HEARTBEAT_MS = 24 * 3_600_000;

type Language = 'en' | 'ar';
export type RegistrationReason = 'sign_in' | 'start' | 'resume';
/** `superseded`: a later sign-in owns this installation; nothing more is sent for this session. */
export type RegistrationResult = 'sent' | 'skipped' | 'failed' | 'closed' | 'superseded';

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
 * The customer, session and retailer come from the session on the server, never from here. The server alone
 * decides who owns the installation (owner decision 62, P06-10): this side only stops early. Once closed, no
 * wait that ends later starts a request. An answer of `sequence_behind` (this session's own counter fell
 * behind) is continued above once; one of `superseded` ends this registration for good.
 */
export function createDeviceRegistration(input: {
  call: CheckoutCall;
  installation: Installation;
  notifications: NotificationAdapter;
  platform: 'android' | 'ios';
  appVersion: string;
  /**
   * Undefined while the app only guesses or the phone has not kept the choice: the server then keeps the
   * language it has (decisions 70, D11, and 71, C3-R01). Never waits without end.
   */
  language: () => Language | undefined | Promise<Language | undefined>;
  timeZone?: () => string | undefined;
  now?: () => number;
}) {
  const zoneOf = input.timeZone ?? deviceTimeZone;
  const now = input.now ?? Date.now;
  let confirmed: { snapshot: string; at: number } | null = null;
  let running: Promise<RegistrationResult> | null = null;
  let again = false;
  let closed = false;
  let superseded = false;
  // Closing also abandons a request in flight. It may still have reached the server, which judges it alone.
  const abort = new AbortController();

  async function once(): Promise<RegistrationResult | 'behind'> {
    const [osPermission, pushToken, language] = await Promise.all([
      input.notifications.permission(),
      input.notifications.token(),
      input.language(),
    ]);
    if (closed) return 'closed';
    const timeZone = zoneOf();
    const content = {
      platform: input.platform,
      pushToken,
      osPermission,
      ...(timeZone ? { timeZone } : {}),
      ...(language ? { language } : {}),
      appVersion: input.appVersion,
    };
    const snapshot = JSON.stringify(content);
    if (confirmed && confirmed.snapshot === snapshot && now() - confirmed.at < REGISTRATION_HEARTBEAT_MS)
      return 'skipped';
    const identity = await input.installation.next();
    if (closed) return 'closed';
    const answer = await input.call<unknown>(
      'POST',
      '/v1/me/devices',
      {},
      { ...identity, ...content },
      abort.signal,
    );
    if (closed) return 'closed';
    if (!isDeviceAnswer(answer, identity.installationId, identity.registrationSequence)) return 'failed';
    if (answer.stale) {
      if (answer.staleReason === 'superseded') {
        superseded = true;
        return 'superseded';
      }
      await input.installation.atLeast(answer.registrationSequence);
      return 'behind';
    }
    confirmed = { snapshot, at: now() };
    return 'sent';
  }

  async function run(): Promise<RegistrationResult> {
    let result: RegistrationResult;
    let recovered = false;
    do {
      again = false;
      const outcome = await once().catch(() => 'failed' as const);
      if (outcome === 'behind') {
        result = 'failed';
        if (!recovered) again = true;
        recovered = true;
      } else result = outcome;
    } while (again && !closed && !superseded);
    return closed ? 'closed' : result;
  }

  return {
    report(_reason: RegistrationReason): Promise<RegistrationResult> {
      if (closed) return Promise.resolve('closed');
      if (superseded) return Promise.resolve('superseded');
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
      abort.abort();
    },
  };
}

export type DeviceRegistration = ReturnType<typeof createDeviceRegistration>;
