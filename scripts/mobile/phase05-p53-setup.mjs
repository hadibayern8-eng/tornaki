#!/usr/bin/env node
// Synthetic state for the decision 53 Android emulator evidence (apps/mobile/e2e/phase05/*-p53*.yaml), on
// a disposable local database. Run the decision 52 setup first (scripts/mobile/phase05-corrections-setup.mjs:
// Retailer B, Customer 1's coffee reward, Customer 2's handover review B), then this:
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase05-p53-setup.mjs
//
// Adds 45 final ordinary purchases of Synthetic Customer 1 at the demonstration shop, written as a claim
// leaves them (sale, scanned QR, completed pending claim, claim), 3 to an instant, so the app's history
// has three pages of one source only (owner decision 53, P05-14). Synthetic people and data only.
import { createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP } from '../../apps/api/dist/demo/checkout-demo.js';

const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 2, applicationName: 'p53-setup' });
const customer = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const cashier = SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId;
try {
  const { rows } = await pool.query(
    `WITH shop AS (SELECT retailer_id FROM shops WHERE id = $1),
     n AS (SELECT i, now() - interval '2 days' - ((i - 1) / 3) * interval '1 minute' AS t,
                  substr(md5('p53-' || i), 1, 8) AS h
             FROM generate_series(1, 45) AS i),
     s AS (
       INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date,
         inputs, selection, customer_id, claimed_at, closed_at, created_at, updated_at)
       SELECT shop.retailer_id, $1, translate(upper(h), '01ABCDEF', 'QRSTUVWX'), $3, 'p53-sale-' || i, 'claimed', t,
              (t AT TIME ZONE 'Asia/Beirut')::date, '{}'::jsonb, '{}'::jsonb, $2, t, t, t, t
         FROM n, shop
       RETURNING id, retailer_id, created_at),
     q AS (
       INSERT INTO qr_tokens (retailer_id, sale_id, token_digest, issued_at, first_scan_deadline, scanned_at)
       SELECT retailer_id, id, encode(sha256(id::text::bytea), 'hex'), created_at, created_at + interval '5 minutes',
              created_at FROM s
       RETURNING id, retailer_id, sale_id, token_digest, issued_at),
     p AS (
       INSERT INTO pending_claims (retailer_id, sale_id, qr_token_id, token_digest, status, created_at, expires_at,
         completed_at, customer_id)
       SELECT retailer_id, sale_id, id, token_digest, 'completed', issued_at, issued_at + interval '1 hour', issued_at, $2
         FROM q
       RETURNING id, retailer_id, sale_id, qr_token_id, created_at)
     INSERT INTO claims (retailer_id, sale_id, pending_claim_id, qr_token_id, customer_id, kind, selection_kind, receipt,
       created_at)
     SELECT retailer_id, sale_id, id, qr_token_id, $2, 'ordinary', 'none', '{}'::jsonb, created_at FROM p
     RETURNING sale_id`,
    [DEMO_SHOP, customer, cashier],
  );
  const history = await pool.query(
    `SELECT (SELECT count(*) FROM claims WHERE customer_id = $1)::int AS purchases`,
    [customer],
  );
  console.log(JSON.stringify({ added: rows.length, ...history.rows[0] }));
} finally {
  await pool.end();
}
