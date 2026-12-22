import { expect, test } from '@playwright/test';
import { createDb, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import {
  API,
  SHOP,
  apiAs,
  closeDb,
  committedThenLost,
  db,
  fates,
  never,
  openAs,
  ownAddress,
  rows,
  unique,
} from './journeys';

/**
 * Owner decision 52 on the real static export, the built API and PostgreSQL: the customer's notices on
 * the web (P05-R01), a short code whose answer was lost (P05-11), a handover answer bound to its review
 * (P05-07), the effective pickup deadline (P05-10), complete lists page by page (P05-08), the POS refund
 * business date (P05-13) and the manager's shop history (P05-R02). Each journey seeds its own uniquely
 * named synthetic program of Retailer B, so it depends on no other spec. Synthetic data only.
 */
const B = SYNTHETIC_TENANTS.retailerB;
const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId as string;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId as string;
const ZONE = 'Asia/Beirut';

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

// Retailer B paid, with its demonstration programs, before this file seeds programs of its own (the
// demonstration keeps whatever Retailer B already publishes).
test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<unknown>;
  };
  await module.prepareCheckoutDemo(createDb(db()));
});

/**
 * A published stamp card of Retailer B at Harbor Pages Shop 1, ending in 30 days at 22:00 Beirut, and
 * an available reward of it for `customer` (as a completed card leaves it).
 */
async function freshReward(customer: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const owner = (
      await client.query<{ user_id: string }>(
        `SELECT user_id FROM role_assignments WHERE retailer_id = $1 AND role = 'owner' LIMIT 1`,
        [B.id],
      )
    ).rows[0]?.user_id as string;
    const { rows: created } = await client.query<{ id: string; ends_at: Date }>(
      `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
         reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
         starts_at, ends_at, created_by, created_at, updated_by, updated_at)
       SELECT $1, $2, $3, 'cup', 'stamps', 10, 1, 'Coffee cup', 'item', 'Free coffee', 'sharing', 'honor_until_deadline',
              $4, d - 1, d + 30, '22:00', ((d - 1) + time '00:00') AT TIME ZONE $4, ((d + 30) + time '22:00') AT TIME ZONE $4,
              $5, now(), $5, now()
         FROM (SELECT (now() AT TIME ZONE $4)::date AS d) AS today
       RETURNING id, ends_at`,
      [B.id, B.brands.harborPages.id, `Correction card ${unique()}`, ZONE, owner],
    );
    const program = created[0] as { id: string; ends_at: Date };
    await client.query(
      'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4)',
      [program.id, B.id, B.brands.harborPages.id, SHOP],
    );
    await client.query(
      `UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1`,
      [program.id, owner],
    );
    await client.query(
      `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
       SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[$2]::uuid[], p.ends_at, $3, now()
         FROM programs p WHERE p.id = $1`,
      [program.id, SHOP, owner],
    );
    const entry = await client.query<{ id: string }>(
      `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
         source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
       VALUES ($1, $2, 1, $3, $4, 'earn', 10, 'synthetic', $5, '{"itemCount":10}', now(), now()) RETURNING id`,
      [B.id, program.id, customer, SHOP, `e2e-p52-${unique()}`],
    );
    const entryId = entry.rows[0]?.id as string;
    await client.query(
      `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
       VALUES ($1, $2, $3, 10, 1, $4, now(), now())`,
      [program.id, B.id, customer, entryId],
    );
    const reward = await client.query<{ id: string }>(
      `INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
       VALUES ($1, $2, $3, 1, $4, now()) RETURNING id`,
      [program.id, B.id, customer, entryId],
    );
    await client.query('COMMIT');
    return { programId: program.id, endsAt: program.ends_at, rewardId: reward.rows[0]?.id as string };
  } catch (failure) {
    await client.query('ROLLBACK');
    throw failure;
  } finally {
    client.release();
  }
}

const when = (locale: 'en' | 'ar', at: Date) =>
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: ZONE,
  }).format(at);

const CUSTOMER = { name: 'Synthetic Customer 1', provider: 'google' };
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };

test('customer: a lost code is recovered without a hidden replacement; a handover answer names its review (P05-11, P05-07)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Customer journey on desktop');
  test.slow();
  const { rewardId } = await freshReward(CUSTOMER_1);
  const codes = await fates(page, 'POST', new RegExp(`/v1/me/rewards/${rewardId}/code$`), [
    committedThenLost,
  ]);
  await openAs(page, CUSTOMER, '/en/account/');
  await expect(page.getByRole('heading', { name: 'Your loyalty wallet' })).toBeVisible();
  // The request is recorded by the server but its answer is lost.
  const mine = page.locator(`[data-reward-id="${rewardId}"]`);
  await mine.getByRole('button', { name: 'Show my collection code' }).click();
  await expect(page.getByText(/We could not confirm the answer/)).toBeVisible();
  // Try again sends the same request: the code it issued cannot be shown again, and nothing was replaced.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/Your earlier request issued a code/)).toBeVisible();
  const live = await rows<{ n: number }>(
    'SELECT count(*)::int AS n FROM reward_codes WHERE reward_id = $1 AND superseded_at IS NULL',
    [rewardId],
  );
  expect(live[0]?.n).toBe(1);
  // A new code is a new operation.
  await mine.getByRole('button', { name: 'Get a new code' }).click();
  const shown = (await page.locator('.reward-code bdi').innerText()).trim();
  expect(shown).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  expect(codes.map((entry) => entry.key)).toEqual([codes[0]?.key, codes[0]?.key, codes[2]?.key]);
  expect(codes[2]?.key).not.toBe(codes[0]?.key);

  // The cashier hands it over without a confirmation and reports it (as the app does).
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`);
  const attempt = await cashier<{ attemptId: string }>(`/v1/shops/${SHOP}/reward-collections`, {
    code: shown,
  });
  await cashier(`/v1/reward-collections/${attempt.attemptId}/qr`);
  await cashier(`/v1/reward-collections/${attempt.attemptId}/handover-report`, {});
  const review = (
    await rows<{ id: string }>('SELECT id FROM reward_cases WHERE attempt_id = $1', [attempt.attemptId])
  )[0]?.id as string;
  const answers = await fates(page, 'POST', new RegExp(`/v1/me/rewards/${rewardId}/handover$`));
  await page.reload();
  const pending = page.getByTestId('handover-review');
  await expect(pending).toBeVisible();
  await pending.getByRole('button', { name: 'No, I did not receive it' }).click();
  await expect(page.getByTestId('handover-review')).toHaveCount(0);
  expect(answers.map((entry) => JSON.parse(entry.body))).toEqual([
    { reviewId: review, answer: 'not_received' },
  ]);
  const stored = await rows<{ status: string; outcome: string }>(
    'SELECT status, outcome FROM reward_cases WHERE id = $1',
    [review],
  );
  expect(stored[0]).toEqual({ status: 'resolved', outcome: 'customer_denied' });
});

test('customer (Arabic, phone): every notice page by page, a failed read tried again, the effective pickup deadline (P05-R01, P05-08, P05-10)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Customer journey on a phone-sized screen');
  test.slow();
  const { rewardId, endsAt } = await freshReward(CUSTOMER_1);
  // An upheld complaint's seven-day window ends long before the program does.
  await db().query(
    `UPDATE program_rewards SET individual_collect_until = now() + interval '7 days' WHERE id = $1`,
    [rewardId],
  );
  // 24 earlier notices, then the pickup notice, five per delivery instant (identical times).
  await db().query(
    `INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
     SELECT $1, $2, 'return_recorded', $3, gen_random_uuid(), now() + interval '1 hour' - ((i / 5) || ' seconds')::interval
       FROM generate_series(1, 24) AS i`,
    [CUSTOMER_1, B.id, rewardId],
  );
  await db().query(
    `INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
     VALUES ($1, $2, 'pickup_available', $3, gen_random_uuid(), now() + interval '2 hours')`,
    [CUSTOMER_1, B.id, rewardId],
  );
  const reads = await fates(page, 'GET', /\/v1\/me\/notices/, [never]);
  await openAs(page, CUSTOMER, '/ar/account/');
  await page.getByRole('tab', { name: 'الإشعارات' }).click();
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  // The pickup notice states the program's end, the effective deadline, not the seven-day window.
  await expect(page.getByText(`مكافأتك متاحة للاستلام حتى ${when('ar', endsAt)}.`)).toBeVisible();
  await expect(page.getByTestId('notice')).toHaveCount(20);
  while (await page.getByRole('button', { name: 'عرض المزيد' }).isVisible()) {
    const before = await page.getByTestId('notice').count();
    await page.getByRole('button', { name: 'عرض المزيد' }).click();
    await expect.poll(() => page.getByTestId('notice').count()).toBeGreaterThan(before);
  }
  await expect(page.getByText('هذا كل شيء.')).toBeVisible();
  const total = (
    await rows<{ n: number }>('SELECT count(*)::int AS n FROM customer_notices WHERE customer_id = $1', [
      CUSTOMER_1,
    ])
  )[0]?.n as number;
  await expect(page.getByTestId('notice')).toHaveCount(total);
  expect(reads.length).toBeGreaterThanOrEqual(3);
});

test('manager: a POS refund with its own business date, refused when entered again; the shop history opens the purchase (P05-13, P05-R02)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const { programId } = await freshReward(CUSTOMER_2);
  // A purchase with a POS receipt, claimed by the customer, as the cashier and the phone make it.
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`);
  const receipt = `R${unique()}`.slice(0, 20);
  const { sale, qr } = await cashier<{ sale: { id: string; reference: string }; qr: { claimUrl: string } }>(
    `/v1/shops/${SHOP}/sales`,
    { programs: [{ programId, itemCount: 2 }], receiptReference: receipt, tillId: 'T1' },
  );
  const scanned = await fetch(`${API}/v1/claims/scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ qrToken: qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3) }),
  });
  const { pendingToken } = (await scanned.json()) as { pendingToken: string };
  await (
    await apiAs('synthetic-customer-2')
  )('/v1/claims', { pendingToken });
  const posts = await fates(page, 'POST', /\/returns$/);
  await openAs(page, MANAGER, '/en/dashboard/returns/');
  await page.getByLabel('Tornaki reference').fill(sale.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: new RegExp(`Purchase ${sale.reference}`) }).click();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());
  // The refund date defaults to the shop's business date and cannot be after it.
  const date = page.getByLabel('Business date of the refund in the POS');
  await expect(date).toHaveValue(today);
  await expect(date).toHaveAttribute('max', today);
  const refund = `RF-${unique()}`.slice(0, 20);
  const record = async () => {
    await page.getByLabel(/Items returned/).fill('1');
    await page.getByLabel('Reason (required)').fill('One cup refunded at the till');
    await page.getByLabel('POS return or refund reference').fill(refund);
    await page.getByLabel('POS till (optional)').fill('T1');
    await page.getByRole('button', { name: 'Record return' }).click();
  };
  await record();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(`refund of ${today}`)).toBeVisible();
  // The same refund entered again (another operation) is refused as a duplicate.
  await record();
  await expect(
    page.getByText('This POS refund was already recorded at this shop for that business date and till.'),
  ).toBeVisible();
  expect(posts.map((entry) => JSON.parse(entry.body).posBusinessDate)).toEqual([today, today]);
  expect(new Set(posts.map((entry) => entry.key)).size).toBe(2);
  const stored = await rows<{ n: number }>(
    'SELECT count(*)::int AS n FROM purchase_changes WHERE pos_reference = $1',
    [refund.toUpperCase()],
  );
  expect(stored[0]?.n).toBe(1);
  // The shop history lists the purchase and its return; Open brings back the purchase.
  await page.goto('/en/dashboard/returns/');
  const history = page.getByTestId('shop-history-item');
  await expect(history.filter({ hasText: `Purchase ${sale.reference}` }).first()).toBeVisible();
  await expect(history.filter({ hasText: 'One cup refunded at the till' }).first()).toBeVisible();
  await history
    .filter({ hasText: `Purchase ${sale.reference}` })
    .first()
    .getByRole('button', { name: 'Open' })
    .click();
  await expect(page.getByText(/Bought 2 · returned 1 · remaining 1/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Synthetic Customer 2');
});

test('manager: each complaint in one view; the resolved list is complete page by page (P05-08)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const { rewardId, programId } = await freshReward(CUSTOMER_2);
  // 23 resolved complaints of this reward (identical filing times in fives), then an open one.
  const manager = (
    await rows<{ user_id: string }>(
      `SELECT user_id FROM role_assignments WHERE shop_id = $1 AND role = 'manager' LIMIT 1`,
      [SHOP],
    )
  )[0]?.user_id as string;
  const tag = unique();
  await db().query(
    `INSERT INTO reward_complaints (retailer_id, shop_id, program_id, reward_id, customer_id, reference, description, status,
       filed_at, first_response_due_at, first_responded_at, decided_at, decided_by, decided_by_role, decision_reason, operation_key)
     SELECT $1, $2, $3, $4, $5, lpad(translate(to_hex(i + (extract(epoch FROM now())::bigint % 100000) * 100), '0123456789abcdef', 'ABCDEFGHJKLMNPQR'), 8, 'S'),
            'Earlier report ' || i, 'upheld', now() - interval '3 days' - ((i / 5) || ' minutes')::interval,
            now() - interval '2 days' - ((i / 5) || ' minutes')::interval, now() - interval '3 days',
            now() - interval '3 days', $6, 'manager', 'Refused in error', 'e2e-res-' || $7 || '-' || i
       FROM generate_series(1, 23) AS i`,
    [B.id, SHOP, programId, rewardId, CUSTOMER_2, manager, tag.toLowerCase()],
  );
  const customer = await apiAs('synthetic-customer-2');
  const open = await customer<{ id: string; reference: string }>(`/v1/me/rewards/${rewardId}/complaints`, {
    shopId: SHOP,
    description: 'Refused again today',
  });
  await openAs(page, MANAGER, '/en/dashboard/rewards/');
  const items = page.locator('.case-card').filter({ has: page.locator('button.link-button') });
  await expect(items.filter({ hasText: open.reference })).toBeVisible();
  await page.getByRole('tab', { name: 'Resolved', exact: true }).click();
  await expect(items.filter({ hasText: open.reference })).toHaveCount(0);
  // The first page is shown, ending in Show more (pages remain) or the end note.
  await expect(items.first()).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Show more' }).or(page.getByText('That is everything.').last()),
  ).toBeVisible();
  while (await page.getByRole('button', { name: 'Show more' }).isVisible()) {
    const before = await items.count();
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect.poll(() => items.count()).toBeGreaterThan(before);
  }
  await expect(page.getByText('That is everything.').last()).toBeVisible();
  const resolved = (
    await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM reward_complaints WHERE shop_id = $1 AND status IN ('upheld', 'closed')`,
      [SHOP],
    )
  )[0]?.n as number;
  await expect(items).toHaveCount(resolved);
});
