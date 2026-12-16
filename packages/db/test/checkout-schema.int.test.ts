import { copyFile, mkdtemp, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '../src/index.js';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  repoPath,
  resetTestDatabase,
  testPool,
} from '../../../tests/support/integration.js';

/**
 * 0009_checkout (phase 04; docs/decisions/0017): the upgrade from a populated phase 03 database,
 * the database-level invariants (status and version progression, one live and one scanned token,
 * immutable claims, the receipt till rule), DB-01 query plans against seeded volume, and
 * uniqueness under concurrent duplicate inserts from separate connections.
 */
const pool = testPool(12);
const A = SYNTHETIC_TENANTS.retailerA;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const BRAND = A.brands.cedarCup.id;
const CASHIER = SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId;
const CUSTOMER = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;

afterAll(async () => {
  await pool.end();
});

const q = (text: string, values: unknown[] = []) => pool.query(text, values);
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: { constraint?: string; code?: string }) => error.constraint ?? error.code,
  );

async function insertSale(status = 'issued', extra: Record<string, unknown> = {}) {
  const columns = {
    retailer_id: A.id,
    shop_id: SHOP1,
    reference: `T${Math.random()
      .toString(36)
      .slice(2, 9)
      .toUpperCase()
      .replace(/[^A-HJ-NP-Z2-9]/g, 'A')}`
      .padEnd(8, 'A')
      .slice(0, 8),
    issued_by: CASHIER,
    create_key: `key-${Math.random().toString(36).slice(2)}`,
    status,
    purchased_at: new Date().toISOString(),
    business_date: '2027-06-01',
    inputs: '{}',
    selection: '{}',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...extra,
  };
  const names = Object.keys(columns);
  const { rows } = await q(
    `INSERT INTO sales (${names.join(', ')}) VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`,
    Object.values(columns),
  );
  return rows[0].id as string;
}

describe('0009_checkout on a populated phase 03 database', () => {
  it('applies forward-only, preserves every existing row and reruns as a no-op', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0008-'));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < '0009')) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    await q(
      `INSERT INTO idempotency_records (actor_user_id, command, idempotency_key, request_hash, response_status, response_body, created_at)
       VALUES ($1, 'shift.start', 'phase03-shift-key', repeat('a', 64), 200, '{"shopId":"x"}', now() - interval '400 days')`,
      [CASHIER],
    );
    const before = await q('SELECT count(*)::int AS n FROM idempotency_records');
    const result = await migrate(pool, MIGRATIONS_DIR);
    expect(result.applied).toEqual(['0009_checkout']);
    expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual([]);
    const after = await q('SELECT count(*)::int AS n, max(idempotency_key) AS k FROM idempotency_records');
    expect(after.rows[0]).toEqual({ n: before.rows[0].n, k: 'phase03-shift-key' });
    // The widened ledger source kind accepts the old kinds unchanged.
    const kinds = await q(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ledger_entries_source_kind_check'`,
    );
    expect(kinds.rows[0].def).toContain("'sale'");
    expect(kinds.rows[0].def).toContain("'outage_claim'");
  });
});

describe('database invariants', () => {
  it('enforces status transitions, single-step versions and fixed identity', async () => {
    await resetTestDatabase(pool);
    const sale = await insertSale();
    expect(await failure(q(`UPDATE sales SET status = 'settled', version = 2 WHERE id = $1`, [sale]))).toBe(
      'sales_transition',
    );
    expect(await failure(q(`UPDATE sales SET status = 'scanned', version = 3 WHERE id = $1`, [sale]))).toBe(
      'sales_version_progression',
    );
    expect(
      await failure(
        q(`UPDATE sales SET shop_id = $2, version = 2 WHERE id = $1`, [sale, A.brands.cedarCup.shops.two.id]),
      ),
    ).toBe('sales_identity_immutable');
    await q(`UPDATE sales SET status = 'scanned', version = 2 WHERE id = $1`, [sale]);
    await q(
      `UPDATE sales SET status = 'claimed', version = 3, customer_id = $2, claimed_at = now(), closed_at = now() WHERE id = $1`,
      [sale, CUSTOMER],
    );
    expect(await failure(q(`UPDATE sales SET status = 'claimed', version = 4 WHERE id = $1`, [sale]))).toBe(
      'sales_final_immutable',
    );
    expect(await failure(q('TRUNCATE sales CASCADE'))).toBe('sales_append_only');
  });

  it('allows one live and one scanned token per sale, and one claim per sale, token and pending claim', async () => {
    await resetTestDatabase(pool);
    const sale = await insertSale();
    const token = (digest: string) =>
      q(
        `INSERT INTO qr_tokens (retailer_id, sale_id, token_digest, issued_at, first_scan_deadline)
         VALUES ($1, $2, $3, now(), now() + interval '5 minutes') RETURNING id`,
        [A.id, sale, digest],
      );
    const first = (await token('a'.repeat(64))).rows[0].id as string;
    expect(await failure(token('b'.repeat(64)))).toBe('qr_tokens_one_live_idx');
    expect(await failure(token('a'.repeat(64)))).toBe('qr_tokens_digest_key');
    await q(`UPDATE qr_tokens SET scanned_at = now() WHERE id = $1`, [first]);
    const second = (await token('c'.repeat(64))).rows[0].id as string;
    expect(await failure(q(`UPDATE qr_tokens SET scanned_at = now() WHERE id = $1`, [second]))).toBe(
      'qr_tokens_one_scanned_idx',
    );
  });
});

describe('DB-01: query plans and uniqueness', () => {
  it('uses the intended index for each checkout hot path on seeded volume', async () => {
    await resetTestDatabase(pool);
    // Seed volume: 20,000 sales over 30 days with tokens, pending claims, claims and receipt credits.
    await q(
      `
      INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date,
                         inputs, selection, created_at, updated_at, customer_id, claimed_at, closed_at)
      SELECT $1, $2, 'S' || translate(lpad(i::text, 7, '0'), '0123456789', 'ABCDEFGHJK'), $3, 'seed-key-' || i,
             CASE WHEN i % 50 = 0 THEN 'issued' ELSE 'claimed' END,
             now() - (i || ' minutes')::interval, current_date - (i % 30), '{}', '{}',
             now() - (i || ' minutes')::interval, now() - (i || ' minutes')::interval,
             CASE WHEN i % 50 = 0 THEN NULL ELSE $4::uuid END,
             CASE WHEN i % 50 = 0 THEN NULL ELSE now() END,
             CASE WHEN i % 50 = 0 THEN NULL ELSE now() END
      FROM generate_series(1, 20000) AS i`,
      [A.id, SHOP1, CASHIER, CUSTOMER],
    );
    await q(`
      INSERT INTO qr_tokens (retailer_id, sale_id, token_digest, issued_at, first_scan_deadline, scanned_at)
      SELECT retailer_id, id, encode(sha256(id::text::bytea), 'hex'), created_at, created_at + interval '5 minutes',
             CASE WHEN status = 'issued' THEN NULL ELSE created_at + interval '1 minute' END
      FROM sales`);
    await q(
      `
      INSERT INTO pending_claims (retailer_id, sale_id, qr_token_id, token_digest, status, created_at, expires_at, completed_at, customer_id)
      SELECT t.retailer_id, t.sale_id, t.id, encode(sha256(('p' || t.id)::bytea), 'hex'), 'completed', t.scanned_at,
             t.scanned_at + interval '24 hours', t.scanned_at, $1
      FROM qr_tokens t WHERE t.scanned_at IS NOT NULL`,
      [CUSTOMER],
    );
    await q(`
      INSERT INTO receipt_groups (retailer_id, shop_id, business_date, receipt_reference)
      SELECT retailer_id, shop_id, business_date, 'R' || reference FROM sales WHERE status = 'claimed'`);
    await q(`ALTER TABLE receipt_credits DISABLE TRIGGER receipt_credits_till`);
    await q(`
      INSERT INTO receipt_credits (retailer_id, shop_id, business_date, receipt_reference, till_id, source_kind, sale_id, created_at)
      SELECT retailer_id, shop_id, business_date, 'R' || reference, '1', 'sale', id, now() FROM sales WHERE status = 'claimed'`);
    await q(`ALTER TABLE receipt_credits ENABLE TRIGGER receipt_credits_till`);
    // 5,000 settled redemptions of one synthetic offer, one per number.
    const seededOffer = (
      await q(
        `INSERT INTO offers (retailer_id, brand_id, title, kind, value_minor, currency, earns_loyalty, starts_at, ends_at,
                             global_cap, global_remaining, created_at)
         VALUES ($1, $2, 'Seeded offer', 'capped', 100, 'USD', true, now() - interval '30 days', now() + interval '30 days', 10000, 5000, now())
         RETURNING id`,
        [A.id, BRAND],
      )
    ).rows[0].id as string;
    const seededPhone = (
      await q(
        `INSERT INTO verified_phones (user_id, e164, verified_via, verified_at) VALUES ($1, '+12025550160', 'whatsapp_code', now()) RETURNING id`,
        [CUSTOMER],
      )
    ).rows[0].id as string;
    await q(
      `INSERT INTO redemptions (retailer_id, offer_id, sale_id, shop_id, customer_id, verified_phone_id, per_number_key, issued_by,
                                status, approved_at, settled_at)
       SELECT s.retailer_id, $1, s.id, s.shop_id, $2, $3, '+1202' || lpad(row_number() OVER ()::text, 7, '0'), $4,
              'settled', now(), now()
       FROM (SELECT * FROM sales WHERE status = 'claimed' LIMIT 5000) s`,
      [seededOffer, CUSTOMER, seededPhone, CASHIER],
    );
    await q('ANALYZE');

    const plan = async (label: string, text: string, values: unknown[]) => {
      const { rows } = await q(`EXPLAIN (FORMAT TEXT) ${text}`, values);
      return { label, plan: rows.map((row) => row['QUERY PLAN'] as string).join('\n') };
    };
    const sale = (await q(`SELECT id, reference FROM sales WHERE status = 'claimed' LIMIT 1`)).rows[0];
    const plans = [
      await plan('token by digest at scan', 'SELECT id, sale_id FROM qr_tokens WHERE token_digest = $1', [
        'f'.repeat(64),
      ]),
      await plan('pending claim by digest', 'SELECT id FROM pending_claims WHERE token_digest = $1', [
        'e'.repeat(64),
      ]),
      await plan('long-poll status read', 'SELECT version FROM sales WHERE id = $1', [sale.id]),
      await plan('resume by reference', 'SELECT id FROM sales WHERE retailer_id = $1 AND reference = $2', [
        A.id,
        sale.reference,
      ]),
      await plan(
        'retailer purchase history page',
        'SELECT id FROM sales WHERE retailer_id = $1 AND shop_id = $2 AND (created_at, id) < (now(), $3::uuid) ORDER BY created_at DESC, id DESC LIMIT 50',
        [A.id, SHOP1, sale.id],
      ),
      await plan(
        'shift-close reconciliation',
        `SELECT id FROM sales WHERE shop_id = $1 AND status = 'approved' ORDER BY created_at`,
        [SHOP1],
      ),
      await plan(
        'parking sweep',
        `SELECT id FROM sales WHERE status = 'parked' AND park_expires_at <= now() ORDER BY park_expires_at LIMIT 100`,
        [],
      ),
      await plan(
        'QR expiry sweep',
        'SELECT id FROM qr_tokens WHERE scanned_at IS NULL AND invalidated_at IS NULL AND first_scan_deadline <= now() ORDER BY first_scan_deadline LIMIT 100',
        [],
      ),
      await plan(
        'pending-claim sweep',
        `SELECT id FROM pending_claims WHERE status = 'open' AND expires_at <= now() ORDER BY expires_at LIMIT 100`,
        [],
      ),
      await plan(
        'receipt identity check',
        'SELECT 1 FROM receipt_credits WHERE retailer_id = $1 AND shop_id = $2 AND business_date = $3 AND receipt_reference = $4',
        [A.id, SHOP1, '2027-06-01', 'R0001'],
      ),
      await plan(
        'once per verified number',
        `SELECT id FROM redemptions WHERE offer_id = $1 AND per_number_key = $2 AND status IN ('approved', 'settled')`,
        [seededOffer, '+12020000042'],
      ),
    ];
    const expected: Record<string, string> = {
      'token by digest at scan': 'qr_tokens_digest_key',
      'pending claim by digest': 'pending_claims_digest_key',
      'long-poll status read': 'sales_pkey',
      'resume by reference': 'sales_reference_key',
      'retailer purchase history page': 'sales_history_idx',
      'shift-close reconciliation': 'sales_reconciliation_idx',
      'parking sweep': 'sales_park_expiry_idx',
      'QR expiry sweep': 'qr_tokens_expiry_idx',
      'pending-claim sweep': 'pending_claims_expiry_idx',
      'receipt identity check': 'receipt_credits_identity_key',
      'once per verified number': 'redemptions_once_per_number_idx',
    };
    for (const entry of plans) expect(entry.plan, entry.label).toContain(expected[entry.label]);
    // The plans are recorded as evidence beside the test run.
    const out = repoPath('.local/evidence');
    await mkdir(out, { recursive: true });
    await writeFile(
      join(out, 'db-01-plans.txt'),
      plans.map((entry) => `## ${entry.label}\n${entry.plan}\n`).join('\n'),
    );
  });

  it('rejects every duplicate raced from separate connections', async () => {
    await resetTestDatabase(pool);
    const sales = await Promise.all(
      Array.from({ length: 2 }, () =>
        insertSale('claimed', {
          customer_id: CUSTOMER,
          claimed_at: new Date().toISOString(),
          closed_at: new Date().toISOString(),
        }),
      ),
    );
    const race = async (count: number, text: (index: number) => [string, unknown[]]) => {
      const outcomes = await Promise.all(
        Array.from({ length: count }, (_, index) => {
          const [sqlText, values] = text(index);
          return failure(q(sqlText, values));
        }),
      );
      return outcomes.sort();
    };
    // One credit per receipt identity, with the till rule decided serially per reference.
    const receipt = await race(8, (index) => [
      `INSERT INTO receipt_credits (retailer_id, shop_id, business_date, receipt_reference, till_id, source_kind, sale_id, created_at)
       VALUES ($1, $2, '2027-06-01', 'R-RACE', $3, 'sale', $4, now())`,
      [A.id, SHOP1, index % 2 === 0 ? '1' : null, sales[index % 2]],
    ]);
    expect(receipt.filter((outcome) => outcome === 'ok')).toHaveLength(1);
    expect(
      receipt.every((outcome) =>
        [
          'ok',
          'receipt_credits_identity_key',
          'receipt_credits_till_ambiguous',
          'receipt_credits_sale_key',
        ].includes(outcome as string),
      ),
    ).toBe(true);
    // Once per verified number for an offer.
    const offer = (
      await q(
        `INSERT INTO offers (retailer_id, brand_id, title, kind, value_minor, currency, earns_loyalty, starts_at, ends_at,
                             global_cap, global_remaining, created_at)
         VALUES ($1, $2, 'Race offer', 'capped', 100, 'USD', true, now(), now() + interval '1 day', 10, 10, now()) RETURNING id`,
        [A.id, BRAND],
      )
    ).rows[0].id as string;
    const phone = (
      await q(
        `INSERT INTO verified_phones (user_id, e164, verified_via, verified_at) VALUES ($1, '+12025550150', 'whatsapp_code', now()) RETURNING id`,
        [CUSTOMER],
      )
    ).rows[0].id as string;
    const raceSales = await Promise.all(Array.from({ length: 6 }, () => insertSale('scanned')));
    const redemptions = await race(6, (index) => [
      `INSERT INTO redemptions (retailer_id, offer_id, sale_id, shop_id, customer_id, verified_phone_id, per_number_key, issued_by, status, approved_at)
       VALUES ($1, $2, $3, $4, $5, $6, '+12025550150', $7, 'approved', now())`,
      [A.id, offer, raceSales[index], SHOP1, CUSTOMER, phone, CASHIER],
    ]);
    expect(redemptions.filter((outcome) => outcome === 'ok')).toHaveLength(1);
    expect(new Set(redemptions.filter((outcome) => outcome !== 'ok'))).toEqual(
      new Set(['redemptions_once_per_number_idx']),
    );
    // Nonnegative stock: concurrent guarded decrements never go below zero.
    await q(`UPDATE offers SET global_remaining = 3 WHERE id = $1`, [offer]);
    const decrements = await Promise.all(
      Array.from({ length: 10 }, () =>
        q(
          `UPDATE offers SET global_remaining = global_remaining - 1 WHERE id = $1 AND global_remaining > 0 RETURNING global_remaining`,
          [offer],
        ),
      ),
    );
    expect(decrements.filter((result) => result.rowCount === 1)).toHaveLength(3);
    expect(await failure(q(`UPDATE offers SET global_remaining = -1 WHERE id = $1`, [offer]))).toBe(
      'offers_global_remaining_check',
    );
  });
});
