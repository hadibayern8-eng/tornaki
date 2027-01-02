import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLAN_CATALOG_V1 } from '@tornaki/domain';
import { appliedVersions, migrate, seed, SYNTHETIC_TENANTS } from '../src/index.js';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  resetTestDatabase,
  testPool,
} from '../../../tests/support/integration.js';

/**
 * 0004_retail_billing: forward application over populated phase 01 data, and the database
 * guards behind the billing invariants (docs/product/billing.md, financial invariants).
 */
const pool = testPool();
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const OPERATOR = '00000000-0000-4000-8000-0000000d000c';
const A = SYNTHETIC_TENANTS.retailerA.id;

afterAll(async () => {
  await pool.end();
});

describe('0004_retail_billing on a populated 0003 database', () => {
  it('applies forward without rewriting phase 01 rows, and seeds run again', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0003-'));
    for (const name of ['0001_foundation.sql', '0002_identity.sql', '0003_auth_hardening.sql']) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    const before = await pool.query(
      `SELECT (SELECT count(*)::int FROM retailers) AS retailers, (SELECT count(*)::int FROM shops) AS shops,
              (SELECT count(*)::int FROM role_assignments) AS assignments, (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM outbox) AS outbox`,
    );
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0004_retail_billing',
      '0005_billing_corrections',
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
    const after = await pool.query(
      `SELECT (SELECT count(*)::int FROM retailers) AS retailers, (SELECT count(*)::int FROM shops) AS shops,
              (SELECT count(*)::int FROM role_assignments) AS assignments, (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM outbox) AS outbox`,
    );
    expect(after.rows).toEqual(before.rows);
    // Existing shops keep working as active; existing retailers get no subscription or case.
    const shops = await pool.query('SELECT DISTINCT lifecycle_status, profile_status FROM shops');
    expect(shops.rows).toEqual([{ lifecycle_status: 'active', profile_status: 'not_submitted' }]);
    expect((await pool.query('SELECT count(*)::int AS n FROM subscriptions')).rows[0]).toEqual({ n: 0 });
    // The phase 01 release's required version is still applied, so it keeps serving after a rollback.
    expect(await appliedVersions(pool)).toContain('0003_auth_hardening');
    await seed(pool, SEEDS_DIR, 'test');
    // Six phase 02 staff roles, and the phase 05 support agent (seed 0005) once 0013 is applied.
    expect((await pool.query('SELECT count(*)::int AS n FROM platform_staff_assignments')).rows[0]).toEqual({
      n: 7,
    });
  });
});

describe('0005_billing_corrections on a populated 0004 database', () => {
  it('backfills legacy rows, preserves every balance, reruns as a no-op and still accepts old-release writes', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0004-'));
    for (const name of [
      '0001_foundation.sql',
      '0002_identity.sql',
      '0003_auth_hardening.sql',
      '0004_retail_billing.sql',
    ]) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    await pool.query("UPDATE retailers SET country_code = 'LB' WHERE id = $1", [A]);
    // Rows exactly as the committed phase 02 release (b49efe2) writes them.
    const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows[0];
    const subscription = (
      await q(
        `INSERT INTO subscriptions (retailer_id, plan_id, term_months, renewal_mode, status, term_started_at, paid_through, frozen_at, freeze_reason, created_at, updated_at)
         VALUES ($1, '00000000-0000-4000-8000-000000000101', 12, 'automatic', 'frozen', '2027-01-01', '2028-01-01', '2028-01-01', 'renewal_failed', now(), now()) RETURNING id`,
        [A],
      )
    ).id;
    const invoice = (
      await q(
        `INSERT INTO invoices (retailer_id, subscription_id, reference, kind, status, currency, plan_id, term_months,
                               subtotal_minor, total_minor, renewal_for, due_at, created_at)
         VALUES ($1, $2, 'TK-2027-000010', 'renewal', 'open', 'USD', '00000000-0000-4000-8000-000000000101', 12, 10000, 10000, '2028-01-01', '2028-01-01', now())
         RETURNING id`,
        [A, subscription],
      )
    ).id;
    const attempt = (
      await q(
        `INSERT INTO payment_attempts (retailer_id, invoice_id, channel, purpose, status, amount_minor, currency, provider, created_at, resolved_at)
         VALUES ($1, $2, 'stored_method', 'renewal', 'failed', 10000, 'USD', 'fake', '2028-01-01', '2028-01-01') RETURNING id`,
        [A, invoice],
      )
    ).id;
    const slot = (
      await q(
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, status, subscribed_at, created_at)
         VALUES ($1, $2, 'addon', 'removal_scheduled', '2027-02-01', '2027-02-01') RETURNING id`,
        [A, subscription],
      )
    ).id;
    const refund = (status: string, key: string, proposer: string | null) =>
      q(
        `INSERT INTO refunds (retailer_id, invoice_id, attempt_id, reason, destination, amount_minor, currency, status, source_key, proposed_by, created_at)
         VALUES ($1, $2, $3, 'adjustment', 'original_method', 700, 'USD', $4, $5, $6, now()) RETURNING id`,
        [A, invoice, attempt, status, key, proposer],
      );
    const systemRefund = (await refund('pending_approval', 'legacy:system', null)).id;
    const namedRefund = (await refund('pending_approval', 'legacy:named', OPERATOR)).id;
    const autoRefund = (await refund('succeeded', 'legacy:auto', null)).id;
    const compensation = (
      await q(
        `INSERT INTO entitlement_compensations (retailer_id, subscription_id, attempt_id, invoice_id, unavailable_from, unavailable_until,
                                                suggested_amount_minor, currency, status, created_at)
         VALUES ($1, $2, $3, $4, '2028-01-04', '2028-01-05', 27, 'USD', 'pending_rule_confirmation', now()) RETURNING id`,
        [A, subscription, attempt, invoice],
      )
    ).id;
    await pool.query(
      `INSERT INTO renewal_retries (retailer_id, invoice_id, retry_number, due_at, status)
       VALUES ($1, $2, 1, '2028-01-02', 'scheduled'), ($1, $2, 2, '2028-01-04', 'scheduled')`,
      [A, invoice],
    );
    const balances = `SELECT (SELECT coalesce(sum(amount_minor), 0)::int FROM refunds) AS refunds,
                             (SELECT coalesce(sum(remaining_minor), 0)::int FROM account_credits) AS credits,
                             (SELECT coalesce(sum(total_minor), 0)::int FROM invoices) AS invoiced,
                             (SELECT coalesce(sum(suggested_amount_minor), 0)::int FROM entitlement_compensations) AS compensation,
                             (SELECT count(*)::int FROM renewal_retries) AS retries`;
    const before = (await pool.query(balances)).rows;

    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([
      '0005_billing_corrections',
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
    expect((await pool.query(balances)).rows).toEqual(before);
    const refunds = await pool.query('SELECT id, status, approval_basis FROM refunds');
    const byId = new Map(refunds.rows.map((row) => [row.id, row]));
    // A system-made "proposal" was never a proposal: it becomes a suggestion awaiting a named proposer.
    expect(byId.get(systemRefund)).toMatchObject({ status: 'suggested', approval_basis: 'dual_control' });
    expect(byId.get(namedRefund)).toMatchObject({
      status: 'pending_approval',
      approval_basis: 'dual_control',
    });
    expect(byId.get(autoRefund)).toMatchObject({ status: 'succeeded', approval_basis: 'automatic_rule' });
    expect(
      (await q('SELECT status FROM entitlement_compensations WHERE id = $1', [compensation])).status,
    ).toBe('suggested');
    const retries = await pool.query(
      'SELECT retry_number, threshold_at = due_at AS same, status FROM renewal_retries ORDER BY retry_number',
    );
    expect(retries.rows).toEqual([
      { retry_number: 1, same: true, status: 'scheduled' },
      { retry_number: 2, same: true, status: 'scheduled' },
    ]);
    expect(
      (
        await q(
          'SELECT removal_effective_at = $2::timestamptz AS same FROM subscription_slots WHERE id = $1',
          [slot, '2028-01-01'],
        )
      ).same,
    ).toBe(true);

    // Rerun: nothing to apply, nothing changed.
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    expect((await pool.query(balances)).rows).toEqual(before);
    // Previous-release writes still succeed (rollback window): no approval_basis, no proposer.
    await refund('pending_approval', 'legacy:after-upgrade', null);
    // An old release could still mark an initial term started at approval; the relaxed check allows it.
    await pool.query(
      `UPDATE subscriptions SET status = 'awaiting_initial_payment', term_started_at = now(), paid_through = NULL,
              frozen_at = NULL, freeze_reason = NULL WHERE id = $1`,
      [subscription],
    );
    // The phase 02 release's required version stays applied.
    expect(await appliedVersions(pool)).toContain('0004_retail_billing');
  });
});

describe('billing constraints', () => {
  let subscription = '';
  let invoice = '';

  beforeAll(async () => {
    await resetTestDatabase(pool);
    await pool.query("UPDATE retailers SET country_code = 'LB' WHERE id = $1", [A]);
    subscription = (
      await pool.query(
        `INSERT INTO subscriptions (retailer_id, plan_id, term_months, renewal_mode, status, term_started_at, paid_through, created_at, updated_at)
         VALUES ($1, '00000000-0000-4000-8000-000000000101', 12, 'manual', 'active', now(), now() + interval '1 year', now(), now())
         RETURNING id`,
        [A],
      )
    ).rows[0].id;
    invoice = (
      await pool.query(
        `INSERT INTO invoices (retailer_id, subscription_id, reference, kind, status, currency, plan_id, term_months,
                               subtotal_minor, total_minor, renewal_for, due_at, created_at)
         VALUES ($1, $2, 'TK-2027-000001', 'renewal', 'open', 'USD', '00000000-0000-4000-8000-000000000101', 12, 10000, 10000, now(), now(), now())
         RETURNING id`,
        [A, subscription],
      )
    ).rows[0].id;
  });

  const attempt = (status: string) =>
    pool.query(
      `INSERT INTO payment_attempts (retailer_id, invoice_id, channel, purpose, status, amount_minor, currency, provider, created_at, uncertain_since)
       VALUES ($1, $2, 'stored_method', 'renewal', $3, 10000, 'USD', 'fake', now(), now())`,
      [A, invoice, status],
    );

  it('allow at most one open payment attempt per invoice', async () => {
    await attempt('uncertain');
    await expect(attempt('created')).rejects.toMatchObject({ constraint: 'payment_attempts_one_open_key' });
    await expect(attempt('pending')).rejects.toMatchObject({ constraint: 'payment_attempts_one_open_key' });
  });

  it('check invoice arithmetic', async () => {
    await expect(
      pool.query(
        `INSERT INTO invoices (retailer_id, subscription_id, reference, kind, status, currency, plan_id, subtotal_minor, total_minor, due_at, created_at)
         VALUES ($1, $2, 'TK-2027-000002', 'addon', 'open', 'USD', '00000000-0000-4000-8000-000000000101', 5000, 4999, now(), now())`,
        [A, subscription],
      ),
    ).rejects.toMatchObject({ constraint: 'invoices_totals_check' });
  });

  it('credit a source line once among active credit lines', async () => {
    const line = (
      await pool.query(
        `INSERT INTO invoice_lines (retailer_id, invoice_id, kind, plan_id, service_start, service_end, amount_minor)
         VALUES ($1, $2, 'base', '00000000-0000-4000-8000-000000000101', now(), now() + interval '1 year', 10000) RETURNING id`,
        [A, invoice],
      )
    ).rows[0].id;
    const credit = () =>
      pool.query(
        `INSERT INTO invoice_lines (retailer_id, invoice_id, kind, plan_id, service_start, service_end, amount_minor, source_line_id)
         VALUES ($1, $2, 'unused_credit', '00000000-0000-4000-8000-000000000101', now(), now() + interval '1 day', 100, $3)`,
        [A, invoice, line],
      );
    await credit();
    await expect(credit()).rejects.toMatchObject({ constraint: 'invoice_lines_credit_once_key' });
  });

  it('refuse a resolution approved by its proposer, and a provider event stored twice', async () => {
    await expect(
      pool.query(
        `INSERT INTO reconciliation_cases (retailer_id, reason, status, opened_at, due_at, proposed_resolution, evidence_reference, proposed_by, approved_by)
         VALUES ($1, 'uncertain_payment', 'resolution_proposed', now(), now(), 'settled', 'x', $2, $2)`,
        [A, OPERATOR],
      ),
    ).rejects.toMatchObject({ constraint: 'reconciliation_cases_dual_control_check' });
    const event = () =>
      pool.query(
        `INSERT INTO payment_events (provider, provider_event_id, raw_digest, event_type, received_at)
         VALUES ('fake', 'evt-1', repeat('a', 64), 'payment.succeeded', now())`,
      );
    await event();
    await expect(event()).rejects.toMatchObject({ constraint: 'payment_events_provider_event_key' });
  });

  it('keep account credit between zero and the issued amount', async () => {
    await expect(
      pool.query(
        `INSERT INTO account_credits (retailer_id, amount_minor, remaining_minor, currency, source_kind, source_ref, created_at)
         VALUES ($1, 100, 101, 'USD', 'compensation', gen_random_uuid(), now())`,
        [A],
      ),
    ).rejects.toMatchObject({ constraint: 'account_credits_remaining_check' });
  });

  it('keep shop slots, cases and evidence inside their retailer', async () => {
    const otherShop = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
    await expect(
      pool.query(
        `INSERT INTO verification_cases (retailer_id, subject_kind, shop_id, policy, status, created_at)
         VALUES ($1, 'shop', $2, 'LB-v1', 'draft', now())`,
        [A, otherShop],
      ),
    ).rejects.toMatchObject({ constraint: 'verification_cases_shop_fkey' });
    await expect(
      pool.query(
        `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, shop_id, status, subscribed_at, created_at)
         VALUES ($1, $2, 'addon', $3, 'active', now(), now())`,
        [A, subscription, otherShop],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    const first = await pool.query(
      `INSERT INTO verification_cases (retailer_id, subject_kind, policy, status, created_at) VALUES ($1, 'business', 'LB-v1', 'draft', now()) RETURNING id`,
      [A],
    );
    expect(first.rows).toHaveLength(1);
    await expect(
      pool.query(
        `INSERT INTO verification_cases (retailer_id, subject_kind, policy, status, created_at) VALUES ($1, 'business', 'LB-v1', 'draft', now())`,
        [A],
      ),
    ).rejects.toMatchObject({ constraint: 'verification_cases_open_business_key' });
    await expect(
      pool.query(
        `INSERT INTO platform_staff_assignments (user_id, role, granted_at) VALUES ($1, 'verification_reviewer', now()),
                                                                              ($1, 'verification_reviewer', now())`,
        [OWNER],
      ),
    ).rejects.toMatchObject({ constraint: 'platform_staff_active_role_key' });
  });

  it('hold the catalog that packages/domain declares, labelled provisional', async () => {
    const { rows } = await pool.query(
      'SELECT code, rank, currency, base_monthly_minor, addon_monthly_minor, annual_months_charged, status FROM plans WHERE catalog_version = 1 ORDER BY rank',
    );
    expect(rows).toEqual(
      Object.values(PLAN_CATALOG_V1.plans).map((plan) => ({
        code: plan.code,
        rank: plan.rank,
        currency: PLAN_CATALOG_V1.currency,
        base_monthly_minor: plan.baseMonthlyMinor,
        addon_monthly_minor: plan.addonMonthlyMinor,
        annual_months_charged: PLAN_CATALOG_V1.annualMonthsCharged,
        status: PLAN_CATALOG_V1.status,
      })),
    );
    const markets = await pool.query(
      'SELECT country_code, billing_supported, activation_supported, tax_confirmed FROM markets ORDER BY country_code',
    );
    expect(markets.rows).toEqual([
      { country_code: 'AE', billing_supported: false, activation_supported: false, tax_confirmed: false },
      { country_code: 'LB', billing_supported: true, activation_supported: true, tax_confirmed: false },
      { country_code: 'SA', billing_supported: false, activation_supported: false, tax_confirmed: false },
    ]);
  });
});
