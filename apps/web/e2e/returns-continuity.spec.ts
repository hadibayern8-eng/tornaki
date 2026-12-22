import { expect, test, type Page } from '@playwright/test';
import { createDb, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import {
  API,
  SHOP,
  after,
  altered,
  apiAs,
  closeDb,
  committedThenLost,
  db,
  fates,
  gate,
  openAs,
  ownAddress,
  rows,
  unique,
} from './journeys';

/**
 * Owner decision 54 on the real static export, the built API and PostgreSQL. P05-19: a manager's return,
 * correction or return correction whose result is unknown keeps its exact request and key; nothing on
 * the screen (the current tab, the other tab, another purchase, the form) can replace, close or repeat
 * it, and a purchase without a POS receipt (no POS refund constraint) still records one return. P05-20:
 * an incomplete successful answer is no answer, and the collection page completes only for the reward it
 * presented. Real interface interactions; API-driven setup; faults injected by the browser's network
 * layer; stored effects read from the database. Synthetic data only.
 */
const B = SYNTHETIC_TENANTS.retailerB;
const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId as string;
const ZONE = 'Asia/Beirut';
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };
const CUSTOMER = { name: 'Synthetic Customer 1', provider: 'google' };

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<unknown>;
  };
  await module.prepareCheckoutDemo(createDb(db()));
});

/** A published stamp card of Retailer B at Harbor Pages Shop 1 (threshold 10), uniquely named. */
async function stampCard(): Promise<string> {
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
async function purchaseOfFive(programId: string) {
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

const progress = async (programId: string) =>
  (
    await rows<{ balance: number }>(
      'SELECT balance::int AS balance FROM program_progress WHERE program_id = $1 AND customer_id = $2',
      [programId, CUSTOMER_1],
    )
  )[0]?.balance;

/** What the purchase's changes stored: changes, lines, ledger entries and audit events. */
async function stored(saleId: string) {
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

async function openPurchase(page: Page, locale: 'en' | 'ar', reference: string) {
  await page.getByLabel(locale === 'en' ? 'Tornaki reference' : 'مرجع Tornaki').fill(reference);
  await page.getByRole('button', { name: locale === 'en' ? 'Search' : 'بحث' }).click();
  await page
    .getByRole('button', {
      name: new RegExp(locale === 'en' ? `Purchase ${reference}` : `عملية الشراء ${reference}`),
    })
    .click();
}

test('manager: a return committed with its answer lost keeps its key through every tab and purchase action; one return recorded (P05-19)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  expect(await progress(programId)).toBe(5);
  const posts = await fates(page, 'POST', /\/purchases\/sale\/[^/]+\/returns$/, [committedThenLost]);
  await openAs(page, MANAGER, '/en/dashboard/returns/');
  await openPurchase(page, 'en', sale.reference);
  await expect(page.getByText(/Bought 5 · returned 0 · remaining 5/)).toBeVisible();
  // No POS receipt: no POS reference is required, so no POS refund constraint can catch a repeat.
  await expect(page.getByText(/A POS return reference is required/)).toHaveCount(0);
  await page.getByLabel(/Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('One cup returned unopened');
  await page.getByRole('button', { name: 'Record return' }).last().click();
  // The server committed it; the answer was lost.
  await expect(page.getByText(/We could not confirm the result/)).toBeVisible();
  await expect(page.getByTestId('returns-held')).toContainText(
    'A return on this purchase has no confirmed result',
  );
  expect((await stored(sale.id)).changes).toHaveLength(1);
  // The current tab, the other tab, the form and the search are locked: nothing can replace the request.
  const returnTab = page.getByRole('tab', { name: 'Record return' });
  const correctionTab = page.getByRole('tab', { name: 'Record correction' });
  await expect(returnTab).toHaveAttribute('aria-selected', 'true');
  await expect(returnTab).toBeDisabled();
  await expect(correctionTab).toBeDisabled();
  await returnTab.click({ force: true });
  await correctionTab.click({ force: true });
  await returnTab.click({ force: true });
  await expect(returnTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel(/Items returned/)).toBeDisabled();
  await expect(page.getByLabel(/Items returned/)).toHaveValue('1');
  await expect(page.getByLabel('Reason (required)')).toBeDisabled();
  await expect(page.getByLabel('Reason (required)')).toHaveValue('One cup returned unopened');
  await expect(page.getByRole('button', { name: 'Search' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Correct this return' })).toHaveCount(0);
  // Leaving the page asks first.
  const dialog = page.waitForEvent('dialog');
  void page
    .getByRole('link', { name: 'Overview' })
    .first()
    .click()
    .catch(() => undefined);
  const prompt = await dialog;
  expect(prompt.type()).toBe('beforeunload');
  await prompt.dismiss();
  await expect(page.getByTestId('returns-held')).toBeVisible();
  // Try again sends exactly the original request, under its key: the server answers what it recorded.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 5 · returned 1 · remaining 4/)).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1]?.key).toBe(posts[0]?.key);
  expect(posts[1]?.body).toBe(posts[0]?.body);
  expect(JSON.parse(posts[0]?.body as string)).toEqual({
    reason: 'One cup returned unopened',
    returned: { programs: [{ programId, itemCount: 1 }] },
  });
  const once = await stored(sale.id);
  expect(once.changes.map((change) => [change.kind, change.operation_key, change.pos_reference])).toEqual([
    ['return', posts[0]?.key, null],
  ]);
  expect(once.lines).toBe(1);
  expect(once.ledger).toBe(1);
  expect(once.audits.map((event) => event.action)).toEqual(['purchase.returned']);
  expect(await progress(programId)).toBe(4);

  // A second, deliberate return of the same value after a definite result is a new operation.
  await page.getByLabel(/Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('One cup returned unopened');
  await page.getByRole('button', { name: 'Record return' }).last().click();
  await expect(page.getByText(/Bought 5 · returned 2 · remaining 3/)).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]?.key).not.toBe(posts[0]?.key);
  expect(posts[2]?.body).toBe(posts[0]?.body);
  const twice = await stored(sale.id);
  expect(twice.changes).toHaveLength(2);
  expect(twice.ledger).toBe(2);
  expect(await progress(programId)).toBe(3);
});

test('manager: a correction and a compensating return correction, one in flight across a mode change and one lost, then an incomplete answer, each recorded once (P05-19, P05-20)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  const returns = await fates(page, 'POST', /\/purchases\/sale\/[^/]+\/returns$/);
  const late = gate();
  const corrections = await fates(page, 'POST', /\/returns\/[^/]+\/corrections$/, [after(late.until)]);
  const actuals = await fates(page, 'POST', /\/purchases\/sale\/[^/]+\/corrections$/, [
    committedThenLost,
    // An otherwise valid answer whose history holds an empty change: no answer (P05-20 B).
    altered((body) => ({
      ...body,
      purchase: { ...(body.purchase as object), changes: [{}] },
    })),
  ]);
  await openAs(page, MANAGER, '/en/dashboard/returns/');
  await openPurchase(page, 'en', sale.reference);
  await page.getByLabel(/Items returned/).fill('2');
  await page.getByLabel('Reason (required)').fill('Two cups returned');
  await page.getByRole('button', { name: 'Record return' }).last().click();
  await expect(page.getByText(/Bought 5 · returned 2 · remaining 3/)).toBeVisible();
  expect(await progress(programId)).toBe(3);

  // A mistaken return corrected to one item: in flight while the manager tries the tabs.
  await page.getByRole('button', { name: 'Correct this return' }).click();
  await page.getByLabel(/Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('Only one cup came back');
  // The form's own button comes before the history's.
  await page.getByRole('button', { name: 'Correct this return' }).first().click();
  await expect(page.getByRole('tab', { name: 'Record return' })).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Record correction' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Record correction' }).click({ force: true });
  await expect(page.getByLabel(/Items returned/)).toBeDisabled();
  late.open();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 5 · returned 1 · remaining 4/)).toBeVisible();
  expect(corrections).toHaveLength(1);
  expect(await progress(programId)).toBe(4);

  // A purchase correction whose answer is lost, then answered incompletely, then whole.
  await page.getByRole('tab', { name: 'Record correction' }).click();
  await page.getByLabel(/Actual items bought/).fill('4');
  await page.getByLabel('Reason (required)').fill('Four cups were rung up');
  await page.getByRole('button', { name: 'Record correction' }).last().click();
  await expect(page.getByTestId('returns-held')).toContainText('A correction on this purchase');
  await page.getByRole('button', { name: 'Try again' }).click();
  // The incomplete answer renders nothing of itself and keeps the operation.
  await expect(page.getByTestId('returns-held')).toBeVisible();
  await expect(page.getByText(/Bought 5 · returned 1/)).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 4 · returned 1 · remaining 3/)).toBeVisible();
  expect(actuals.map((entry) => entry.key)).toEqual([actuals[0]?.key, actuals[0]?.key, actuals[0]?.key]);
  const result = await stored(sale.id);
  expect(result.changes.map((change) => change.kind)).toEqual(['return', 'return_correction', 'correction']);
  expect(result.ledger).toBe(3);
  expect(result.audits.map((event) => event.action)).toEqual([
    'purchase.returned',
    'purchase.return_corrected',
    'purchase.corrected',
  ]);
  expect(await progress(programId)).toBe(3);
  expect(returns).toHaveLength(1);
});

test('manager (Arabic): a lost return and an answer with malformed lines; Try again records it once (P05-19, P05-20)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic manager journey on a phone-sized screen');
  test.slow();
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  const posts = await fates(page, 'POST', /\/purchases\/sale\/[^/]+\/returns$/, [
    committedThenLost,
    altered((body) => {
      const purchase = body.purchase as { changes: { lines: unknown[] }[] };
      return {
        ...body,
        purchase: {
          ...purchase,
          changes: purchase.changes.map((change) => ({ ...change, lines: [{ name: 1 }] })),
        },
      };
    }),
  ]);
  await openAs(page, MANAGER, '/ar/dashboard/returns/');
  await openPurchase(page, 'ar', sale.reference);
  await page.getByLabel(/القطع المرتجعة/).fill('١');
  await page.getByLabel('السبب (مطلوب)').fill('أُعيد كوب واحد');
  await page.getByRole('button', { name: 'تسجيل الإرجاع' }).last().click();
  await expect(page.getByTestId('returns-held')).toContainText('لم تُؤكَّد بعد نتيجة الإرجاع');
  await expect(page.getByRole('tab', { name: 'تسجيل التصحيح' })).toBeDisabled();
  await page.getByRole('tab', { name: 'تسجيل الإرجاع' }).click({ force: true });
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(page.getByTestId('returns-held')).toBeVisible();
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(page.getByText('سُجّل.')).toBeVisible();
  await expect(page.getByText(/المشترى 5 · المرتجع 1 · المتبقي 4/)).toBeVisible();
  expect(posts.map((entry) => entry.key)).toEqual([posts[0]?.key, posts[0]?.key, posts[0]?.key]);
  const result = await stored(sale.id);
  expect(result.changes).toHaveLength(1);
  expect(result.ledger).toBe(1);
  expect(result.audits.map((event) => event.action)).toEqual(['purchase.returned']);
  expect(await progress(programId)).toBe(4);
});

test('customer: a confirmation answered for another reward is no answer; Try again collects the presented reward once (P05-20 C)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Customer journey on desktop');
  test.slow();
  const programId = await stampCard();
  // A completed card's reward for Synthetic Customer 1.
  const client = await db().connect();
  let rewardId: string;
  try {
    const entry = await client.query<{ id: string }>(
      `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
         source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
       VALUES ($1, $2, 1, $3, $4, 'earn', 10, 'synthetic', $5, '{"itemCount":10}', now(), now()) RETURNING id`,
      [B.id, programId, CUSTOMER_1, SHOP, `e2e-d54-${unique()}`],
    );
    await client.query(
      `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
       VALUES ($1, $2, $3, 10, 1, $4, now(), now())`,
      [programId, B.id, CUSTOMER_1, entry.rows[0]?.id],
    );
    rewardId = (
      await client.query<{ id: string }>(
        `INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
         VALUES ($1, $2, $3, 1, $4, now()) RETURNING id`,
        [programId, B.id, CUSTOMER_1, entry.rows[0]?.id],
      )
    ).rows[0]?.id as string;
  } finally {
    client.release();
  }
  const customer = await apiAs('synthetic-customer-1');
  const issued = await customer<{ code: string }>(`/v1/me/rewards/${rewardId}/code`);
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`);
  const attempt = await cashier<{ attemptId: string }>(`/v1/shops/${SHOP}/reward-collections`, {
    code: issued.code,
  });
  const qr = await cashier<{ qr: { url: string } }>(`/v1/reward-collections/${attempt.attemptId}/qr`);
  const other = '00000000-0000-4000-8000-0000000000d5';
  const confirms = await fates(page, 'POST', /\/v1\/collections\/confirm$/, [
    altered((body) => ({ ...body, rewardId: other })),
  ]);
  const link = qr.qr.url.replace(/^https?:\/\/[^/]+/, '');
  expect(link).toMatch(/^\/r\/#t=tc_/);
  await openAs(page, CUSTOMER, '/en/account/');
  await page.goto(link.replace('/r/', '/en/collect/'));
  await page.getByRole('button', { name: 'Yes, I received it' }).click();
  // The server collected it, but the answer names another reward: never shown as this one's collection.
  await expect(page.getByText(/We could not confirm the answer/)).toBeVisible();
  await expect(page.getByText('Collected. Enjoy your reward.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Collected. Enjoy your reward.')).toBeVisible();
  expect(confirms.map((entry) => entry.key)).toEqual([confirms[0]?.key, confirms[0]?.key]);
  expect(confirms.map((entry) => JSON.parse(entry.body))).toEqual([
    { token: expect.stringMatching(/^tc_/) },
    { token: expect.stringMatching(/^tc_/) },
  ]);
  const reward = await rows<{ status: string; collected_attempt_id: string }>(
    'SELECT status, collected_attempt_id FROM program_rewards WHERE id = $1',
    [rewardId],
  );
  expect(reward[0]).toEqual({ status: 'collected', collected_attempt_id: attempt.attemptId });
  const events = await rows<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_events WHERE action = 'reward.collected' AND details->>'rewardId' = $1`,
    [rewardId],
  );
  expect(events[0]?.n).toBe(1);
});
