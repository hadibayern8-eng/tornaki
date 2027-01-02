import { copyFile, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '../src/index.js';
import { MIGRATIONS_DIR, SEEDS_DIR, dropSchema, testPool } from '../../../tests/support/integration.js';

/**
 * 0017_phase06_consent_devices (phase 06 checkpoint 3; owner decision 61, D12): a clean install, the upgrade
 * from a populated 0016 database (every earlier row unchanged, nothing granted or invented), a rerun that
 * applies nothing, a failed run that leaves nothing behind, and the guards of the five new tables.
 * Isolated disposable test database only.
 */
const pool = testPool(6);
const A = SYNTHETIC_TENANTS.retailerA;
const CEDAR = A.brands.cedarCup.id;
const OLIVE = A.brands.oliveCrumb.id;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const C2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const EN = '00000000-0000-4000-8000-0000000c0001';
const AR = '00000000-0000-4000-8000-0000000c0002';
const NEW_TABLES = [
  'consent_wordings',
  'marketing_consent_events',
  'marketing_preferences',
  'program_mutes',
  'device_bindings',
] as const;

afterAll(async () => {
  await pool.end();
});

const q = (text: string, values: unknown[] = []) => pool.query(text, values);
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: { constraint?: string; code?: string }) => error.constraint ?? error.code,
  );

async function migrationsBefore(end: string) {
  const dir = await mkdtemp(join(tmpdir(), `tornaki-before-${end}-`));
  for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < end))
    await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  return dir;
}

/** Statements in one transaction, so deferred checks run at its commit. */
async function inTransaction(statements: [string, unknown[]?][]) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [text, values] of statements) await client.query(text, values ?? []);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function session(userId: string, digestChar: string) {
  return (
    await q(
      `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
         created_at, authenticated_at, idle_expires_at, expires_at)
       VALUES ($1, 'mobile', repeat($2, 64), now() + interval '15 minutes', repeat($3, 64), now(), now(),
         now() + interval '7 days', now() + interval '30 days') RETURNING id`,
      [userId, digestChar, digestChar.toUpperCase()],
    )
  ).rows[0].id as string;
}

const PRESERVED = [
  'users',
  'sessions',
  'brands',
  'shops',
  'programs',
  'program_progress',
  'customer_messaging_profiles',
  'idempotency_records',
  'audit_events',
  'plan_features',
  'subscriptions',
] as const;

async function contents() {
  const rows: Record<string, unknown> = {};
  for (const table of PRESERVED)
    rows[table] = (
      await q(`SELECT coalesce(json_agg(t ORDER BY t::text), '[]') AS rows FROM ${table} t`)
    ).rows[0].rows;
  return rows;
}

describe('0017 install, upgrade, rerun and rollback', () => {
  it('installs cleanly from 0001 through 0021, reruns as a no-op, and the seed adds only the synthetic wordings', async () => {
    await dropSchema(pool);
    const result = await migrate(pool, MIGRATIONS_DIR);
    expect(result.applied.slice(-5)).toEqual([
      '0017_phase06_consent_devices',
      '0018_phase06_token_ownership',
      '0019_deletion_identity_proof',
      '0020_identity_change_proof',
      '0021_notice_counters',
    ]);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    for (const table of NEW_TABLES)
      expect((await q(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n).toBe(0);
    await seed(pool, SEEDS_DIR, 'test');
    const wordings = await q(
      'SELECT id, language, version, legal_status, delivery_channels FROM consent_wordings ORDER BY id',
    );
    expect(wordings.rows).toEqual([
      {
        id: EN,
        language: 'en',
        version: 0,
        legal_status: 'synthetic_v0',
        delivery_channels: ['push', 'in_app_list'],
      },
      {
        id: AR,
        language: 'ar',
        version: 0,
        legal_status: 'synthetic_v0',
        delivery_channels: ['push', 'in_app_list'],
      },
    ]);
  });

  it('upgrades a populated 0016 database: every earlier row unchanged; no consent, preference or binding invented', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0017'));
    await seed(pool, SEEDS_DIR, 'test'); // skips the wording seed on 0016
    await session(C1, 'a');
    await session(C2, 'b');
    await q(
      `INSERT INTO customer_messaging_profiles (customer_id, time_zone, time_zone_source, time_zone_observed_at, language,
         eligibility_version, created_at, updated_at) VALUES ($1, 'Asia/Beirut', 'device', now(), 'ar', 3, now(), now())`,
      [C1],
    );
    await q(
      `INSERT INTO idempotency_records (actor_user_id, command, idempotency_key, request_hash, response_status, response_body, created_at)
       VALUES ($1, 'privacy.deletion_request', 'upgrade-0017-key', repeat('a', 64), 200, '{}', now())`,
      [C1],
    );
    await q(
      `INSERT INTO audit_events (occurred_at, action, details) VALUES (now(), 'session.created', '{}')`,
    );
    const before = await contents();
    // 0019 adds columns to the sessions compared here; it has its own upgrade test.
    expect((await migrate(pool, await migrationsBefore('0019'))).applied).toEqual([
      '0017_phase06_consent_devices',
      '0018_phase06_token_ownership',
    ]);
    expect(await contents()).toEqual(before);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0019_deletion_identity_proof',
      '0020_identity_change_proof',
      '0021_notice_counters',
    ]);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    for (const table of NEW_TABLES)
      expect((await q(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n).toBe(0);
    // The 0016 release still signs in and out (sessions gained only a unique key on (id, user_id)).
    await session(C2, 'c');
    await q(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE user_id = $1`, [C2]);
    expect((await q(`SELECT 1 FROM pg_constraint WHERE conname = 'sessions_id_user_key'`)).rowCount).toBe(1);
  });

  it('a failed run leaves nothing of 0017 behind and can be rerun', async () => {
    await dropSchema(pool);
    const dir = await migrationsBefore('0017');
    await migrate(pool, dir);
    // A conflicting object makes 0017 fail half way (after its first statements).
    await q('CREATE TABLE device_bindings (id integer)');
    await copyFile(
      join(MIGRATIONS_DIR, '0017_phase06_consent_devices.sql'),
      join(dir, '0017_phase06_consent_devices.sql'),
    );
    await expect(migrate(pool, dir)).rejects.toThrow(/Migration 0017_phase06_consent_devices failed/);
    expect((await q(`SELECT to_regclass('public.consent_wordings') IS NULL AS absent`)).rows[0].absent).toBe(
      true,
    );
    expect((await q(`SELECT 1 FROM pg_constraint WHERE conname = 'sessions_id_user_key'`)).rowCount).toBe(0);
    expect(
      (await q(`SELECT 1 FROM schema_migrations WHERE version = '0017_phase06_consent_devices'`)).rowCount,
    ).toBe(0);
    await q('DROP TABLE device_bindings');
    expect((await migrate(pool, dir)).applied).toEqual(['0017_phase06_consent_devices']);
    await writeFile(join(dir, 'unused.txt'), '');
  });
});

describe('0017 guards', () => {
  it('consent wordings: exact SHA-256, synthetic only at version 0, approved channels only, immutable', async () => {
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    const insert = (
      id: string,
      version: number,
      status: string,
      body: string,
      digest?: string,
      channels = `ARRAY['push','in_app_list']`,
    ) =>
      failure(
        q(
          `INSERT INTO consent_wordings (id, wording_key, version, language, body, body_sha256, legal_status, delivery_channels)
           VALUES ($1, 'brand_marketing', $2, 'en', $3, coalesce($5, encode(sha256(convert_to($3, 'UTF8')), 'hex')), $4, ${channels})`,
          [id, version, body, status, digest ?? null],
        ),
      );
    expect(
      await insert('00000000-0000-4000-8000-0000000c0010', 2, 'approved', 'Wrong digest', '0'.repeat(64)),
    ).toBe('consent_wordings_digest_check');
    expect(await insert('00000000-0000-4000-8000-0000000c0011', 1, 'synthetic_v0', 'Synthetic later')).toBe(
      'consent_wordings_status_check',
    );
    expect(await insert('00000000-0000-4000-8000-0000000c0012', 0, 'approved', 'Approved at zero')).toBe(
      'consent_wordings_status_check',
    );
    expect(
      await insert(
        '00000000-0000-4000-8000-0000000c0013',
        3,
        'approved',
        'With email',
        undefined,
        `ARRAY['push','in_app_list','email']`,
      ),
    ).toBe('consent_wordings_channels_check');
    expect(
      await failure(q(`UPDATE consent_wordings SET legal_status = 'approved' WHERE id = $1`, [EN])),
    ).toBe('consent_wordings_append_only');
    expect(await failure(q(`DELETE FROM consent_wordings WHERE id = $1`, [EN]))).toBe(
      'consent_wordings_append_only',
    );
    expect(await failure(q('TRUNCATE consent_wordings CASCADE'))).toBe('consent_wordings_append_only');
  });

  it('consent events and preferences: alternating history, never diverging, append-only, the wording language', async () => {
    const event = (
      sequence: number,
      action: string,
      key: string,
      wording = EN,
      language = 'en',
      channels = `ARRAY['push','in_app_list']`,
    ) =>
      [
        `INSERT INTO marketing_consent_events (id, customer_id, retailer_id, brand_id, sequence, action, wording_id, language,
           capture_channel, surface, delivery_channels, occurred_at, operation_key)
         VALUES ($1, $2, $3, $4, ${sequence}, '${action}', '${wording}', '${language}', 'app', 'settings', ${channels}, now(), '${key}')`,
        [`00000000-0000-4000-8000-0000000e00${String(sequence).padStart(2, '0')}`, C1, A.id, CEDAR],
      ] as [string, unknown[]];
    const prefer = (consented: boolean, eventId: string | null) =>
      [
        `INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, consented, consent_event_id, consented_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 THEN now() END, now(), now())
         ON CONFLICT (customer_id, brand_id) DO UPDATE SET consented = EXCLUDED.consented,
           consent_event_id = EXCLUDED.consent_event_id, consented_at = EXCLUDED.consented_at, updated_at = now()`,
        [C1, A.id, CEDAR, consented, eventId],
      ] as [string, unknown[]];
    const id = (n: number) => `00000000-0000-4000-8000-0000000e00${String(n).padStart(2, '0')}`;
    // An event without its preference, and consent without an event, are refused at commit.
    expect(await failure(inTransaction([event(1, 'granted', 'evt-key-0001')]))).toBe(
      'marketing_consent_consistent',
    );
    expect(await failure(inTransaction([prefer(true, null)]))).toBe('marketing_preferences_consent_check');
    // A withdrawal first, a skipped number, a repeated action: refused.
    expect(await failure(inTransaction([event(1, 'withdrawn', 'evt-key-0001'), prefer(false, id(1))]))).toBe(
      'marketing_consent_events_order',
    );
    // The language must be the wording's own; only the approved channels.
    expect(
      await failure(inTransaction([event(1, 'granted', 'evt-key-0001', EN, 'ar'), prefer(true, id(1))])),
    ).toBe('marketing_consent_events_wording_fkey');
    expect(
      await failure(
        inTransaction([
          event(1, 'granted', 'evt-key-0001', EN, 'en', `ARRAY['push','in_app_list','sms']`),
          prefer(true, id(1)),
        ]),
      ),
    ).toBe('marketing_consent_events_delivery_channels_check');
    await inTransaction([event(1, 'granted', 'evt-key-0001'), prefer(true, id(1))]);
    expect(await failure(inTransaction([event(2, 'granted', 'evt-key-0002'), prefer(true, id(2))]))).toBe(
      'marketing_consent_events_order',
    );
    expect(await failure(inTransaction([event(3, 'withdrawn', 'evt-key-0003'), prefer(false, id(3))]))).toBe(
      'marketing_consent_events_order',
    );
    // A withdrawal whose preference still says consented, or still names the grant: refused.
    expect(await failure(inTransaction([event(2, 'withdrawn', 'evt-key-0002'), prefer(true, id(2))]))).toBe(
      'marketing_consent_consistent',
    );
    expect(await failure(inTransaction([event(2, 'withdrawn', 'evt-key-0002')]))).toBe(
      'marketing_consent_consistent',
    );
    await inTransaction([event(2, 'withdrawn', 'evt-key-0002', AR, 'ar'), prefer(false, id(2))]);
    // The current state cannot be pointed back at the earlier grant.
    expect(await failure(inTransaction([prefer(true, id(1))]))).toBe('marketing_consent_consistent');
    // History is append-only; preferences are never deleted and keep their identity.
    expect(
      await failure(q(`UPDATE marketing_consent_events SET action = 'granted' WHERE id = $1`, [id(2)])),
    ).toBe('marketing_consent_events_append_only');
    expect(await failure(q(`DELETE FROM marketing_consent_events WHERE id = $1`, [id(2)]))).toBe(
      'marketing_consent_events_append_only',
    );
    expect(await failure(q('TRUNCATE marketing_consent_events CASCADE'))).toBe(
      'marketing_consent_events_append_only',
    );
    expect(await failure(q(`DELETE FROM marketing_preferences WHERE customer_id = $1`, [C1]))).toBe(
      'marketing_preferences_never_deleted',
    );
    expect(
      await failure(q(`UPDATE marketing_preferences SET brand_id = $2 WHERE customer_id = $1`, [C1, OLIVE])),
    ).toBe('marketing_preferences_identity_immutable');
    expect(await failure(q('TRUNCATE marketing_preferences CASCADE'))).toBe(
      'marketing_preferences_append_only',
    );
    // A mute alone: no event, not consented.
    await q(
      `INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, brand_muted, brand_muted_at, created_at, updated_at)
       VALUES ($1, $2, $3, true, now(), now(), now())`,
      [C2, A.id, OLIVE],
    );
    // A brand of another retailer under this retailer is refused by the composite key.
    expect(
      await failure(
        q(
          `INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, created_at, updated_at) VALUES ($1, $2, $3, now(), now())`,
          [C2, SYNTHETIC_TENANTS.retailerB.id, CEDAR],
        ),
      ),
    ).toBe('marketing_preferences_brand_fkey');
  });

  it("program mutes: the program's own retailer and brand, never deleted, identity fixed", async () => {
    const program = (
      await q(
        `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
           reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
           starts_at, ends_at, created_by, created_at, updated_by, updated_at)
         VALUES ($1, $2, 'Mute card', 'cup', 'stamps', 2, 1, 'Coffee', 'item', 'Free coffee', 'sharing',
           'honor_until_deadline', 'Asia/Beirut', '2027-06-01', '2027-07-15', '22:00', '2027-05-31T21:00:00Z',
           '2027-07-15T19:00:00Z', $3, now(), $3, now()) RETURNING id`,
        [A.id, CEDAR, OWNER],
      )
    ).rows[0].id as string;
    expect(
      await failure(
        q(
          `INSERT INTO program_mutes (customer_id, retailer_id, brand_id, program_id, muted, created_at, changed_at)
           VALUES ($1, $2, $3, $4, true, now(), now())`,
          [C1, A.id, OLIVE, program],
        ),
      ),
    ).toBe('program_mutes_program_fkey');
    await q(
      `INSERT INTO program_mutes (customer_id, retailer_id, brand_id, program_id, muted, created_at, changed_at)
       VALUES ($1, $2, $3, $4, true, now(), now())`,
      [C1, A.id, CEDAR, program],
    );
    expect(await failure(q('DELETE FROM program_mutes WHERE customer_id = $1', [C1]))).toBe(
      'program_mutes_never_deleted',
    );
    expect(
      await failure(q('UPDATE program_mutes SET customer_id = $2 WHERE customer_id = $1', [C1, C2])),
    ).toBe('program_mutes_identity_immutable');
    expect(await failure(q('TRUNCATE program_mutes'))).toBe('program_mutes_append_only');
  });

  it('device bindings: own session, one attached per installation and active token, generations, sequences, final detachment', async () => {
    const s1 = await session(C1, 'd');
    const s2 = await session(C2, 'e');
    const bind = (
      installation: string,
      sessionId: string,
      customer: string,
      seq: number,
      token: string | null,
    ) =>
      q(
        `INSERT INTO device_bindings (customer_id, installation_id, session_id, platform, registration_seq, push_token,
           push_token_digest, token_generation, token_state, os_permission, app_version, attached_at, last_seen_at, updated_at)
         VALUES ($1, $2, $3, 'android', $4, $5::text,
           CASE WHEN $5::text IS NULL THEN NULL ELSE encode(sha256(convert_to($5::text, 'UTF8')), 'hex') END,
           CASE WHEN $5::text IS NULL THEN 0 ELSE 1 END, CASE WHEN $5::text IS NULL THEN 'none' ELSE 'active' END,
           'unknown', '1.0.0', now(), now(), now()) RETURNING id`,
        [customer, installation, sessionId, seq, token],
      );
    // Another customer's session is refused by the composite key.
    expect(await failure(bind('schema-install-0001', s2, C1, 1, null))).toBe('device_bindings_session_fkey');
    const first = (await bind('schema-install-0001', s1, C1, 3, 'synthetic-token-schema-1')).rows[0]
      .id as string;
    expect(await failure(bind('schema-install-0001', s2, C2, 4, null))).toBe(
      'device_bindings_installation_attached_key',
    );
    expect(await failure(bind('schema-install-0002', s2, C2, 1, 'synthetic-token-schema-1'))).toBe(
      'device_bindings_token_active_key',
    );
    // A digest that does not match the token, a token in state none: refused.
    expect(
      await failure(
        q(
          `UPDATE device_bindings SET push_token_digest = repeat('0', 64), token_generation = token_generation + 1 WHERE id = $1`,
          [first],
        ),
      ),
    ).toBe('device_bindings_token_check');
    // The generation rises by exactly one when the token changes, and only then.
    expect(
      await failure(
        q(
          `UPDATE device_bindings SET push_token = 'synthetic-token-schema-2', push_token_digest = encode(sha256(convert_to('synthetic-token-schema-2', 'UTF8')), 'hex') WHERE id = $1`,
          [first],
        ),
      ),
    ).toBe('device_bindings_generation');
    expect(await failure(q(`UPDATE device_bindings SET token_generation = 5 WHERE id = $1`, [first]))).toBe(
      'device_bindings_generation',
    );
    expect(await failure(q(`UPDATE device_bindings SET registration_seq = 2 WHERE id = $1`, [first]))).toBe(
      'device_bindings_sequence_rises',
    );
    expect(await failure(q(`UPDATE device_bindings SET customer_id = $2 WHERE id = $1`, [first, C2]))).toBe(
      'device_bindings_identity_immutable',
    );
    // An invalid token is never made active again without a new token.
    await q(`UPDATE device_bindings SET token_state = 'invalid' WHERE id = $1`, [first]);
    expect(await failure(q(`UPDATE device_bindings SET token_state = 'active' WHERE id = $1`, [first]))).toBe(
      'device_bindings_invalid_final',
    );
    // An attached binding of a usable session is never deleted; a detached one is final, then deletable.
    expect(await failure(q(`DELETE FROM device_bindings WHERE id = $1`, [first]))).toBe(
      'device_bindings_delete_detached',
    );
    await q(`UPDATE device_bindings SET detached_at = now(), detach_reason = 'sign_out' WHERE id = $1`, [
      first,
    ]);
    expect(
      await failure(q(`UPDATE device_bindings SET os_permission = 'granted' WHERE id = $1`, [first])),
    ).toBe('device_bindings_detached_final');
    // A new binding of the installation needs a higher sequence than any earlier one.
    expect(await failure(bind('schema-install-0001', s2, C2, 3, null))).toBe(
      'device_bindings_sequence_rises',
    );
    const second = (await bind('schema-install-0001', s2, C2, 4, null)).rows[0].id as string;
    expect(await failure(q('TRUNCATE device_bindings'))).toBe('device_bindings_append_only');
    await q(`DELETE FROM device_bindings WHERE id = $1`, [first]);
    // Deleting an ended session deletes its bindings (housekeeping, 30 days after the end).
    await q(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1`, [s2]);
    await q(`DELETE FROM sessions WHERE id = $1`, [s2]);
    expect((await q('SELECT 1 FROM device_bindings WHERE id = $1', [second])).rowCount).toBe(0);
    void SHOP1;
  });
});
