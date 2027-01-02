import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '../src/index.js';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  resetTestDatabase,
  testPool,
} from '../../../tests/support/integration.js';

/**
 * 0008_phase03_closure: the upgrade from a populated 0007 database (values preserved, reliable
 * slot activations backfilled from their settling invoices and nothing else, rerun is a no-op,
 * the 0007 release's writes still accepted), and the complete program snapshot guard exercised
 * through direct SQL (finding 5).
 */
const pool = testPool();
const A = SYNTHETIC_TENANTS.retailerA;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const SHOP2 = A.brands.cedarCup.shops.two.id;
const BRAND = A.brands.cedarCup.id;
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const BASIC = '00000000-0000-4000-8000-000000000101';

afterAll(async () => {
  await pool.end();
});

type Query = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const one = async (query: Query, text: string, values: unknown[] = []) =>
  (await query(text, values)).rows[0] ?? {};

async function inTransaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work((text, values) => client.query(text, values));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** A settled invoice exactly as the 0007 release writes it: open, captured attempt, then paid. */
async function settledInvoice(
  query: Query,
  subscription: string,
  input: { reference: string; kind: string; capturedAt: string; paidAt: string; amount: number },
): Promise<string> {
  const invoice = (
    await one(
      query,
      `INSERT INTO invoices (retailer_id, subscription_id, reference, kind, status, currency, plan_id, term_months,
                             subtotal_minor, total_minor, due_at, created_at)
       VALUES ($1, $2, $3, $4, 'open', 'USD', $5, 3, $6, $6, $7, $7) RETURNING id`,
      [A.id, subscription, input.reference, input.kind, BASIC, input.amount, input.capturedAt],
    )
  ).id as string;
  const attempt = (
    await one(
      query,
      `INSERT INTO payment_attempts (retailer_id, invoice_id, channel, purpose, status, amount_minor, currency, provider,
                                     created_at, captured_at, resolved_at)
       VALUES ($1, $2, 'hosted_checkout', $3, 'succeeded', $4, 'USD', 'fake', $5, $5, $6) RETURNING id`,
      [A.id, invoice, input.kind, input.amount, input.capturedAt, input.paidAt],
    )
  ).id as string;
  await query("UPDATE invoices SET status = 'paid', paid_at = $2, paid_by_attempt_id = $3 WHERE id = $1", [
    invoice,
    input.paidAt,
    attempt,
  ]);
  return invoice;
}

describe('0008_phase03_closure on a populated 0007 database', () => {
  it('preserves every value, backfills only reconstructable activations, reruns as a no-op and accepts 0007 writes', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0007-'));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < '0008')) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    const query: Query = (text, values) => pool.query(text, values);
    await query("UPDATE retailers SET country_code = 'LB' WHERE id = $1", [A.id]);
    const subscription = (
      await one(
        query,
        `INSERT INTO subscriptions (retailer_id, plan_id, term_months, renewal_mode, status, term_started_at, paid_through, created_at, updated_at)
         VALUES ($1, $2, 3, 'manual', 'active', '2027-01-01T10:00:00Z', '2027-04-01T10:00:00Z', now(), now()) RETURNING id`,
        [A.id, BASIC],
      )
    ).id as string;
    // Initial payment captured at 10:00, confirmed at 12:00; add-on captured 09:00, confirmed 15:00.
    const initial = await settledInvoice(query, subscription, {
      reference: 'TK-2027-000101',
      kind: 'initial',
      capturedAt: '2027-01-01T10:00:00Z',
      paidAt: '2027-01-01T12:00:00Z',
      amount: 3000,
    });
    const included = (
      await one(
        query,
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, shop_id, status, subscribed_at, created_at)
         VALUES ($1, $2, 'included', $3, 'active', '2027-01-01T10:00:00Z', '2026-12-30T00:00:00Z') RETURNING id`,
        [A.id, subscription, SHOP1],
      )
    ).id as string;
    const addonSlot = (
      await one(
        query,
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, shop_id, status, subscribed_at, created_at)
         VALUES ($1, $2, 'addon', $3, 'active', '2027-02-01T09:00:00Z', '2027-02-01T08:00:00Z') RETURNING id`,
        [A.id, subscription, SHOP2],
      )
    ).id as string;
    const addonInvoice = await settledInvoice(query, subscription, {
      reference: 'TK-2027-000102',
      kind: 'addon',
      capturedAt: '2027-02-01T09:00:00Z',
      paidAt: '2027-02-01T15:00:00Z',
      amount: 1000,
    });
    await query(
      `INSERT INTO invoice_lines (retailer_id, invoice_id, kind, slot_id, plan_id, service_start, service_end, amount_minor)
       VALUES ($1, $2, 'addon', $3, $4, '2027-02-01T09:00:00Z', '2027-04-01T10:00:00Z', 1000)`,
      [A.id, addonInvoice, addonSlot, BASIC],
    );
    // A live slot whose settling invoice cannot be identified, and one still awaiting payment.
    const orphan = (
      await one(
        query,
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, status, subscribed_at, created_at)
         VALUES ($1, $2, 'addon', 'active', '2027-02-10T00:00:00Z', '2027-02-10T00:00:00Z') RETURNING id`,
        [A.id, subscription],
      )
    ).id as string;
    const pending = (
      await one(
        query,
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, status, created_at)
         VALUES ($1, $2, 'addon', 'pending_payment', '2027-02-11T00:00:00Z') RETURNING id`,
        [A.id, subscription],
      )
    ).id as string;
    await query(
      `INSERT INTO covered_periods (retailer_id, subscription_id, plan_id, term_months, starts_at, ends_at, source, invoice_id)
       VALUES ($1, $2, $3, 3, '2027-01-01T10:00:00Z', '2027-04-01T10:00:00Z', 'initial', $4)`,
      [A.id, subscription, BASIC, initial],
    );
    const attempt = (
      await one(query, 'SELECT paid_by_attempt_id AS id FROM invoices WHERE id = $1', [initial])
    ).id as string;
    await query(
      `INSERT INTO entitlement_compensations (retailer_id, subscription_id, attempt_id, invoice_id, unavailable_from, unavailable_until,
                                              suggested_amount_minor, currency, status, created_at)
       VALUES ($1, $2, $3, $4, '2027-01-01T10:00:00Z', '2027-01-01T12:00:00Z', 3, 'USD', 'suggested', now())`,
      [A.id, subscription, attempt, initial],
    );
    const snapshot = `
      SELECT (SELECT json_agg(s ORDER BY id) FROM (SELECT id, kind, shop_id, status, subscribed_at, ended_at, removal_effective_at FROM subscription_slots) s) AS slots,
             (SELECT json_agg(p ORDER BY id) FROM (SELECT id, starts_at, ends_at, superseded_at, invoice_id FROM covered_periods) p) AS periods,
             (SELECT json_agg(i ORDER BY id) FROM (SELECT id, status, paid_at, paid_by_attempt_id, total_minor FROM invoices) i) AS invoices,
             (SELECT json_agg(c ORDER BY id) FROM (SELECT id, unavailable_from, unavailable_until, suggested_amount_minor, status FROM entitlement_compensations) c) AS compensations`;
    const before = (await query(snapshot)).rows;

    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0008_phase03_closure',
      '0009_checkout',
      '0010_checkout_corrections',
      '0011_outage_reconciliation',
      '0012_related_purchases_index',
      '0013_returns_rewards_complaints',
      '0014_phase05_corrections',
      '0015_phase06_foundations',
      '0016_plan_feature_validation',
      '0017_phase06_consent_devices',
      '0018_phase06_token_ownership',
      '0019_deletion_identity_proof',
      '0020_identity_change_proof',
      '0021_notice_counters',
    ]);
    expect((await query(snapshot)).rows).toEqual(before);
    const activation = async (id: string) =>
      (
        (await one(query, 'SELECT activated_at FROM subscription_slots WHERE id = $1', [id]))
          .activated_at as Date | null
      )?.toISOString() ?? null;
    expect(await activation(included)).toBe('2027-01-01T12:00:00.000Z'); // the initial settlement
    expect(await activation(addonSlot)).toBe('2027-02-01T15:00:00.000Z'); // the add-on settlement
    expect(await activation(orphan)).toBeNull(); // not reconstructable: left unresolved
    expect(await activation(pending)).toBeNull();
    expect(
      (await one(query, 'SELECT count(*)::int AS n FROM covered_periods WHERE calendar_zone IS NOT NULL')).n,
    ).toBe(0);
    expect(
      (
        await one(
          query,
          'SELECT count(*)::int AS n FROM entitlement_compensations WHERE unavailable_intervals IS NOT NULL',
        )
      ).n,
    ).toBe(0);

    // Rerun: nothing to apply, nothing changed.
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    expect((await query(snapshot)).rows).toEqual(before);

    // The 0007 release keeps working (rollback window): its settlement records no activation and
    // the database records the settling transaction's time; its covered periods and compensation
    // suggestions carry no calendar or intervals.
    const settledAt = await inTransaction(async (trx) => {
      await trx(
        "UPDATE subscription_slots SET status = 'active', subscribed_at = '2027-03-01T10:00:00Z' WHERE id = $1",
        [pending],
      );
      return (await one(trx, 'SELECT now() AS at')).at as Date;
    });
    expect(await activation(pending)).toBe(settledAt.toISOString());
    await query(
      `INSERT INTO covered_periods (retailer_id, subscription_id, plan_id, term_months, starts_at, ends_at, source, invoice_id)
       VALUES ($1, $2, $3, 3, '2027-04-01T10:00:00Z', '2027-07-01T10:00:00Z', 'extension', $4)`,
      [A.id, subscription, BASIC, addonInvoice],
    );
    await query(
      `INSERT INTO entitlement_compensations (retailer_id, subscription_id, attempt_id, invoice_id, unavailable_from, unavailable_until,
                                              suggested_amount_minor, currency, status, created_at)
       SELECT retailer_id, subscription_id, paid_by_attempt_id, id, '2027-02-01T09:00:00Z', '2027-02-01T15:00:00Z', 2, 'USD', 'suggested', now()
         FROM invoices WHERE id = $1`,
      [addonInvoice],
    );
    // The new facts are written once.
    await expect(
      query('UPDATE subscription_slots SET activated_at = now() WHERE id = $1', [included]),
    ).rejects.toMatchObject({ constraint: 'subscription_slots_history_immutable' });
    await expect(
      query("UPDATE covered_periods SET calendar_zone = 'Asia/Beirut' WHERE subscription_id = $1", [
        subscription,
      ]),
    ).rejects.toMatchObject({ constraint: 'covered_periods_history_immutable' });
  });
});

/** A draft program row for one template, published with its participating shop in one transaction. */
const TEMPLATES = {
  stamps: `'stamps', 10, 1, 'Coffee cup', NULL, NULL, NULL, NULL`,
  legacyStamps: `'stamps', 10, 1, NULL, NULL, NULL, NULL, NULL`,
  visits: `'visits', 5, NULL, NULL, 500, 'USD', NULL, NULL`,
  points: `'points', 100, NULL, NULL, NULL, 'USD', 100, 1`,
} as const;

async function draft(query: Query, template: keyof typeof TEMPLATES, name: string): Promise<string> {
  const row = await one(
    query,
    `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
       min_spend_minor, spend_currency, unit_minor, points_per_unit, reward_kind, reward_description, sharing,
       return_policy, time_zone, start_date, end_date, end_cutoff, starts_at, ends_at, created_by, created_at,
       updated_by, updated_at)
     VALUES ($1, $2, $3, 'cup', ${TEMPLATES[template]}, 'item', 'Free coffee', 'sharing', 'honor_until_deadline',
       'Asia/Beirut', '2027-06-01', '2027-07-15', '22:00', '2027-05-31T21:00:00Z', '2027-07-15T19:00:00Z',
       $4, now(), $4, now())
     RETURNING id`,
    [A.id, BRAND, name, OWNER],
  );
  const id = row.id as string;
  await query(
    'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4)',
    [id, A.id, BRAND, SHOP1],
  );
  return id;
}

/**
 * Publish with version 1. `mutate` rewrites the canonical snapshot (jsonb, `$1`) before insert, and
 * `shops` replaces the snapshotted participating shops.
 */
async function publish(
  query: Query,
  id: string,
  options: { mutate?: string; shops?: string[]; createdAt?: string } = {},
): Promise<void> {
  await query(
    "UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1",
    [id, OWNER],
  );
  await query(
    `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
     SELECT p.id, p.retailer_id, 1, 'publication', ${options.mutate ?? 'program_terms_snapshot(p)'},
            $2::uuid[], p.ends_at, $3, coalesce($4::timestamptz, now())
       FROM programs p WHERE p.id = $1`,
    [id, options.shops ?? [SHOP1], OWNER, options.createdAt ?? null],
  );
}

describe('complete program snapshots through direct SQL (finding 5)', () => {
  beforeAll(async () => {
    await resetTestDatabase(pool);
  });

  it('accepts publication of all three templates and a legacy stamp card without a qualifying item', async () => {
    for (const template of ['stamps', 'visits', 'points', 'legacyStamps'] as const) {
      await inTransaction(async (trx) => publish(trx, await draft(trx, template, `Valid ${template}`)));
    }
    const versions = await pool.query(
      "SELECT v.terms -> 'earning' AS earning FROM program_versions v JOIN programs p ON p.id = v.program_id WHERE p.name LIKE 'Valid %' ORDER BY p.name",
    );
    expect(versions.rows.map((row) => (row.earning as { mechanic: string }).mechanic)).toEqual([
      'stamps', // Valid legacyStamps
      'points',
      'stamps',
      'visits',
    ]);
  });

  it('refuses every snapshot that contradicts the program, whichever field', async () => {
    const cases: [keyof typeof TEMPLATES, { mutate?: string; shops?: string[] }][] = [
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,stampsPerItem}', '2')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,qualifyingItem}', '"Tea"')` }],
      ['stamps', { mutate: `program_terms_snapshot(p) #- '{earning,qualifyingItem}'` }],
      ['visits', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,minSpendMinor}', '501')` }],
      ['points', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,unitMinor}', '50')` }],
      ['points', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,pointsPerUnit}', '2')` }],
      ['points', { mutate: `jsonb_set(program_terms_snapshot(p), '{earning,currency}', '"LBP"')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{reward,description}', '"Free tea"')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{sharing}', '"exclusive"')` }],
      [
        'stamps',
        { mutate: `jsonb_set(program_terms_snapshot(p), '{returnPolicy}', '"pause_until_requalified"')` },
      ],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{schedule,startDate}', '"2027-05-01"')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{schedule,endCutoff}', '"23:00"')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{schedule,timeZone}', '"Asia/Dubai"')` }],
      ['stamps', { mutate: `jsonb_set(program_terms_snapshot(p), '{name}', '"Other name"')` }],
      ['stamps', { mutate: `program_terms_snapshot(p) || '{"extra": true}'` }],
      ['stamps', { shops: [SHOP1, SHOP2] }],
    ];
    for (const [index, [template, options]] of cases.entries()) {
      await expect(
        inTransaction(async (trx) => publish(trx, await draft(trx, template, `Bad ${index}`), options)),
        `case ${index}`,
      ).rejects.toMatchObject({ constraint: 'program_versions_snapshot_consistent' });
    }
  });

  it('refuses a missing current version, a wrong order, a content change without a version and any rewrite', async () => {
    // Published without its version snapshot: refused at commit.
    await expect(
      inTransaction(async (trx) => {
        const id = await draft(trx, 'stamps', 'No version');
        await trx(
          "UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1",
          [id, OWNER],
        );
      }),
    ).rejects.toMatchObject({ constraint: 'programs_current_version_snapshot' });
    // A snapshot dated before the publication.
    await expect(
      inTransaction(async (trx) =>
        publish(trx, await draft(trx, 'stamps', 'Backdated'), { createdAt: '2020-01-01T00:00:00Z' }),
      ),
    ).rejects.toMatchObject({ constraint: 'program_versions_snapshot_consistent' });
    const id = await inTransaction(async (trx) => {
      const created = await draft(trx, 'stamps', 'Ordered');
      await publish(trx, created);
      return created;
    });
    // Skipping a number.
    await expect(
      inTransaction(async (trx) => {
        await trx("UPDATE programs SET name = 'Ordered 3', current_version = 3 WHERE id = $1", [id]);
        await trx(
          `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, reason, created_by, created_at)
           SELECT p.id, p.retailer_id, 3, 'content_correction', program_terms_snapshot(p), ARRAY[$2]::uuid[], p.ends_at, 'Skip', $3, now()
             FROM programs p WHERE p.id = $1`,
          [id, SHOP1, OWNER],
        );
      }),
    ).rejects.toMatchObject({ constraint: 'program_versions_snapshot_consistent' });
    // A content change without a new version.
    await expect(
      inTransaction(async (trx) =>
        trx("UPDATE programs SET description = 'Silently changed' WHERE id = $1", [id]),
      ),
    ).rejects.toMatchObject({ constraint: 'programs_current_version_snapshot' });
    // Existing snapshots are never rewritten or deleted.
    await expect(
      pool.query('UPDATE program_versions SET terms = terms || \'{"name": "x"}\' WHERE program_id = $1', [
        id,
      ]),
    ).rejects.toMatchObject({ constraint: 'program_versions_append_only' });
    await expect(
      pool.query('DELETE FROM program_versions WHERE program_id = $1', [id]),
    ).rejects.toMatchObject({
      constraint: 'program_versions_append_only',
    });
  });

  it('accepts a valid correction and extension; concurrent version creation commits only one', async () => {
    const id = await inTransaction(async (trx) => {
      const created = await draft(trx, 'visits', 'Versions');
      await publish(trx, created);
      return created;
    });
    const nextVersion = (query: Query, version: number, kind: string) =>
      query(
        `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, reason, created_by, created_at)
         SELECT p.id, p.retailer_id, $2, $3, program_terms_snapshot(p), ARRAY[$4]::uuid[], p.ends_at, 'Change', $5, clock_timestamp()
           FROM programs p WHERE p.id = $1`,
        [id, version, kind, SHOP1, OWNER],
      );
    await inTransaction(async (trx) => {
      await trx("UPDATE programs SET name = 'Versions+', current_version = 2 WHERE id = $1", [id]);
      await nextVersion(trx, 2, 'content_correction');
    });
    await inTransaction(async (trx) => {
      await trx(
        "UPDATE programs SET end_date = '2027-07-31', ends_at = '2027-07-31T19:00:00Z', current_version = 3 WHERE id = $1",
        [id],
      );
      await nextVersion(trx, 3, 'extension');
    });
    // Two writers race for version 4: the program row lock serializes them; the second is refused.
    const results = await Promise.allSettled(
      ['Race A', 'Race B'].map((name) =>
        inTransaction(async (trx) => {
          await trx('UPDATE programs SET name = $2, current_version = current_version + 1 WHERE id = $1', [
            id,
            name,
          ]);
          const { current } = await one(
            trx,
            'SELECT current_version AS current FROM programs WHERE id = $1',
            [id],
          );
          await nextVersion(trx, current as number, 'content_correction');
        }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    const versions = await pool.query(
      "SELECT version, change_kind, terms ->> 'name' AS name, terms -> 'schedule' ->> 'endDate' AS end_date FROM program_versions WHERE program_id = $1 ORDER BY version",
      [id],
    );
    expect(versions.rows.map((row) => [row.version, row.change_kind, row.end_date])).toEqual([
      [1, 'publication', '2027-07-15'],
      [2, 'content_correction', '2027-07-15'],
      [3, 'extension', '2027-07-31'],
      [4, 'content_correction', '2027-07-31'],
      [5, 'content_correction', '2027-07-31'],
    ]);
    // The commercial terms never changed across versions.
    const earning = await pool.query(
      "SELECT DISTINCT terms -> 'earning' AS earning FROM program_versions WHERE program_id = $1",
      [id],
    );
    expect(earning.rows).toEqual([
      { earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 } },
    ]);
    // A racing writer that reuses a number it read before the lock is refused.
    await expect(
      inTransaction(async (trx) => {
        await trx("UPDATE programs SET name = 'Stale', current_version = 5 WHERE id = $1", [id]);
        await nextVersion(trx, 5, 'content_correction');
      }),
    ).rejects.toBeDefined();
  });
});
