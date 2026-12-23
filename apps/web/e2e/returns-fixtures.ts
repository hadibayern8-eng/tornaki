import type { Page } from '@playwright/test';
import { SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import { API, SHOP, apiAs, db, rows, unique } from './journeys';

/**
 * What the manager's returns journeys share (owner decisions 54 and 55): a published stamp card of
 * Retailer B at Harbor Pages Shop 1, purchases claimed by Synthetic Customer 1, and the stored effects of
 * a purchase's changes. Synthetic data only.
 */
const B = SYNTHETIC_TENANTS.retailerB;
export const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId as string;
const ZONE = 'Asia/Beirut';

/** A published stamp card of Retailer B at Harbor Pages Shop 1 (threshold 10), uniquely named. */
export async function stampCard(): Promise<string> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const owner = (
      await client.query<{ user_id: string }>(
        `SELECT user_id FROM role_assignments WHERE retailer_id = $1 AND role = 'owner' LIMIT 1`,
        [B.id],
      )
    ).rows[0]?.user_id as string;
    const { rows: created } = await client.query<{ id: string }>(
      `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
         reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
         starts_at, ends_at, created_by, created_at, updated_by, updated_at)
       SELECT $1, $2, $3, 'cup', 'stamps', 10, 1, 'Coffee cup', 'item', 'Free coffee', 'sharing', 'honor_until_deadline',
              $4, d - 1, d + 30, '22:00', ((d - 1) + time '00:00') AT TIME ZONE $4, ((d + 30) + time '22:00') AT TIME ZONE $4,
              $5, now(), $5, now()
         FROM (SELECT (now() AT TIME ZONE $4)::date AS d) AS today
       RETURNING id`,
      [B.id, B.brands.harborPages.id, `Continuity card ${unique()}`, ZONE, owner],
    );
    const programId = created[0]?.id as string;
    await client.query(
      'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4)',
      [programId, B.id, B.brands.harborPages.id, SHOP],
    );
    await client.query(
      `UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1`,
      [programId, owner],
    );
    await client.query(
      `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
       SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[$2]::uuid[], p.ends_at, $3, now()
         FROM programs p WHERE p.id = $1`,
      [programId, SHOP, owner],
    );
    await client.query('COMMIT');
    return programId;
  } catch (failure) {
    await client.query('ROLLBACK');
    throw failure;
  } finally {
    client.release();
  }
}

/**
 * Five qualifying items bought without a POS receipt reference (so no POS refund reference is required
 * or recorded), claimed by Synthetic Customer 1: five stamps of progress.
 */
export async function purchaseOfFive(programId: string) {
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`);
  const { sale, qr } = await cashier<{ sale: { id: string; reference: string }; qr: { claimUrl: string } }>(
    `/v1/shops/${SHOP}/sales`,
    { programs: [{ programId, itemCount: 5 }] },
  );
  const scanned = await fetch(`${API}/v1/claims/scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ qrToken: qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3) }),
  });
  const { pendingToken } = (await scanned.json()) as { pendingToken: string };
  await (
    await apiAs('synthetic-customer-1')
  )('/v1/claims', { pendingToken });
  return sale;
}

export const progress = async (programId: string) =>
  (
    await rows<{ balance: number }>(
      'SELECT balance::int AS balance FROM program_progress WHERE program_id = $1 AND customer_id = $2',
      [programId, CUSTOMER_1],
    )
  )[0]?.balance;

/** What the purchase's changes stored: changes, lines, ledger entries and audit events. */
export async function stored(saleId: string) {
  const changes = await rows<{
    id: string;
    kind: string;
    operation_key: string;
    pos_reference: string | null;
  }>(
    'SELECT id, kind, operation_key, pos_reference FROM purchase_changes WHERE sale_id = $1 ORDER BY recorded_at, id',
    [saleId],
  );
  const ids = changes.map((change) => change.id);
  const count = async (text: string) => (await rows<{ n: number }>(text, [ids]))[0]?.n ?? 0;
  return {
    changes,
    lines: await count(
      'SELECT count(*)::int AS n FROM purchase_change_lines WHERE change_id = ANY($1::uuid[])',
    ),
    ledger: await count(
      `SELECT count(*)::int AS n FROM ledger_entries WHERE source_kind IN ('return', 'manager_correction') AND source_ref = ANY($1::text[])`,
    ),
    audits: await rows<{ action: string }>(
      `SELECT action FROM audit_events WHERE details->>'changeId' = ANY($1::text[]) ORDER BY id`,
      [ids],
    ),
  };
}

export async function openPurchase(page: Page, locale: 'en' | 'ar', reference: string) {
  await page.getByLabel(locale === 'en' ? 'Tornaki reference' : 'مرجع Tornaki').fill(reference);
  await page.getByRole('button', { name: locale === 'en' ? 'Search' : 'بحث' }).click();
  await page
    .getByRole('button', {
      name: new RegExp(locale === 'en' ? `Purchase ${reference}` : `عملية الشراء ${reference}`),
    })
    .click();
}
