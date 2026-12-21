import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createDb, createPool, SYNTHETIC_TENANTS } from '@tornaki/db';
import { CODE_SINK_DIR } from './paths';

/**
 * Phase 04 shopper and manager journeys on the real static export, built API and PostgreSQL (QR-03,
 * QR-04, capped-offer verification, OUT-01's review; docs/decisions/0017). The cashier's actions go
 * through the API exactly as the app sends them; the shopper opens the purchase QR's decoded claim
 * link (`/c/#t=…`) in the browser, as a phone camera would. Data: Synthetic Retailer B (Harbor Pages
 * Shop 1), prepared by the phase 04 demonstration script. These journeys reach the API as their own
 * client address behind the one trusted proxy hop the test API is configured with (production's
 * model), so the unchanged limit of 30 sign-ins per address per 10 minutes applies to them apart
 * from the earlier specs, which send no forwarded address.
 * Set CAPTURE_PHASE04=1 to refresh the screenshots.
 */
const API = 'http://localhost:4100';
const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase-04/', import.meta.url));
let demo: { programs: { id: string; name: string }[]; offerId: string };
const CLIENT = { 'x-forwarded-for': '198.51.100.204' };
/** A 1x1 PNG: synthetic proof of purchase, never a real receipt. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
/** This journey's own client address, added at the network layer (no CORS preflight changes). */
const withClient = (route: Route) => ({ ...route.request().headers(), ...CLIENT });
async function asClient(context: BrowserContext) {
  await context.route(`${API}/**`, (route) => route.continue({ headers: withClient(route) }));
}
test.beforeEach(async ({ context }) => {
  await asClient(context);
});
let cashierToken: string | null = null;
let counter = 0;
const key = () => `e2e-p04-${Date.now().toString(36)}-${(counter += 1)}`;
const program = (name: string) => demo.programs.find((entry) => entry.name === name)?.id as string;

test.beforeAll(async () => {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 4,
    applicationName: 'e2e-p04',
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
  if (process.env.CAPTURE_PHASE04 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
}

/** The cashier, as the app calls the API (one mobile sign-in for the whole file). */
async function cashier<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  if (!cashierToken) {
    const signIn = await fetch(`${API}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...CLIENT },
      body: JSON.stringify({ credential: 'fake-synthetic-cashier-b', client: 'mobile' }),
    });
    cashierToken = ((await signIn.json()) as { accessToken: string }).accessToken;
    await fetch(`${API}/v1/shops/${SHOP}/shift`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cashierToken}`, 'idempotency-key': key(), ...CLIENT },
    });
  }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${cashierToken}`,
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

async function newSale(body: Record<string, unknown>) {
  return cashier<{ sale: { id: string; version: number; reference: string }; qr: { claimUrl: string } }>(
    'POST',
    `/v1/shops/${SHOP}/sales`,
    body,
    { 'idempotency-key': key() },
  );
}

/** A shopper's outage claim through the API, as the outage page sends it. */
async function outageClaim(persona: string, purchasedAt: Date, receiptReference: string, tillId: string) {
  const signedIn = await fetch(`${API}/v1/auth/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...CLIENT },
    body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
  });
  const { accessToken } = (await signedIn.json()) as { accessToken: string };
  const response = await fetch(`${API}/v1/outage-claims`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      'idempotency-key': key(),
      ...CLIENT,
    },
    body: JSON.stringify({
      shopId: SHOP,
      purchasedAt: purchasedAt.toISOString(),
      receiptReference,
      tillId,
      evidence: { contentType: 'image/png', dataBase64: PNG },
    }),
  });
  if (!response.ok) throw new Error(`outage claim: ${await response.text()}`);
}

const beirutDate = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(at);

/** The decoded QR link, opened as a phone camera opens it (on the local static server). */
const local = (claimUrl: string) => claimUrl.replace(/^https?:\/\/[^/]+/, '');

async function signIn(page: Page, persona: string, provider = 'google') {
  await page.locator(`.provider-${provider}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(persona, { exact: true }) })
    .click();
}

function latestWhatsAppCode(e164: string): string {
  const prefix = `${e164.slice(1)}-`;
  const messages = readdirSync(CODE_SINK_DIR)
    .filter((name) => name.startsWith(prefix))
    .map(
      (name) =>
        JSON.parse(readFileSync(join(CODE_SINK_DIR, name), 'utf8')) as { code: string; deliveredAt: string },
    )
    .sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt));
  return messages.at(-1)?.code as string;
}

async function ledgerCount(saleId: string): Promise<number> {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-p04',
  });
  try {
    const { rows } = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM ledger_entries WHERE source_ref = $1',
      [saleId],
    );
    return rows[0]?.n ?? 0;
  } finally {
    await pool.end();
  }
}

async function contextPage(browser: Browser, project: string) {
  const context = await browser.newContext(
    project === 'narrow-mobile-chromium' ? { viewport: { width: 412, height: 915 } } : {},
  );
  await asClient(context);
  return { context, page: await context.newPage() };
}

test('a new shopper claims on mobile web after signing up; a lost answer is recovered; a second shopper gets nothing (QR-03, QR-04)', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English shopper journey on desktop');
  // The purchase: two coffees. The camera opens the claim link before the shopper has an account.
  const sale = await newSale({ programs: [{ programId: program('Harbor coffee card'), itemCount: 2 }] });
  await page.goto(local(sale.qr.claimUrl));
  await page.waitForURL('**/en/claim/');
  await expect(page.getByText('At Harbor Pages · Shop 1')).toBeVisible();
  await expect(page.getByText('You earn 2 in Harbor coffee card')).toBeVisible();
  // The fragment carrying the token is gone from the address bar and history.
  expect(new URL(page.url()).hash).toBe('');
  const status = await cashier<{ sale: { status: string; releasesCashier: boolean } }>(
    'GET',
    `/v1/sales/${sale.sale.id}`,
  );
  expect(status.sale).toMatchObject({ status: 'scanned', releasesCashier: true });
  await capture(page, 'claim-pending-en');

  // Sign up (the fake provider's newcomer) and come back without rescanning.
  await page.getByRole('link', { name: 'Sign in to claim' }).click();
  await signIn(page, 'Synthetic Newcomer 1');
  await page.waitForURL('**/en/claim/');
  // The first claim's answer is lost after the server committed it.
  const keys: string[] = [];
  let lost = false;
  await page.route('**/v1/claims', async (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (!lost) {
      lost = true;
      await route.fetch({ headers: withClient(route) });
      await route.abort('connectionreset');
      return;
    }
    await route.continue({ headers: withClient(route) });
  });
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect(page.getByText('We cannot reach Tornaki. Check your connection and try again.')).toBeVisible();
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor coffee card: 2 of 10');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  expect(await ledgerCount(sale.sale.id)).toBe(1);
  await capture(page, 'claim-receipt-en');

  // A second shopper scanning the same QR learns nothing about the claimant.
  const second = await contextPage(browser, info.project.name);
  await second.page.goto(local(sale.qr.claimUrl));
  await expect(second.page.getByText('This purchase was already scanned or claimed.')).toBeVisible();
  await second.context.close();

  // An exclusive program: the shopper chooses between the sharing set and the exclusive option.
  const choice = await newSale({
    currency: 'USD',
    transactionSpendMinor: 600,
    programs: [
      { programId: program('Harbor coffee card'), itemCount: 1 },
      { programId: program('Harbor points'), eligibleSpendMinor: 450 },
    ],
  });
  await page.unroute('**/v1/claims');
  await page.goto(local(choice.qr.claimUrl));
  await expect(page.getByText('Choose how this purchase counts')).toBeVisible();
  const claimButton = page.getByRole('button', { name: 'Claim my purchase' });
  await expect(claimButton).toBeDisabled();
  await page.getByLabel(/Only Harbor points/).check();
  await claimButton.click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points: 4 of 100');
  await expect(page.getByTestId('claim-receipt')).not.toContainText('Harbor coffee card');
  await capture(page, 'claim-exclusive-en');
});

test('a capped offer needs a verified WhatsApp number; approval waits for payment; the receipt follows settlement', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Capped-offer journey on desktop');
  const sale = await newSale({
    programs: [{ programId: program('Harbor coffee card'), itemCount: 1 }],
    offerId: demo.offerId,
  });
  await page.goto(local(sale.qr.claimUrl));
  await page.waitForURL('**/en/claim/');
  await expect(page.getByText(/Offer: Synthetic first coffee/)).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to claim' }).click();
  await signIn(page, 'Synthetic Customer 1');
  await page.waitForURL('**/en/claim/');
  // The cashier parks the bill while the shopper verifies.
  const scanned = await cashier<{ sale: { version: number } }>('GET', `/v1/sales/${sale.sale.id}`);
  await cashier(
    'POST',
    `/v1/sales/${sale.sale.id}/park`,
    { expectedVersion: scanned.sale.version },
    { 'idempotency-key': key() },
  );
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect(page.locator('.alert-error')).toHaveText('Verify your WhatsApp number to use this offer.');
  await page.getByLabel('Mobile number').fill('+12025550140');
  await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
  await expect(page.getByLabel('Verify and sign in')).toBeVisible();
  await expect.poll(() => latestWhatsAppCode('+12025550140') ?? '').toMatch(/^\d{6}$/);
  await page.getByLabel('Verify and sign in').fill(latestWhatsAppCode('+12025550140'));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect(page.getByTestId('claim-receipt')).toContainText(
    'Offer approved · show this screen to the cashier',
  );
  await expect(page.getByTestId('claim-receipt')).toContainText(
    'Harbor coffee card: +1 when payment is confirmed',
  );
  await capture(page, 'claim-offer-approved-en');
  const approved = await cashier<{ sale: { status: string; version: number } }>(
    'GET',
    `/v1/sales/${sale.sale.id}`,
  );
  expect(approved.sale.status).toBe('approved');
  await cashier(
    'POST',
    `/v1/sales/${sale.sale.id}/confirm-paid`,
    { expectedVersion: approved.sale.version, receiptReference: 'E2E-0001' },
    { 'idempotency-key': key() },
  );
  await expect(page.getByTestId('claim-receipt')).toContainText('Payment confirmed. Your credit is added.', {
    timeout: 15_000,
  });
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor coffee card: 1 of 10');
});

test('outage receipt in Arabic, reviewed by the shop manager; the claim page reads right to left (OUT-01 review)', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic outage journey on a narrow screen');
  // A recorded outage that has just ended (after the programs' publication); the purchase was inside it.
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-p04',
  });
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    recordDemoOutage: (db: unknown) => Promise<{ started_at: Date; restored_at: Date } | null>;
  };
  const window = await module.recordDemoOutage(createDb(pool));
  await pool.end();
  expect(window).not.toBeNull();
  const bounds = window as { started_at: Date; restored_at: Date };
  const purchased = new Date(
    Math.floor((bounds.started_at.getTime() + bounds.restored_at.getTime()) / 2000) * 1000,
  );
  const localInput = new Date(purchased.getTime() - purchased.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
  await page.goto(`/ar/sign-in/?next=${encodeURIComponent('/ar/outage/')}`);
  await signIn(page, 'Synthetic Customer 2', 'apple');
  await page.waitForURL('**/ar/outage/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByLabel('ابحث باسم المتجر أو العلامة التجارية').fill('Harbor Pages');
  await page.getByRole('radio', { name: /Harbor Pages · Shop 1/ }).check();
  await page.getByLabel('تاريخ ووقت الشراء').fill(localInput);
  await page.getByLabel('رقم الإيصال').fill('٠٠٧٧٧');
  await page.getByLabel('الصندوق (إن كان مطبوعًا على الإيصال)').fill('2');
  await page.getByLabel('صورة أو ملف PDF للإيصال (حتى 5 ميغابايت)').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64'),
  });
  await page.getByRole('button', { name: 'إرسال للمراجعة' }).click();
  await expect(page.getByText('تم الإرسال. سيراجعها مدير المتجر.')).toBeVisible();
  const own = page.getByRole('listitem').filter({ hasText: '00777' });
  await expect(own).toContainText('بانتظار المراجعة');
  await capture(page, 'outage-submitted-ar');

  // The Arabic claim page for an empty state reads right to left.
  await page.goto('/ar/claim/');
  await expect(page.locator('.signin')).toHaveAttribute('dir', 'rtl');

  // Two shoppers claim another receipt; and an online purchase of a third receipt is still open.
  await outageClaim('synthetic-customer-1', purchased, '00888', '2');
  await outageClaim('synthetic-customer-2', purchased, '00888', '2');
  const online = await newSale({
    programs: [{ programId: program('Harbor coffee card'), itemCount: 1 }],
    receiptReference: '00999',
    tillId: '2',
  });
  await outageClaim('synthetic-customer-1', purchased, '00999', '2');

  // The manager reviews it on the web dashboard and credits ordinary loyalty once.
  const manager = await contextPage(browser, info.project.name);
  await manager.page.goto(`/en/sign-in/?next=${encodeURIComponent('/en/dashboard/outage/')}`);
  await signIn(manager.page, 'Synthetic Manager B');
  await manager.page.waitForURL('**/en/dashboard/outage/');
  const card = manager.page.getByTestId('outage-claim').filter({ hasText: '00777' });
  await expect(card).toContainText('Customer: Synthetic Customer 2');
  await card.getByRole('button', { name: 'Review' }).click();
  await card.getByLabel(/Harbor coffee card/).fill('3');
  await card.getByLabel(/Harbor points/).fill('7.00');
  await card.getByLabel('Reason').fill('Matched POS receipt 00777, till 2');
  const approve = card.getByRole('button', { name: 'Approve credit' });
  await expect(approve).toBeDisabled();
  await card.getByRole('button', { name: 'Check what it earns' }).click();
  // Two ways to count the purchase: nothing is preselected, and Approve waits for the choice.
  const choice = card.getByTestId('review-options');
  await expect(choice.getByRole('radio')).toHaveCount(2);
  await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(approve).toBeDisabled();
  await choice.getByLabel('Together: Harbor coffee card (+3)').check();
  await expect(approve).toBeEnabled();
  // A changed value makes the checked options stale.
  await card.getByRole('textbox', { name: /Harbor coffee card/ }).fill('4');
  await expect(approve).toBeDisabled();
  await card.getByRole('button', { name: 'Check what it earns' }).click();
  await choice.getByLabel('Together: Harbor coffee card (+4)').check();
  await capture(manager.page, 'outage-review-choice-en');
  await approve.click();
  await expect(manager.page.getByText('Decision recorded.')).toBeVisible();
  await expect(card).toHaveCount(0);
  await manager.page.getByRole('tab', { name: 'Decided' }).click();
  await expect(card).toContainText('Approved');
  await capture(manager.page, 'outage-review-en');

  // Arabic, right to left: contested claims offer support only, and an open online purchase blocks.
  await manager.page.goto('/ar/dashboard/outage/');
  await expect(manager.page.locator('html')).toHaveAttribute('dir', 'rtl');
  const contested = manager.page.getByTestId('outage-claim').filter({ hasText: '00888' });
  await expect(contested).toHaveCount(2);
  if (beirutDate(purchased) === beirutDate(new Date())) {
    const blocked = manager.page.getByTestId('outage-claim').filter({ hasText: '00999' });
    await expect(blocked.getByTestId('online-sales')).toContainText(online.sale.reference);
    await expect(blocked.getByTestId('online-sales')).toContainText('لا تزال مفتوحة');
    await blocked.getByRole('button', { name: 'مراجعة' }).click();
    await expect(blocked.getByLabel('السبب')).toBeVisible();
    await expect(blocked.getByRole('button', { name: 'الموافقة على الرصيد' })).toHaveCount(0);
  }
  const first = contested.first();
  await expect(first).toContainText('يطالب زبون آخر بهذا الإيصال');
  await first.getByRole('button', { name: 'مراجعة' }).click();
  await expect(first.getByRole('button', { name: 'إحالة إلى الدعم' })).toBeVisible();
  await expect(first.getByRole('button', { name: 'الموافقة على الرصيد' })).toHaveCount(0);
  await expect(first.getByRole('button', { name: 'رفض', exact: true })).toHaveCount(0);
  await capture(manager.page, 'outage-review-contested-ar');
  await first.getByLabel('السبب').fill('مطالبتان بالإيصال نفسه');
  await first.getByRole('button', { name: 'إحالة إلى الدعم' }).click();
  await expect(manager.page.getByText('أُحيلت إلى الدعم. لم يُضف أي رصيد.')).toBeVisible();
  await expect(contested).toHaveCount(1);
  await manager.page.getByRole('tab', { name: 'لدى الدعم' }).click();
  await expect(contested).toHaveCount(1);
  await manager.context.close();
  await page.goto('/ar/outage/');
  await expect(own).toContainText('تمت الموافقة');
});
