import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOMER_1,
  CUSTOMER_2,
  code,
  createCheckoutHarness,
} from '../../api/test/support/checkout-harness.js';
import { SESSION_POLICY, type Principal } from '../../api/src/auth/session.service.js';
import { DevicesService } from '../../api/src/preferences/devices.js';
import { PostgresRateLimiter } from '../../api/src/rate-limit.js';
import { RETENTION, runHousekeeping } from '../../worker/src/housekeeping.js';
import { createDeviceRegistration } from '../src/device-registration';
import { createInstallation, INSTALLATION_KEY, type KeyValueStore } from '../src/installation';
import { FakeNotificationAdapter } from '../src/notifications';

/**
 * Owner decision 62, P06-10 and D9: the app's own device registration and installation identity against the
 * real registration service, sessions, housekeeping and PostgreSQL, with a fake clock and explicit gates (no
 * timing). `A` and `B` are two synthetic customers on one phone. Unless a test closes it, A's registration is
 * deliberately left running, the worst case: the server alone must then protect the newer owner.
 */
const t = createCheckoutHarness(12);
const { db, h } = t;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let devices: DevicesService;
let made = 0;

beforeEach(async () => {
  await t.reset('2027-01-12T08:00:00.000Z');
  devices = new DevicesService(db, h.clock, h.sessions, new PostgresRateLimiter(db, h.clock));
});
afterAll(async () => {
  await t.pool.end();
});

function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}
/** Let everything that can run without a gate or the database run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** One phone's secure storage; `hold` stops the next read of the installation until opened. */
class PhoneStore implements KeyValueStore {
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

function phone(sequence = 0) {
  const store = new PhoneStore();
  const installationId = `i-synthetic-phone-${process.pid}-${(made += 1)}`;
  store.values.set(INSTALLATION_KEY, JSON.stringify({ id: installationId, sequence }));
  return { store, installationId, installation: createInstallation(store, () => installationId) };
}

type Body = Parameters<DevicesService['register']>[1];
interface Wire {
  /** The request has left the app and has not reached the server yet. */
  beforeServer?: Promise<void>;
  /** The server has answered and the app has not received it yet. */
  beforeAnswer?: Promise<void>;
}

/** The app's registration for one signed-in session on a phone, calling the real service. */
function app(
  who: Principal,
  on: ReturnType<typeof phone>,
  options: { token?: string | null; wires?: Wire[]; adapter?: FakeNotificationAdapter } = {},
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
    language: () => 'en',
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

describe('a delayed registration of an earlier account never takes the phone back (P06-10)', () => {
  it('A at 4 arrives after B at 5: A is told it was superseded, sends nothing more, and B keeps the phone', async () => {
    const shared = phone(3);
    const a = await signIn(CUSTOMER_1);
    const travel = gate();
    const appA = app(a, shared, {
      token: 'synthetic-shared-token-1',
      wires: [{ beforeServer: travel.until }],
    });
    const pending = appA.registration.report('start'); // takes sequence 4 and is slow on the way
    await settle();
    expect(appA.sent).toEqual([4]);
    // A's sign-out never reached the server: A's session is still valid there.
    const b = await signIn(CUSTOMER_2);
    const appB = app(b, shared, { token: 'synthetic-shared-token-1' });
    expect(await appB.registration.report('start')).toBe('sent');
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_2,
      session: b.sessionId,
      seq: 5,
    });

    travel.open();
    await pending;
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_2,
      session: b.sessionId,
      seq: 5,
    });
    expect(appA.sent).toEqual([4]); // no automatic second registration
    expect(shared.store.sequence()).toBe(5); // and the counter was not moved
    // Nor on later returns to the foreground.
    for (let i = 0; i < 3; i += 1) await appA.registration.report('resume');
    expect(appA.sent).toEqual([4]);
    expect(await detachments()).toEqual([]);
    expect(await bindings(shared.installationId)).toHaveLength(1);
    // B's own next registration still works.
    h.clock.advance(DAY);
    // (the session outlives the day; the access token is not used by the service directly)
    expect(await appB.registration.report('resume')).toBe('sent');
  });

  it('the server refuses it whatever sequence the older session sends, and tells it nothing about the owner', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    const b = await signIn(CUSTOMER_2);
    expect(await app(b, shared, { token: 'synthetic-owner-token' }).registration.report('start')).toBe(
      'sent',
    );
    for (const registrationSequence of [0, 1, 2, 6, 1_000, Number.MAX_SAFE_INTEGER]) {
      const answer = await devices.register(a, {
        installationId: shared.installationId,
        registrationSequence,
        platform: 'android',
        osPermission: 'granted',
        appVersion: '1.0.0',
        pushToken: 'synthetic-owner-token',
      });
      expect(answer).toEqual({
        installationId: shared.installationId,
        stale: true,
        staleReason: 'superseded',
        registrationSequence, // its own, never the owner's
        zone: 'ignored',
        binding: null,
      });
    }
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_2, seq: 1 });
    // Also after B signed out: the phone's later history belongs to a newer session than A's.
    await h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out');
    expect(await app(a, shared).registration.report('start')).toBe('superseded');
    expect(await owner(shared.installationId)).toBeNull();
  });

  it('an older session cannot take a push token that a newer session holds on another installation', async () => {
    const before = phone();
    const after = phone();
    const a = await signIn(CUSTOMER_1);
    const b = await signIn(CUSTOMER_2);
    expect(await app(b, after, { token: 'synthetic-moved-token' }).registration.report('start')).toBe('sent');
    expect(await app(a, before, { token: 'synthetic-moved-token' }).registration.report('start')).toBe(
      'superseded',
    );
    expect(await owner(after.installationId)).toMatchObject({ customer: CUSTOMER_2 });
    expect(await owner(before.installationId)).toBeNull();
  });

  it('a stale answer that arrives after the account switch changes nothing', async () => {
    const shared = phone(7);
    const a = await signIn(CUSTOMER_1);
    // The installation already holds a higher number of A's own session: a sequence_behind answer.
    await devices.register(a, {
      installationId: shared.installationId,
      registrationSequence: 40,
      platform: 'android',
      osPermission: 'granted',
      appVersion: '0.9.0',
    });
    const answer = gate();
    const appA = app(a, shared, { wires: [{ beforeAnswer: answer.until }] });
    const pending = appA.registration.report('start');
    await expect.poll(() => appA.answers.length).toBe(1);
    expect(appA.answers[0]).toMatchObject({ stale: true, registrationSequence: 40 });
    appA.registration.close(); // sign-out on the device
    const b = await signIn(CUSTOMER_2);
    const appB = app(b, shared);
    expect(await appB.registration.report('start')).toBe('sent'); // B recovers its own counter: 9, then 41
    expect(appB.sent).toEqual([9, 41]);
    answer.open();
    expect(await pending).toBe('closed');
    expect(appA.sent).toEqual([8]);
    expect(shared.store.sequence()).toBe(41);
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_2,
      session: b.sessionId,
      seq: 41,
    });
  });
});

describe('a closed registration starts no request (P06-10, B)', () => {
  it('closed while the installation is read: nothing is sent, and the next account registers', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    const read = gate();
    shared.store.hold = read.until;
    const appA = app(a, shared);
    const pending = appA.registration.report('start');
    await settle();
    appA.registration.close();
    const b = await signIn(CUSTOMER_2);
    const appB = app(b, shared);
    const second = appB.registration.report('start');
    read.open();
    expect(await pending).toBe('closed');
    expect(await second).toBe('sent');
    expect(appA.sent).toEqual([]);
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_2 });
  });

  it('closed while the notification adapter is read: nothing is read further or sent', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    const read = gate();
    const adapter = new FakeNotificationAdapter('granted', null);
    adapter.token = async () => {
      await read.until;
      return null;
    };
    const appA = app(a, shared, { adapter });
    const pending = appA.registration.report('start');
    await settle();
    appA.registration.close();
    read.open();
    expect(await pending).toBe('closed');
    expect(appA.sent).toEqual([]);
    expect(shared.store.sequence()).toBe(0);
    expect(await bindings(shared.installationId)).toEqual([]);
  });

  it('closed while the request is in flight: it still reaches the server, which gives the phone to the newer account', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    const travel = gate();
    const appA = app(a, shared, { wires: [{ beforeServer: travel.until }] });
    const pending = appA.registration.report('start');
    await settle();
    void appA.registration.report('resume'); // one more asked for behind it
    appA.registration.close();
    const b = await signIn(CUSTOMER_2);
    travel.open(); // A's arrives first: A's session is valid and nobody newer registered yet
    expect(await pending).toBe('closed');
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_1 });
    expect(await app(b, shared).registration.report('start')).toBe('sent');
    expect(appA.sent).toEqual([1]);
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_2, seq: 2 });
    expect(await detachments()).toEqual([[CUSTOMER_1, 'installation_reassigned']]);
  });
});

describe('legitimate changes of owner keep working', () => {
  it('A, then B, then A again, each by signing in; a delayed sign-out of an earlier session detaches nothing', async () => {
    const shared = phone();
    const a1 = await signIn(CUSTOMER_1);
    expect(await app(a1, shared).registration.report('start')).toBe('sent');
    const b = await signIn(CUSTOMER_2);
    expect(await app(b, shared).registration.report('start')).toBe('sent');
    await h.sessions.revoke(a1.sessionId, CUSTOMER_1, 'sign_out'); // delayed
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_2 });
    const a2 = await signIn(CUSTOMER_1);
    expect(await app(a2, shared).registration.report('start')).toBe('sent');
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_1,
      session: a2.sessionId,
      seq: 3,
    });
    // The same customer in a new session.
    const a3 = await signIn(CUSTOMER_1);
    expect(await app(a3, shared).registration.report('start')).toBe('sent');
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_1,
      session: a3.sessionId,
      seq: 4,
    });
    expect(await detachments()).toEqual([
      [CUSTOMER_1, 'installation_reassigned'],
      [CUSTOMER_2, 'installation_reassigned'],
      [CUSTOMER_1, 'session_replaced'],
    ]);
  });

  it('one session renewed (its tokens refreshed) updates in place; foreground returns send nothing unchanged', async () => {
    const shared = phone();
    h.clock.advance(60_000);
    const issued = await h.sessions.issue({
      userId: CUSTOMER_1,
      identityId: null,
      clientKind: 'mobile',
      authenticatedAt: h.clock.now(),
    });
    const signedIn = await h.sessions.authenticate(issued.accessToken);
    if (!signedIn.ok) throw new Error(signedIn.code);
    const adapter = new FakeNotificationAdapter('unknown', null);
    const appA = app(signedIn.principal, shared, { adapter });
    expect(await appA.registration.report('start')).toBe('sent');
    for (let i = 0; i < 20; i += 1) expect(await appA.registration.report('resume')).toBe('skipped');
    const renewed = await h.sessions.refresh(issued.refreshToken);
    expect(renewed?.issued.sessionId).toBe(signedIn.principal.sessionId);
    adapter.current = 'granted';
    expect(await appA.registration.report('resume')).toBe('sent');
    expect(appA.sent).toEqual([1, 2]);
    const rows = await bindings(shared.installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ os_permission: 'granted', detached_at: null });
  });

  it('a counter that fell behind recovers within the same session, once', async () => {
    const shared = phone(2);
    const a = await signIn(CUSTOMER_1);
    await devices.register(a, {
      installationId: shared.installationId,
      registrationSequence: 9,
      platform: 'android',
      osPermission: 'unknown',
      appVersion: '0.9.0',
    });
    const appA = app(a, shared);
    expect(await appA.registration.report('start')).toBe('sent');
    expect(appA.sent).toEqual([3, 10]);
    expect(await owner(shared.installationId)).toEqual({
      customer: CUSTOMER_1,
      session: a.sessionId,
      seq: 10,
    });
  });

  it('a reinstall with the earlier token moves it; two devices of one customer stay attached', async () => {
    const old = phone();
    const tablet = phone();
    const a = await signIn(CUSTOMER_1);
    await app(a, old, { token: 'synthetic-kept-token' }).registration.report('start');
    const onTablet = await signIn(CUSTOMER_1);
    await app(onTablet, tablet, { token: 'synthetic-tablet-token' }).registration.report('start');
    const reinstalled = phone();
    const again = await signIn(CUSTOMER_1);
    expect(
      await app(again, reinstalled, { token: 'synthetic-kept-token' }).registration.report('start'),
    ).toBe('sent');
    expect((await bindings(old.installationId)).map((row) => row.detach_reason)).toEqual(['token_moved']);
    expect(await owner(reinstalled.installationId)).toMatchObject({ session: again.sessionId });
    expect(await owner(tablet.installationId)).toMatchObject({ session: onTablet.sessionId });
  });

  it('a revoked or an expired session registers nothing, retried or not', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    await h.sessions.revoke(a.sessionId, CUSTOMER_1, 'sign_out');
    const revoked = app(a, shared);
    expect(await revoked.registration.report('start')).toBe('failed');
    expect(await revoked.registration.report('resume')).toBe('failed');
    const b = await signIn(CUSTOMER_2);
    h.clock.advance(SESSION_POLICY.absoluteMs);
    expect(await app(b, shared).registration.report('start')).toBe('failed');
    expect(await bindings(shared.installationId)).toEqual([]);
  });
});

describe('simultaneous registrations: the newer sign-in owns the phone, in either order', () => {
  it('one installation, first registrations at once', async () => {
    for (let round = 0; round < 8; round += 1) {
      const shared = phone();
      const a = await signIn(round % 2 ? CUSTOMER_1 : CUSTOMER_2);
      const b = await signIn(round % 2 ? CUSTOMER_2 : CUSTOMER_1);
      const [first, second] = round % 4 < 2 ? [a, b] : [b, a];
      await Promise.all([
        app(first, shared).registration.report('start'),
        app(second, shared).registration.report('start'),
      ]);
      expect(await owner(shared.installationId)).toMatchObject({ session: b.sessionId });
    }
  });

  it('one token on two new installations at once', async () => {
    for (let round = 0; round < 8; round += 1) {
      const [one, two] = [phone(), phone()];
      const a = await signIn(CUSTOMER_1);
      const b = await signIn(CUSTOMER_2);
      const token = `synthetic-simultaneous-${round}`;
      await Promise.all([
        app(a, one, { token }).registration.report('start'),
        app(b, two, { token }).registration.report('start'),
      ]);
      const holders = await db
        .selectFrom('device_bindings')
        .select('session_id')
        .where('push_token', '=', token)
        .where('detached_at', 'is', null)
        .execute();
      expect(holders).toEqual([{ session_id: b.sessionId }]);
    }
  });

  it('an older session waiting while the newer one registers and signs out does not attach afterwards', async () => {
    const shared = phone();
    const a = await signIn(CUSTOMER_1);
    const b = await signIn(CUSTOMER_2);
    // Hold A's anchor, so that A's registration has begun and waits inside its transaction.
    await db
      .insertInto('customer_messaging_profiles')
      .values({ customer_id: CUSTOMER_1, created_at: h.clock.now(), updated_at: h.clock.now() })
      .execute();
    const release = await t.hold(
      'SELECT 1 FROM customer_messaging_profiles WHERE customer_id = $1 FOR NO KEY UPDATE',
      [CUSTOMER_1],
    );
    const late = devices.register(a, {
      installationId: shared.installationId,
      registrationSequence: 90,
      platform: 'android',
      osPermission: 'unknown',
      appVersion: '1.0.0',
    });
    await t.blocked(1);
    const newer = app(b, shared).registration.report('start');
    await settle();
    await release();
    await late;
    expect(await newer).toBe('sent');
    expect(await owner(shared.installationId)).toMatchObject({ customer: CUSTOMER_2 });
    await h.sessions.revoke(b.sessionId, CUSTOMER_2, 'sign_out');
    expect(await app(a, shared).registration.report('start')).toBe('superseded');
    expect(await owner(shared.installationId)).toBeNull();
  });
});

describe('the guarantee after housekeeping (D9)', () => {
  it('retention never removes the evidence of a newer session while an older one could still register', () => {
    // A detached or cascaded binding outlives every session that began before its own.
    expect(RETENTION.detachedDeviceBindingsMs).toBeGreaterThanOrEqual(SESSION_POLICY.absoluteMs);
    expect(RETENTION.endedSessionsMs).toBeGreaterThanOrEqual(SESSION_POLICY.absoluteMs);
  });

  it('a detached binding: kept while the older session lives; once it is deleted, the older session has expired', async () => {
    const shared = phone(3);
    const a = await signIn(CUSTOMER_1);
    const aStarted = h.clock.now().getTime();
    h.clock.advance(1); // the closest possible newer sign-in
    const b = await t.sessionFor(CUSTOMER_2);
    await devices.register(b, {
      installationId: shared.installationId,
      registrationSequence: 50,
      platform: 'android',
      osPermission: 'unknown',
      appVersion: '1.0.0',
    });
    await devices.remove(b, shared.installationId); // detached at once: the earliest possible deletion
    const late = (registrationSequence: number) =>
      devices.register(a, {
        installationId: shared.installationId,
        registrationSequence,
        platform: 'android',
        osPermission: 'unknown',
        appVersion: '1.0.0',
      });
    // The last moment of A's session: the row is still there, and both obsolete numbers are refused.
    h.clock.set(new Date(aStarted + SESSION_POLICY.absoluteMs - 1));
    await runHousekeeping(db, h.clock);
    expect(await bindings(shared.installationId)).toHaveLength(1);
    expect(await late(4)).toMatchObject({ stale: true, staleReason: 'superseded' });
    expect(await late(51)).toMatchObject({ stale: true, staleReason: 'superseded' });
    // The first moment housekeeping deletes it: A's session cannot register any more.
    h.clock.set(new Date(aStarted + 1 + RETENTION.detachedDeviceBindingsMs + 1));
    expect((await runHousekeeping(db, h.clock)).deviceBindings).toBe(1);
    expect(await bindings(shared.installationId)).toEqual([]);
    expect(await code(late(4))).toBe('unauthenticated');
    expect(await code(late(51))).toBe('unauthenticated');
    // A new sign-in starts again on the same phone: nothing remembers the installation.
    const next = await t.sessionFor(CUSTOMER_1);
    expect(await app(next, shared).registration.report('start')).toBe('sent');
  });

  it('a binding deleted with its session: the same holds, attached or not', async () => {
    const shared = phone(3);
    const a = await signIn(CUSTOMER_1);
    const aStarted = h.clock.now().getTime();
    h.clock.advance(1);
    const b = await t.sessionFor(CUSTOMER_2);
    expect(await app(b, shared, { token: 'synthetic-cascade-token' }).registration.report('start')).toBe(
      'sent',
    );
    // Every session ended at once on the server; the binding stays attached, not deliverable.
    await h.sessions.revokeAllForUser(CUSTOMER_2, CUSTOMER_2, 'sign_out_all');
    h.clock.set(new Date(aStarted + SESSION_POLICY.absoluteMs - 1));
    await runHousekeeping(db, h.clock);
    expect(await app(a, shared).registration.report('start')).toBe('superseded');
    h.clock.set(new Date(aStarted + 1 + RETENTION.endedSessionsMs + 1));
    await runHousekeeping(db, h.clock);
    expect(await bindings(shared.installationId)).toEqual([]);
    expect(await app(a, shared).registration.report('start')).toBe('failed');
    expect(await bindings(shared.installationId)).toEqual([]);
  });
});
