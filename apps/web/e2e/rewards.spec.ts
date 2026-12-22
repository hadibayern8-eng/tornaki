import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createDb, createPool, SYNTHETIC_TENANTS } from '@tornaki/db';

/**
 * Phase 05 journeys on the real static export, built API and PostgreSQL (owner decision 51; docs/decisions/0021).
 * The cashier's actions go through the API exactly as the app sends them; the customer opens the decoded
 * collection link (`/r/#t=…` → `/{locale}/collect/#t=…`) in the browser, as a phone camera would. Data:
 * Synthetic Retailer B (Harbor Pages Shop 1), prepared by the phase 04 demonstration script. Own client
 * address behind the one trusted proxy hop, so these sign-ins count apart from earlier specs.
 * Set CAPTURE_PHASE05=1 to refresh the screenshots (QR images are never captured).
 */
const API = 'http://localhost:4100';
const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase-05/', import.meta.url));
const CLIENT = { 'x-forwarded-for': '198.51.100.205' };
const withClient = (route: Route) => ({ ...route.request().headers(), ...CLIENT });
let demo: { programs: { id: string; name: string }[] };
let counter = 0;
const key = () => `e2e-p05-${Date.now().toString(36)}-${(counter += 1)}`;
const tokens = new Map<string, string>();

async function asClient(context: BrowserContext) {
  await context.route(`${API}/**`, (route) => route.continue({ headers: withClient(route) }));
}
test.beforeEach(async ({ context }) => {
  await asClient(context);
});

test.beforeAll(async () => {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 4,
    applicationName: 'e2e-p05',
  });
  try {
    const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
      prepareCheckoutDemo: (db: unknown) => Promise<typeof demo>;
    };
    demo = await module.prepareCheckoutDemo(createDb(pool));
  } finally {
    await pool.end();
  }
});

async function capture(page: Page, name: string) {
  if (process.env.CAPTURE_PHASE05 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  // Short codes are masked: even synthetic, a live code never goes into Git.
  await page.screenshot({
    path: `${SHOTS}${name}.png`,
    fullPage: true,
    mask: [page.locator('.reward-code')],
  });
}

/** A persona's API call, as the app makes it (one mobile sign-in per persona for the whole file). */
async function as<T>(
  persona: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  let token = tokens.get(persona);
  if (!token) {
    const signIn = await fetch(`${API}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...CLIENT },
      body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
    });
    token = ((await signIn.json()) as { accessToken: string }).accessToken;
    tokens.set(persona, token);
    if (persona === 'synthetic-cashier-b') {
      await fetch(`${API}/v1/shops/${SHOP}/shift`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': key(), ...CLIENT },
      });
    }
  }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...CLIENT,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json()) as T;
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(payload)}`);
  return payload;
}

const program = (name: string) => demo.programs.find((entry) => entry.name === name)?.id as string;

/** A claimed purchase of `cups` coffee cups for a customer, through the cashier, the scan and the claim. */
async function claimedPurchase(customer: string, cups: number) {
  const created = await as<{ sale: { id: string; reference: string }; qr: { claimUrl: string } }>(
    'synthetic-cashier-b',
    'POST',
    `/v1/shops/${SHOP}/sales`,
    { programs: [{ programId: program('Harbor coffee card'), itemCount: cups }] },
    { 'idempotency-key': key() },
  );
  const qrToken = created.qr.claimUrl.slice(created.qr.claimUrl.indexOf('#t=') + 3);
  const scan = await fetch(`${API}/v1/claims/scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...CLIENT },
    body: JSON.stringify({ qrToken }),
  });
  const { pendingToken } = (await scan.json()) as { pendingToken: string };
  await as(customer, 'POST', '/v1/claims', { pendingToken }, { 'idempotency-key': key() });
  return created.sale;
}

async function signIn(page: Page, persona: string) {
  await page.locator('.provider-google').click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(persona, { exact: true }) })
    .click();
}

async function confirmMfaIfAsked(page: Page) {
  const dialog = page.locator('dialog.modal');
  await page.waitForTimeout(500);
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('input').fill('000000');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
  }
}

test('customer (Arabic, phone): wallet, short code, collection confirmed once from the camera link', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Customer journey on a phone-sized screen');
  test.slow();
  await claimedPurchase('synthetic-customer-1', 10);
  const confirms: number[] = [];
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === '/v1/collections/confirm') confirms.push(response.status());
  });
  await page.goto(`/ar/sign-in/?next=${encodeURIComponent('/ar/account/')}`);
  await signIn(page, 'Synthetic Customer 1');
  await page.waitForURL('**/ar/account/**');
  await expect(page.getByRole('heading', { name: 'محفظة الولاء الخاصة بك' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'جاهزة للاستلام' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  // The Harbor coffee card reward (other journeys may leave this customer more rewards).
  await page
    .getByTestId('wallet-reward')
    .filter({ hasText: 'Harbor coffee card' })
    .getByRole('button', { name: 'إظهار رمز الاستلام' })
    .click();
  const code = (await page.locator('.reward-code bdi').innerText()).trim();
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  await capture(page, 'customer-code-ar');

  // The cashier verifies the code and shows the QR (as the app does).
  const attempt = await as<{ attemptId: string }>(
    'synthetic-cashier-b',
    'POST',
    `/v1/shops/${SHOP}/reward-collections`,
    { code },
    {
      'idempotency-key': key(),
    },
  );
  const issued = await as<{ qr: { url: string } }>(
    'synthetic-cashier-b',
    'POST',
    `/v1/reward-collections/${attempt.attemptId}/qr`,
    undefined,
    {
      'idempotency-key': key(),
    },
  );
  const link = issued.qr.url.replace(/^https?:\/\/[^/]+/, '');
  expect(link).toMatch(/^\/r\/#t=tc_/);
  await page.goto(link.replace('/r/', '/ar/collect/'));
  // The token left the address bar at once.
  await expect(page).toHaveURL(/\/ar\/collect\/$/);
  await expect(page.getByText('هل استلمت Free coffee')).toBeVisible();
  await expect(page.getByText(/هذا الرمز صالح لمدة/)).toBeVisible();
  await capture(page, 'collect-confirm-ar');
  await page.getByRole('button', { name: 'نعم، استلمتها' }).dblclick();
  await expect(page.getByText('تم الاستلام. استمتع بمكافأتك.')).toBeVisible();
  await capture(page, 'collect-done-ar');
  expect(confirms).toEqual([200]);
  // The cashier sees it collected.
  const after = await as<{ status: string }>(
    'synthetic-cashier-b',
    'GET',
    `/v1/reward-collections/${attempt.attemptId}`,
  );
  expect(after.status).toBe('confirmed');
});

test('manager (English, desktop): find a purchase, record a return and see the change and the review', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Manager journey on desktop');
  test.slow();
  const sale = await claimedPurchase('synthetic-customer-2', 3);
  const posts: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/returns'))
      posts.push(request.postDataJSON());
  });
  await page.goto(`/en/sign-in/?next=${encodeURIComponent('/en/dashboard/returns/')}`);
  await signIn(page, 'Synthetic Manager B');
  await page.waitForURL('**/en/dashboard/returns/**');
  await expect(page.getByRole('heading', { name: 'Returns and corrections' })).toBeVisible();
  await page.getByLabel('Tornaki reference').fill(sale.reference.toLowerCase());
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: new RegExp(`Purchase ${sale.reference}`) }).click();
  await expect(page.getByText(/Bought 3 · returned 0 · remaining 3 · credits 3/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Synthetic Customer 2');
  await page.getByLabel(/Harbor coffee card: Items returned/).fill('1');
  await page.getByLabel('Reason (required)').fill('One cup returned unopened');
  await capture(page, 'manager-return-en');
  await page.getByRole('button', { name: 'Record return' }).click();
  await expect(page.getByText('Recorded.')).toBeVisible();
  await expect(page.getByText(/Bought 3 · returned 1 · remaining 2 · credits 2/)).toBeVisible();
  await expect(page.getByText('Harbor coffee card: 3 → 2')).toBeVisible();
  expect(posts).toEqual([
    {
      reason: 'One cup returned unopened',
      returned: { programs: [{ programId: program('Harbor coffee card'), itemCount: 1 }] },
    },
  ]);
  await capture(page, 'manager-return-recorded-en');
  // The rewards desk opens for the same shop.
  await page.goto('/en/dashboard/rewards/');
  await expect(page.getByRole('heading', { name: 'Reward reviews and complaints' })).toBeVisible();
  await expect(
    page.getByText('The customer’s identity is not shown. Messages go through Tornaki.'),
  ).toBeVisible();
});

test('support (English, desktop): an escalated complaint, a masked phone, an upheld decision', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Support console journey on desktop');
  test.slow();
  // Customer 2 completes the card and reports a refusal, then escalates it to support.
  await claimedPurchase('synthetic-customer-2', 10);
  const wallet = await as<{ rewards: { id: string; state: string }[] }>(
    'synthetic-customer-2',
    'GET',
    '/v1/me/wallet',
  );
  const reward = wallet.rewards.find((entry) => entry.state === 'available') as { id: string };
  const complaint = await as<{ id: string; reference: string }>(
    'synthetic-customer-2',
    'POST',
    `/v1/me/rewards/${reward.id}/complaints`,
    { shopId: SHOP, description: 'The cashier refused my free coffee.' },
    { 'idempotency-key': key() },
  );
  await as('synthetic-customer-2', 'POST', `/v1/me/complaints/${complaint.id}/escalation`, undefined, {
    'idempotency-key': key(),
  });
  await page.goto(`/en/sign-in/?next=${encodeURIComponent('/en/admin/support/')}`);
  await signIn(page, 'Synthetic Support Agent');
  await page.waitForURL('**/en/admin/support/**');
  await confirmMfaIfAsked(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Reward complaints' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(complaint.reference) }).click();
  await expect(page.getByText(/Customer phone \(masked\)/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('+12025550102');
  await page.getByLabel('Reason (required)').fill('Earned and refused in error');
  await capture(page, 'support-case-en');
  await page.getByRole('button', { name: 'Uphold' }).click();
  await expect(page.getByText('Upheld', { exact: true })).toBeVisible();
  const seen = await as<{ status: string }>(
    'synthetic-customer-2',
    'GET',
    `/v1/me/complaints/${complaint.id}`,
  );
  expect(seen.status).toBe('upheld');
});
