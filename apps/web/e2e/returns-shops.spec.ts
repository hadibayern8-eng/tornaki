import { expect, test, type Page, type Route } from '@playwright/test';
import { createDb, SYNTHETIC_TENANTS } from '@tornaki/db';
import {
  SHOP,
  after,
  apiAs,
  closeDb,
  committedThenLost,
  db,
  gate,
  openAs,
  ownAddress,
  rows,
  withClient,
  type Fate,
} from './journeys';
import { openPurchase, progress, purchaseOfFive, stampCard, stored } from './returns-fixtures';

/**
 * Owner decision 55, P05-22, on the real static export, the built API and PostgreSQL: a manager of two
 * shops changes shop on the returns screen. Without a change in flight or without a result, the change of
 * shop clears the earlier shop's purchase, search results, form and messages, loads the new shop's
 * history, and no answer to an earlier shop or read replaces what the new shop shows. With a change in
 * flight or without a confirmed result, the shop cannot be changed, even by a change event sent to the
 * selector directly, and Try again sends only the original request (decision 54, P05-19). Switching alone
 * stores nothing. The second shop is a synthetic draft shop of Retailer B with a temporary manager
 * assignment for Synthetic Manager B, removed after the file; answers are held back by the browser's
 * network layer; stored effects are read from the database.
 */
const B = SYNTHETIC_TENANTS.retailerB;
const SHOP_2 = '00000000-0000-4000-8000-0000000c0055';
const SHOP_2_NAME = 'Harbor Pages · Shop 2';
const SHOP_1_NAME = 'Harbor Pages · Shop 1';
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };
const MANAGER_B = '00000000-0000-4000-8000-0000000d000f';
/** A shop of Retailer A, where Synthetic Manager B holds no role. */
const FOREIGN_SHOP = SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.one.id;

test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<unknown>;
  };
  await module.prepareCheckoutDemo(createDb(db()));
  await db().query(
    `INSERT INTO shops (id, retailer_id, brand_id, name, time_zone, lifecycle_status)
     VALUES ($1, $2, $3, $4, 'Asia/Beirut', 'draft') ON CONFLICT (id) DO NOTHING`,
    [SHOP_2, B.id, B.brands.harborPages.id, SHOP_2_NAME],
  );
  await db().query(
    `INSERT INTO role_assignments (user_id, role, retailer_id, shop_id, granted_at)
     VALUES ($1, 'manager', $2, $3, now()) ON CONFLICT DO NOTHING`,
    [MANAGER_B, B.id, SHOP_2],
  );
});
test.afterAll(async () => {
  await db().query('DELETE FROM role_assignments WHERE user_id = $1 AND shop_id = $2', [MANAGER_B, SHOP_2]);
  await closeDb();
});
test.beforeEach(({ context }) => ownAddress(context));

interface Seen {
  url: string;
  key: string;
  body: string;
}
/** Requests of one method matching `url`, in order, each meeting its fate; the rest pass. */
async function watch(page: Page, method: string, url: RegExp, list: Fate[] = []) {
  const seen: Seen[] = [];
  await page.route(url, async (route: Route) => {
    const request = route.request();
    if (request.method() !== method) return route.fallback();
    seen.push({
      url: request.url(),
      key: request.headers()['idempotency-key'] ?? '',
      body: request.postData() ?? '',
    });
    const fate = list.shift();
    await (fate ? fate(route) : route.continue({ headers: withClient(route) }));
  });
  return seen;
}

const SEARCHES = /\/v1\/shops\/[^/]+\/purchases\?/;
const DETAILS = /\/v1\/shops\/[^/]+\/purchases\/sale\/[^/?]+$/;
const RETURNS = /\/v1\/shops\/[^/]+\/purchases\/sale\/[^/]+\/returns$/;

/** Every stored effect a return or correction could have on these purchases and their program. */
async function effects(programId: string, saleIds: string[]) {
  const n = async (text: string, values: unknown[]) => (await rows<{ n: number }>(text, values))[0]?.n ?? 0;
  return {
    changes: await n('SELECT count(*)::int AS n FROM purchase_changes WHERE sale_id = ANY($1::uuid[])', [
      saleIds,
    ]),
    ledger: await n('SELECT count(*)::int AS n FROM ledger_entries WHERE program_id = $1', [programId]),
    rewards: await n('SELECT count(*)::int AS n FROM program_rewards WHERE program_id = $1', [programId]),
    progress: await progress(programId),
    audits: await n(
      `SELECT count(*)::int AS n FROM audit_events WHERE action LIKE 'purchase.%' AND details->>'purchaseId' = ANY($1::text[])`,
      [saleIds],
    ),
  };
}

const shopSelect = (page: Page, locale: 'en' | 'ar' = 'en') =>
  page.getByRole('combobox', { name: locale === 'en' ? 'Shop' : 'المتجر', exact: true });

/** A change event sent to the selector itself, as if it were enabled: only its handler can refuse it. */
async function forceShop(page: Page, shopId: string) {
  await shopSelect(page).evaluate((element, value) => {
    const select = element as HTMLSelectElement;
    select.disabled = false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, shopId);
}

test('manager of two shops: changing shop clears the purchase, results, form and messages; late answers from the earlier shop are ignored; nothing is stored (P05-22)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const programId = await stampCard();
  const first = await purchaseOfFive(programId);
  const second = await purchaseOfFive(programId);
  const before = await effects(programId, [first.id, second.id]);
  const searchGate = gate();
  const rapidGate = gate();
  const detailGate = gate();
  const rapidDetailGate = gate();
  const pass: Fate = (route) => route.continue({ headers: withClient(route) });
  // The fifth and ninth searches and the third and fifth purchase reads are answered only when released.
  const held = await watch(page, 'GET', SEARCHES, [
    pass,
    pass,
    pass,
    pass,
    after(searchGate.until),
    pass,
    pass,
    pass,
    after(rapidGate.until),
  ]);
  const heldDetails = await watch(page, 'GET', DETAILS, [
    pass,
    pass,
    after(detailGate.until),
    pass,
    after(rapidDetailGate.until),
  ]);

  await openAs(page, MANAGER, '/en/dashboard/returns/');
  const select = shopSelect(page);
  await expect(select).toBeVisible();
  await expect(select.locator('option')).toHaveText([SHOP_1_NAME, SHOP_2_NAME]);
  await expect(select).toHaveValue(SHOP);
  const reference = page.getByLabel('Tornaki reference');
  const firstResult = page.getByRole('button', { name: new RegExp(`Purchase ${first.reference}`) });
  const secondResult = page.getByRole('button', { name: new RegExp(`Purchase ${second.reference}`) });
  const heading = (ref: string) => page.getByRole('heading', { name: `Purchase ${ref}` });

  // Scenario 3: search results disappear with the shop.
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(firstResult).toBeVisible();
  await select.selectOption(SHOP_2);
  await expect(firstResult).toHaveCount(0);
  await expect(reference).toHaveValue('');
  await expect(page.getByText('No activity at this shop yet.')).toBeVisible();

  // A refusal shown for the earlier shop goes with it.
  await select.selectOption(SHOP);
  await page.getByLabel('POS receipt reference').fill('!!');
  await page.getByLabel('Business date', { exact: true }).fill('2026-12-01');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('Check the receipt reference.')).toBeVisible();
  await select.selectOption(SHOP_2);
  await expect(page.getByText('Check the receipt reference.')).toHaveCount(0);
  await expect(page.getByLabel('POS receipt reference')).toHaveValue('');

  // Scenarios 1 and 2: the open purchase and everything typed for it disappear with the shop.
  await select.selectOption(SHOP);
  await openPurchase(page, 'en', first.reference);
  await expect(heading(first.reference)).toBeVisible();
  await page.getByLabel(/Items returned/).fill('2');
  await page.getByLabel('Reason (required)').fill('Typed for Shop 1');
  await page.getByLabel('POS return or refund reference').fill('POS-SHOP1');
  await page.getByLabel(/POS till/).fill('T1');
  await select.selectOption(SHOP_2);
  await expect(heading(first.reference)).toHaveCount(0);
  await expect(page.getByLabel(/Items returned/)).toHaveCount(0);
  await expect(page.getByLabel('Reason (required)')).toHaveCount(0);
  await expect(page.getByText('No activity at this shop yet.')).toBeVisible();
  await select.selectOption(SHOP);
  await expect(heading(first.reference)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Shop history' })).toBeVisible();
  await openPurchase(page, 'en', first.reference);
  // The same purchase opened again starts empty: nothing typed for it earlier is kept.
  await expect(page.getByLabel(/Items returned/)).toHaveValue('');
  await expect(page.getByLabel('Reason (required)')).toHaveValue('');
  await expect(page.getByLabel('POS return or refund reference')).toHaveValue('');
  await expect(page.getByLabel(/POS till/)).toHaveValue('');
  await select.selectOption(SHOP_2);
  expect(await effects(programId, [first.id, second.id])).toEqual(before);

  // Scenario 4: a Shop 1 search answered after Shop 2 became active is ignored.
  await select.selectOption(SHOP);
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect.poll(() => held.length).toBe(5);
  expect(held[4]?.url).toContain(`/v1/shops/${SHOP}/purchases?`);
  await select.selectOption(SHOP_2);
  const late = page.waitForResponse((response) => response.url() === held[4]?.url);
  searchGate.open();
  await late;
  // Shop 2's own search, afterwards: the server finds nothing of Shop 1 there.
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No purchase of this shop matches.')).toBeVisible();
  await expect(firstResult).toHaveCount(0);

  // Scenario 5: a Shop 1 purchase read answered after Shop 2 became active is ignored.
  await select.selectOption(SHOP);
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await firstResult.click();
  await expect.poll(() => heldDetails.length).toBe(3);
  expect(heldDetails[2]?.url).toContain(`/v1/shops/${SHOP}/purchases/sale/${first.id}`);
  await select.selectOption(SHOP_2);
  const lateDetail = page.waitForResponse((response) => response.url() === heldDetails[2]?.url);
  detailGate.open();
  await lateDetail;
  await reference.fill('NO-SUCH');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No purchase of this shop matches.')).toBeVisible();
  await expect(heading(first.reference)).toHaveCount(0);
  await expect(page.getByText('No activity at this shop yet.')).toBeVisible();

  // Scenario 6: Shop 1, Shop 2, Shop 1 again. The first visit's answers cannot replace the current ones.
  await select.selectOption(SHOP);
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect.poll(() => held.length).toBe(9);
  expect(held[8]?.url).toContain(`/v1/shops/${SHOP}/purchases?`);
  await select.selectOption(SHOP_2);
  await select.selectOption(SHOP);
  await reference.fill(second.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(secondResult).toBeVisible();
  const lateRapid = page.waitForResponse((response) => response.url() === held[8]?.url);
  rapidGate.open();
  await lateRapid;
  await secondResult.click();
  await expect(heading(second.reference)).toBeVisible();
  await expect(heading(first.reference)).toHaveCount(0);
  // A purchase read from the first visit, answered during the second, is ignored too.
  await select.selectOption(SHOP_2);
  await select.selectOption(SHOP);
  await reference.fill(first.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await firstResult.click();
  await expect.poll(() => heldDetails.length).toBe(5);
  await select.selectOption(SHOP_2);
  await select.selectOption(SHOP);
  const lateRapidDetail = page.waitForResponse((response) => response.url() === heldDetails[4]?.url);
  rapidDetailGate.open();
  await lateRapidDetail;
  await reference.fill(second.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(secondResult).toBeVisible();
  await expect(heading(first.reference)).toHaveCount(0);
  await expect(firstResult).toHaveCount(0);

  // Switching alone stored nothing: no change, ledger entry, reward, progress or purchase event.
  expect(await effects(programId, [first.id, second.id])).toEqual(before);
});

test('manager of two shops: the shop cannot change while a return is in flight or without a confirmed result; Try again sends the same request; a confirmed return frees the selector (P05-22)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  const late = gate();
  const posts = await watch(page, 'POST', RETURNS, [after(late.until), committedThenLost]);
  await openAs(page, MANAGER, '/en/dashboard/returns/');
  const select = shopSelect(page);
  const heading = page.getByRole('heading', { name: `Purchase ${sale.reference}` });
  await openPurchase(page, 'en', sale.reference);

  // Scenario 7: a return in flight. The selector is disabled and its handler refuses a change event.
  await page.getByLabel(/Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('In flight');
  await page.getByRole('button', { name: 'Record return' }).last().click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(select).toBeDisabled();
  await forceShop(page, SHOP_2);
  await expect(heading).toBeVisible();
  await expect(select).toHaveValue(SHOP);
  await expect(page.getByText('No activity at this shop yet.')).toHaveCount(0);
  late.open();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 5 · returned 1 · remaining 4/)).toBeVisible();

  // Scenario 8: a return whose answer was lost after the server committed it.
  await page.getByLabel(/Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('Answer lost');
  await page.getByRole('button', { name: 'Record return' }).last().click();
  await expect(page.getByTestId('returns-held')).toBeVisible();
  await expect(select).toBeDisabled();
  await forceShop(page, SHOP_2);
  await expect(heading).toBeVisible();
  await expect(select).toHaveValue(SHOP);
  await expect(page.getByTestId('returns-held')).toBeVisible();
  await expect(page.getByLabel(/Items returned/)).toHaveValue('1');
  await expect(page.getByLabel('Reason (required)')).toHaveValue('Answer lost');

  // Scenario 9: Try again sends the same key, body, purchase and shop; the server answers what it recorded.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 5 · returned 2 · remaining 3/)).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toEqual(posts[1]);
  expect(posts[1]?.url).toContain(`/v1/shops/${SHOP}/purchases/sale/${sale.id}/returns`);
  const result = await stored(sale.id);
  expect(result.changes.map((change) => change.operation_key)).toEqual([posts[0]?.key, posts[1]?.key]);
  expect(result.ledger).toBe(2);
  expect(await progress(programId)).toBe(3);

  // Scenario 10: after a confirmed result the shop can change, and the purchase and notice go with it.
  await expect(select).toBeEnabled();
  await select.selectOption(SHOP_2);
  await expect(heading).toHaveCount(0);
  await expect(page.getByText('Recorded.')).toHaveCount(0);
  await expect(page.getByText('No activity at this shop yet.')).toBeVisible();
  // Nothing more was sent or stored by the change of shop.
  expect(posts).toHaveLength(3);
  expect((await stored(sale.id)).changes).toHaveLength(2);
});

test('server protection is unchanged: another retailer shop is refused, and a purchase sent with another shop of the same manager is not found; nothing is stored (P05-22, scenario 11)', async () => {
  test.skip(test.info().project.name !== 'desktop-chromium', 'API check, once');
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  const before = await effects(programId, [sale.id]);
  const manager = await apiAs('synthetic-manager-b');
  await expect(
    manager(`/v1/shops/${FOREIGN_SHOP}/purchases?reference=${sale.reference}`, undefined, 'GET'),
  ).rejects.toThrow(/"code":"forbidden"/);
  await expect(
    manager(`/v1/shops/${FOREIGN_SHOP}/purchases/sale/${sale.id}/returns`, {
      reason: 'Wrong shop',
      returned: { programs: [{ programId, itemCount: 1 }] },
    }),
  ).rejects.toThrow(/"code":"forbidden"/);
  // The manager's own second shop with the first shop's purchase: one shop's ID with another's purchase.
  await expect(manager(`/v1/shops/${SHOP_2}/purchases/sale/${sale.id}`, undefined, 'GET')).rejects.toThrow(
    /"code":"purchase_not_found"/,
  );
  await expect(
    manager(`/v1/shops/${SHOP_2}/purchases/sale/${sale.id}/returns`, {
      reason: 'Mixed shop and purchase',
      returned: { programs: [{ programId, itemCount: 1 }] },
    }),
  ).rejects.toThrow(/"code":"purchase_not_found"/);
  const found = await manager<{ purchases: unknown[] }>(
    `/v1/shops/${SHOP_2}/purchases?reference=${sale.reference}`,
    undefined,
    'GET',
  );
  expect(found.purchases).toEqual([]);
  expect(await effects(programId, [sale.id])).toEqual(before);
});

test('manager of two shops (Arabic): changing shop clears the purchase and its form; a late purchase read is ignored (P05-22)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic manager journey on a phone-sized screen');
  test.slow();
  const programId = await stampCard();
  const sale = await purchaseOfFive(programId);
  const before = await effects(programId, [sale.id]);
  const detailGate = gate();
  const details = await watch(page, 'GET', DETAILS, [
    (route) => route.continue({ headers: withClient(route) }),
    after(detailGate.until),
  ]);
  await openAs(page, MANAGER, '/ar/dashboard/returns/');
  const select = shopSelect(page, 'ar');
  const heading = page.getByRole('heading', { name: `عملية الشراء ${sale.reference}` });
  await openPurchase(page, 'ar', sale.reference);
  await expect(heading).toBeVisible();
  await page.getByLabel(/القطع المرتجعة/).fill('٢');
  await page.getByLabel('السبب (مطلوب)').fill('كُتب للمتجر الأول');
  await select.selectOption(SHOP_2);
  await expect(heading).toHaveCount(0);
  await expect(page.getByLabel(/القطع المرتجعة/)).toHaveCount(0);
  await expect(page.getByText('لا نشاط في هذا المتجر بعد.')).toBeVisible();
  await expect(page.getByLabel('مرجع Tornaki')).toHaveValue('');

  await select.selectOption(SHOP);
  await page.getByLabel('مرجع Tornaki').fill(sale.reference);
  await page.getByRole('button', { name: 'بحث' }).click();
  await page.getByRole('button', { name: new RegExp(`عملية الشراء ${sale.reference}`) }).click();
  await expect.poll(() => details.length).toBe(2);
  await select.selectOption(SHOP_2);
  const late = page.waitForResponse((response) => response.url() === details[1]?.url);
  detailGate.open();
  await late;
  await page.getByLabel('مرجع Tornaki').fill(sale.reference);
  await page.getByRole('button', { name: 'بحث' }).click();
  await expect(page.getByText('لا توجد عملية شراء مطابقة في هذا المتجر.')).toBeVisible();
  await expect(heading).toHaveCount(0);
  expect(await effects(programId, [sale.id])).toEqual(before);
});
