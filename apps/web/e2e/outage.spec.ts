import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import { createDb, createPool, SYNTHETIC_TENANTS } from '@tornaki/db';

/**
 * Phase 04 third corrective pass (owner decision 44; docs/decisions/0020) on the real static export,
 * built API and PostgreSQL: a shopper recovers an outage claim whose answer was lost after the server
 * recorded it (P04-R01), reaches a shop beyond the former limit of 200 (P04-11), and the manager sees
 * potentially related purchases (P04-12). English on desktop, Arabic on a narrow screen. Synthetic data
 * only. These journeys use their own client address, as checkout.spec.ts does.
 * Set CAPTURE_PHASE04=1 to refresh the screenshots, E2E_LIST_DELAY_MS to answer the paged lists slowly.
 */
const API = 'http://localhost:4100';
const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase-04/web/', import.meta.url));
const CLIENT = { 'x-forwarded-for': '198.51.100.205' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const PROOF = { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') };
const HOUR = 60 * 60_000;
const SUBMIT = `${API}/v1/outage-claims`;
const LISTS = /\/outage-claims\/shops\?|\/related-purchases\?/;
const LIST_DELAY_MS = Number(process.env.E2E_LIST_DELAY_MS ?? 0);
const withClient = (route: Route) => ({ ...route.request().headers(), ...CLIENT });
const pool = createPool({
  connectionString: process.env.TEST_DATABASE_URL as string,
  max: 3,
  applicationName: 'e2e-outage',
});
let demo: { programs: { id: string; name: string }[] };
let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`.toUpperCase();

test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<typeof demo>;
  };
  demo = await module.prepareCheckoutDemo(createDb(pool));
  // A synthetic retailer with 501 active shops, two of them sharing a name in different brands.
  await pool.query(`
    WITH r AS (INSERT INTO retailers (legal_name, is_synthetic) VALUES ('Synthetic Orchard Group', true) RETURNING id),
         b AS (INSERT INTO brands (retailer_id, name) SELECT id, n FROM r, unnest(ARRAY['Orchard North', 'Orchard South']) AS n
               RETURNING id, retailer_id, name)
    INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status)
    SELECT b.retailer_id, b.id, CASE WHEN i > 499 THEN 'Orchard Corner' ELSE 'Orchard ' || lpad(i::text, 3, '0') END,
           'Asia/Beirut', 'active'
      FROM generate_series(1, 501) AS i JOIN b ON b.name = CASE WHEN i % 2 = 0 THEN 'Orchard North' ELSE 'Orchard South' END`);
});

test.afterAll(async () => {
  // Later journeys see the shops they expect.
  await pool.query(`UPDATE shops SET lifecycle_status = 'draft' WHERE name LIKE 'Orchard %'`);
  await pool.end();
});

/** Every request has these journeys' address. With a delay, a paged list is slow to answer and to redraw. */
async function prepare(context: BrowserContext) {
  await context.route(`${API}/**`, async (route) => {
    if (LIST_DELAY_MS && LISTS.test(route.request().url()))
      await new Promise((resolve) => setTimeout(resolve, LIST_DELAY_MS));
    await route.continue({ headers: withClient(route) });
  });
  if (!LIST_DELAY_MS) return;
  // React does its later work through a MessageChannel: the moments between two redraws last 50 ms longer.
  await context.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
      setTimeout(() => post.call(this, message), 50);
    };
  });
}
test.beforeEach(({ context }) => prepare(context));

async function capture(page: Page, name: string) {
  if (process.env.CAPTURE_PHASE04 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
}
async function signIn(page: Page, persona: string, provider = 'google') {
  await page.locator(`.provider-${provider}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(persona, { exact: true }) })
    .click();
}
async function recordOutage(startedAt: number, restoredAt: number): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
     VALUES ($1, $2, 'Synthetic browser outage', true, now()) RETURNING id`,
    [new Date(startedAt), new Date(restoredAt)],
  );
  return rows[0]?.id as string;
}
const localInput = (at: Date) =>
  new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
/**
 * Turns a paged list and waits until the page the API answered is the one on screen (owner decision 46,
 * P04-R04). The page number alone changes first, beside the previous page's rows or none.
 */
async function turn<Answer>(page: Page, button: Locator, shows: (answer: Answer) => Promise<void>) {
  const answered = page.waitForResponse((response) => LISTS.test(response.url()) && response.ok());
  await button.click();
  const answer = (await (await answered).json()) as Answer;
  await shows(answer);
  return answer;
}
/** The claims recorded for a receipt, with how many proofs they have. */
async function recorded(receipt: string) {
  const { rows } = await pool.query<{ shop_id: string; submit_key: string; proofs: number }>(
    `SELECT o.shop_id, o.submit_key, (SELECT count(*)::int FROM outage_evidence e WHERE e.outage_claim_id = o.id) AS proofs
       FROM outage_claims o WHERE o.receipt_reference = $1`,
    [receipt],
  );
  return rows;
}
/** What happens to each submission in turn; after the last one, everything passes. */
type Fate = (route: Route) => Promise<void>;
async function fates(page: Page, list: Fate[]) {
  const sent: { key: string; body: string }[] = [];
  await page.route(SUBMIT, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push({
      key: route.request().headers()['idempotency-key'] ?? '',
      body: route.request().postData() ?? '',
    });
    const fate = list.shift();
    await (fate ? fate(route) : route.continue({ headers: withClient(route) }));
  });
  return sent;
}
/** The server really processes the request; the browser gets something else. */
const committedThen =
  (answer: { status: number; body: string; contentType?: string } | null): Fate =>
  async (route) => {
    const real = await route.fetch({ headers: withClient(route) });
    if (!answer) return route.abort('connectionreset');
    const headers = real.headers();
    delete headers['content-length'];
    delete headers['content-encoding'];
    await route.fulfill({
      status: answer.status,
      headers: { ...headers, 'content-type': answer.contentType ?? 'text/html' },
      body: answer.body,
    });
  };

test('a claim whose answer was lost is recovered as one claim, even after 48 hours; refusals and edits start anew (P04-R01)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English recovery journey on desktop');
  const now = Date.now();
  const outageId = await recordOutage(now - 50 * HOUR, now - 47 * HOUR);
  const receipt = `R1-${unique()}`;
  await page.goto(`/en/sign-in/?next=${encodeURIComponent('/en/outage/')}`);
  await signIn(page, 'Synthetic Customer 2', 'apple');
  await page.waitForURL('**/en/outage/');
  const submit = page.getByRole('button', { name: 'Send for review' });
  const retry = page.getByRole('button', { name: 'Try again' });
  const unknown = page.getByText(/could not confirm whether your claim arrived/);

  // Nothing is sent without a shop, and Enter in the search field searches.
  await page.getByLabel('Search by shop or brand name').fill('Harbor Pages');
  await page.getByLabel('Search by shop or brand name').press('Enter');
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.getByLabel('Receipt reference').fill(receipt);
  await page.getByLabel('Date and time of purchase').fill(localInput(new Date(now - 100 * HOUR)));
  await page.getByLabel(/Photo or PDF/).setInputFiles(PROOF);
  const failures: Fate[] = [];
  const sent = await fates(page, failures);
  await submit.click();
  await expect(page.locator('.alert-error')).toHaveText('Choose the shop.');
  expect(sent).toHaveLength(0);
  await page.getByRole('radio', { name: /Harbor Pages · Shop 1/ }).check();

  // A definite refusal ends that operation: the corrected claim has a new key.
  await submit.click();
  await expect(page.getByText('No platform outage was recorded at this purchase time.')).toBeVisible();
  await page.getByLabel('Date and time of purchase').fill(localInput(new Date(now - 49 * HOUR)));

  // Lost before the server, after the commit, and answered by every kind of broken gateway.
  failures.push(
    (route) => route.abort('connectionfailed'),
    committedThen(null),
    committedThen({ status: 500, body: '{"statusCode":500}', contentType: 'application/json' }),
    committedThen({ status: 502, body: '<html>Bad gateway</html>' }),
    committedThen({ status: 503, body: '' }),
    committedThen({ status: 504, body: '<html>Gateway timeout</html>' }),
    committedThen({ status: 201, body: '' }),
    committedThen({ status: 201, body: '{"claim":{"id":"0000', contentType: 'application/json' }),
    // Stopped at the door by the session: refreshed and repeated by the client itself.
    (route) =>
      route.fulfill({
        status: 401,
        headers: {
          'access-control-allow-origin': new URL(page.url()).origin,
          'access-control-allow-credentials': 'true',
          'content-type': 'application/json',
        },
        body: '{"code":"session_expired","message":"expired"}',
      }),
    committedThen(null),
  );
  // Two submits in one instant send one request.
  await page.locator('form').evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(unknown).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(await recorded(receipt)).toHaveLength(0);
  await expect(page.getByLabel('Receipt reference')).toBeDisabled();
  await capture(page, 'outage-unknown-en');
  for (let attempt = 3; attempt <= 9; attempt += 1) {
    await retry.click();
    await expect.poll(() => sent.length).toBe(attempt);
    await expect(unknown).toBeVisible();
    await expect(retry).toBeEnabled();
  }
  // Attempt 10 meets the expired session; the client refreshes and sends attempt 11 by itself.
  await retry.click();
  await expect.poll(() => sent.length).toBe(11);
  await expect(retry).toBeEnabled();
  await expect(unknown).toBeVisible();
  // The claim that arrived is already listed, once.
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toHaveCount(1);

  // The 48 hours pass. A new claim would be refused; the retry still finds the one recorded.
  await pool.query(`UPDATE service_outages SET restored_at = $2 WHERE id = $1`, [
    outageId,
    new Date(now - 48.5 * HOUR),
  ]);
  await retry.click();
  await expect(page.getByText('Sent. The shop manager will review it.')).toBeVisible();
  await expect(unknown).toHaveCount(0);
  const attempts = sent.slice(1);
  expect(sent[0]?.key).not.toBe(attempts[0]?.key);
  expect(new Set(attempts.map((call) => call.key)).size).toBe(1);
  expect(new Set(attempts.map((call) => call.body)).size).toBe(1);
  expect(await recorded(receipt)).toEqual([{ shop_id: SHOP, submit_key: attempts[0]?.key, proofs: 1 }]);
  // The form is empty again, so another click cannot send the same claim.
  await expect(page.getByLabel('Receipt reference')).toHaveValue('');
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toHaveCount(1);
  // Nothing of it was kept in the browser.
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain(receipt);

  // Changing the details of an unresolved claim is a deliberate new operation.
  await recordOutage(now - 10 * 60_000, now - 60_000);
  const second = `R2-${unique()}`;
  await page.getByLabel('Receipt reference').fill(second);
  await page.getByLabel('Date and time of purchase').fill(localInput(new Date(now - 5 * 60_000)));
  await page.getByLabel(/Photo or PDF/).setInputFiles(PROOF);
  failures.push(committedThen({ status: 504, body: '' }));
  await submit.click();
  await expect(unknown).toBeVisible();
  await page.getByRole('button', { name: 'Change the details instead' }).click();
  await expect(page.getByText(/earlier claim is listed there if it arrived/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: second })).toHaveCount(1);
  await submit.click();
  await expect(page.getByText('You already sent this receipt.')).toBeVisible();
  expect(sent.at(-1)?.key).not.toBe(sent.at(-2)?.key);
  expect(await recorded(second)).toHaveLength(1);
});

test('Arabic: a shop beyond the former limit is reached page by page, stays chosen, and its claim is recovered (P04-11, P04-R01)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic shop journey on a narrow screen');
  const now = Date.now();
  await recordOutage(now - 10 * 60_000, now - 60_000);
  await page.goto(`/ar/sign-in/?next=${encodeURIComponent('/ar/outage/')}`);
  await signIn(page, 'Synthetic Customer 1');
  await page.waitForURL('**/ar/outage/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const radios = page.getByRole('radio');
  const search = page.getByLabel('ابحث باسم المتجر أو العلامة التجارية');
  const next = page.getByRole('button', { name: 'التالي' });
  const previous = page.getByRole('button', { name: 'السابق' });

  // The list fails to load once: the shopper retries.
  await page.route('**/v1/outage-claims/shops?*q=orchard*', (route) => route.abort(), { times: 1 });
  await search.fill('orchard');
  await expect(page.getByText('تعذّر الاتصال بـ Tornaki. تحقّق من اتصالك وحاول مجددًا.')).toBeVisible();
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(radios).toHaveCount(20);
  await expect(previous).toBeDisabled();

  // Page 12 holds shops 221 to 240. One page is on screen at a time and nothing repeats.
  const labels = radios.locator('xpath=..');
  const listed = ({ shops }: { shops: { name: string; brand: string }[] }) =>
    expect(labels).toHaveText(shops.map((shop) => `${shop.name} ${shop.brand}`));
  const seen = new Set(await labels.allInnerTexts());
  for (let index = 2; index <= 12; index += 1) {
    await turn(page, next, listed);
    await expect(page.getByText(`الصفحة ${index}`)).toBeVisible();
    await expect(radios).toHaveCount(20);
    for (const label of await labels.allInnerTexts()) seen.add(label);
  }
  expect(seen.size).toBe(240);
  await page.getByRole('radio', { name: /Orchard 230/ }).check();
  const chosen = page.getByText('المتجر المختار: Orchard 230 (Orchard North)');
  await expect(chosen).toBeVisible();
  await capture(page, 'outage-shops-ar');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The choice survives paging and another search, where two shops share a name.
  await turn(page, previous, listed);
  await expect(page.getByText('الصفحة 11')).toBeVisible();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(chosen).toBeVisible();
  await search.fill('Orchard Corner');
  await expect(radios).toHaveCount(2);
  await expect(page.getByRole('radio', { name: 'Orchard Corner Orchard North' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Orchard Corner Orchard South' })).toBeVisible();
  await expect(next).toHaveCount(0);
  await search.fill('zzz');
  await expect(page.getByText('لا يوجد متجر مطابق.')).toBeVisible();
  await expect(chosen).toBeVisible();

  const receipt = `A1-${unique()}`;
  await page.getByLabel('رقم الإيصال').fill(receipt);
  await page.getByLabel('تاريخ ووقت الشراء').fill(localInput(new Date(now - 5 * 60_000)));
  await page.getByLabel('صورة أو ملف PDF للإيصال (حتى 5 ميغابايت)').setInputFiles(PROOF);
  const sent = await fates(page, [committedThen({ status: 504, body: '<html></html>' })]);
  await page.getByRole('button', { name: 'إرسال للمراجعة' }).click();
  await expect(page.getByText(/لم نتمكن من التأكد من وصول مطالبتك/)).toBeVisible();
  await capture(page, 'outage-unknown-ar');
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(page.getByText('تم الإرسال. سيراجعها مدير المتجر.')).toBeVisible();
  expect(sent[1]).toEqual(sent[0]);
  const claims = await recorded(receipt);
  expect(claims).toHaveLength(1);
  const { rows } = await pool.query<{ name: string }>('SELECT name FROM shops WHERE id = $1', [
    claims[0]?.shop_id,
  ]);
  expect([rows[0]?.name, claims[0]?.proofs]).toEqual(['Orchard 230', 1]);
});

/** A signed-in API client, as the app calls it. */
async function apiAs(persona: string) {
  const headers = { 'content-type': 'application/json', ...CLIENT };
  const signedIn = await fetch(`${API}/v1/auth/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
  });
  const { accessToken } = (await signedIn.json()) as { accessToken: string };
  return async <T>(path: string, body: unknown): Promise<T> => {
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: {
        ...headers,
        authorization: `Bearer ${accessToken}`,
        'idempotency-key': `e2e-out-${unique()}`,
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as T;
    if (!response.ok) throw new Error(`${path}: ${JSON.stringify(payload)}`);
    return payload;
  };
}

async function relatedJourney(browser: Browser, info: { project: { name: string } }, locale: 'en' | 'ar') {
  const words = {
    en: {
      review: 'Review',
      title: 'Potentially related purchases',
      none: 'No receipt recorded',
      total: /Recorded total: .*\$6\.50/,
      state: 'Waiting for the scan',
      next: 'Next',
      retry: 'Try again',
      refer: 'Send to support',
      reason: 'Reason',
      referred: 'Sent to support. Nothing was credited.',
    },
    ar: {
      review: 'مراجعة',
      title: 'عمليات شراء قد تكون مرتبطة',
      none: 'لا إيصال مسجّل',
      total: /الإجمالي المسجّل: .*6[.,]50/,
      state: 'بانتظار المسح',
      next: 'التالي',
      retry: 'أعد المحاولة',
      refer: 'إحالة إلى الدعم',
      reason: 'السبب',
      referred: 'أُحيلت إلى الدعم. لم يُضف أي رصيد.',
    },
  }[locale];
  const now = Date.now();
  await recordOutage(now - 10 * 60_000, now - 60_000);
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`, {});
  const visits = demo.programs.find((program) => program.name === 'Harbor visits')?.id as string;
  const coffee = demo.programs.find((program) => program.name === 'Harbor coffee card')?.id as string;
  expect([visits, coffee].every(Boolean)).toBe(true);
  type Created = { sale: { id: string; reference: string } };
  const sales: Created[] = [];
  for (let index = 0; index < 11; index += 1)
    sales.push(
      await cashier<Created>(`/v1/shops/${SHOP}/sales`, {
        programs: [{ programId: coffee, itemCount: 1 }],
        ...(index === 10 ? { currency: 'USD', transactionSpendMinor: 650 } : {}),
        ...(index === 9 ? { receiptReference: '00012', tillId: '07' } : {}),
      }),
    );
  const receipt = `N-${unique()}`;
  const customer = await apiAs('synthetic-customer-1');
  await customer('/v1/outage-claims', {
    shopId: SHOP,
    purchasedAt: new Date(now - 3 * 60_000).toISOString(),
    receiptReference: receipt,
    evidence: { contentType: 'image/png', dataBase64: PNG },
  });

  const context = await browser.newContext(
    info.project.name === 'narrow-mobile-chromium' ? { viewport: { width: 412, height: 915 } } : {},
  );
  await prepare(context);
  const page = await context.newPage();
  await page.goto(`/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/dashboard/outage/`)}`);
  await signIn(page, 'Synthetic Manager B');
  await page.waitForURL(`**/${locale}/dashboard/outage/`);
  const card = page.getByTestId('outage-claim').filter({ hasText: receipt });
  await expect(card).toHaveCount(1);
  // Nothing is loaded for the queue; the review of one claim asks for its own.
  const related = card.getByTestId('related-purchases');
  await expect(related).toHaveCount(0);
  await page.route('**/related-purchases?*', (route) => route.abort(), { times: 1 });
  await card.getByRole('button', { name: words.review, exact: true }).click();
  await expect(related.getByRole('heading', { name: words.title })).toBeVisible();
  await related.getByRole('button', { name: words.retry }).click();
  const items = related.getByRole('listitem');
  await expect(items).toHaveCount(10);

  // Oldest first, so this journey's purchases are on the later pages.
  const texts: string[] = await items.allInnerTexts();
  const next = related.getByRole('button', { name: words.next });
  while (await next.isEnabled()) {
    await turn<{ purchases: { reference: string }[]; nextCursor: string | null }>(
      page,
      next,
      async ({ purchases, nextCursor }) => {
        expect(purchases.length).toBeGreaterThan(0);
        await expect(items).toContainText(purchases.map((purchase) => purchase.reference));
        await expect(next).toBeEnabled({ enabled: nextCursor !== null });
      },
    );
    texts.push(...(await items.allInnerTexts()));
  }
  const last = (index: number) =>
    texts.find((entry) => entry.includes(sales[index]?.sale.reference as string));
  for (let index = 0; index < 11; index += 1) expect(last(index)).toBeDefined();
  expect(last(0)).toContain(words.none);
  expect(last(0)).toContain(words.state);
  expect(last(9)).toMatch(/00012.*07/s);
  expect(last(10)).toMatch(words.total);
  // No shopper is named beside a purchase, and there is nothing to press but the pages.
  expect(texts.join(' ')).not.toMatch(/Synthetic (Customer|Newcomer)|\+1202/);
  await expect(related.getByRole('button')).toHaveCount(2);
  await capture(page, `outage-related-${locale}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The existing referral still works, and no purchase was changed by looking.
  await card.getByLabel(words.reason).fill('Compared with the POS');
  await card.getByRole('button', { name: words.refer }).click();
  await expect(page.getByText(words.referred)).toBeVisible();
  const { rows } = await pool.query<{ version: number; outage_claim_id: string | null }>(
    'SELECT DISTINCT version, outage_claim_id FROM sales WHERE id = ANY ($1::uuid[])',
    [sales.map((created) => created.sale.id)],
  );
  expect(rows).toEqual([{ version: 1, outage_claim_id: null }]);
  await context.close();
}

test('the manager compares potentially related purchases, in English (P04-12)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English review on desktop');
  await relatedJourney(browser, info, 'en');
});

test('the manager compares potentially related purchases, in Arabic (P04-12)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic review on a narrow screen');
  await relatedJourney(browser, info, 'ar');
});
