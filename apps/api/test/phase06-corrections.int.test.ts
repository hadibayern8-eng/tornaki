import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CompiledQuery, Kysely, PostgresDialect } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Principal } from '../src/auth/session.service.js';
import { PreferencesService } from '../src/preferences/preferences.service.js';
import { PostgresRateLimiter } from '../src/rate-limit.js';
import {
  B,
  CEDAR,
  CEDAR1,
  CUSTOMER_1,
  CUSTOMER_2,
  OLIVE,
  code,
  createCheckoutHarness,
} from './support/checkout-harness.js';

/**
 * Owner decision 62 on the real preference service and PostgreSQL with a fake clock: withdrawal and
 * suppression whatever became of the brand (P06-09), replays that answer with the current state (P06-11), and
 * the read's instrumented query counts (P06-R05). Synthetic data only.
 */
const t = createCheckoutHarness(8);
const { db, h } = t;
const EN = '00000000-0000-4000-8000-0000000c0001';
const AR = '00000000-0000-4000-8000-0000000c0002';
let preferences: PreferencesService;
let production: PreferencesService;
let counter = 0;
const opKey = () => `d62-op-${process.pid}-${(counter += 1)}`;

beforeEach(async () => {
  await t.reset('2027-01-12T08:00:00.000Z');
  const limiter = new PostgresRateLimiter(db, h.clock);
  preferences = new PreferencesService(db, h.clock, h.sessions, limiter, 'test');
  // The same database where no wording may be used: only synthetic wordings exist, and this is not a test.
  production = new PreferencesService(db, h.clock, h.sessions, limiter, 'production');
  await shops('active');
});
afterAll(async () => {
  await t.pool.end();
});

/** The shops of Cedar Cup and Olive Crumb open, or closed as a subscription's removal leaves them. */
const shops = (status: 'active' | 'removed') =>
  db.updateTable('shops').set({ lifecycle_status: status }).where('brand_id', 'in', [CEDAR, OLIVE]).execute();
const grant = (who: Principal, brandId: string = CEDAR, key = opKey(), wordingId: string = EN) =>
  preferences.consent(who, brandId, key, { granted: true, wordingId, surface: 'settings' });
const withdraw = (who: Principal, brandId: string = CEDAR, key = opKey(), service = preferences) =>
  service.consent(who, brandId, key, { granted: false, surface: 'settings' });
const mute = (who: Principal, muted: boolean, brandId: string = CEDAR, key = opKey()) =>
  preferences.brandMute(who, brandId, key, { muted });
const events = (customer: string = CUSTOMER_1, brandId: string = CEDAR) =>
  db
    .selectFrom('marketing_consent_events')
    .selectAll()
    .where('customer_id', '=', customer)
    .where('brand_id', '=', brandId)
    .orderBy('sequence')
    .execute();
const actions = async (customer: string = CUSTOMER_1, brandId: string = CEDAR) =>
  (await events(customer, brandId)).map((row) => row.action);
const saved = (customer: string = CUSTOMER_1, brandId: string = CEDAR) =>
  db
    .selectFrom('marketing_preferences')
    .select(['consented', 'brand_muted'])
    .where('customer_id', '=', customer)
    .where('brand_id', '=', brandId)
    .executeTakeFirst();
const audits = async () =>
  (
    await db
      .selectFrom('audit_events')
      .select('action')
      .where('action', 'like', 'marketing_%')
      .orderBy('occurred_at')
      .execute()
  ).map((row) => row.action);
const records = async (command: string) =>
  (
    await db
      .selectFrom('idempotency_records')
      .select('idempotency_key')
      .where('command', '=', command)
      .execute()
  ).length;
const newWording = async (version: number, language: 'en' | 'ar' = 'en') => {
  const body = `Synthetic replacement wording ${version} for this test only.`;
  const { rows } = await t.pool.query<{ id: string }>(
    `INSERT INTO consent_wordings (id, wording_key, version, language, body, body_sha256, legal_status, delivery_channels)
     VALUES (gen_random_uuid(), 'brand_marketing', $1, $2, $3, encode(sha256(convert_to($3, 'UTF8')), 'hex'),
             'approved', ARRAY['push', 'in_app_list']) RETURNING id`,
    [version, language, body],
  );
  return rows[0]?.id as string;
};

describe('withdrawal and suppression whatever became of the brand (P06-09)', () => {
  it('all shops removed: listed, withdrawn, retried after the closure, and still withdrawn once reopened', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer);
    await shops('removed');
    const page = await preferences.marketing(customer, { limit: 20 });
    expect(page.brands).toMatchObject([{ brandId: CEDAR, consented: true }]);
    const done = await withdraw(customer, CEDAR, 'withdraw-closed-01');
    expect(done).toMatchObject({
      brand: { brandId: CEDAR, brandName: 'Cedar Cup', consented: false, consentedAt: null },
      changed: true,
      superseded: false,
    });
    // The answer was lost and the same request comes again: the recorded result, no second event.
    expect(await withdraw(customer, CEDAR, 'withdraw-closed-01')).toEqual(done);
    await shops('active');
    expect(await saved()).toEqual({ consented: false, brand_muted: false });
    expect(await actions()).toEqual(['granted', 'withdrawn']);
    expect(await audits()).toEqual(['marketing_consent.granted', 'marketing_consent.withdrawn']);
  });

  it('a withdrawal committed while the brand was open is confirmed by its retry after it closed', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer);
    const done = await withdraw(customer, CEDAR, 'withdraw-open-0001');
    await mute(customer, true, CEDAR, 'mute-open-000001');
    await shops('removed');
    expect(await withdraw(customer, CEDAR, 'withdraw-open-0001')).toMatchObject({
      brand: { consented: false, brandMuted: true },
      changed: done.changed,
      eventId: done.eventId,
      superseded: false,
    });
    expect(await mute(customer, true, CEDAR, 'mute-open-000001')).toMatchObject({
      brand: { brandMuted: true },
      superseded: false,
    });
    expect(await actions()).toEqual(['granted', 'withdrawn']);
  });

  it('a closed brand: mute and unmute work, unmuting never consents, and a new grant stays refused', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer);
    await shops('removed');
    expect(await mute(customer, true)).toMatchObject({ brand: { brandMuted: true }, changed: true });
    await withdraw(customer);
    expect(await mute(customer, false)).toMatchObject({
      brand: { brandMuted: false, consented: false },
      changed: true,
    });
    expect(await code(grant(customer))).toBe('brand_not_found');
    expect(await saved()).toEqual({ consented: false, brand_muted: false });
    expect(await actions()).toEqual(['granted', 'withdrawn']);
  });

  it('a program that ended stays published, so its brand and its mute stay reachable even with every shop removed', async () => {
    h.clock.set('2027-06-01T07:00:00.000Z');
    await t.paidRetailerA();
    const program = await t.published({ name: 'Coffee card' });
    await t.earn(program.id, CUSTOMER_1, CEDAR1, 'd62-earn-1');
    const before = await t.sessionFor(CUSTOMER_1);
    await grant(before);
    await shops('removed');
    h.clock.set('2027-09-01T07:00:00.000Z'); // the program ended on 15 July
    const customer = await t.sessionFor(CUSTOMER_1);
    const row = await db
      .selectFrom('programs')
      .select(['status', 'ends_at'])
      .where('id', '=', program.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('published');
    expect(row.ends_at.getTime()).toBeLessThan(h.clock.now().getTime());
    await expect(
      db.updateTable('programs').set({ status: 'draft' }).where('id', '=', program.id).execute(),
    ).rejects.toThrow('published program terms are immutable');
    for (const muted of [true, false])
      expect(await preferences.programMute(customer, program.id, opKey(), { muted })).toMatchObject({
        program: { programId: program.id, muted },
        changed: true,
      });
    expect(await withdraw(customer)).toMatchObject({ brand: { consented: false }, changed: true });
  });

  it('a newer wording version: the withdrawal names the consent it ends, never the wording it did not show', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer, CEDAR, opKey(), AR);
    const next = await newWording(1);
    await newWording(1, 'ar');
    await withdraw(customer);
    const [first, second] = await events();
    expect([first?.wording_id, first?.language]).toEqual([AR, 'ar']);
    expect([second?.action, second?.wording_id, second?.language]).toEqual(['withdrawn', AR, 'ar']);
    // A client that still sends a wording with a withdrawal is not blocked by it, and it is not evidence.
    await grant(customer, CEDAR, opKey(), next);
    await preferences.consent(customer, CEDAR, opKey(), {
      granted: false,
      wordingId: EN,
      surface: 'settings',
    });
    expect((await events()).map((row) => [row.action, row.wording_id])).toEqual([
      ['granted', AR],
      ['withdrawn', AR],
      ['granted', next],
      ['withdrawn', next],
    ]);
    // A new grant still needs the current wording.
    expect(await code(grant(customer))).toBe('wording_not_approved');
  });

  it('no wording may be used here: consent cannot be given, and can still be withdrawn', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    await grant(customer);
    const page = await production.marketing(customer, { limit: 20 });
    expect(page).toMatchObject({ consentAvailable: false, wordings: [], brands: [{ consented: true }] });
    expect(await withdraw(customer, CEDAR, opKey(), production)).toMatchObject({
      brand: { consented: false },
      changed: true,
    });
    expect(
      await code(
        production.consent(customer, CEDAR, opKey(), { granted: true, wordingId: EN, surface: 'settings' }),
      ),
    ).toBe('wording_not_approved');
    expect(await actions()).toEqual(['granted', 'withdrawn']);
  });

  it('an unrelated closed brand stays unknown; another customer’s relationship opens nothing and changes nothing', async () => {
    const one = await t.sessionFor(CUSTOMER_1);
    const two = await t.sessionFor(CUSTOMER_2);
    await grant(one);
    await shops('removed');
    const missing = '00000000-0000-4000-8000-00000000ffff';
    for (const brandId of [CEDAR, missing]) {
      expect(await code(withdraw(two, brandId))).toBe('brand_not_found');
      expect(await code(mute(two, true, brandId))).toBe('brand_not_found');
      expect(await code(grant(two, brandId))).toBe('brand_not_found');
    }
    expect((await preferences.marketing(two, { limit: 20 })).brands).toEqual([]);
    expect(await saved(CUSTOMER_2)).toBeUndefined();
    expect(await saved(CUSTOMER_1)).toEqual({ consented: true, brand_muted: false });
    expect(await records('preferences.brand_mute')).toBe(0); // a refused command leaves no record
    // Withdrawing what was never given records nothing.
    await shops('active');
    expect(await withdraw(two)).toMatchObject({ brand: { consented: false }, changed: false, eventId: null });
    expect(await actions(CUSTOMER_2)).toEqual([]);
  });
});

describe('a replay answers with the current state, and says when a newer change replaced it (P06-11)', () => {
  it('scenario A: grant, lost answer, withdrawal elsewhere, retry', async () => {
    const phone = await t.sessionFor(CUSTOMER_1);
    const web = await t.sessionFor(CUSTOMER_1);
    const first = await grant(phone, CEDAR, 'phone-grant-0001');
    await withdraw(web);
    const retried = await grant(phone, CEDAR, 'phone-grant-0001');
    expect(retried).toEqual({
      brand: {
        brandId: CEDAR,
        brandName: 'Cedar Cup',
        consented: false,
        consentedAt: null,
        brandMuted: false,
      },
      changed: true, // what the original command did
      eventId: first.eventId,
      superseded: true,
    });
    expect(await saved()).toEqual({ consented: false, brand_muted: false });
    expect(await actions()).toEqual(['granted', 'withdrawn']);
    expect(await audits()).toHaveLength(2);
    expect(await records('preferences.marketing_consent')).toBe(2);
    // The record keeps the original outcome.
    const record = await db
      .selectFrom('idempotency_records')
      .select('response_body')
      .where('idempotency_key', '=', 'phone-grant-0001')
      .executeTakeFirstOrThrow();
    expect(record.response_body).toMatchObject({ consented: true, changed: true, eventId: first.eventId });
  });

  it('scenario B: withdrawal, lost answer, grant elsewhere, retry', async () => {
    const phone = await t.sessionFor(CUSTOMER_1);
    const web = await t.sessionFor(CUSTOMER_1);
    await grant(phone);
    const lost = await withdraw(phone, CEDAR, 'phone-withdraw-01');
    h.clock.advance(60_000);
    await grant(web);
    expect(await withdraw(phone, CEDAR, 'phone-withdraw-01')).toEqual({
      brand: {
        brandId: CEDAR,
        brandName: 'Cedar Cup',
        consented: true,
        consentedAt: '2027-01-12T08:01:00.000Z',
        brandMuted: false,
      },
      changed: true,
      eventId: lost.eventId,
      superseded: true,
    });
    expect(await saved()).toEqual({ consented: true, brand_muted: false });
    expect(await actions()).toEqual(['granted', 'withdrawn', 'granted']);
  });

  it('brand mutes in both orders, and a newer change of an independent field is never reverted', async () => {
    const phone = await t.sessionFor(CUSTOMER_1);
    const web = await t.sessionFor(CUSTOMER_1);
    for (const muted of [true, false]) {
      const key = `phone-mute-${muted}-1`;
      if (!muted) await mute(phone, true);
      await mute(phone, muted, CEDAR, key);
      await mute(web, !muted);
      expect(await mute(phone, muted, CEDAR, key)).toMatchObject({
        brand: { brandMuted: !muted },
        changed: true,
        superseded: true,
      });
      expect(await saved()).toMatchObject({ brand_muted: !muted });
    }
    // A grant, then a mute elsewhere: the retried grant is not superseded and shows the newer mute.
    await grant(phone, CEDAR, 'phone-grant-0002');
    await mute(web, false);
    await mute(web, true);
    expect(await grant(phone, CEDAR, 'phone-grant-0002')).toMatchObject({
      brand: { consented: true, brandMuted: true },
      superseded: false,
    });
    // And a mute, then a withdrawal elsewhere.
    await mute(phone, true, CEDAR, 'phone-mute-again-1');
    await withdraw(web);
    expect(await mute(phone, true, CEDAR, 'phone-mute-again-1')).toMatchObject({
      brand: { consented: false, brandMuted: true },
      superseded: false,
    });
  });

  it('program mutes in both orders', async () => {
    h.clock.set('2027-06-01T07:00:00.000Z');
    await t.paidRetailerA();
    const program = await t.published({ name: 'Coffee card' });
    const phone = await t.sessionFor(CUSTOMER_1);
    const web = await t.sessionFor(CUSTOMER_1);
    const set = (who: Principal, muted: boolean, key = opKey()) =>
      preferences.programMute(who, program.id, key, { muted });
    for (const muted of [true, false]) {
      const key = `phone-program-${muted}-1`;
      if (!muted) await set(phone, true);
      await set(phone, muted, key);
      await set(web, !muted);
      expect(await set(phone, muted, key)).toEqual({
        program: { programId: program.id, brandId: CEDAR, name: 'Coffee card', muted: !muted },
        changed: true,
        superseded: true,
      });
      const row = await db.selectFrom('program_mutes').select('muted').executeTakeFirstOrThrow();
      expect(row.muted).toBe(!muted);
    }
  });
});

/** The service on the same pool, counting the statements it really executes (as phase05-queues does). */
function counted() {
  const log: string[] = [];
  const observed = new Kysely<Database>({
    dialect: new PostgresDialect({ pool: t.pool }),
    log: (event) => {
      if (event.level === 'query') log.push(event.query.sql);
    },
  });
  const service = new PreferencesService(
    observed,
    h.clock,
    h.sessions,
    new PostgresRateLimiter(observed, h.clock),
    'test',
  );
  return { service, log };
}

/** `brands` synthetic brands the customer has muted, each with `programs` muted published programs. */
async function related(brands: number, programs = 0, customer = CUSTOMER_1) {
  await t.pool.query(
    `WITH made AS (
       INSERT INTO brands (retailer_id, name, created_at)
       SELECT $1, 'Measured brand ' || lpad(n::text, 4, '0'), timestamptz '2027-01-01' + n * interval '1 second'
         FROM generate_series(1, $2::int) n RETURNING id, retailer_id)
     INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, brand_muted, brand_muted_at, created_at, updated_at)
     SELECT $3, retailer_id, id, true, now(), now(), now() FROM made`,
    [B.id, brands, customer],
  );
  if (programs === 0) return;
  // Published as publication leaves them (volume.ts), set-based: drafts, shops, then status with its snapshot.
  const client = await t.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status)
       SELECT retailer_id, id, name || ' shop', 'Asia/Beirut', 'active' FROM brands WHERE name LIKE 'Measured brand %'`,
    );
    await client.query(
      `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
         reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
         starts_at, ends_at, created_by, created_at, updated_by, updated_at)
       SELECT b.retailer_id, b.id, 'Measured program ' || lpad(n::text, 4, '0'), 'cup', 'stamps', 2, 1, 'Coffee cup',
              'item', 'Free coffee', 'sharing', 'pause_until_requalified', 'Asia/Beirut', '2027-05-01', '2027-07-15',
              '22:00', '2027-04-30T21:00:00Z', '2027-07-15T19:00:00Z', $1, now(), $1, now()
         FROM brands b CROSS JOIN generate_series(1, $2::int) n WHERE b.name LIKE 'Measured brand %'`,
      [CUSTOMER_2, programs],
    );
    await client.query(
      `INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id)
       SELECT p.id, p.retailer_id, p.brand_id, s.id FROM programs p JOIN shops s ON s.brand_id = p.brand_id
        WHERE p.name LIKE 'Measured program %'`,
    );
    await client.query(
      `UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $1
        WHERE name LIKE 'Measured program %'`,
      [CUSTOMER_2],
    );
    await client.query(
      `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
       SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p),
              (SELECT array_agg(s.shop_id) FROM program_shops s WHERE s.program_id = p.id), p.ends_at, $1, now()
         FROM programs p WHERE p.name LIKE 'Measured program %'`,
      [CUSTOMER_2],
    );
    await client.query(
      `INSERT INTO program_mutes (customer_id, retailer_id, brand_id, program_id, muted, created_at, changed_at)
       SELECT $1, retailer_id, brand_id, id, true, now(), now() FROM programs WHERE name LIKE 'Measured program %'`,
      [customer],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

describe('what one read costs, instrumented (P06-R05)', () => {
  const read = async (
    service: PreferencesService,
    log: string[],
    who: Principal,
    cursor?: string,
    limit = 20,
  ) => {
    log.length = 0;
    const started = performance.now();
    const page = await service.marketing(who, { limit, ...(cursor ? { cursor } : {}) });
    return {
      page,
      queries: log.length,
      ms: performance.now() - started,
      bytes: Buffer.byteLength(JSON.stringify(page)),
      programs: page.brands.reduce((sum, brand) => sum + brand.programs.length, 0),
    };
  };

  it('2 queries for an empty list, 3 for a first page, 4 for a later one; refused cursors read no list', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const other = await t.sessionFor(CUSTOMER_2);
    const { service, log } = counted();
    expect((await read(service, log, customer)).queries).toBe(2);
    await related(45);
    const first = await read(service, log, customer);
    const middle = await read(service, log, customer, first.page.nextCursor as string);
    const last = await read(service, log, customer, middle.page.nextCursor as string);
    expect([first, middle, last].map((one) => [one.queries, one.page.brands.length])).toEqual([
      [3, 20],
      [4, 20],
      [4, 5],
    ]);
    expect(last.page.nextCursor).toBeNull();
    for (const [who, cursor, queries] of [
      [customer, 'not-a-cursor', 0],
      [customer, `wallet.${CEDAR}`, 0],
      [customer, `marketing-brands.${CEDAR}`, 1], // a brand that is not in this customer's list
      [other, first.page.nextCursor as string, 1], // another customer's cursor
    ] as const) {
      log.length = 0;
      expect(await code(service.marketing(who, { limit: 20, cursor }))).toBe('invalid_request');
      expect(log).toHaveLength(queries);
    }
  });

  it('25, 100 and 500 brands: every brand once, pages of 20, the same queries on every page', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const { service, log } = counted();
    let have = 0;
    const measured: string[] = [];
    for (const [total, expectedPages] of [
      [25, 2],
      [100, 5],
      [500, 25],
    ] as const) {
      await t.pool.query(`UPDATE brands SET name = 'Earlier ' || name WHERE name LIKE 'Measured brand %'`);
      await related(total - have);
      have = total;
      const seen: string[] = [];
      const costs: Awaited<ReturnType<typeof read>>[] = [];
      let cursor: string | undefined;
      do {
        const one = await read(service, log, customer, cursor);
        costs.push(one);
        seen.push(...one.page.brands.map((brand) => brand.brandId));
        cursor = one.page.nextCursor ?? undefined;
      } while (cursor);
      expect(costs).toHaveLength(expectedPages);
      expect(costs.map((one) => one.queries)).toEqual([3, ...Array<number>(expectedPages - 1).fill(4)]);
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);
      measured.push(
        `${total} brands: ${costs.length} requests, ${costs.reduce((sum, one) => sum + one.queries, 0)} queries, ` +
          `largest page ${Math.max(...costs.map((one) => one.bytes))} bytes, slowest ${Math.max(...costs.map((one) => one.ms)).toFixed(0)} ms`,
      );
    }
    console.info(measured.join('\n'));
  });

  it('many programs: one query whatever their number; how the answer grows', async () => {
    const customer = await t.sessionFor(CUSTOMER_1);
    const { service, log } = counted();
    await related(20, 50);
    const wide = await read(service, log, customer);
    expect([wide.queries, wide.page.brands.length, wide.programs]).toEqual([3, 20, 1000]);
    await t.pool.query('ANALYZE');
    const programsQuery = log.find((text) => text.includes('program_mutes" as "m"')) as string;
    expect(programsQuery).toBeDefined();
    const plan = await db.executeQuery<{ 'QUERY PLAN': string }>(
      CompiledQuery.raw(`EXPLAIN (ANALYZE, BUFFERS, SUMMARY OFF) ${programsQuery}`, [
        customer.userId,
        ...wide.page.brands.map((brand) => brand.brandId),
        customer.userId,
      ]),
    );
    console.info(
      `20 brands x 50 programs: ${wide.queries} queries, ${wide.bytes} bytes, ${wide.ms.toFixed(0)} ms\n` +
        plan.rows.map((row) => row['QUERY PLAN']).join('\n'),
    );
  });
});
