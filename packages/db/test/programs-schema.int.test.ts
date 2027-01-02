import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { appliedVersions, migrate, seed, SYNTHETIC_TENANTS } from '../src/index.js';
import { MIGRATIONS_DIR, SEEDS_DIR, dropSchema, testPool } from '../../../tests/support/integration.js';

/**
 * 0006_programs_ledger (phase 03): forward application over a populated 0005 database, a rerun
 * as a no-op, and writes by the phase 02 release still accepted during a rollback window. The
 * migration is additive: it changes no existing row.
 */
const pool = testPool();
const A = SYNTHETIC_TENANTS.retailerA;

afterAll(async () => {
  await pool.end();
});

describe('0006_programs_ledger on a populated 0005 database', () => {
  it('adds programs and the ledger without changing existing rows, reruns as a no-op, and accepts old-release writes', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0005-'));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < '0006')) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    await pool.query(
      "UPDATE retailers SET country_code = 'LB', billing_email = 'a@example.invalid' WHERE id = $1",
      [A.id],
    );
    const snapshot = `
      SELECT (SELECT json_agg(r ORDER BY id) FROM (SELECT id, legal_name, billing_email, country_code FROM retailers) r) AS retailers,
             (SELECT json_agg(s ORDER BY id) FROM (SELECT id, retailer_id, brand_id, name, time_zone, lifecycle_status FROM shops) s) AS shops,
             (SELECT count(*)::int FROM role_assignments) AS assignments,
             (SELECT count(*)::int FROM users) AS users`;
    const before = (await pool.query(snapshot)).rows;

    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0006_programs_ledger',
      '0007_loyalty_integrity',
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
    expect((await pool.query(snapshot)).rows).toEqual(before);
    const columns = await pool.query(
      'SELECT contact_email_verified_at, contact_email_verified_address FROM retailers WHERE id = $1',
      [A.id],
    );
    expect(columns.rows).toEqual([{ contact_email_verified_at: null, contact_email_verified_address: null }]);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);

    // The phase 02 release (b1d95c7) writes brands, shops and retailer profiles without the new columns.
    const brand = await pool.query(
      "INSERT INTO brands (retailer_id, name) VALUES ($1, 'Legacy brand') RETURNING id",
      [A.id],
    );
    await pool.query(
      "INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status) VALUES ($1, $2, 'Legacy shop', 'Asia/Beirut', 'draft')",
      [A.id, brand.rows[0].id],
    );
    await pool.query("UPDATE retailers SET billing_email = 'b@example.invalid' WHERE id = $1", [A.id]);
    expect(await appliedVersions(pool)).toContain('0005_billing_corrections');

    // A half-verified contact email is refused.
    await expect(
      pool.query('UPDATE retailers SET contact_email_verified_at = now() WHERE id = $1', [A.id]),
    ).rejects.toMatchObject({ constraint: 'retailers_contact_email_verified_check' });
  });
});
