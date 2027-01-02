import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PLAN_FEATURES_V1,
  isPlanFeatureKey,
  parsePlanFeature,
  planFeaturesFor,
  type PlanCode,
} from '@tornaki/domain';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '../src/index.js';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  resetTestDatabase,
  testPool,
} from '../../../tests/support/integration.js';
import { PLAN_FEATURE_CASES } from '../../../tests/support/plan-feature-cases.js';

/**
 * 0015_phase06_foundations (phase 06 checkpoint 2; owner decision 59, D13; docs/decisions/0022): a clean
 * install, the upgrade from a populated 0014 database (every earlier row unchanged, counted before and
 * after), a rerun that applies nothing, the 0014 release's writes on the new schema, and the guards of the
 * five new tables. Isolated disposable test database only.
 */
const pool = testPool(8);
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const SHOP2 = A.brands.cedarCup.shops.two.id;
const BRAND = A.brands.cedarCup.id;
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const CASHIER = SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId;
const MANAGER = SYNTHETIC_PERSONAS['synthetic-manager-a'].userId;
const CUSTOMER = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const ADMIN = SYNTHETIC_PERSONAS['synthetic-platform-admin'].userId;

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

/** In one transaction, so deferred guards run at its commit. */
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

/** The 0014 release's data: a published program, earned rewards, a sale, a credit, a return, a complaint. */
async function populate0014() {
  // Published as the 0014 release publishes: program, shops, status and version 1 in one transaction.
  const client = await pool.connect();
  let program: string;
  try {
    await client.query('BEGIN');
    program = (
      await client.query(
        `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
           reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
           starts_at, ends_at, created_by, created_at, updated_by, updated_at)
         VALUES ($1, $2, 'Upgrade card', 'cup', 'stamps', 2, 1, 'Coffee cup', 'item', 'Free coffee', 'sharing',
           'honor_until_deadline', 'Asia/Beirut', '2027-06-01', '2027-07-15', '22:00', '2027-05-31T21:00:00Z',
           '2027-07-15T19:00:00Z', $3, now(), $3, now()) RETURNING id`,
        [A.id, BRAND, OWNER],
      )
    ).rows[0].id as string;
    await client.query(
      'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4), ($1, $2, $3, $5)',
      [program, A.id, BRAND, SHOP1, SHOP2],
    );
    await client.query(
      "UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1",
      [program, OWNER],
    );
    await client.query(
      `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
       SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[$2, $3]::uuid[], p.ends_at, $4, now()
         FROM programs p WHERE p.id = $1`,
      [program, SHOP1, SHOP2, OWNER],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const sale = (
    await q(
      `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date, inputs,
         selection, customer_id, claimed_at, closed_at, created_at, updated_at)
       VALUES ($1, $2, 'UPGRDNEW', $3, 'upgrade-0015-sale', 'claimed', now(), '2027-06-01', '{}', '{}', $4, now(), now(), now(), now())
       RETURNING id`,
      [A.id, SHOP1, CASHIER, CUSTOMER],
    )
  ).rows[0].id as string;
  const entry = (
    await q(
      `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
         source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
       VALUES ($1, $2, 1, $3, $4, 'earn', 2, 'synthetic', 'upgrade-0015-entry', '{"itemCount":2}', now(), now()) RETURNING id`,
      [A.id, program, CUSTOMER, SHOP1],
    )
  ).rows[0].id as string;
  await q(
    `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
     VALUES ($1, $2, $3, 2, 1, $4, now(), now())`,
    [program, A.id, CUSTOMER, entry],
  );
  const reward = (
    await q(
      `INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
       VALUES ($1, $2, $3, 1, $4, now()) RETURNING id`,
      [program, A.id, CUSTOMER, entry],
    )
  ).rows[0].id as string;
  await q(
    `INSERT INTO purchase_credits (retailer_id, shop_id, customer_id, program_id, purchase_kind, sale_id, earn_entry_id,
       program_version, original_inputs, corrected_inputs, returned_inputs, original_quantity, credited_quantity, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'sale', $5, $6, 1, '{"itemCount":2}', '{"itemCount":2}', '{"itemCount":0}', 2, 2, now(), now())`,
    [A.id, SHOP1, CUSTOMER, program, sale, entry],
  );
  await q(
    `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
       request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_business_date, pos_date_basis)
     VALUES ($1, $2, 'sale', $3, $4, 'return', 'Recorded under 0014', '{}', repeat('a', 64), 'upgrade-0015-change', $5, now(),
       'RET-15', '2027-06-03', 'pos_refund')`,
    [A.id, SHOP1, sale, CUSTOMER, MANAGER],
  );
  await q(
    `INSERT INTO reward_complaints (retailer_id, shop_id, program_id, reward_id, customer_id, reference, description, status,
       filed_at, first_response_due_at, operation_key)
     VALUES ($1, $2, $3, $4, $5, 'UPGRADEA', 'Upgrade complaint', 'open', now(), now() + interval '24 hours', 'upgrade-0015-complaint')`,
    [A.id, SHOP1, program, reward, CUSTOMER],
  );
  const hasSubscription =
    (await q('SELECT 1 FROM subscriptions WHERE retailer_id = $1', [B.id])).rows.length > 0;
  if (!hasSubscription)
    await q(
      `INSERT INTO subscriptions (retailer_id, plan_id, term_months, renewal_mode, status, created_at, updated_at)
       VALUES ($1, '00000000-0000-4000-8000-000000000103', 1, 'manual', 'awaiting_approval', now(), now())`,
      [B.id],
    );
  await q(`INSERT INTO audit_events (occurred_at, action, details) VALUES (now(), 'sale.claimed', '{}')`);
}

/** Tables whose rows must be identical before and after 0015, with their full contents. */
const PRESERVED = [
  'sales',
  'purchase_credits',
  'purchase_changes',
  'ledger_entries',
  'program_progress',
  'program_rewards',
  'reward_complaints',
  'subscriptions',
  'plans',
  'audit_events',
  'shops',
  'markets',
  'platform_staff_assignments',
  'role_assignments',
  'users',
  'programs',
  'program_versions',
  'idempotency_records',
] as const;

async function snapshot() {
  const counts: Record<string, number> = {};
  const rows: Record<string, unknown> = {};
  for (const table of PRESERVED) {
    counts[table] = Number((await q(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    rows[table] = (
      await q(`SELECT coalesce(json_agg(t ORDER BY t::text), '[]') AS rows FROM ${table} t`)
    ).rows[0].rows;
  }
  return { counts, rows };
}

const NEW_TABLES = [
  'plan_features',
  'feature_flags',
  'feature_flag_changes',
  'shop_opening_hours',
  'customer_messaging_profiles',
] as const;

describe('0015 install and upgrade', () => {
  it('installs cleanly from 0001 through 0021 and reruns as a no-op', async () => {
    await dropSchema(pool);
    const result = await migrate(pool, MIGRATIONS_DIR);
    expect(result.applied).toHaveLength(21);
    expect(result.applied.slice(-7)).toEqual([
      '0015_phase06_foundations',
      '0016_plan_feature_validation',
      '0017_phase06_consent_devices',
      '0018_phase06_token_ownership',
      '0019_deletion_identity_proof',
      '0020_identity_change_proof',
      '0021_notice_counters',
    ]);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    for (const table of NEW_TABLES)
      expect(
        (await q('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${table}`])).rows[0].present,
      ).toBe(true);
  });

  it('upgrades a populated 0014 database: every earlier row unchanged, nothing fabricated, nothing activated', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0015'));
    await seed(pool, SEEDS_DIR, 'test');
    await populate0014();
    const before = await snapshot();
    console.log(`0015 upgrade, row counts before: ${JSON.stringify(before.counts)}`);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0015_phase06_foundations',
      '0016_plan_feature_validation',
      '0017_phase06_consent_devices',
      '0018_phase06_token_ownership',
      '0019_deletion_identity_proof',
      '0020_identity_change_proof',
      '0021_notice_counters',
    ]);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    const after = await snapshot();
    console.log(`0015 upgrade, row counts after: ${JSON.stringify(after.counts)}`);
    expect(after.counts).toEqual(before.counts);
    expect(after.rows).toEqual(before.rows);
    // No preference, opening hours or flag is fabricated: only the approved plan values are seeded.
    const created: Record<string, number> = {};
    for (const table of NEW_TABLES)
      created[table] = Number((await q(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    console.log(`0015 upgrade, new tables: ${JSON.stringify(created)}`);
    expect(created).toEqual({
      plan_features: 22,
      feature_flags: 0,
      feature_flag_changes: 0,
      shop_opening_hours: 0,
      customer_messaging_profiles: 0,
    });
    // The seeded values are exactly the domain's catalog version 1.
    const seeded = await q(
      `SELECT p.code, f.feature, f.value FROM plan_features f JOIN plans p ON p.id = f.plan_id ORDER BY p.code, f.feature`,
    );
    for (const code of ['basic', 'growth', 'platinum'] as PlanCode[]) {
      const parsed = planFeaturesFor(seeded.rows.filter((row) => row.code === code));
      expect(parsed.ignored).toEqual([]);
      expect(parsed.features).toEqual(PLAN_FEATURES_V1[code]);
    }
    // The 0014 release still writes what it wrote: a shop, a sale, a subscription change, an audit event.
    const shop = (
      await q(
        `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status) VALUES ($1, $2, 'Old release shop', 'Asia/Beirut', 'draft')
         RETURNING id`,
        [A.id, BRAND],
      )
    ).rows[0].id as string;
    await q(
      `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date, inputs,
         selection, created_at, updated_at)
       VALUES ($1, $2, 'PREVRELS', $3, 'old-release-sale', 'editing', now(), '2027-06-01', '{}', '{}', now(), now())`,
      [A.id, SHOP1, CASHIER],
    );
    await q(`UPDATE subscriptions SET updated_at = now() WHERE retailer_id = $1`, [B.id]);
    await q(`INSERT INTO audit_events (occurred_at, action, details) VALUES (now(), 'shop.created', '{}')`);
    expect(
      (await q('SELECT count(*) AS n FROM shop_opening_hours WHERE shop_id = $1', [shop])).rows[0].n,
    ).toBe('0');
  });
});

describe('0015 table guards', () => {
  it('plan_features: approved shapes only, immutable, linked to a plan', async () => {
    const BASIC = '00000000-0000-4000-8000-000000000101';
    expect(
      await failure(
        q(
          `INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, 'reports.all', '{"available": true}')`,
          [BASIC],
        ),
      ),
    ).toBe('plan_features_feature_check');
    expect(
      await failure(
        q(
          `INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, 'offers.authoring', '{"available": true}')`,
          [BASIC],
        ),
      ),
    ).toBe('plan_features_pkey');
    const fresh = '00000000-0000-4000-8000-000000000199';
    await q(
      `INSERT INTO plans (id, catalog_version, code, rank, currency, base_monthly_minor, addon_monthly_minor, annual_months_charged, status)
             VALUES ($1, 99, 'basic', 1, 'USD', 1000, 500, 10, 'provisional')`,
      [fresh],
    );
    for (const [feature, value] of [
      ['offers.authoring', '{"available": "yes"}'],
      ['nearby.radius', '{"kind": "up_to", "meters": 0}'],
      ['nearby.radius', '{"kind": "up_to", "meters": 12.5}'],
      ['nearby.interval', '{"choices": ["1h"]}'],
      ['reminders.inactivity', '{"kind": "choose", "days": 30}'],
      ['nearby.audience', '{"audience": "everyone"}'],
    ])
      expect(
        await failure(
          q('INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, $2, $3)', [
            fresh,
            feature,
            value,
          ]),
        ),
      ).toBe('plan_features_value_check');
    expect(
      await failure(
        q(
          `INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, 'offers.authoring', '{"available": true}')`,
          ['00000000-0000-4000-8000-0000000001ff'],
        ),
      ),
    ).toBe('plan_features_plan_id_fkey');
    expect(
      await failure(
        q(`UPDATE plan_features SET value = '{"available": true}' WHERE feature = 'offers.authoring'`),
      ),
    ).toBe('plan_features_append_only');
    expect(await failure(q(`DELETE FROM plan_features`))).toBe('plan_features_append_only');
    expect(await failure(q(`TRUNCATE plan_features`))).toBe('plan_features_append_only');
  });

  it('feature_flags and feature_flag_changes: scopes, versions, history required, append-only history', async () => {
    const insertFlag = (kind: string, ref: string) =>
      q(
        `INSERT INTO feature_flags (key, scope_kind, scope_ref, state, version, created_at, updated_at)
         VALUES ('proximity.fake_adapter', $1, $2, 'inherit', 0, now(), now()) RETURNING id`,
        [kind, ref],
      );
    expect(await failure(insertFlag('global', 'LB'))).toBe('feature_flags_scope_ref_check');
    expect(await failure(insertFlag('market', 'ZZ'))).toBe('feature_flags_market_code_fkey');
    expect(await failure(insertFlag('retailer', '00000000-0000-4000-8000-0000000000ff'))).toBe(
      'feature_flags_retailer_id_fkey',
    );
    expect(await failure(insertFlag('plan', 'gold'))).toBe('feature_flags_scope_ref_check');
    expect(await failure(insertFlag('shop', SHOP1))).toBe('feature_flags_scope_kind_check');
    expect(
      await failure(
        q(
          `INSERT INTO feature_flags (key, scope_kind, scope_ref, state, version, created_at, updated_at, updated_by)
           VALUES ('proximity.fake_adapter', 'global', 'global', 'on', 1, now(), now(), $1)`,
          [ADMIN],
        ),
      ),
    ).toBe('feature_flags_starts_inherit');
    const id = (await insertFlag('global', 'global')).rows[0].id as string;
    expect(await failure(insertFlag('global', 'global'))).toBe('feature_flags_scope_key');
    await insertFlag('market', 'LB');
    await insertFlag('plan', 'growth');
    await insertFlag('retailer', A.id);
    // A change without its history row is refused at commit; with it, it commits.
    expect(
      await failure(
        q(`UPDATE feature_flags SET state = 'on', version = 1, updated_by = $2 WHERE id = $1`, [id, ADMIN]),
      ),
    ).toBe('feature_flags_change_recorded');
    expect(
      await failure(
        q(`UPDATE feature_flags SET state = 'on', version = 5, updated_by = $2 WHERE id = $1`, [id, ADMIN]),
      ),
    ).toBe('feature_flags_versioned_change');
    expect(
      await failure(
        q(
          `UPDATE feature_flags SET scope_ref = 'LB', scope_kind = 'market', state = 'on', version = 1, updated_by = $2 WHERE id = $1`,
          [id, ADMIN],
        ),
      ),
    ).toBe('feature_flags_identity_immutable');
    const change = (reason: string, key = 'operation-key-1') =>
      [
        `INSERT INTO feature_flag_changes (flag_id, key, scope_kind, scope_ref, previous_state, new_state, previous_version, new_version,
         actor_user_id, reason, operation_key, correlation_id, occurred_at)
       VALUES ($1, 'proximity.fake_adapter', 'global', 'global', 'inherit', 'on', 0, 1, $2, $3, $4, 'correlation-1', now())`,
        [id, ADMIN, reason, key],
      ] as [string, unknown[]];
    expect(
      await failure(
        inTransaction([
          change('short'),
          [`UPDATE feature_flags SET state = 'on', version = 1, updated_by = $2 WHERE id = $1`, [id, ADMIN]],
        ]),
      ),
    ).toBe('feature_flag_changes_reason_check');
    expect(
      await failure(
        inTransaction([
          change(' padded reason text '),
          [`UPDATE feature_flags SET state = 'on', version = 1, updated_by = $2 WHERE id = $1`, [id, ADMIN]],
        ]),
      ),
    ).toBe('feature_flag_changes_reason_check');
    await inTransaction([
      change('Pilot of the fake adapter'),
      [
        `UPDATE feature_flags SET state = 'on', version = 1, updated_by = $2, updated_at = now() WHERE id = $1`,
        [id, ADMIN],
      ],
    ]);
    expect((await q('SELECT state, version FROM feature_flags WHERE id = $1', [id])).rows[0]).toEqual({
      state: 'on',
      version: '1',
    });
    expect(await failure(q(`UPDATE feature_flag_changes SET reason = 'Edited afterwards'`))).toBe(
      'feature_flag_changes_append_only',
    );
    expect(await failure(q(`DELETE FROM feature_flag_changes`))).toBe('feature_flag_changes_append_only');
    expect(await failure(q(`TRUNCATE feature_flag_changes`))).toBe('feature_flag_changes_append_only');
    expect(await failure(q(`DELETE FROM feature_flags WHERE id = $1`, [id]))).toBe(
      'feature_flags_never_deleted',
    );
    expect(await failure(q(`TRUNCATE feature_flags, feature_flag_changes`))).toMatch(/_append_only$/);
    // A history row for another flag's identity is refused by the composite key.
    expect(
      await failure(
        q(
          `INSERT INTO feature_flag_changes (flag_id, key, scope_kind, scope_ref, previous_state, new_state, previous_version, new_version,
             actor_user_id, reason, operation_key, correlation_id, occurred_at)
           VALUES ($1, 'discovery.foreground', 'global', 'global', 'on', 'off', 1, 2, $2, 'Wrong identity row', 'operation-key-2', 'correlation-2', now())`,
          [id, ADMIN],
        ),
      ),
    ).toBe('feature_flag_changes_flag_fkey');
  });

  it('shop_opening_hours: tenant key, minute times, no equal times, at most 3 a day, no overlap (also across the week)', async () => {
    const period = (
      weekday: number,
      opens: string,
      closes: string,
      shop: string = SHOP1,
      retailer: string = A.id,
    ) =>
      [
        `INSERT INTO shop_opening_hours (retailer_id, shop_id, weekday, opens_at, closes_at, created_at, created_by)
        VALUES ($1, $2, $3, $4, $5, now(), $6)`,
        [retailer, shop, weekday, opens, closes, OWNER],
      ] as [string, unknown[]];
    expect(await failure(inTransaction([period(1, '09:00', '18:00', SHOP1, B.id)]))).toBe(
      'shop_opening_hours_shop_fkey',
    );
    expect(await failure(inTransaction([period(8, '09:00', '18:00')]))).toBe(
      'shop_opening_hours_weekday_check',
    );
    expect(await failure(inTransaction([period(1, '09:00', '09:00')]))).toBe(
      'shop_opening_hours_length_check',
    );
    // Owner decision 60, D6 and D7: 00:00 to 00:00 is refused too; a whole day is 00:00 to 24:00 (below).
    expect(await failure(inTransaction([period(1, '00:00', '00:00')]))).toBe(
      'shop_opening_hours_length_check',
    );
    // 24:00 to 24:00 breaks two rules (equal times, 24:00 as an opening); either check refuses it.
    expect(await failure(inTransaction([period(1, '24:00', '24:00')]))).toMatch(
      /^shop_opening_hours_(opens_at|length)_check$/,
    );
    expect(await failure(inTransaction([period(1, '09:00:30', '18:00')]))).toBe(
      'shop_opening_hours_opens_at_check',
    );
    expect(await failure(inTransaction([period(1, '24:00', '02:00')]))).toBe(
      'shop_opening_hours_opens_at_check',
    );
    expect(await failure(inTransaction([period(1, '09:00', '13:00'), period(1, '12:00', '18:00')]))).toBe(
      'shop_opening_hours_no_overlap',
    );
    expect(await failure(inTransaction([period(5, '18:00', '02:00'), period(6, '01:00', '05:00')]))).toBe(
      'shop_opening_hours_no_overlap',
    );
    expect(await failure(inTransaction([period(7, '22:00', '02:00'), period(1, '01:00', '09:00')]))).toBe(
      'shop_opening_hours_no_overlap',
    );
    expect(
      await failure(
        inTransaction([
          period(2, '06:00', '07:00'),
          period(2, '08:00', '09:00'),
          period(2, '10:00', '11:00'),
          period(2, '12:00', '13:00'),
        ]),
      ),
    ).toBe('shop_opening_hours_per_day_limit');
    // A valid week commits, touching periods included; a deletion and reinsertion in one transaction is fine.
    await inTransaction([
      period(1, '09:00', '13:00'),
      period(1, '13:00', '18:00'),
      period(5, '18:00', '02:00'),
      period(7, '22:00', '02:00'),
      period(3, '00:00', '24:00'),
    ]);
    await inTransaction([
      [`DELETE FROM shop_opening_hours WHERE shop_id = $1`, [SHOP1]],
      period(1, '09:00', '18:00'),
    ]);
    expect(
      (await q('SELECT count(*) AS n FROM shop_opening_hours WHERE shop_id = $1', [SHOP1])).rows[0].n,
    ).toBe('1');
    // Another shop's periods never collide with this one's.
    await inTransaction([period(1, '09:00', '18:00', SHOP2)]);
  });

  it('customer_messaging_profiles: one per customer, geographical zone with source and time, en or ar, rising version', async () => {
    const insert = (values: string, params: unknown[] = []) =>
      q(
        `INSERT INTO customer_messaging_profiles (customer_id, time_zone, time_zone_source, time_zone_observed_at, language,
           eligibility_version, created_at, updated_at) VALUES ${values}`,
        params,
      );
    expect(
      await failure(insert(`($1, 'Etc/GMT-2', 'device', now(), NULL, 0, now(), now())`, [CUSTOMER])),
    ).toBe('customer_messaging_profiles_time_zone_check');
    expect(await failure(insert(`($1, '+02:00', 'device', now(), NULL, 0, now(), now())`, [CUSTOMER]))).toBe(
      'customer_messaging_profiles_time_zone_check',
    );
    expect(await failure(insert(`($1, 'UTC', 'device', now(), NULL, 0, now(), now())`, [CUSTOMER]))).toBe(
      'customer_messaging_profiles_time_zone_check',
    );
    expect(await failure(insert(`($1, 'Asia/Beirut', NULL, now(), NULL, 0, now(), now())`, [CUSTOMER]))).toBe(
      'customer_messaging_profiles_zone_check',
    );
    expect(
      await failure(insert(`($1, 'Asia/Beirut', 'gps', now(), NULL, 0, now(), now())`, [CUSTOMER])),
    ).toBe('customer_messaging_profiles_time_zone_source_check');
    expect(await failure(insert(`($1, NULL, NULL, NULL, 'fr', 0, now(), now())`, [CUSTOMER]))).toBe(
      'customer_messaging_profiles_language_check',
    );
    expect(await failure(insert(`($1, NULL, NULL, NULL, NULL, -1, now(), now())`, [CUSTOMER]))).toBe(
      'customer_messaging_profiles_eligibility_version_check',
    );
    expect(
      await failure(
        insert(`('00000000-0000-4000-8000-0000000000ff', NULL, NULL, NULL, NULL, 0, now(), now())`),
      ),
    ).toBe('customer_messaging_profiles_customer_id_fkey');
    // Created lazily with nothing known; then a zone and a language.
    await insert(`($1, NULL, NULL, NULL, NULL, 0, now(), now()) ON CONFLICT DO NOTHING`, [CUSTOMER]);
    await insert(`($1, NULL, NULL, NULL, NULL, 0, now(), now()) ON CONFLICT DO NOTHING`, [CUSTOMER]);
    expect((await q('SELECT count(*) AS n FROM customer_messaging_profiles')).rows[0].n).toBe('1');
    await q(
      `UPDATE customer_messaging_profiles SET time_zone = 'America/Argentina/Buenos_Aires', time_zone_source = 'device',
               time_zone_observed_at = now(), language = 'ar', eligibility_version = 1, updated_at = now() WHERE customer_id = $1`,
      [CUSTOMER],
    );
    expect(
      await failure(
        q(`UPDATE customer_messaging_profiles SET eligibility_version = 0 WHERE customer_id = $1`, [
          CUSTOMER,
        ]),
      ),
    ).toBe('customer_messaging_profiles_monotonic');
    // No coordinate, device or consent column exists.
    const columns = (
      await q(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'customer_messaging_profiles' ORDER BY ordinal_position`,
      )
    ).rows.map((row: { column_name: string }) => row.column_name);
    expect(columns).toEqual([
      'customer_id',
      'time_zone',
      'time_zone_source',
      'time_zone_observed_at',
      'language',
      'eligibility_version',
      'created_at',
      'updated_at',
    ]);
  });
});

/**
 * 0016_plan_feature_validation (owner decision 60, D2; finding P06-06): the corrected database validator
 * agrees with packages/domain on one shared matrix, never returns NULL, and is installed only after every
 * stored row was checked against it. Isolated disposable test database only.
 */
describe('0016 plan-feature validation (P06-06)', () => {
  const FRESH = '00000000-0000-4000-8000-000000000198';
  const addFreshPlan = () =>
    q(
      `INSERT INTO plans (id, catalog_version, code, rank, currency, base_monthly_minor, addon_monthly_minor, annual_months_charged, status)
       VALUES ($1, 98, 'growth', 2, 'USD', 2000, 500, 10, 'provisional')`,
      [FRESH],
    );
  /** Insert one row and roll it back: the constraint that refused it, or 'ok'. */
  const tryInsert = async (feature: string, json: string) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      return await client
        .query('INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, $2, $3::jsonb)', [
          FRESH,
          feature,
          json,
        ])
        .then(
          () => 'ok',
          (error: { constraint?: string; code?: string }) => error.constraint ?? error.code,
        );
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };
  const constraints = async () =>
    (
      await q(
        `SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
      )
    ).rows as { tbl: string; conname: string; def: string }[];
  const triggers = async () =>
    (
      await q(
        `SELECT tgrelid::regclass::text AS tbl, tgname, pg_get_triggerdef(oid) AS def FROM pg_trigger
          WHERE NOT tgisinternal ORDER BY 1, 2`,
      )
    ).rows;
  const VALUE_CHECK_0015 = 'CHECK (plan_feature_value_valid(feature, value))';
  const VALUE_CHECK_0016 = 'CHECK ((plan_feature_value_valid(feature, value) IS TRUE))';
  const valueCheck = async () =>
    (await constraints()).find((c) => c.conname === 'plan_features_value_check')?.def;

  it('agrees with the domain validator on every case, never answers NULL, and refuses every invalid row', async () => {
    await resetTestDatabase(pool);
    await addFreshPlan();
    expect(await valueCheck()).toBe(VALUE_CHECK_0016);
    const disagreements: string[] = [];
    for (const c of PLAN_FEATURE_CASES) {
      const database = (
        await q('SELECT plan_feature_value_valid($1, $2::jsonb) AS valid', [c.feature, c.json])
      ).rows[0].valid as boolean | null;
      const domain =
        isPlanFeatureKey(c.feature) && parsePlanFeature(c.feature, JSON.parse(c.json) as unknown) !== null;
      if (database !== c.valid || domain !== c.valid)
        disagreements.push(
          `${c.feature} ${c.json}: database ${database}, domain ${domain}, expected ${c.valid}`,
        );
      if (isPlanFeatureKey(c.feature)) {
        const stored = await tryInsert(c.feature, c.json);
        if (stored !== (c.valid ? 'ok' : 'plan_features_value_check'))
          disagreements.push(`${c.feature} ${c.json}: insert gave ${stored}`);
      }
    }
    expect(disagreements).toEqual([]);
    console.log(`0016 parity: ${PLAN_FEATURE_CASES.length} cases, database and domain agree on each`);
    // SQL NULL inputs answer false, never NULL.
    expect(
      (
        await q(
          `SELECT plan_feature_value_valid(NULL, '{"available": true}') AS a, plan_feature_value_valid('offers.authoring', NULL) AS b`,
        )
      ).rows[0],
    ).toEqual({ a: false, b: false });
  });

  it('upgrades a populated 0015 database: every row and every other constraint and trigger unchanged; reruns as a no-op', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0016'));
    await seed(pool, SEEDS_DIR, 'test');
    await populate0014();
    // Foundation data the 0015 release can write: a valid extra plan row, a flag with its history, opening
    // hours and a messaging profile.
    await addFreshPlan();
    await q(
      `INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, 'nearby.radius', '{"kind": "up_to", "meters": 5000}')`,
      [FRESH],
    );
    const flag = (
      await q(
        `INSERT INTO feature_flags (key, scope_kind, scope_ref, state, version, created_at, updated_at)
         VALUES ('proximity.fake_adapter', 'global', 'global', 'inherit', 0, now(), now()) RETURNING id`,
      )
    ).rows[0].id as string;
    await inTransaction([
      [
        `INSERT INTO feature_flag_changes (flag_id, key, scope_kind, scope_ref, previous_state, new_state, previous_version, new_version,
           actor_user_id, reason, operation_key, correlation_id, occurred_at)
         VALUES ($1, 'proximity.fake_adapter', 'global', 'global', 'inherit', 'on', 0, 1, $2, 'Upgrade check of 0016', 'upgrade0016flag',
           'upgrade0016corr', now())`,
        [flag, ADMIN],
      ],
      [
        `UPDATE feature_flags SET state = 'on', version = 1, updated_by = $2, updated_at = now() WHERE id = $1`,
        [flag, ADMIN],
      ],
    ]);
    await inTransaction([
      [
        `INSERT INTO shop_opening_hours (retailer_id, shop_id, weekday, opens_at, closes_at, created_at, created_by)
         VALUES ($1, $2, 1, '00:00', '24:00', now(), $3), ($1, $2, 5, '18:00', '02:00', now(), $3)`,
        [A.id, SHOP1, OWNER],
      ],
    ]);
    await q(
      `INSERT INTO customer_messaging_profiles (customer_id, time_zone, time_zone_source, time_zone_observed_at, language,
         eligibility_version, created_at, updated_at) VALUES ($1, 'Asia/Beirut', 'device', now(), 'ar', 1, now(), now())`,
      [CUSTOMER],
    );
    const contents = async () => {
      const result: Record<string, unknown> = {};
      for (const table of [...PRESERVED, ...NEW_TABLES])
        result[table] = (
          await q(`SELECT coalesce(json_agg(t ORDER BY t::text), '[]') AS rows FROM ${table} t`)
        ).rows[0].rows;
      return result;
    };
    const before = { rows: await contents(), constraints: await constraints(), triggers: await triggers() };
    expect(await valueCheck()).toBe(VALUE_CHECK_0015);
    // Through 0016 only, so that every other constraint and trigger can be compared (0017 adds its own).
    const through0016 = await migrationsBefore('0017');
    expect((await migrate(pool, through0016)).applied).toEqual(['0016_plan_feature_validation']);
    expect((await migrate(pool, through0016)).applied).toEqual([]);
    const after = { rows: await contents(), constraints: await constraints(), triggers: await triggers() };
    expect(after.rows).toEqual(before.rows);
    expect((after.rows.plan_features as unknown[]).length).toBe(23);
    // Only the value check changed, from the 0015 expression to its IS TRUE form.
    const others = (list: { conname: string }[]) =>
      list.filter((c) => c.conname !== 'plan_features_value_check');
    expect(others(after.constraints)).toEqual(others(before.constraints));
    expect(after.constraints.length).toBe(before.constraints.length);
    expect(await valueCheck()).toBe(VALUE_CHECK_0016);
    expect(after.triggers).toEqual(before.triggers);
    // The append-only guards still hold, and the corrected check now refuses what 0015 let through.
    expect(await failure(q(`DELETE FROM plan_features WHERE plan_id = $1`, [FRESH]))).toBe(
      'plan_features_append_only',
    );
    expect(await tryInsert('nearby.audience', '{"audience": null}')).toBe('plan_features_value_check');
    // The 22 approved catalog rows are still exactly the domain's catalog version 1.
    const seeded = await q(
      `SELECT p.code, f.feature, f.value FROM plan_features f JOIN plans p ON p.id = f.plan_id WHERE p.catalog_version = 1`,
    );
    expect(seeded.rows).toHaveLength(22);
    for (const code of ['basic', 'growth', 'platinum'] as PlanCode[])
      expect(planFeaturesFor(seeded.rows.filter((row) => row.code === code)).features).toEqual(
        PLAN_FEATURES_V1[code],
      );
  });

  it('stops on stored rows that 0015 accepted but the corrected rule refuses, naming each, and changes nothing', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0016'));
    await seed(pool, SEEDS_DIR, 'test');
    await addFreshPlan();
    // Each was accepted by 0015 (its function answered NULL): the defect P06-06 reproduced.
    const legacy = [
      ['messaging.sending_hours', '{"mode": null}'],
      ['nearby.audience', '{"audience": null}'],
      ['nearby.radius', '{"kind": null, "meters": 50}'],
      ['reminders.inactivity', '{"kind": null, "days": 30}'],
    ] as const;
    for (const [feature, json] of legacy)
      await q('INSERT INTO plan_features (plan_id, feature, value) VALUES ($1, $2, $3::jsonb)', [
        FRESH,
        feature,
        json,
      ]);
    const rows = async () =>
      (await q(`SELECT coalesce(json_agg(t ORDER BY t::text), '[]') AS rows FROM plan_features t`)).rows[0]
        .rows as unknown[];
    const before = await rows();
    expect(before).toHaveLength(26);
    const error = await migrate(pool, MIGRATIONS_DIR).then(
      () => null,
      (reason: Error) => reason,
    );
    expect(error?.name).toBe('MigrationError');
    console.log(`0016 on invalid legacy rows: ${error?.message}`);
    expect(error?.message).toMatch(
      /^Migration 0016_plan_feature_validation failed: plan_features: 4 stored row\(s\) fail/,
    );
    for (const [feature] of legacy) expect(error?.message).toContain(`plan ${FRESH}, feature ${feature}`);
    expect(error?.message).toContain('owner-approved catalog change');
    // Rolled back whole: not recorded, the 0015 function and check in place, no row deleted or changed.
    expect(
      (await q(`SELECT 1 FROM schema_migrations WHERE version = '0016_plan_feature_validation'`)).rows,
    ).toEqual([]);
    expect(await valueCheck()).toBe(VALUE_CHECK_0015);
    expect(
      (await q(`SELECT to_regprocedure('plan_feature_exact_keys(jsonb, text[])') AS f`)).rows[0].f,
    ).toBeNull();
    expect(await rows()).toEqual(before);
  });
});
