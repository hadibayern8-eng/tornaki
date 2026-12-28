import { expect } from 'vitest';
import { createCheckoutHarness } from '../../../api/test/support/checkout-harness.js';
import type { Principal } from '../../../api/src/auth/session.service.js';
import { DevicesService } from '../../../api/src/preferences/devices.js';
import { PostgresRateLimiter } from '../../../api/src/rate-limit.js';
import { createDeviceRegistration } from '../../src/device-registration';
import { createInstallation, INSTALLATION_KEY, type KeyValueStore } from '../../src/installation';
import { FakeNotificationAdapter } from '../../src/notifications';

/**
 * The app's own device registration and installation identity against the real registration service, sessions
 * and PostgreSQL, with a fake clock and explicit gates (no timing). Synthetic customers and tokens only.
 */
export function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}
/** Let everything that can run without a gate or the database run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** One phone's secure storage; `hold` stops the next read of the installation until opened. */
export class PhoneStore implements KeyValueStore {
  values = new Map<string, string>();
  hold: Promise<void> | null = null;
  async getItemAsync(key: string) {
    const held = this.hold;
    this.hold = null;
    if (held) await held;
    return this.values.get(key) ?? null;
  }
  async setItemAsync(key: string, value: string) {
    this.values.set(key, value);
  }
  sequence() {
    return (JSON.parse(this.values.get(INSTALLATION_KEY) ?? '{"sequence":0}') as { sequence: number })
      .sequence;
  }
}

export type Body = Parameters<DevicesService['register']>[1];
export interface Wire {
  /** The request has left the app and has not reached the server yet. */
  beforeServer?: Promise<void>;
  /** The server has answered and the app has not received it yet. */
  beforeAnswer?: Promise<void>;
}

export interface Phone {
  store: PhoneStore;
  installationId: string;
  installation: ReturnType<typeof createInstallation>;
}

export function createDeviceHarness(poolSize = 12) {
  const t = createCheckoutHarness(poolSize);
  const { db, h } = t;
  let devices!: DevicesService;
  let made = 0;

  /** A clean, seeded database and services on the fake clock. */
  async function reset() {
    await t.reset('2027-01-12T08:00:00.000Z');
    devices = new DevicesService(db, h.clock, h.sessions, new PostgresRateLimiter(db, h.clock));
  }

  function phone(sequence = 0): Phone {
    const store = new PhoneStore();
    const installationId = `i-synthetic-phone-${process.pid}-${(made += 1)}`;
    store.values.set(INSTALLATION_KEY, JSON.stringify({ id: installationId, sequence }));
    return { store, installationId, installation: createInstallation(store, () => installationId) };
  }

  /** The app's registration for one signed-in session on a phone, calling the real service. */
  function app(
    who: Principal,
    on: Phone,
    options: {
      token?: string | null;
      wires?: Wire[];
      adapter?: FakeNotificationAdapter;
      /** What this app would report as the language (language.ts, `toReport`). */
      language?: Parameters<typeof createDeviceRegistration>[0]['language'];
    } = {},
  ) {
    const sent: number[] = [];
    const answers: { stale: boolean; registrationSequence: number }[] = [];
    const wires = options.wires ?? [];
    const registration = createDeviceRegistration({
      call: async <T>(_method: string, _path: string, _headers?: Record<string, string>, body?: unknown) => {
        const request = body as Body;
        sent.push(request.registrationSequence);
        const wire = wires.shift();
        await wire?.beforeServer;
        const answer = await devices.register(who, request);
        answers.push(answer);
        await wire?.beforeAnswer;
        return JSON.parse(JSON.stringify(answer)) as T;
      },
      installation: on.installation,
      notifications: options.adapter ?? new FakeNotificationAdapter('granted', options.token ?? null),
      platform: 'android',
      appVersion: '1.0.0',
      language: options.language ?? (() => 'en'),
      timeZone: () => 'Asia/Beirut',
      now: () => h.clock.now().getTime(),
    });
    return { registration, sent, answers };
  }

  const bindings = (installationId: string) =>
    db
      .selectFrom('device_bindings')
      .selectAll()
      .where('installation_id', '=', installationId)
      .orderBy('registration_seq')
      .execute();
  const owner = async (installationId: string) => {
    const attached = (await bindings(installationId)).filter((row) => row.detached_at === null);
    expect(attached.length).toBeLessThanOrEqual(1);
    return attached[0]
      ? {
          customer: attached[0].customer_id,
          session: attached[0].session_id,
          seq: Number(attached[0].registration_seq),
        }
      : null;
  };
  const detachments = async () =>
    (
      await db
        .selectFrom('audit_events')
        .select(['subject_user_id', 'details'])
        .where('action', '=', 'device_binding.detached')
        .orderBy('occurred_at')
        .execute()
    ).map((row) => [row.subject_user_id, (row.details as { reason: string }).reason]);
  /** Sign in on the phone, a minute after whatever happened before (people sign in one after another). */
  const signIn = async (userId: string) => {
    h.clock.advance(60_000);
    return t.sessionFor(userId);
  };

  return {
    t,
    db,
    h,
    reset,
    phone,
    app,
    bindings,
    owner,
    detachments,
    signIn,
    register: (who: Principal, body: Body) => devices.register(who, body),
    remove: (who: Principal, installationId: string) => devices.remove(who, installationId),
  };
}
