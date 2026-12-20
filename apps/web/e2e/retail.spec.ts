import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createPool } from '@tornaki/db';

/**
 * Retailer and reviewer journeys (UX-01 for phase 02): an English-speaking owner registers,
 * chooses a plan, submits evidence, adds a brand and a shop; an Arabic-speaking reviewer
 * approves the cases in RTL; the owner pays through the synthetic hosted checkout and the
 * subscription becomes active only after the server confirms the payment with the provider.
 * Owner decision 40 (MI-05): the shop's map pin is read strictly; refused coordinates are explained
 * in English and Arabic and never sent. Set CAPTURE_MI05=1 to refresh the screenshots.
 */
const PDF = Buffer.from('%PDF-1.4\n% synthetic e2e document\n%%EOF\n');
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/coordinate-input/', import.meta.url));

const query = async <T extends object>(sql: string, values: unknown[]): Promise<T[]> => {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-mi05',
  });
  try {
    return (await pool.query<T>(sql, values)).rows;
  } finally {
    await pool.end();
  }
};

/** The stored pins of a retailer's shops, as PostgreSQL text (`numeric(9, 6)`). */
const storedPins = (legalName: string) =>
  query<{ lat: string; lng: string }>(
    `SELECT s.latitude::text AS lat, s.longitude::text AS lng
       FROM shops s JOIN retailers r ON r.id = s.retailer_id
      WHERE r.legal_name = $1 ORDER BY s.created_at`,
    [legalName],
  );

/** The journey's retailer: the same applicant owns one per browser project, so pages name it. */
const retailerIdOf = async (legalName: string) =>
  (await query<{ id: string }>('SELECT id FROM retailers WHERE legal_name = $1', [legalName]))[0]
    ?.id as string;

/** Every add-a-shop request the page sends, with its body and response status. */
function recordShopRequests(page: Page) {
  const sent: { latitude: unknown; longitude: unknown }[] = [];
  const statuses: number[] = [];
  const isShopPost = (url: string, method: string) =>
    method === 'POST' && /^\/v1\/retailers\/[^/]+\/shops$/.test(new URL(url).pathname);
  page.on('request', (request) => {
    if (isShopPost(request.url(), request.method())) sent.push(request.postDataJSON());
  });
  page.on('response', (response) => {
    if (isShopPost(response.url(), response.request().method())) statuses.push(response.status());
  });
  return { sent, statuses };
}

async function signIn(page: Page, locale: 'en' | 'ar', persona: string, next: string) {
  await page.goto(`/${locale}/sign-in/?next=${encodeURIComponent(next)}`);
  await page.locator('.provider-google').click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(persona, { exact: true }) })
    .click();
  await page.waitForURL(`**${next}**`);
}

/** Owner and staff actions ask for the second factor once per session. */
async function confirmMfaIfAsked(page: Page) {
  const dialog = page.locator('dialog.modal');
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('input').fill('000000');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
  }
}

async function withMfa(page: Page, action: () => Promise<void>) {
  await action();
  await page.waitForTimeout(300);
  await confirmMfaIfAsked(page);
}

test('owner onboarding, Arabic review and confirmed payment', async ({ browser }, info) => {
  test.slow();
  const name = `E2E Retail ${info.project.name} ${Date.now()}`;
  const owner = await browser.newPage();
  await signIn(owner, 'en', 'Synthetic Applicant 1', '/en/register/');
  await owner.getByLabel('Registered business name').fill(name);
  await owner.getByLabel('Billing email').fill('billing@e2e.example.invalid');
  await expect(owner.getByText('Billing and shop activation are available in this country.')).toBeVisible();
  await owner.getByRole('button', { name: 'Create account' }).click();
  await owner.waitForURL('**/en/dashboard/subscription/**');

  // Plan first: nothing is charged before the first approval.
  await expect(owner.getByText('Nothing is charged now.')).toBeVisible();
  // Revision R5: the first term starts on the day the payment is confirmed, not at approval.
  await expect(owner.getByText('your first term starts on the day it is confirmed')).toBeVisible();
  await owner.locator('#choice-plan').selectOption('basic');
  await owner.locator('#choice-term').selectOption('12');
  await withMfa(owner, () => owner.getByRole('button', { name: 'Save' }).click());
  await expect(owner.getByText('Waiting for your first shop approval')).toBeVisible();

  // Evidence, brand and shop.
  await owner.getByRole('link', { name: 'Brands and shops' }).click();
  const business = owner.getByRole('region', { name: 'Business verification' });
  for (let index = 0; index < 3; index += 1) {
    await business
      .locator('input[type="file"]')
      .nth(index)
      .setInputFiles({ name: 'doc.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(business.getByText('Ready')).toHaveCount(index + 1);
  }
  await business.getByRole('button', { name: 'Submit for review' }).click();
  await expect(business.getByText('Pending review')).toBeVisible();
  await owner.getByLabel('Brand name').fill('E2E Bakery');
  await owner.getByRole('button', { name: 'Add a brand' }).click();
  const brand = owner.getByRole('region', { name: 'Brand verification · E2E Bakery' });
  await brand.getByRole('button', { name: 'Submit for review' }).click();
  await expect(brand.getByText('Pending review')).toBeVisible();
  await owner.getByLabel('Shop name').fill('E2E Bakery · Hamra');
  await owner.getByLabel('Street address').fill('1 Synthetic Street');
  await owner.getByLabel('City', { exact: true }).fill('Beirut');

  // Owner decision 40 (MI-05): the map pin. Left-to-right text fields with a hint; refused values
  // are explained beside the field, marked invalid, and no request is sent. A blank pin is never 0.
  const shot = async (page: Page, file: string) => {
    if (process.env.CAPTURE_MI05 !== '1' || info.project.name !== 'desktop-chromium') return;
    mkdirSync(SHOTS, { recursive: true });
    await page
      .locator('form', { has: page.locator('#shop-latitude') })
      .screenshot({ path: `${SHOTS}${file}.png` });
  };
  const shopRequests = recordShopRequests(owner);
  const latitude = owner.getByLabel('Map pin latitude');
  const longitude = owner.getByLabel('Map pin longitude');
  const addShop = owner.getByRole('button', { name: 'Add a shop' });
  for (const input of [latitude, longitude]) {
    await expect(input).toHaveAttribute('type', 'text');
    await expect(input).toHaveAttribute('dir', 'ltr');
  }
  await expect(owner.getByText(/Decimal degrees from -90 to 90, for example ⁦33\.8938⁩/)).toBeVisible();
  await expect(owner.getByText(/Decimal degrees from -180 to 180, for example ⁦35\.5018⁩/)).toBeVisible();
  const malformed =
    'Use digits with an optional leading minus sign and one point for decimals. No commas, spaces, letters or exponents.';
  await addShop.click();
  await expect(owner.getByText('Enter this coordinate.')).toHaveCount(2);
  await expect(latitude).toHaveAttribute('aria-invalid', 'true');
  await shot(owner, 'en-blank-refused');
  await longitude.fill('35.5018');
  for (const [typed, message] of [
    ['1e1', malformed],
    ['0x10', malformed],
    ['33,89', malformed],
    ['-', malformed],
    ['33.', malformed],
    ['33.12345678', 'Use at most 6 decimal places.'],
    ['90.000001', 'Latitude must be from -90 to 90.'],
    ['  ', 'Enter this coordinate.'],
  ] as const) {
    await latitude.fill(typed);
    await addShop.click();
    await expect(owner.getByText(message, { exact: true })).toBeVisible();
    await expect(latitude).toHaveAttribute('aria-invalid', 'true');
    expect(await latitude.evaluate((input: HTMLInputElement) => input.validity.customError)).toBe(true);
    await expect(latitude).toHaveValue(typed);
    if (typed === '0x10') await shot(owner, 'en-hexadecimal-refused');
  }
  await longitude.fill('180.000001');
  await expect(owner.getByText('Longitude must be from -180 to 180.')).toBeVisible();
  await owner.waitForTimeout(300);
  expect(shopRequests.sent).toEqual([]);
  expect(await storedPins(name)).toEqual([]);

  // A valid pin is sent as exact decimal degrees and stored at the column's six places.
  await latitude.fill('33.8938');
  await longitude.fill('35.5018');
  await expect(owner.locator('#shop-latitude-error, #shop-longitude-error')).toHaveCount(0);
  // Owner decision 42: whether the POS can suspend a bill, not confirmed unless the owner says so.
  await expect(owner.locator('#shop-posParking')).toHaveValue('unknown');
  await owner.locator('#shop-posParking').selectOption('unsupported');
  await addShop.click();
  await expect.poll(() => shopRequests.statuses.length).toBe(1);
  expect(shopRequests.statuses).toEqual([201]);
  expect(shopRequests.sent[0]).toMatchObject({
    latitude: 33.8938,
    longitude: 35.5018,
    posParking: 'unsupported',
  });
  const posParking = owner.locator('select[id^="pos-parking-"]');
  await expect(posParking).toHaveValue('unsupported');
  await posParking.selectOption('supported');
  await owner.getByRole('button', { name: 'Save the POS setting' }).click();
  await expect(owner.getByText('POS setting saved.')).toBeVisible();
  await owner.reload();
  await expect(posParking).toHaveValue('supported');
  const shop = owner.getByRole('region', { name: 'Location verification · E2E Bakery · Hamra' });
  await shop
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'lease.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(shop.getByText('Ready')).toBeVisible();
  await shop.getByRole('button', { name: 'Submit for review' }).click();
  await expect(shop.getByText('Pending review')).toBeVisible();
  expect(await storedPins(name)).toEqual([{ lat: '33.893800', lng: '35.501800' }]);

  // The same pin form in Arabic, right to left: Arabic messages, Arabic-Indic digits accepted and
  // shown in Western digits. The included slot is used, so the API answers shop_slot_required after
  // its schema accepted the body: nothing is created.
  const retailerQuery = `?retailer=${await retailerIdOf(name)}`;
  await owner.goto(`/ar/dashboard/shops/${retailerQuery}`);
  await expect(owner.locator('html')).toHaveAttribute('dir', 'rtl');
  const arLatitude = owner.getByLabel('خط عرض موقع الخريطة');
  const arLongitude = owner.getByLabel('خط طول موقع الخريطة');
  const arAddShop = owner.getByRole('button', { name: 'أضف متجرًا' });
  await owner.getByLabel('اسم المتجر', { exact: true }).fill('مخبز تجريبي');
  await owner.getByLabel('العنوان', { exact: true }).fill('١ شارع تجريبي');
  await owner.getByLabel('المدينة', { exact: true }).fill('بيروت');
  await expect(owner.getByText(/بالدرجات العشرية من ⁦-90⁩ إلى 90، مثل ⁦33\.8938⁩/)).toBeVisible();
  await expect(arLatitude).toHaveCSS('direction', 'ltr');
  await arAddShop.click();
  await expect(owner.getByText('أدخل هذا الإحداثي.')).toHaveCount(2);
  for (const typed of ['٣٣,٨٩', '١e١', '٣3٫٨']) {
    await arLatitude.fill(typed);
    await arAddShop.click();
    await expect(owner.getByText(/استخدم الأرقام مع إشارة طرح اختيارية في البداية/)).toBeVisible();
    await expect(arLatitude).toHaveAttribute('aria-invalid', 'true');
  }
  await arLatitude.fill('٩١');
  await expect(owner.getByText('يجب أن يكون خط العرض من ⁦-90⁩ إلى 90.')).toBeVisible();
  await shot(owner, 'ar-out-of-range-refused');
  await owner.waitForTimeout(300);
  expect(shopRequests.sent).toHaveLength(1);
  await arLatitude.fill('٣٣٫٨٩٣٨');
  await arLongitude.fill('۳۵.۵۰۱۸');
  await arLongitude.press('Tab');
  await expect(arLatitude).toHaveValue('33.8938');
  await expect(arLongitude).toHaveValue('35.5018');
  await expect(arLatitude).not.toHaveAttribute('aria-invalid', 'true');
  await shot(owner, 'ar-arabic-indic-normalized');
  await arAddShop.click();
  await expect.poll(() => shopRequests.statuses.length).toBe(2);
  expect(shopRequests.statuses[1]).toBe(409);
  expect(shopRequests.sent[1]).toMatchObject({ latitude: 33.8938, longitude: 35.5018 });
  expect(await storedPins(name)).toEqual([{ lat: '33.893800', lng: '35.501800' }]);
  await owner.goto(`/en/dashboard/shops/${retailerQuery}`);

  // Arabic reviewer, right to left.
  const reviewer = await browser.newPage();
  await signIn(reviewer, 'ar', 'Synthetic Reviewer', '/ar/admin/');
  await expect(reviewer.locator('html')).toHaveAttribute('dir', 'rtl');
  await reviewer.waitForTimeout(500);
  await confirmMfaIfAsked(reviewer);
  await reviewer.reload();
  for (let round = 0; round < 3; round += 1) {
    const row = reviewer.locator('tr', { hasText: name }).first();
    await row.getByRole('button', { name: 'فتح' }).click();
    await reviewer.getByRole('button', { name: 'تولَّ الحالة' }).click();
    await reviewer.getByRole('button', { name: 'موافقة' }).click();
    await expect(reviewer.locator('tr', { hasText: name })).toHaveCount(2 - round);
  }

  // The owner pays the first term; activation waits for the provider's confirmation.
  await owner.getByRole('link', { name: 'Subscription' }).click();
  await expect(owner.getByText('Approved: pay to activate')).toBeVisible();
  await withMfa(owner, () => owner.getByRole('button', { name: 'Pay', exact: true }).click());
  await owner.waitForURL('**/v1/fake-gateway/checkout/**');
  await owner.getByRole('button', { name: 'Pay (synthetic)' }).click();
  await owner.waitForURL('**/en/dashboard/subscription/**returned=1**');
  await expect(owner.getByText('Active', { exact: true }).first()).toBeVisible();
  await expect(owner.getByText('Paid', { exact: true }).first()).toBeVisible();

  // Revision R9: an additional shop scheduled to leave makes the owner choose before extending.
  await withMfa(owner, () => owner.getByRole('button', { name: 'Add a shop' }).click());
  await owner.getByRole('button', { name: /^Pay / }).click();
  await owner.waitForURL('**/v1/fake-gateway/checkout/**');
  await owner.getByRole('button', { name: 'Pay (synthetic)' }).click();
  await owner.waitForURL('**/en/dashboard/subscription/**returned=1**');
  await owner.getByRole('button', { name: 'Remove at next renewal' }).click();
  await expect(owner.getByText(/^Leaves on /)).toBeVisible();
  await expect(owner.getByText(/A shop is scheduled to leave on/)).toBeVisible();
  await owner.getByRole('button', { name: 'Confirm removal and extend the other shops' }).click();
  const quote = owner.getByRole('region', { name: 'Quote' });
  await expect(quote.getByText('Extension starts')).toBeVisible();
  await expect(quote.getByText(/: not included$/)).toBeVisible();

  // The same choice in Arabic, right to left.
  await owner.goto('/ar/dashboard/subscription/');
  await expect(owner.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(owner.getByText(/هناك متجر مجدول لإزالته في/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'أكّد الإزالة ومدّد بقية المتاجر' })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'احتفظ بالمتجر ومدّد' })).toBeVisible();
  await owner.screenshot({ path: info.outputPath('r9-extension-choice-ar.png'), fullPage: true });
});
