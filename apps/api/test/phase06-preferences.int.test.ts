import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { bindingDeliverable } from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import { DevicesService } from '../src/preferences/devices.js';
import { PreferencesService } from '../src/preferences/preferences.service.js';
import { PostgresRateLimiter } from '../src/rate-limit.js';
import {
  A,
  B,
  CEDAR,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  OLIVE,
  OLIVE1,
  OWNER_A,
  code,
  createCheckoutHarness,
} from './support/checkout-harness.js';

/**
 * Phase 06 checkpoint 3 (owner decision 61): brand marketing consent, brand and program mutes, device
 * registration and reported time zones, against the real services and PostgreSQL with a fake clock.
 * Synthetic customers, brands, installations and push tokens only; nothing is sent anywhere.
 */
const t = createCheckoutHarness(12);
const { db, h } = t;
const EN = '00000000-0000-4000-8000-0000000c0001';
const AR = '00000000-0000-4000-8000-0000000c0002';
let preferences: PreferencesService;
let devices: DevicesService;
let counter = 0;
const opKey = () => `pref-op-${process.pid}-${(counter += 1)}`;
const install = () => `install-${process.pid}-${(counter += 1)}-abcdefgh`;
const token = (n: number | string) => `synthetic-push-token-${n}-0123456789abcdef`;

beforeEach(async () => {
  await t.reset('2027-01-12T08:00:00.000Z');
  const limiter = new PostgresRateLimiter(db, h.clock);
  preferences = new PreferencesService(db, h.clock, h.sessions, limiter, 'test');
  devices = new DevicesService(db, h.clock, h.sessions, limiter);
  // Visible brands: Cedar Cup and Olive Crumb each have an active shop (retailer B's brand has none).
  await db
    .updateTable('shops')
    .set({ lifecycle_status: 'active' })
    .where('id', 'in', [CEDAR1, OLIVE1])
    .execute();
});

afterAll(async () => {
  await t.pool.end();
});

const webSession = async (userId: string): Promise<Principal> => {
  const issued = await h.sessions.issue({
    userId,
    identityId: null,
    clientKind: 'web',
    authenticatedAt: h.clock.now(),
  });
  const result = await h.sessions.authenticate(issued.accessToken);
  if (!result.ok) throw new Error(result.code);
  return result.principal;
};
const grant = (who: Principal, brandId: string = CEDAR, granted = true, key = opKey(), wordingId = EN) =>
  preferences.consent(
    who,
    brandId,
    key,
    granted ? { granted, wordingId, surface: 'settings' } : { granted, surface: 'settings' },
  );
const events = (customer: string = CUSTOMER_1) =>
  db
    .selectFrom('marketing_consent_events')
    .selectAll()
    .where('customer_id', '=', customer)
    .orderBy('brand_id')
    .orderBy('sequence')
    .execute();
const preference = (customer: string = CUSTOMER_1, brandId: string = CEDAR) =>
  db
    .selectFrom('marketing_preferences')
    .selectAll()
    .where('customer_id', '=', customer)
    .where('brand_id', '=', brandId)
    .executeTakeFirst();
const version = async (customer: string = CUSTOMER_1) =>
  Number(
    (
      await db
        .selectFrom('customer_messaging_profiles')
        .select('eligibility_version')
        .where('customer_id', '=', customer)
        .executeTakeFirst()
    )?.eligibility_version ?? -1,
  );
const register = (
  who: Principal,
  input: Partial<Parameters<DevicesService['register']>[1]> & {
    installationId: string;
    registrationSequence: number;
  },
) =>
  devices.register(who, {
    platform: 'android',
    osPermission: 'unknown',
    appVersion: '1.0.0',
    ...input,
  });
const bindings = (installationId: string) =>
  db
    .selectFrom('device_bindings')
    .selectAll()
    .where('installation_id', '=', installationId)
    .orderBy('attached_at')
    .orderBy('id')
    .execute();
const profile = (customer: string = CUSTOMER_1) =>
  db
    .selectFrom('customer_messaging_profiles')
    .selectAll()
    .where('customer_id', '=', customer)
    .executeTakeFirst();

/** A published Cedar Cup program with the customer enrolled (a membership), and a second program. */
async function membership() {
  // The default synthetic program runs from 1 June 2027.
  h.clock.set('2027-06-01T07:00:00.000Z');
  await t.paidRetailerA();
  const first = await t.published({ name: 'Coffee card' });
  const second = await t.published({ name: 'Pastry card' });
  await t.earn(first.id, CUSTOMER_1, CEDAR1, `pref-earn-${(counter += 1)}`);
  await t.earn(second.id, CUSTOMER_1, CEDAR1, `pref-earn-${(counter += 1)}`);
  return { first: first.id as string, second: second.id as string };
}

describe('consent is explicit, per brand and off by default (D7, D8; MSG-02 for checkpoint 3)', () => {
  it('a new customer has no consent, no preference and no profile; the read creates nothing', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const page = await preferences.marketing(customer, { limit: 20 });
    expect(page.brands).toEqual([]);
    expect(page.channels).toEqual(['push', 'in_app_list']);
    expect(page.consentAvailable).toBe(true);
    expect(page.wordings.map((w) => [w.id, w.language, w.legalStatus])).toEqual([
      [AR, 'ar', 'synthetic_v0'],
      [EN, 'en', 'synthetic_v0'],
    ]);
    expect(await profile()).toBeUndefined();
    expect(await db.selectFrom('marketing_preferences').selectAll().execute()).toEqual([]);
  });

  it('membership, purchases, device permission, mutes and unmutes never grant consent (A to D, F)', async () => {
    const { first } = await membership();
    const customer = await t.sessionFor(CUSTOMER_1);
    // Installing and registering with OS notification permission granted: device permission only.
    await register(customer, {
      installationId: install(),
      registrationSequence: 1,
      osPermission: 'granted',
      pushToken: token(1),
      timeZone: 'Asia/Beirut',
    });
    await preferences.brandMute(customer, CEDAR, opKey(), { muted: true });
    await preferences.brandMute(customer, CEDAR, opKey(), { muted: false });
    await preferences.programMute(customer, first, opKey(), { muted: true });
    await preferences.programMute(customer, first, opKey(), { muted: false });
    expect(await events()).toEqual([]);
    expect((await preference())?.consented).toBe(false);
    const page = await preferences.marketing(customer, { limit: 20 });
    expect(page.brands).toHaveLength(1);
    expect(page.brands[0]).toMatchObject({
      brandId: CEDAR,
      consented: false,
      consentedAt: null,
      brandMuted: false,
    });
    expect(page.brands[0]?.programs.map((program) => [program.name, program.muted]).sort()).toEqual([
      ['Coffee card', false],
      ['Pastry card', false],
    ]);
  });

  it('a non-member who never purchased explicitly opts in: consent is recorded with its evidence (E)', async () => {
    const customer = await t.sessionFor(CUSTOMER_2);
    const before = await version(CUSTOMER_2);
    const answer = await grant(customer, OLIVE, true, 'grant-olive-0001', AR);
    expect(answer).toEqual({
      brand: {
        brandId: OLIVE,
        brandName: 'Olive Crumb',
        consented: true,
        consentedAt: '2027-01-12T08:00:00.000Z',
        brandMuted: false,
      },
      changed: true,
      superseded: false,
      eventId: expect.any(String),
    });
    const [event] = await events(CUSTOMER_2);
    expect(event).toMatchObject({
      customer_id: CUSTOMER_2,
      retailer_id: A.id,
      brand_id: OLIVE,
      sequence: 1,
      action: 'granted',
      wording_id: AR,
      language: 'ar',
      capture_channel: 'app',
      surface: 'settings',
      delivery_channels: ['push', 'in_app_list'],
      operation_key: 'grant-olive-0001',
    });
    expect(event?.occurred_at.toISOString()).toBe('2027-01-12T08:00:00.000Z');
    expect(await version(CUSTOMER_2)).toBe(before + 2); // created at 0, then +1
    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'details', 'retailer_id'])
      .where('action', 'like', 'marketing_consent.%')
      .execute();
    expect(audit).toEqual([
      {
        action: 'marketing_consent.granted',
        retailer_id: null,
        details: {
          brandId: OLIVE,
          eventId: event?.id,
          wordingId: AR,
          language: 'ar',
          surface: 'settings',
          channel: 'app',
        },
      },
    ]);
    // The brand now appears in the customer's preferences without any membership.
    const page = await preferences.marketing(customer, { limit: 20 });
    expect(page.brands.map((brand) => [brand.brandId, brand.consented, brand.programs.length])).toEqual([
      [OLIVE, true, 0],
    ]);
    // A web session records the web channel.
    const web = await webSession(CUSTOMER_2);
    await grant(web, OLIVE, false);
    expect((await events(CUSTOMER_2)).map((row) => [row.action, row.capture_channel])).toEqual([
      ['granted', 'app'],
      ['withdrawn', 'web'],
    ]);
  });

  it('withdrawal is one event; an unchanged state records nothing; replays and reused keys are safe (G)', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const first = await grant(customer, CEDAR, true, 'consent-key-0001');
    // The same key and body: the recorded answer, no second event.
    expect(await grant(customer, CEDAR, true, 'consent-key-0001')).toEqual(first);
    // The same key with another body is refused and changes nothing.
    expect(await code(grant(customer, CEDAR, false, 'consent-key-0001'))).toBe('idempotency_key_reused');
    // Already consented: a new key changes nothing and adds no event.
    expect(await grant(customer, CEDAR, true)).toMatchObject({ changed: false, eventId: null });
    expect((await events()).length).toBe(1);
    const withdrawn = await grant(customer, CEDAR, false, 'consent-key-0002');
    expect(withdrawn).toMatchObject({ brand: { consented: false, consentedAt: null }, changed: true });
    expect(await grant(customer, CEDAR, false)).toMatchObject({ changed: false });
    // The replay of the earlier grant never grants again: it says what the grant did, that a newer change
    // replaced it, and the state now (decision 62, P06-11; it used to answer that consent was on).
    expect(await grant(customer, CEDAR, true, 'consent-key-0001')).toEqual({
      ...first,
      brand: { ...first.brand, consented: false, consentedAt: null },
      superseded: true,
    });
    expect((await events()).map((row) => [row.sequence, row.action])).toEqual([
      [1, 'granted'],
      [2, 'withdrawn'],
    ]);
    expect(await preference()).toMatchObject({ consented: false, consent_event_id: withdrawn.eventId });
  });

  it('refuses unknown, outdated and (outside local and test) synthetic wording, and unknown brands', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    expect(await code(grant(customer, CEDAR, true, opKey(), '00000000-0000-4000-8000-0000000c0fff'))).toBe(
      'wording_unknown',
    );
    expect(await code(grant(customer, '00000000-0000-4000-8000-00000000ffff'))).toBe('brand_not_found');
    // A brand with only a draft shop and no published program is not visible: the same answer.
    const hidden = await db
      .insertInto('brands')
      .values({ retailer_id: B.id, name: 'Unlaunched brand' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('shops')
      .values({
        retailer_id: B.id,
        brand_id: hidden.id,
        name: 'Draft shop',
        time_zone: 'Asia/Beirut',
        lifecycle_status: 'draft',
      })
      .execute();
    expect(await code(grant(customer, hidden.id))).toBe('brand_not_found');
    const production = new PreferencesService(
      db,
      h.clock,
      h.sessions,
      new PostgresRateLimiter(db, h.clock),
      'production',
    );
    const page = await production.marketing(customer, { limit: 20 });
    expect(page.wordings).toEqual([]);
    expect(page.consentAvailable).toBe(false);
    expect(
      await code(
        production.consent(customer, CEDAR, opKey(), { granted: true, wordingId: EN, surface: 'settings' }),
      ),
    ).toBe('wording_not_approved');
    // A newer wording replaces the older one: the older can no longer be recorded.
    await db
      .insertInto('consent_wordings')
      .values({
        id: '00000000-0000-4000-8000-0000000c0003',
        wording_key: 'brand_marketing',
        version: 1,
        language: 'en',
        body: 'Approved wording placeholder for this test only.',
        body_sha256: '0'.repeat(64),
        legal_status: 'approved',
        delivery_channels: ['push', 'in_app_list'],
      })
      .execute()
      .catch(() => undefined); // the digest check refuses a wrong SHA-256
    expect(await db.selectFrom('consent_wordings').select('id').where('version', '=', 1).execute()).toEqual(
      [],
    );
    expect(await events()).toEqual([]);
  });

  it('only the customer: another customer, a staff member and a web tab change only their own record', async () => {
    const one = await t.sessionFor(CUSTOMER_1);
    const two = await t.sessionFor(CUSTOMER_2);
    const owner = await t.sessionFor(OWNER_A, true);
    await grant(one, CEDAR);
    await grant(owner, CEDAR); // the retailer's owner, as a customer of the brand: their own record only
    expect((await preferences.marketing(two, { limit: 20 })).brands).toEqual([]);
    expect((await events(CUSTOMER_2)).length).toBe(0);
    expect((await events(OWNER_A)).map((row) => row.customer_id)).toEqual([OWNER_A]);
    expect((await events(CUSTOMER_1)).map((row) => row.customer_id)).toEqual([CUSTOMER_1]);
    // A signed-out session can change nothing.
    await h.sessions.revoke(two.sessionId, CUSTOMER_2, 'sign_out');
    expect(await code(grant(two, CEDAR))).toBe('unauthenticated');
    expect(await events(CUSTOMER_2)).toEqual([]);
  });
});

describe('brand and program mutes (section 7)', () => {
  it('a mute never changes consent; unmuting never creates it; granting never lifts a mute', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await preferences.brandMute(customer, CEDAR, opKey(), { muted: true });
    expect(await preference()).toMatchObject({ consented: false, brand_muted: true, consent_event_id: null });
    const granted = await grant(customer, CEDAR);
    expect(granted.brand).toMatchObject({ consented: true, brandMuted: true });
    const unmuted = await preferences.brandMute(customer, CEDAR, opKey(), { muted: false });
    expect(unmuted).toMatchObject({ brand: { consented: true, brandMuted: false }, changed: true });
    await grant(customer, CEDAR, false);
    await preferences.brandMute(customer, CEDAR, opKey(), { muted: true });
    expect(await preference()).toMatchObject({ consented: false, brand_muted: true });
    // Unmuting without consent: still no consent.
    await preferences.brandMute(customer, CEDAR, opKey(), { muted: false });
    expect(await preference()).toMatchObject({ consented: false, brand_muted: false });
    expect((await events()).map((row) => row.action)).toEqual(['granted', 'withdrawn']);
    // Unmuting a brand never muted creates nothing.
    expect(await preferences.brandMute(customer, OLIVE, opKey(), { muted: false })).toMatchObject({
      changed: false,
    });
    expect(await preference(CUSTOMER_1, OLIVE)).toBeUndefined();
  });

  it('a program mute is that program only: the other program and the brand stay as they are', async () => {
    const { first, second } = await membership();
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer, CEDAR);
    const muted = await preferences.programMute(customer, first, opKey(), { muted: true });
    expect(muted).toEqual({
      program: { programId: first, brandId: CEDAR, name: 'Coffee card', muted: true },
      changed: true,
      superseded: false,
    });
    const page = await preferences.marketing(customer, { limit: 20 });
    expect(page.brands[0]).toMatchObject({ consented: true, brandMuted: false });
    expect(
      Object.fromEntries(page.brands[0]?.programs.map((program) => [program.programId, program.muted]) ?? []),
    ).toEqual({ [first]: true, [second]: false });
    expect(
      await code(
        preferences.programMute(customer, '00000000-0000-4000-8000-00000000eeee', opKey(), { muted: true }),
      ),
    ).toBe('program_not_found');
    // A draft program is invisible: the same answer.
    const owner = await t.as('synthetic-owner-a');
    const draft = await h.programs.createDraft(owner, A.id, t.draft({ name: 'Draft card' }) as never);
    expect(await code(preferences.programMute(customer, draft.program.id, opKey(), { muted: true }))).toBe(
      'program_not_found',
    );
    expect(
      await db
        .selectFrom('audit_events')
        .select('action')
        .where('action', 'like', 'marketing_preference.%')
        .execute(),
    ).toEqual([{ action: 'marketing_preference.program_muted' }]);
  });
});

describe('concurrency and recovery (section 11)', () => {
  it('two grants with different keys while the anchor is held: one event, the other unchanged', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer, OLIVE); // creates the anchor
    const release = await t.hold(
      'SELECT 1 FROM customer_messaging_profiles WHERE customer_id = $1 FOR NO KEY UPDATE',
      [CUSTOMER_1],
    );
    const first = grant(customer, CEDAR);
    const second = grant(customer, CEDAR);
    await t.blocked(2);
    await release();
    const answers = await Promise.all([first, second]);
    expect(answers.map((answer) => answer.changed).sort()).toEqual([false, true]);
    expect((await events()).filter((row) => row.brand_id === CEDAR)).toHaveLength(1);
  });

  it('a grant and a withdrawal at once end consistent: the latest event equals the current state', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer, OLIVE);
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([
        grant(customer, CEDAR, true),
        grant(customer, CEDAR, false),
        grant(customer, CEDAR, true),
      ]);
      const history = (await events()).filter((row) => row.brand_id === CEDAR);
      const latest = history.at(-1);
      const current = await preference();
      expect(current?.consent_event_id ?? null).toBe(latest?.id ?? null);
      expect(current?.consented ?? false).toBe(latest?.action === 'granted');
      history.forEach((row, index) => expect(row.sequence).toBe(index + 1));
    }
  });

  it('the same key sent twice at once records one event and gives both the same answer', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const [a, b] = await Promise.all([
      grant(customer, CEDAR, true, 'same-key-0001'),
      grant(customer, CEDAR, true, 'same-key-0001'),
    ]);
    expect(a).toEqual(b);
    expect(await events()).toHaveLength(1);
  });

  it('the first grant waits for the anchor that does not exist yet, and a refused command leaves no trace', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    // A refusal after the claim rolls the claim back too: the same key is then usable.
    expect(
      await code(grant(customer, CEDAR, true, 'retry-key-0001', '00000000-0000-4000-8000-0000000c0fff')),
    ).toBe('wording_unknown');
    expect(
      await db
        .selectFrom('idempotency_records')
        .select('idempotency_key')
        .where('idempotency_key', '=', 'retry-key-0001')
        .execute(),
    ).toEqual([]);
    expect(await profile()).toBeUndefined();
    await grant(customer, CEDAR, true, 'retry-key-0001');
    expect(await events()).toHaveLength(1);
  });
});

describe('device registration (DEV-01, DEV-06, DEV-07; 0022, section 7.9)', () => {
  it('only the app registers; the token is never returned or audited; an identical replay changes nothing', async () => {
    const web = await webSession(CUSTOMER_1);
    const installationId = install();
    expect(await code(register(web, { installationId, registrationSequence: 1 }))).toBe(
      'device_registration_requires_app',
    );
    const app = await t.sessionFor(CUSTOMER_1);
    const request = {
      installationId,
      registrationSequence: 1,
      pushToken: token('a'),
      osPermission: 'granted' as const,
      timeZone: 'Asia/Beirut',
      language: 'ar' as const,
    };
    const first = await register(app, request);
    expect(JSON.stringify(first)).not.toContain(token('a'));
    expect(first).toMatchObject({
      installationId,
      stale: false,
      registrationSequence: 1,
      zone: 'accepted',
      binding: {
        tokenState: 'active',
        tokenGeneration: 1,
        osPermission: 'granted',
        timeZone: 'Asia/Beirut',
        language: 'ar',
      },
    });
    h.clock.advance(60_000);
    expect(await register(app, request)).toEqual(first);
    const [row] = await bindings(installationId);
    expect(row).toMatchObject({ session_id: app.sessionId, customer_id: CUSTOMER_1, token_generation: '1' });
    expect(row?.last_seen_at.toISOString()).toBe('2027-01-12T08:00:00.000Z');
    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'details'])
      .where('action', 'like', 'device_binding.%')
      .execute();
    expect(audit).toEqual([
      {
        action: 'device_binding.attached',
        details: { bindingId: row?.id, platform: 'android', hasToken: true },
      },
    ]);
    expect(JSON.stringify(await db.selectFrom('audit_events').select('details').execute())).not.toContain(
      'synthetic-push-token',
    );
  });

  it('sequences: a lower or equal-but-different one is stale; the generation rises only when the token changes', async () => {
    const app = await t.sessionFor(CUSTOMER_1);
    const installationId = install();
    await register(app, { installationId, registrationSequence: 5, pushToken: token(1) });
    // Sequence 4 after 5: stale, nothing changes.
    expect(await register(app, { installationId, registrationSequence: 4, pushToken: token(2) })).toEqual({
      installationId,
      stale: true,
      staleReason: 'sequence_behind',
      registrationSequence: 5,
      zone: 'ignored',
      binding: null,
    });
    // Equal sequence with other contents: stale too.
    expect(
      (await register(app, { installationId, registrationSequence: 5, pushToken: token(3) })).stale,
    ).toBe(true);
    // A newer sequence with the same token: no new generation.
    expect(
      (await register(app, { installationId, registrationSequence: 6, pushToken: token(1) })).binding
        ?.tokenGeneration,
    ).toBe(1);
    expect(
      (await register(app, { installationId, registrationSequence: 7, pushToken: token(2) })).binding
        ?.tokenGeneration,
    ).toBe(2);
    const removed = await register(app, { installationId, registrationSequence: 8, pushToken: null });
    expect(removed.binding).toMatchObject({ tokenState: 'none', tokenGeneration: 3 });
    // The other order: 5 then 4 committed as 4 then 5 gives the same final state.
    const other = install();
    await register(app, { installationId: other, registrationSequence: 4, pushToken: token(40) });
    await register(app, { installationId: other, registrationSequence: 5, pushToken: token(50) });
    expect(
      (await bindings(other)).map((row) => [row.registration_seq, row.token_generation, row.detached_at]),
    ).toEqual([['5', '2', null]]);
  });

  it('another account on the same installation: the earlier binding is detached and never inherited (DEV-04 setup)', async () => {
    const installationId = install();
    const a = await t.sessionFor(CUSTOMER_1);
    await grant(a, CEDAR);
    await register(a, {
      installationId,
      registrationSequence: 1,
      pushToken: token('shared'),
      osPermission: 'granted',
    });
    h.clock.advance(60_000); // one signs in after the other: the later session takes the phone
    const b = await t.sessionFor(CUSTOMER_2);
    const answer = await register(b, {
      installationId,
      registrationSequence: 2,
      pushToken: token('shared'),
      osPermission: 'granted',
    });
    expect(answer.binding).toMatchObject({ tokenGeneration: 1, tokenState: 'active' });
    const rows = await bindings(installationId);
    expect(
      rows
        .map((row) => [row.customer_id, row.detach_reason, row.token_state])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    ).toEqual(
      [
        [CUSTOMER_1, 'installation_reassigned', 'active'],
        [CUSTOMER_2, null, 'active'],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
    // B inherits nothing of A's: no consent, no preference.
    expect(await events(CUSTOMER_2)).toEqual([]);
    // A's delayed registration (older sequence) cannot take the installation back.
    expect(
      (await register(a, { installationId, registrationSequence: 1, pushToken: token('shared') })).stale,
    ).toBe(true);
    // A's delayed sign-out detaches nothing of B's.
    await h.sessions.revoke(a.sessionId, CUSTOMER_1, 'sign_out');
    expect(
      (await bindings(installationId))
        .filter((row) => row.detached_at === null)
        .map((row) => row.customer_id),
    ).toEqual([CUSTOMER_2]);
    // A's consent is untouched by losing the device.
    expect(await preference()).toMatchObject({ consented: true });
  });

  it('a new session of the same customer replaces the binding; a reinstall moves the token; sign-out detaches only that session', async () => {
    const installationId = install();
    const first = await t.sessionFor(CUSTOMER_1);
    await register(first, { installationId, registrationSequence: 1, pushToken: token('p') });
    h.clock.advance(1_000);
    const second = await t.sessionFor(CUSTOMER_1);
    await register(second, { installationId, registrationSequence: 2, pushToken: token('p') });
    expect((await bindings(installationId)).map((row) => row.detach_reason)).toEqual([
      'session_replaced',
      null,
    ]);
    // A tablet of the same customer.
    const tablet = install();
    const tabletSession = await t.sessionFor(CUSTOMER_1);
    await register(tabletSession, {
      installationId: tablet,
      registrationSequence: 1,
      pushToken: token('t'),
      platform: 'ios',
    });
    // Reinstall on the phone that kept its token: a new installation, the old binding detached `token_moved`.
    const reinstalled = install();
    const third = await t.sessionFor(CUSTOMER_1);
    await register(third, { installationId: reinstalled, registrationSequence: 1, pushToken: token('p') });
    expect((await bindings(installationId)).map((row) => row.detach_reason)).toEqual([
      'session_replaced',
      'token_moved',
    ]);
    // Signing out the reinstalled phone leaves the tablet attached; consent is untouched.
    await grant(third, CEDAR);
    await h.sessions.revoke(third.sessionId, CUSTOMER_1, 'sign_out');
    expect((await bindings(reinstalled)).map((row) => row.detach_reason)).toEqual(['sign_out']);
    expect((await bindings(tablet)).map((row) => row.detached_at)).toEqual([null]);
    expect(await preference()).toMatchObject({ consented: true });
    // DELETE from another session removes nothing; from the binding's own session it detaches.
    await devices.remove(first, tablet);
    expect((await bindings(tablet)).map((row) => row.detached_at)).toEqual([null]);
    await devices.remove(tabletSession, tablet);
    expect((await bindings(tablet)).map((row) => row.detach_reason)).toEqual(['device_removed']);
    await devices.remove(tabletSession, tablet); // idempotent
  });

  it('a revoked session keeps no deliverable binding and cannot register', async () => {
    const installationId = install();
    const app = await t.sessionFor(CUSTOMER_1);
    await register(app, {
      installationId,
      registrationSequence: 1,
      pushToken: token('r'),
      osPermission: 'granted',
    });
    await h.sessions.revokeAllForUser(CUSTOMER_1, CUSTOMER_1, 'sign_out_all');
    const [row] = await bindings(installationId);
    const session = await db
      .selectFrom('sessions')
      .select('revoked_at')
      .where('id', '=', app.sessionId)
      .executeTakeFirstOrThrow();
    expect(
      bindingDeliverable({
        attached: row?.detached_at === null,
        sessionActive: session.revoked_at === null,
        tokenState: row?.token_state ?? 'none',
        osPermission: row?.os_permission ?? 'denied',
      }),
    ).toBe(false);
    expect(await code(register(app, { installationId, registrationSequence: 2 }))).toBe('unauthenticated');
  });

  it('two accounts register one new installation, or one token, at the same moment: one owner, no error', async () => {
    for (let round = 0; round < 6; round += 1) {
      const installationId = install();
      const a = await t.sessionFor(CUSTOMER_1);
      const b = await t.sessionFor(CUSTOMER_2);
      const answers = await Promise.all([
        register(a, { installationId, registrationSequence: 10 + round, pushToken: token(`race-${round}`) }),
        register(b, {
          installationId,
          registrationSequence: 10 + round + (round % 2),
          pushToken: token(`race-${round}`),
        }),
      ]);
      expect(answers.every((answer) => answer.installationId === installationId)).toBe(true);
      const attached = (await bindings(installationId)).filter((row) => row.detached_at === null);
      expect(attached).toHaveLength(1);
      const active = await db
        .selectFrom('device_bindings')
        .select('id')
        .where('detached_at', 'is', null)
        .where('token_state', '=', 'active')
        .where('push_token', '=', token(`race-${round}`))
        .execute();
      expect(active).toHaveLength(1);
    }
    // One token on two new installations of two accounts at once.
    const shared = token('two-installs');
    const a = await t.sessionFor(CUSTOMER_1);
    const b = await t.sessionFor(CUSTOMER_2);
    await Promise.all([
      register(a, { installationId: install(), registrationSequence: 1, pushToken: shared }),
      register(b, { installationId: install(), registrationSequence: 1, pushToken: shared }),
    ]);
    expect(
      await db
        .selectFrom('device_bindings')
        .select('customer_id')
        .where('push_token', '=', shared)
        .where('detached_at', 'is', null)
        .execute(),
    ).toHaveLength(1);
  });

  it('a registration and a sign-out of the same session race: never a binding of a signed-out session', async () => {
    for (let round = 0; round < 5; round += 1) {
      const app = await t.sessionFor(CUSTOMER_1);
      const installationId = install();
      await Promise.allSettled([
        register(app, { installationId, registrationSequence: 1, pushToken: token(`so-${round}`) }),
        h.sessions.revoke(app.sessionId, CUSTOMER_1, 'sign_out'),
      ]);
      expect((await bindings(installationId)).filter((row) => row.detached_at === null)).toEqual([]);
    }
  });
});

describe('reported time zones (decision 59, R27; section 10)', () => {
  it('Lebanon, travel, return; the server stamps every observation; invalid zones never overwrite', async () => {
    const phone = install();
    const app = await t.sessionFor(CUSTOMER_1);
    let seq = 0;
    const report = (timeZone?: string) =>
      register(app, {
        installationId: phone,
        registrationSequence: (seq += 1),
        ...(timeZone === undefined ? {} : { timeZone }),
      });
    await report('Asia/Beirut');
    expect(await profile()).toMatchObject({ time_zone: 'Asia/Beirut', time_zone_source: 'device' });
    expect((await profile())?.time_zone_observed_at?.toISOString()).toBe('2027-01-12T08:00:00.000Z');
    h.clock.advance(6 * 3_600_000);
    await report('Europe/Paris');
    expect((await profile())?.time_zone).toBe('Europe/Paris');
    for (const invalid of ['Mars/Phobos', 'UTC', 'GMT', 'Etc/GMT+3', '+02:00', 'UTC+2', 'Etc/UTC', '']) {
      h.clock.advance(60_000);
      const answer = await report(invalid);
      expect(answer.zone).toBe('invalid');
      expect(answer.binding?.timeZone).toBe('Europe/Paris');
    }
    expect(await profile()).toMatchObject({ time_zone: 'Europe/Paris' });
    expect((await profile())?.time_zone_observed_at?.toISOString()).toBe('2027-01-12T14:00:00.000Z');
    h.clock.advance(3 * 24 * 3_600_000);
    await report('Asia/Beirut');
    expect((await profile())?.time_zone).toBe('Asia/Beirut');
    // An old registration arriving after a newer one changes nothing.
    expect(
      (
        await register(app, {
          installationId: phone,
          registrationSequence: 2,
          timeZone: 'America/Los_Angeles',
        })
      ).stale,
    ).toBe(true);
    expect((await profile())?.time_zone).toBe('Asia/Beirut');
  });

  it('Los Angeles and Beirut on two attached devices: each keeps its own zone; the newest report is the customer zone', async () => {
    const phone = install();
    const tablet = install();
    const phoneApp = await t.sessionFor(CUSTOMER_1);
    const tabletApp = await t.sessionFor(CUSTOMER_1);
    await register(phoneApp, {
      installationId: phone,
      registrationSequence: 1,
      timeZone: 'America/Los_Angeles',
    });
    h.clock.advance(60_000);
    await register(tabletApp, {
      installationId: tablet,
      registrationSequence: 1,
      timeZone: 'Asia/Beirut',
      platform: 'ios',
    });
    expect((await profile())?.time_zone).toBe('Asia/Beirut');
    expect((await bindings(phone))[0]?.reported_time_zone).toBe('America/Los_Angeles');
    expect((await bindings(tablet))[0]?.reported_time_zone).toBe('Asia/Beirut');
    // Foreground resume of the phone after a zone change: a newer sequence, read afresh.
    h.clock.advance(60_000);
    await register(phoneApp, {
      installationId: phone,
      registrationSequence: 2,
      timeZone: 'America/Los_Angeles',
    });
    expect((await profile())?.time_zone).toBe('America/Los_Angeles');
    // A detached device's obsolete report: the old session's lower sequence is stale.
    const replacement = await t.sessionFor(CUSTOMER_1);
    h.clock.advance(60_000);
    await register(replacement, {
      installationId: tablet,
      registrationSequence: 5,
      timeZone: 'Asia/Beirut',
      platform: 'ios',
    });
    expect(
      (
        await register(tabletApp, {
          installationId: tablet,
          registrationSequence: 4,
          timeZone: 'Europe/Paris',
          platform: 'ios',
        })
      ).stale,
    ).toBe(true);
    expect((await profile())?.time_zone).toBe('Asia/Beirut');
  });

  it('reports older than 30 days never supply the zone; the established zone stays; DST dates store zones, not offsets', async () => {
    const phone = install();
    const tablet = install();
    const phoneApp = await t.sessionFor(CUSTOMER_1);
    const tabletApp = await t.sessionFor(CUSTOMER_1);
    await register(phoneApp, {
      installationId: phone,
      registrationSequence: 1,
      timeZone: 'America/Los_Angeles',
    });
    h.clock.advance(3_600_000);
    await register(tabletApp, { installationId: tablet, registrationSequence: 1, timeZone: 'Asia/Beirut' });
    // 31 days later the tablet reports without a zone: the phone's 31-day-old report is not newer evidence.
    h.clock.advance(31 * 24 * 3_600_000);
    const later = await t.sessionFor(CUSTOMER_1);
    await register(later, { installationId: tablet, registrationSequence: 2 });
    expect(await profile()).toMatchObject({ time_zone: 'Asia/Beirut', time_zone_source: 'device' });
    // Beirut's spring-forward night (28 March 2027, 00:00 local does not exist): the zone, never an offset.
    h.clock.set('2027-03-27T22:30:00.000Z');
    const night = await t.sessionFor(CUSTOMER_1);
    await register(night, { installationId: phone, registrationSequence: 3, timeZone: 'Asia/Beirut' });
    expect((await bindings(phone)).at(-1)).toMatchObject({ reported_time_zone: 'Asia/Beirut' });
    expect((await profile())?.time_zone_observed_at?.toISOString()).toBe('2027-03-27T22:30:00.000Z');
  });

  it('a customer who only ever reported invalid zones has no zone (the engine falls back later)', async () => {
    const app = await t.sessionFor(CUSTOMER_2);
    await register(app, { installationId: install(), registrationSequence: 1, timeZone: 'Etc/GMT-2' });
    expect(await profile(CUSTOMER_2)).toMatchObject({
      time_zone: null,
      time_zone_source: null,
      time_zone_observed_at: null,
    });
  });
});

describe('paging and query bounds (section 15.6)', () => {
  it('pages 25 brands, 10 at a time, to the end with a list-named cursor', async () => {
    // Query counts are measured in phase06-corrections.int.test.ts.
    const customer = await t.sessionFor(CUSTOMER_1);
    // 25 synthetic brands of retailer A, each with an active shop and the customer's consent.
    const brandIds: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const brand = await db
        .insertInto('brands')
        .values({ retailer_id: A.id, name: `Synthetic brand ${String(i).padStart(2, '0')}` })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('shops')
        .values({
          retailer_id: A.id,
          brand_id: brand.id,
          name: `Shop ${i}`,
          time_zone: 'Asia/Beirut',
          lifecycle_status: 'active',
        })
        .execute();
      brandIds.push(brand.id);
      await db
        .insertInto('marketing_preferences')
        .values({
          customer_id: CUSTOMER_1,
          retailer_id: A.id,
          brand_id: brand.id,
          brand_muted: true,
          brand_muted_at: h.clock.now(),
          created_at: h.clock.now(),
          updated_at: h.clock.now(),
        })
        .execute();
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await preferences.marketing(customer, { limit: 10, ...(cursor ? { cursor } : {}) });
      seen.push(...page.brands.map((brand) => brand.brandId));
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(25);
    expect([...seen].sort()).toEqual([...brandIds].sort());
    expect(await code(preferences.marketing(customer, { limit: 10, cursor: `wallet.${brandIds[0]}` }))).toBe(
      'invalid_request',
    );
    const other = await t.sessionFor(CUSTOMER_2);
    expect(
      await code(preferences.marketing(other, { limit: 10, cursor: `marketing-brands.${brandIds[0]}` })),
    ).toBe('invalid_request');
  });
});

void SYNTHETIC_PERSONAS;
