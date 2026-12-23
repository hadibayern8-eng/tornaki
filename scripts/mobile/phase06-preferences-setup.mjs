#!/usr/bin/env node
// Local test tool for the owner decision 61 emulator evidence (phase 06 checkpoint 3): on a freshly reset
// disposable test database (tornaki_test only), make the synthetic Cedar Cup and Olive Crumb brands visible
// (their first shops active) and give Synthetic Customer 2 a preference row for each, without consent, so the
// app's Profile · Preferences lists them with marketing off. Synthetic data only; never for a shared database.
//
//   TEST_DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase06-preferences-setup.mjs
import { createPool, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';

const url = process.env.TEST_DATABASE_URL;
if (!url || !url.endsWith('/tornaki_test')) {
  console.error('Set TEST_DATABASE_URL to the disposable tornaki_test database.');
  process.exit(2);
}
const pool = createPool({ connectionString: url, max: 1, applicationName: 'p61-emulator-setup' });
const A = SYNTHETIC_TENANTS.retailerA;
const customer = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
try {
  await pool.query(`UPDATE shops SET lifecycle_status = 'active' WHERE id = ANY($1::uuid[])`, [
    [A.brands.cedarCup.shops.one.id, A.brands.oliveCrumb.shops.one.id],
  ]);
  for (const brand of [A.brands.cedarCup.id, A.brands.oliveCrumb.id])
    await pool.query(
      `INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, created_at, updated_at)
       VALUES ($1, $2, $3, now(), now()) ON CONFLICT DO NOTHING`,
      [customer, A.id, brand],
    );
  console.log('Synthetic Customer 2: Cedar Cup and Olive Crumb listed, marketing off.');
} finally {
  await pool.end();
}
