import { describe, expect, it } from 'vitest';
import type { PreferenceCommand } from '@tornaki/domain/messaging';
import { createDeviceRegistration, REGISTRATION_HEARTBEAT_MS } from '../src/device-registration';
import { createInstallation, INSTALLATION_KEY, type KeyValueStore } from '../src/installation';
import { FakeNotificationAdapter, unavailableNotifications } from '../src/notifications';
import { createPreferencesFlow } from '../src/preferences-flow';

/** Owner decision 61: the app's installation identity, device registration and preferences flow, with fakes. */

class MemoryStore implements KeyValueStore {
  values = new Map<string, string>();
  failWrites = false;
  failReads = false;
  async getItemAsync(key: string) {
    if (this.failReads) throw new Error('storage unreadable');
    return this.values.get(key) ?? null;
  }
  async setItemAsync(key: string, value: string) {
    if (this.failWrites) throw new Error('storage refused');
    this.values.set(key, value);
  }
}

type Sent = { method: string; path: string; headers: Record<string, string> | undefined; body: unknown };

/** A scripted API: each call takes the next answer (a value, or a thrown failure). */
function scripted(answers: ((sent: Sent) => unknown)[]) {
  const sent: Sent[] = [];
  const call = async <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
    const request = { method, path, headers, body };
    sent.push(request);
    const next = answers.shift();
    if (!next) throw { code: 'network' };
    return next(request) as T;
  };
  return { call, sent };
}
const deviceAnswer = (sent: Sent, overrides: Record<string, unknown> = {}) => {
  const body = sent.body as { installationId: string; registrationSequence: number };
  return {
    installationId: body.installationId,
    stale: false,
    staleReason: null,
    registrationSequence: body.registrationSequence,
    zone: 'accepted',
    binding: { id: 'binding-1' },
    ...overrides,
  };
};
/** The server's two stale answers: this session's counter fell behind, or a later session owns the phone. */
const behindAnswer = (sent: Sent, registrationSequence: number, overrides: Record<string, unknown> = {}) =>
  deviceAnswer(sent, {
    stale: true,
    staleReason: 'sequence_behind',
    registrationSequence,
    zone: 'ignored',
    binding: null,
    ...overrides,
  });
const supersededAnswer = (sent: Sent) =>
  deviceAnswer(sent, { stale: true, staleReason: 'superseded', zone: 'ignored', binding: null });
const ticks = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('installation identity', () => {
  it('is random, kept, and its sequence only rises across restarts; a refused write sends nothing', async () => {
    const store = new MemoryStore();
    const first = createInstallation(store, () => 'i-synthetic-installation-0001');
    expect(await first.next()).toEqual({
      installationId: 'i-synthetic-installation-0001',
      registrationSequence: 1,
    });
    expect(await first.next()).toEqual({
      installationId: 'i-synthetic-installation-0001',
      registrationSequence: 2,
    });
    // A restart reads the stored counter.
    const restarted = createInstallation(store, () => 'i-never-used-000000');
    expect((await restarted.next()).registrationSequence).toBe(3);
    await restarted.atLeast(10);
    expect((await restarted.next()).registrationSequence).toBe(11);
    await restarted.atLeast(5); // never backwards
    expect((await restarted.next()).registrationSequence).toBe(12);
    store.failWrites = true;
    await expect(restarted.next()).rejects.toThrow('storage refused');
    store.failWrites = false;
    expect((await restarted.next()).registrationSequence).toBe(13);
    // A damaged record is a new installation.
    store.values.set(INSTALLATION_KEY, '{"id":"short","sequence":-1}');
    const fresh = createInstallation(store, () => 'i-replacement-install-01');
    expect(await fresh.next()).toEqual({
      installationId: 'i-replacement-install-01',
      registrationSequence: 1,
    });
  });

  it('concurrent registrations never share a sequence', async () => {
    const installation = createInstallation(new MemoryStore(), () => 'i-synthetic-concurrent-01');
    const all = await Promise.all(Array.from({ length: 10 }, () => installation.next()));
    expect(new Set(all.map((one) => one.registrationSequence)).size).toBe(10);
  });

  it('decision 62, P06-12: created once by the given generator, also when first used many times at once; kept across restarts and accounts', async () => {
    const store = new MemoryStore();
    let generated = 0;
    const secure = () => `i-00000000-0000-4000-8000-${String((generated += 1)).padStart(12, '0')}`;
    const first = createInstallation(store, secure);
    const ids = await Promise.all([first.id(), first.next(), first.id(), first.next()]);
    expect(generated).toBe(1);
    expect(ids[0]).toBe(ids[2]);
    // A restart, or another account on the same phone, reads the same identity.
    const later = createInstallation(store, secure);
    expect(await later.id()).toBe(ids[0]);
    // An identity stored by an earlier build is valid and stays.
    store.values.set(INSTALLATION_KEY, '{"id":"i-earlier-build-identity-1","sequence":7}');
    expect(await createInstallation(store, secure).next()).toEqual({
      installationId: 'i-earlier-build-identity-1',
      registrationSequence: 8,
    });
    expect(generated).toBe(1);
  });

  it('without the secure generator, or with an unusable result, nothing is stored; it works once available', async () => {
    const store = new MemoryStore();
    let generator: () => string = () => {
      throw new Error('native module missing');
    };
    const installation = createInstallation(store, () => generator());
    await expect(installation.next()).rejects.toThrow('native module missing');
    for (const unusable of ['', 'short', 'i-has spaces inside it', undefined as unknown as string]) {
      generator = () => unusable;
      await expect(installation.next()).rejects.toThrow('could not be generated');
    }
    expect(store.values.size).toBe(0);
    generator = () => 'i-00000000-0000-4000-8000-000000000001';
    expect((await installation.next()).registrationSequence).toBe(1);
  });

  it('a failed read never creates a second identity; a failed first write is not used', async () => {
    const store = new MemoryStore();
    let generated = 0;
    const installation = createInstallation(store, () => `i-synthetic-read-failure-${(generated += 1)}`);
    store.failWrites = true;
    await expect(installation.next()).rejects.toThrow('storage refused');
    store.failWrites = false;
    const kept = await installation.id();
    store.failReads = true;
    await expect(installation.next()).rejects.toThrow('storage unreadable');
    store.failReads = false;
    expect(await installation.id()).toBe(kept);
    expect(generated).toBe(2);
  });

  it('the counter never leaves the safe range, which would read back as a new installation', async () => {
    const store = new MemoryStore();
    const installation = createInstallation(store, () => 'i-synthetic-counter-end-1');
    await installation.atLeast(Number.MAX_SAFE_INTEGER + 1);
    expect((await installation.next()).registrationSequence).toBe(1);
    await installation.atLeast(Number.MAX_SAFE_INTEGER - 1);
    expect((await installation.next()).registrationSequence).toBe(Number.MAX_SAFE_INTEGER);
    await expect(installation.next()).rejects.toThrow('No registration number');
    expect(await installation.id()).toBe('i-synthetic-counter-end-1');
  });
});

describe('device registration', () => {
  const setup = (
    answers: ((sent: Sent) => unknown)[],
    options: { zone?: () => string | undefined; newId?: () => string } = {},
  ) => {
    const store = new MemoryStore();
    const api = scripted(answers);
    let now = Date.parse('2027-01-12T08:00:00Z');
    const notifications = new FakeNotificationAdapter('unknown', null);
    let zone = 'Asia/Beirut';
    const registration = createDeviceRegistration({
      call: api.call,
      installation: createInstallation(store, options.newId ?? (() => 'i-synthetic-device-0001')),
      notifications,
      platform: 'android',
      appVersion: '0.0.0',
      language: () => 'ar',
      timeZone: options.zone ?? (() => zone),
      now: () => now,
    });
    return {
      ...api,
      store,
      registration,
      notifications,
      setZone: (next: string) => (zone = next),
      advance: (ms: number) => (now += ms),
    };
  };

  it('sends at start; repeated lifecycle events send nothing until something changes or a day passes', async () => {
    const s = setup(Array.from({ length: 5 }, () => (sent: Sent) => deviceAnswer(sent)));
    expect(await s.registration.report('start')).toBe('sent');
    for (let i = 0; i < 10; i += 1) expect(await s.registration.report('resume')).toBe('skipped');
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]?.body).toEqual({
      installationId: 'i-synthetic-device-0001',
      registrationSequence: 1,
      platform: 'android',
      pushToken: null,
      osPermission: 'unknown',
      timeZone: 'Asia/Beirut',
      language: 'ar',
      appVersion: '0.0.0',
    });
    // The device clock is never sent.
    expect(JSON.stringify(s.sent[0]?.body)).not.toMatch(/2027|observed|time"/);
    // Travel: the zone is read afresh on resume and reported with a newer sequence.
    s.setZone('Europe/Paris');
    expect(await s.registration.report('resume')).toBe('sent');
    expect(s.sent[1]?.body).toMatchObject({ registrationSequence: 2, timeZone: 'Europe/Paris' });
    s.advance(REGISTRATION_HEARTBEAT_MS);
    expect(await s.registration.report('resume')).toBe('sent');
    expect(s.sent).toHaveLength(3);
  });

  it('a failed send is not queued: the next event reads the current zone and sends that, newer', async () => {
    const s = setup([() => Promise.reject({ code: 'network' }), (sent: Sent) => deviceAnswer(sent)]);
    expect(await s.registration.report('start')).toBe('failed');
    s.setZone('America/Los_Angeles');
    expect(await s.registration.report('resume')).toBe('sent');
    expect(
      s.sent.map((one) => (one.body as { timeZone: string; registrationSequence: number }).timeZone),
    ).toEqual(['Asia/Beirut', 'America/Los_Angeles']);
    expect((s.sent[1]?.body as { registrationSequence: number }).registrationSequence).toBe(2);
  });

  it('an answer about another installation, a malformed one, or one carrying a token is not a confirmation', async () => {
    const s = setup([
      (sent: Sent) => deviceAnswer(sent, { installationId: 'i-someone-else-000001' }),
      () => ({}),
      (sent: Sent) => ({ ...deviceAnswer(sent), pushToken: 'leaked' }),
      (sent: Sent) => deviceAnswer(sent),
    ]);
    expect(await s.registration.report('start')).toBe('failed');
    expect(await s.registration.report('resume')).toBe('failed');
    expect(await s.registration.report('resume')).toBe('failed');
    expect(await s.registration.report('resume')).toBe('sent');
  });

  it('a stale answer moves the counter above the stored sequence and registers once more', async () => {
    const s = setup([(sent: Sent) => behindAnswer(sent, 40), (sent: Sent) => deviceAnswer(sent)]);
    expect(await s.registration.report('start')).toBe('sent');
    expect((s.sent[1]?.body as { registrationSequence: number }).registrationSequence).toBe(41);
    // Behind twice in a row: one recovery only, then the next lifecycle event.
    const twice = setup([(sent: Sent) => behindAnswer(sent, 40), (sent: Sent) => behindAnswer(sent, 90)]);
    expect(await twice.registration.report('start')).toBe('failed');
    expect(twice.sent).toHaveLength(2);
  });

  it('decision 62, P06-10: superseded ends the registration, with no recovery then or later', async () => {
    const s = setup([(sent: Sent) => supersededAnswer(sent)]);
    const first = s.registration.report('start');
    void s.registration.report('resume'); // asked for behind it
    expect(await first).toBe('superseded');
    s.setZone('Europe/Paris');
    for (let i = 0; i < 3; i += 1) expect(await s.registration.report('resume')).toBe('superseded');
    expect(s.sent).toHaveLength(1);
    expect(s.store.values.get(INSTALLATION_KEY)).toContain('"sequence":1');
  });

  it('a malformed or misleading stale answer recovers nothing and does not move the counter', async () => {
    const wrong: Record<string, unknown>[] = [
      { staleReason: undefined },
      { staleReason: 'superseded' }, // with a number that is not this request's
      { installationId: 'i-someone-else-000001' },
      { registrationSequence: -1 },
      { registrationSequence: Number.MAX_SAFE_INTEGER },
      { registrationSequence: '40' },
      { binding: { id: 'binding-9' } },
      { zone: 'accepted' },
    ];
    const s = setup(wrong.map((overrides) => (sent: Sent) => behindAnswer(sent, 40, overrides)));
    for (let i = 1; i <= wrong.length; i += 1) {
      expect(await s.registration.report('resume')).toBe('failed');
      expect(s.sent).toHaveLength(i);
      expect(s.store.values.get(INSTALLATION_KEY)).toContain(`"sequence":${i}`);
    }
  });

  it('without a secure identity nothing is sent, and the next event tries again', async () => {
    let ready = false;
    const s = setup([(sent: Sent) => deviceAnswer(sent)], {
      newId: () => {
        if (!ready) throw new Error('native module missing');
        return 'i-00000000-0000-4000-8000-000000000002';
      },
    });
    expect(await s.registration.report('start')).toBe('failed');
    expect(s.sent).toEqual([]);
    ready = true;
    expect(await s.registration.report('resume')).toBe('sent');
  });

  it('closing abandons the request in flight, and a stale answer after it changes nothing', async () => {
    let signal: AbortSignal | undefined;
    let answer: (value: unknown) => void = () => undefined;
    const bodies: Sent[] = [];
    const store = new MemoryStore();
    const registration = createDeviceRegistration({
      call: <T>(
        method: string,
        path: string,
        headers?: Record<string, string>,
        body?: unknown,
        abort?: AbortSignal,
      ) => {
        bodies.push({ method, path, headers, body });
        signal = abort;
        return new Promise<T>((resolve) => (answer = resolve as (value: unknown) => void));
      },
      installation: createInstallation(store, () => 'i-synthetic-device-0001'),
      notifications: new FakeNotificationAdapter('unknown', null),
      platform: 'android',
      appVersion: '0.0.0',
      language: () => 'en',
    });
    const pending = registration.report('start');
    await ticks();
    expect(signal?.aborted).toBe(false);
    registration.close();
    expect(signal?.aborted).toBe(true);
    answer(behindAnswer(bodies[0] as Sent, 40));
    expect(await pending).toBe('closed');
    expect(bodies).toHaveLength(1);
    expect(store.values.get(INSTALLATION_KEY)).toContain('"sequence":1');
  });

  it('this build reports notifications honestly as unavailable, never granted, and no token', async () => {
    const adapter = unavailableNotifications(async () => undefined);
    expect(await adapter.permission()).toBe('unavailable');
    expect(await adapter.token()).toBeNull();
  });

  it('one registration at a time; after close (sign-out or another account) nothing is sent', async () => {
    let release: () => void = () => undefined;
    const s = setup([
      (sent: Sent) =>
        new Promise((resolve) => {
          release = () => resolve(deviceAnswer(sent));
        }),
    ]);
    const first = s.registration.report('start');
    const second = s.registration.report('resume');
    await new Promise((resolve) => setTimeout(resolve, 0)); // the first registration is on its way
    expect(s.sent).toHaveLength(1);
    s.registration.close();
    release();
    expect(await first).toBe('closed');
    expect(await second).toBe('closed');
    expect(await s.registration.report('resume')).toBe('closed');
    expect(s.sent).toHaveLength(1);
  });
});

const BRAND = '00000000-0000-4000-8000-00000000b001';
const PROGRAM = '00000000-0000-4000-8000-00000000c001';
const WORDING = '00000000-0000-4000-8000-0000000c0002';
const page = (consented = false, muted = false) => ({
  brands: [
    {
      brandId: BRAND,
      brandName: 'Cedar Cup',
      consented,
      consentedAt: consented ? '2027-01-12T08:00:00.000Z' : null,
      brandMuted: false,
      programs: [{ programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted }],
    },
  ],
  wordings: [{ id: WORDING, language: 'ar', version: 0, body: 'نص', legalStatus: 'synthetic_v0' }],
  consentAvailable: true,
  channels: ['push', 'in_app_list'],
  nextCursor: null,
});
const consentAnswer = (granted: boolean, brandId = BRAND) => ({
  brand: {
    brandId,
    brandName: 'Cedar Cup',
    consented: granted,
    consentedAt: granted ? '2027-01-12T08:00:00.000Z' : null,
    brandMuted: false,
  },
  changed: true,
  superseded: false,
  eventId: null,
});
const grant = (granted: boolean): PreferenceCommand =>
  granted
    ? { kind: 'consent', brandId: BRAND, brandName: 'Cedar Cup', granted: true, wordingId: WORDING }
    : { kind: 'consent', brandId: BRAND, brandName: 'Cedar Cup', granted: false };
const muteProgram = (muted: boolean): PreferenceCommand => ({
  kind: 'programMute',
  programId: PROGRAM,
  programName: 'Coffee card',
  brandId: BRAND,
  muted,
});
const lost = () => Promise.reject({ code: 'network' });

describe('preferences flow (section 13)', () => {
  let keys = 0;
  const newId = () => `m-test-key-${(keys += 1)}`;

  it('a confirmed change updates the brand; only an answer about this brand and state confirms', async () => {
    const api = scripted([() => page(), () => consentAnswer(true)]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(grant(true));
    expect(flow.getState().brands[0]?.consented).toBe(true);
    expect(flow.getState().notice).toMatchObject({ kind: 'success', key: 'prefs.saved.consentOn' });
    expect(api.sent[1]).toMatchObject({
      method: 'POST',
      path: `/v1/me/brands/${BRAND}/marketing-consent`,
      body: { granted: true, wordingId: WORDING, surface: 'settings' },
    });
  });

  for (const [name, answer] of [
    ['a 502', () => Promise.reject({ code: 'bad_gateway', status: 502 })],
    ['a 500 with an error code', () => Promise.reject({ code: 'internal', status: 500 })],
    ['a lost answer', () => Promise.reject({ code: 'network' })],
    ['an empty success', () => ({})],
    ['a malformed success', () => ({ brand: { brandId: BRAND }, changed: true, superseded: false })],
    ['another brand', () => consentAnswer(false, '00000000-0000-4000-8000-00000000b002')],
    ['the opposite state', () => consentAnswer(true)],
  ] as const) {
    it(`withdrawal answered with ${name}: kept unknown; Retry resends the same withdrawal under the same key`, async () => {
      const api = scripted([() => page(true), answer, () => consentAnswer(false)]);
      const flow = createPreferencesFlow({ call: api.call, newId });
      await flow.load();
      await flow.send(grant(false));
      expect(flow.getState().pending).toMatchObject({ status: 'unknown', command: { granted: false } });
      expect(flow.getState().brands[0]?.consented).toBe(true); // nothing shown as confirmed
      // Every other control sends nothing meanwhile, including the opposite change.
      await flow.send(grant(true));
      await flow.send({ kind: 'brandMute', brandId: BRAND, brandName: 'Cedar Cup', muted: true });
      expect(api.sent).toHaveLength(2);
      await flow.retry();
      expect(api.sent).toHaveLength(3);
      expect(api.sent[2]?.body).toEqual(api.sent[1]?.body);
      expect(api.sent[2]?.headers).toEqual(api.sent[1]?.headers);
      expect((api.sent[2]?.body as { granted: boolean }).granted).toBe(false);
      expect(flow.getState().pending).toBeNull();
      expect(flow.getState().brands[0]?.consented).toBe(false);
    });
  }

  it('Check settles an unknown change from an authoritative read, or keeps it and allows Dismiss', async () => {
    const api = scripted([
      () => page(true),
      () => Promise.reject({ code: 'gateway', status: 504 }),
      () => page(true), // check: not applied
      () => page(false), // dismiss reloads
      () => Promise.reject({ code: 'network' }),
      () => page(false), // check: what is saved matches; it is shown without another read
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(grant(false));
    await flow.check();
    expect(flow.getState().pending).toMatchObject({ status: 'unknown', checked: 'not_applied' });
    flow.dismiss();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(flow.getState().pending).toBeNull();
    // A new press is a new operation, with a new key.
    await flow.send(grant(false));
    expect(api.sent[4]?.headers?.['idempotency-key']).not.toBe(api.sent[1]?.headers?.['idempotency-key']);
    await flow.check();
    expect(flow.getState().pending).toBeNull();
    expect(flow.getState().notice).toMatchObject({ key: 'prefs.checked.applied' });
    expect(flow.getState().brands[0]?.consented).toBe(false);
    expect(api.sent).toHaveLength(6);
  });

  it('decision 62, P06-11: a retry that a newer change replaced shows the newer state and says so', async () => {
    const replaced = (consented: boolean) => ({ ...consentAnswer(consented), superseded: true });
    for (const granted of [true, false]) {
      const api = scripted([() => page(!granted), lost, () => replaced(!granted)]);
      const flow = createPreferencesFlow({ call: api.call, newId });
      await flow.load();
      await flow.send(grant(granted));
      await flow.retry();
      expect(flow.getState()).toMatchObject({
        pending: null,
        brands: [{ consented: !granted }],
        notice: {
          kind: 'info',
          key: granted ? 'prefs.superseded.consentOff' : 'prefs.superseded.consentOn',
          params: { brand: 'Cedar Cup' },
        },
      });
    }
    const api = scripted([
      () => page(true),
      lost,
      () => ({
        program: { programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: false },
        changed: true,
        superseded: true,
      }),
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(muteProgram(true));
    await flow.retry();
    expect(flow.getState().brands[0]?.programs[0]?.muted).toBe(false);
    expect(flow.getState().notice).toMatchObject({
      key: 'prefs.superseded.programUnmuted',
      params: { program: 'Coffee card' },
    });
  });

  it('a list read begun before a confirmed change, and answered after it, does not undo it on screen', async () => {
    let older: (value: unknown) => void = () => undefined;
    const api = scripted([
      () => page(true),
      () => new Promise((resolve) => (older = resolve)),
      () => consentAnswer(false),
      () => page(true), // read again later: consent was given elsewhere since
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    const refresh = flow.refresh();
    await flow.send(grant(false));
    expect(flow.getState().brands[0]?.consented).toBe(false);
    older(page(true, true));
    await refresh;
    // The withdrawal stays; the independent program mute of the same read is shown.
    expect(flow.getState().brands[0]).toMatchObject({ consented: false, programs: [{ muted: true }] });
    await flow.refresh();
    expect(flow.getState().brands[0]).toMatchObject({ consented: true, programs: [{ muted: false }] });
  });

  it('Check finds a brand on a later page and shows what it read, without reading the list again', async () => {
    const other = '00000000-0000-4000-8000-00000000b002';
    const later = (consented: boolean) => ({ ...page(consented), nextCursor: null });
    const firstPage = {
      ...page(),
      brands: [{ ...page().brands[0], brandId: other, brandName: 'Olive Crumb', programs: [] }],
      nextCursor: 'marketing-brands.next',
    };
    const api = scripted([
      () => firstPage,
      () => later(true),
      lost, // the withdrawal
      () => firstPage,
      () => later(true), // still on: not saved, or replaced
      () => firstPage,
      () => ({}), // a malformed second page
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.more();
    await flow.send(grant(false));
    await flow.check();
    expect(flow.getState()).toMatchObject({
      pending: { status: 'unknown', checked: 'not_applied', command: { granted: false } },
      notice: { key: 'prefs.checked.notApplied' },
      brands: [{ brandId: other }, { brandId: BRAND, consented: true }],
    });
    expect(api.sent).toHaveLength(5);
    // A failed or malformed read settles nothing and leaves the change held.
    await flow.check();
    expect(flow.getState()).toMatchObject({ pending: { status: 'unknown' }, notice: { kind: 'error' } });
    await flow.check();
    expect(flow.getState()).toMatchObject({ pending: { status: 'unknown' }, notice: { kind: 'error' } });
  });

  it('Check stops after 50 pages (1,000 brands) and says that it did not find the brand', async () => {
    const reads = Array.from({ length: 60 }, () => () => ({
      ...page(),
      brands: [],
      nextCursor: 'marketing-brands.next',
    }));
    const api = scripted([() => page(true), lost, ...reads]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(grant(false));
    await flow.check();
    expect(api.sent).toHaveLength(52);
    expect(flow.getState()).toMatchObject({
      pending: { status: 'unknown', checked: 'not_found' },
      notice: { kind: 'info', key: 'prefs.checked.notFound' },
    });
  });

  it('an account change during Check stops its reads and shows nothing', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const api = scripted([
      () => page(true),
      lost,
      () => new Promise((resolve) => (answer = resolve)),
      () => page(false),
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(grant(false));
    const checking = flow.check();
    flow.dispose();
    answer({ ...page(false), brands: [], nextCursor: 'marketing-brands.next' });
    await checking;
    expect(api.sent).toHaveLength(3);
    expect(flow.getState().brands[0]?.consented).toBe(true);
  });

  it('a judged refusal ends the operation; a double tap sends once; nothing applies after dispose', async () => {
    let release: (value: unknown) => void = () => undefined;
    const api = scripted([
      () => page(),
      () => Promise.reject({ code: 'brand_not_found', status: 404 }),
      () => new Promise((resolve) => (release = resolve)),
    ]);
    const flow = createPreferencesFlow({ call: api.call, newId });
    await flow.load();
    await flow.send(grant(true));
    expect(flow.getState().pending).toBeNull();
    expect(flow.getState().notice).toMatchObject({ kind: 'error', error: { code: 'brand_not_found' } });
    const first = flow.send({
      kind: 'programMute',
      programId: PROGRAM,
      programName: 'Coffee card',
      brandId: BRAND,
      muted: true,
    });
    void flow.send({
      kind: 'programMute',
      programId: PROGRAM,
      programName: 'Coffee card',
      brandId: BRAND,
      muted: true,
    });
    expect(api.sent).toHaveLength(3);
    flow.dispose();
    release({
      program: { programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: true },
      changed: true,
      superseded: false,
    });
    await first;
    expect(flow.getState().brands[0]?.programs[0]?.muted).toBe(false);
  });
});
