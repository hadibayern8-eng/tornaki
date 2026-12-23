import { describe, expect, it } from 'vitest';
import { createDeviceRegistration, REGISTRATION_HEARTBEAT_MS } from '../src/device-registration';
import { createInstallation, INSTALLATION_KEY, type KeyValueStore } from '../src/installation';
import { FakeNotificationAdapter, unavailableNotifications } from '../src/notifications';
import { createPreferencesFlow } from '../src/preferences-flow';

/** Owner decision 61: the app's installation identity, device registration and preferences flow, with fakes. */

class MemoryStore implements KeyValueStore {
  values = new Map<string, string>();
  failWrites = false;
  async getItemAsync(key: string) {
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
    registrationSequence: body.registrationSequence,
    zone: 'accepted',
    binding: null,
    ...overrides,
  };
};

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
});

describe('device registration', () => {
  const setup = (answers: ((sent: Sent) => unknown)[], options: { zone?: () => string | undefined } = {}) => {
    const api = scripted(answers);
    let now = Date.parse('2027-01-12T08:00:00Z');
    const notifications = new FakeNotificationAdapter('unknown', null);
    let zone = 'Asia/Beirut';
    const registration = createDeviceRegistration({
      call: api.call,
      installation: createInstallation(new MemoryStore(), () => 'i-synthetic-device-0001'),
      notifications,
      platform: 'android',
      appVersion: '0.0.0',
      language: () => 'ar',
      timeZone: options.zone ?? (() => zone),
      now: () => now,
    });
    return {
      ...api,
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
    const s = setup([
      (sent: Sent) => deviceAnswer(sent, { stale: true, registrationSequence: 40, zone: 'ignored' }),
      (sent: Sent) => deviceAnswer(sent),
    ]);
    expect(await s.registration.report('start')).toBe('sent');
    expect((s.sent[1]?.body as { registrationSequence: number }).registrationSequence).toBe(41);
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
  eventId: null,
});
const grant = (granted: boolean) =>
  ({ kind: 'consent', brandId: BRAND, brandName: 'Cedar Cup', granted, wordingId: WORDING }) as const;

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
    ['a malformed success', () => ({ brand: { brandId: BRAND }, changed: true })],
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
      () => page(false), // check: applied
      () => page(false), // reload after applied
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
    });
    await first;
    expect(flow.getState().brands[0]?.programs[0]?.muted).toBe(false);
  });
});
