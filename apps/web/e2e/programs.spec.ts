import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  commitQuote,
  createQuote,
  payInvoice,
  processWebhookEvents,
  receiveWebhook,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, createPool, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import { zonedToUtc } from '@tornaki/domain';
import { SystemClock } from '@tornaki/platform';
import { CODE_SINK_DIR, MAILBOX_DIR } from './paths';

/**
 * Phase 03 retailer journeys (UX-01): the owner verifies the contact email, builds a program with
 * the live terms preview, publishes it and extends it after comparing deadlines (English, desktop);
 * a manager prepares a draft for their shop and cannot publish (Arabic, RTL). Retailer A is made
 * a verified paid retailer in-process with the billing engine and the fake gateway, so payment is
 * genuinely settled; nothing leaves the machine. Set CAPTURE_PHASE03=1 to refresh the screenshots.
 */
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase-03/', import.meta.url));
const A = SYNTHETIC_TENANTS.retailerA;
const CEDAR1 = A.brands.cedarCup.shops.one.id;
const CEDAR2 = A.brands.cedarCup.shops.two.id;
const OLIVE1 = A.brands.oliveCrumb.shops.one.id;
const OWNER_A = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const REVIEWER = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;
const SECRET = 'synthetic-e2e-p03-webhook-secret';

const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Beirut',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const plusDays = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year as number, (month as number) - 1, (day as number) + days))
    .toISOString()
    .slice(0, 10);
};

/** Retailer A, verified and paid on an annual plan, with its three shops on paid slots. Idempotent. */
async function prepareRetailerA() {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 2,
    applicationName: 'e2e-p03',
  });
  const db = createDb(pool);
  try {
    const existing = await db
      .selectFrom('subscriptions')
      .select('id')
      .where('retailer_id', '=', A.id)
      .executeTakeFirst();
    if (existing) return;
    const clock = new SystemClock();
    const gateway = new FakePaymentGateway(
      mkdtempSync(join(tmpdir(), 'tornaki-e2e-p03-gw-')),
      clock,
      'test',
      SECRET,
    );
    const deps: BillingDeps = { db, clock, gateway, settings: DEFAULT_SETTINGS };
    const pay = async (invoiceId: string) => {
      const start = await payInvoice(deps, { actorUserId: OWNER_A, retailerId: A.id, invoiceId });
      if (start.status === 'succeeded') return;
      const row = await db
        .selectFrom('payment_attempts')
        .select('provider_reference')
        .where('id', '=', start.attemptId)
        .executeTakeFirstOrThrow();
      gateway.completeCheckout(row.provider_reference as string, 'pay');
      const event = gateway.signedEvent(row.provider_reference as string, 'payment.succeeded');
      await receiveWebhook(deps, Buffer.from(event.body), event.headers);
      await processWebhookEvents(deps);
    };
    await db
      .updateTable('retailers')
      .set({ country_code: 'LB', billing_email: 'owner-a@example.invalid', registered_at: new Date() })
      .where('id', '=', A.id)
      .execute();
    await selectPlan(deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      plan: 'basic',
      term: 12,
      renewalMode: 'manual',
    });
    await pay((await db.transaction().execute((trx) => startFirstTerm(trx, deps, A.id))) as string);
    const quote = await createQuote(deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      kind: 'addon',
      count: 2,
    });
    await pay(
      (await commitQuote(deps, { actorUserId: OWNER_A, retailerId: A.id, quoteId: quote.quoteId })).invoiceId,
    );
    const slots = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', A.id)
      .orderBy('kind', 'desc')
      .orderBy('created_at')
      .execute();
    for (const [index, shopId] of [CEDAR1, CEDAR2, OLIVE1].entries()) {
      await db
        .updateTable('subscription_slots')
        .set({ shop_id: shopId })
        .where('id', '=', slots[index]?.id as string)
        .execute();
    }
    for (const [subject, brandId] of [
      ['business', null],
      ['brand', A.brands.cedarCup.id],
    ] as const) {
      await db
        .insertInto('verification_cases')
        .values({
          retailer_id: A.id,
          subject_kind: subject,
          brand_id: brandId,
          policy: 'LB-v1',
          status: 'approved',
          created_at: new Date(),
          decided_at: new Date(),
          decided_by: REVIEWER,
        })
        .execute();
    }
  } finally {
    await db.destroy();
  }
}

test.beforeAll(async () => {
  await prepareRetailerA();
});

async function signIn(page: Page, locale: 'en' | 'ar', persona: string, next: string, provider = 'google') {
  await page.goto(`/${locale}/sign-in/?next=${encodeURIComponent(next)}`);
  // Fake personas are listed under the provider they sign in with.
  await page.locator(`.provider-${provider}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(persona, { exact: true }) })
    .click();
  await page.waitForURL(`**${next}**`);
}

/** Owner actions ask for the second factor once per session. */
async function confirmMfaIfAsked(page: Page) {
  const dialog = page.locator('dialog.modal');
  await page.waitForTimeout(300);
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('input').fill('000000');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
  }
}

/** The newest WhatsApp code the local fake wrote for a number. */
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

function latestMailedCode(): string {
  const files = readdirSync(MAILBOX_DIR).sort();
  const message = JSON.parse(readFileSync(join(MAILBOX_DIR, files.at(-1) as string), 'utf8')) as {
    text: string;
  };
  return /\b(\d{6})\b/.exec(message.text)?.[1] as string;
}

async function capture(page: Page, name: string) {
  if (process.env.CAPTURE_PHASE03 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
}

test('owner: verify contact email, build with the terms preview, publish, extend after comparing deadlines', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English owner journey on desktop');
  test.slow();
  await signIn(page, 'en', 'Synthetic Owner A', '/en/dashboard/programs/');
  await expect(page.getByRole('heading', { level: 1, name: 'Loyalty programs' })).toBeVisible();

  const contact = page.getByRole('region', { name: 'Contact details' });
  await expect(contact).toBeVisible();
  // Both contact details start unverified and are verified here, by email code and WhatsApp code.
  if (await contact.getByRole('button', { name: 'Send a code' }).isVisible()) {
    await contact.getByRole('button', { name: 'Send a code' }).click();
    await confirmMfaIfAsked(page);
    await expect(contact.getByText('We sent a code to o***@example.invalid')).toBeVisible();
    await contact.getByLabel('Code', { exact: true }).fill(latestMailedCode());
    await contact.getByRole('button', { name: 'Verify email' }).click();
    await expect(contact.getByRole('button', { name: 'Send a code' })).toHaveCount(0);
  }
  const mobile = contact.getByRole('form', { name: 'Verify mobile number' });
  if (await mobile.isVisible()) {
    const number = '+12025550133';
    await mobile.getByLabel('Mobile number with country code').fill(number);
    await mobile.getByRole('button', { name: 'Send a WhatsApp code' }).click();
    await expect(mobile.getByText(/We sent a WhatsApp code to/)).toBeVisible();
    await mobile.getByLabel('Code', { exact: true }).fill(latestWhatsAppCode(number));
    await mobile.getByRole('button', { name: 'Verify mobile number' }).click();
  }
  await expect(contact.getByText('Verified', { exact: true })).toHaveCount(2);
  await expect(contact.getByText('Not verified', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'New program' }).click();
  // Step 1: choose one of the three Basic templates; advanced templates are not offered.
  const picker = page.getByRole('group', { name: 'Choose a template' });
  await expect(picker.getByRole('radio')).toHaveCount(3);
  await expect(picker.getByText('Reward qualifying transactions.')).toBeVisible();
  await expect(picker.getByText(/Five purchases of at least \$5 unlock a gift\./)).toBeVisible();
  await capture(page, 'en-desktop-templates');
  await picker.getByRole('radio', { name: /^Visit Card/ }).click();
  // A visit card asks only for its own conditions: currency, the inclusive minimum and the visits.
  await expect(page.getByLabel('Minimum spend in one transaction (in USD)')).toHaveValue('5');
  await expect(page.getByText('A transaction of exactly this amount counts as a visit.')).toBeVisible();
  await expect(page.getByLabel('Stamps per qualifying item')).toHaveCount(0);
  await expect(
    page
      .getByRole('region', { name: 'Customer terms preview' })
      .getByText(
        'Each purchase of at least $5 in one transaction counts as one visit, however many items it includes. Complete 5 visits to get the reward.',
      ),
  ).toBeVisible();
  await capture(page, 'en-desktop-visit-card');
  await page.getByRole('button', { name: 'Change template' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Item Stamp Card/ })
    .click();
  await expect(page.getByText('Template: Item Stamp Card')).toBeVisible();
  await expect(page.getByLabel(/Minimum spend/)).toHaveCount(0);
  await page.getByLabel('Qualifying item, as customers see it').fill('coffee cup');
  await page.getByLabel('Program name').fill('Cedar coffee card');
  await page.getByLabel('Description for customers').fill('Ten coffees, the next one on us.');
  await page.getByLabel('Reward as customers see it').fill('Free coffee');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 20));
  // The latest end date allowed by the paid term is visible, and the preview follows the form.
  await expect(
    page.getByText(/Latest end date allowed by your paid term: \u2066?\d{4}-\d{2}-\d{2}/),
  ).toBeVisible();
  const preview = page.getByRole('region', { name: 'Customer terms preview' });
  await expect(
    preview.getByText('Earn 1 stamp(s) for each coffee cup. Collect 10 stamps to get the reward.'),
  ).toBeVisible();
  // Dates, time and zone are wrapped in Unicode isolates so they never reorder in Arabic.
  const iso = (value: string) => `⁦${value}⁩`;
  await expect(preview).toContainText(
    `Runs from ${iso(today)} to ${iso(plusDays(today, 20))} at ${iso('22:00')} (${iso('Asia/Beirut')}).`,
  );
  await expect(
    preview.getByText('Participating shops: Cedar Cup · Shop 1, Cedar Cup · Shop 2.'),
  ).toBeVisible();
  await capture(page, 'en-desktop-builder');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await confirmMfaIfAsked(page);

  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await confirmMfaIfAsked(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();

  // Extension: the old and new deadlines are shown before the owner confirms.
  const extension = page.getByRole('form', { name: 'Extend this program' });
  await extension.getByLabel('New end date').fill(plusDays(today, 40));
  await extension.getByRole('button', { name: 'Review the new deadline' }).click();
  await expect(extension.getByText(/Current deadline: .+ New deadline: .+/)).toBeVisible();
  await expect(extension.getByText('This extension is allowed.')).toBeVisible();
  await capture(page, 'en-desktop-extension');
  await extension.getByRole('button', { name: 'Confirm extension' }).click();
  await expect(extension.getByText('Extended.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Version history' }).getByText('Extended')).toBeVisible();
  // A shorter date cannot even be submitted: the field's minimum is the current end date. The
  // server's own refusal (shortening_not_allowed) is covered by programs-api.int.test.ts.
  const field = extension.getByLabel('New end date');
  await field.fill(plusDays(today, 30));
  await extension.getByRole('button', { name: 'Review the new deadline' }).click();
  expect(await field.evaluate((input: HTMLInputElement) => input.validity.rangeUnderflow)).toBe(true);
  await expect(extension.getByText(/Current deadline:/)).toHaveCount(0);
  await capture(page, 'en-desktop-detail');
});

test('manager (Arabic, RTL): prepares a draft for their shop and cannot publish', async ({ page }, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic manager journey on a narrow screen');
  await signIn(page, 'ar', 'Synthetic Manager A', '/ar/dashboard/programs/', 'apple');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'برامج الولاء' })).toBeVisible();
  // Managers do not see the owner's contact card.
  await expect(page.getByRole('region', { name: 'بيانات التواصل' })).toHaveCount(0);
  await page.getByRole('button', { name: 'برنامج جديد' }).click();
  const picker = page.getByRole('group', { name: 'اختر قالبًا' });
  await expect(picker.getByRole('radio')).toHaveCount(3);
  await capture(page, 'ar-mobile-templates');
  await picker.getByRole('radio', { name: /^بطاقة الزيارات/ }).click();
  await expect(page.getByText('القالب: بطاقة الزيارات')).toBeVisible();
  // Only the manager's own shop is offered.
  await expect(page.getByLabel('Cedar Cup · Shop 1')).toBeVisible();
  await expect(page.getByLabel('Cedar Cup · Shop 2')).toHaveCount(0);
  await page.getByLabel('اسم البرنامج').fill('بطاقة الصباح');
  await page.getByLabel('المكافأة كما يراها العملاء').fill('قهوة مجانية');
  await page.getByLabel('تاريخ البدء', { exact: true }).fill(today);
  await page.getByLabel('تاريخ الانتهاء', { exact: true }).fill(plusDays(today, 10));
  const preview = page.getByRole('region', { name: 'معاينة الشروط كما يراها العملاء' });
  await expect(preview.getByText('مكافأة واحدة لكل عميل في هذا البرنامج.')).toBeVisible();
  await expect(preview).toContainText('تُحتسب زيارة واحدة');
  await capture(page, 'ar-mobile-builder');
  await page.getByRole('button', { name: 'حفظ المسودة' }).click();
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  // No publish button for a manager.
  await expect(page.getByRole('button', { name: 'نشر', exact: true })).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await capture(page, 'ar-mobile-detail');

  // ST-04 (owner decision 37), in this already signed-in session so the suite adds no sign-in
  // (the API allows 30 per address in 10 minutes): "Start shift here" sends an Idempotency-Key;
  // pressing it again after the answer was lost (the API applied the start) repeats the same
  // operation, which is not applied twice; the next press after a success is a new operation.
  const keys: string[] = [];
  let loseNext = true;
  await page.route('**/v1/shops/*/shift', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (loseNext) {
      loseNext = false;
      await route.fetch(); // the API applies the start ...
      return route.abort('connectionreset'); // ... and its answer never reaches the page
    }
    return route.continue();
  });
  const since = new Date(Date.now() - 1000);
  await page.goto('/ar/dashboard/staff/');
  const start = page.getByRole('button', { name: 'ابدأ المناوبة هنا' }).first();
  // The shift error note (Next.js's route announcer is an empty role="alert" too).
  const shiftAlert = page.locator('p.alert-error');
  await start.click();
  await expect(shiftAlert).toBeVisible();
  await expect.poll(() => shiftEventsSince(since)).toBe(1);
  await start.click();
  await expect(page.getByRole('status')).toContainText('بدأت المناوبة في');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^web-[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(await shiftEventsSince(since)).toBe(1);
  await start.click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).not.toBe(keys[0]);
  await expect.poll(() => shiftEventsSince(since)).toBe(2);
  await expect(page.getByRole('status')).toContainText('بدأت المناوبة في');

  // ST-08 (owner decision 38), still in this session: one shift start at a time. While a start is
  // out (held here), the button is disabled and a double click sends one request; the status
  // names the start that completed; a refused replay is explained and the next press is new.
  await page.unroute('**/v1/shops/*/shift');
  const sent: string[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let refuseNext = false;
  await page.route('**/v1/shops/*/shift', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(route.request().headers()['idempotency-key'] ?? '');
    if (refuseNext) {
      refuseNext = false;
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'shift_superseded', message: 'superseded' }),
      });
    }
    await held;
    return route.continue();
  });
  await start.dblclick();
  await expect(start).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('جارٍ بدء المناوبة في');
  await expect.poll(() => sent.length).toBe(1);
  release();
  await expect(page.getByRole('status')).toContainText('بدأت المناوبة في');
  await expect(start).toBeEnabled();
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toBe(keys[2]);
  await expect.poll(() => shiftEventsSince(since)).toBe(3);

  refuseNext = true;
  await start.click();
  await expect(shiftAlert).toHaveText('لم يعد اختيار هذا المتجر ساريًا. اختر متجرك مرة أخرى.');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('status')).toContainText('بدأت المناوبة في');
  await expect(shiftAlert).toHaveCount(0);
  expect(sent).toHaveLength(3);
  expect(new Set(sent).size).toBe(3);
  // Exactly one audit event per applied logical start: two (ST-04 above), the held one, the last.
  await expect.poll(() => shiftEventsSince(since)).toBe(4);
});

/** Manager A's `shift.started` audit events since a moment (ST-04 evidence). */
async function shiftEventsSince(since: Date): Promise<number> {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-st04',
  });
  try {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_events
        WHERE action = 'shift.started' AND actor_user_id = $1 AND occurred_at >= $2`,
      [SYNTHETIC_PERSONAS['synthetic-manager-a'].userId, since],
    );
    return rows[0]?.n ?? 0;
  } finally {
    await pool.end();
  }
}

/** Persisted amount columns of a program, by name (owner decision 32 evidence). */
async function storedAmounts(name: string) {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-money',
  });
  const db = createDb(pool);
  try {
    return await db
      .selectFrom('programs')
      .select(['spend_currency', 'min_spend_minor'])
      .where('retailer_id', '=', A.id)
      .where('name', '=', name)
      .executeTakeFirstOrThrow();
  } finally {
    await db.destroy();
  }
}

test('owner: amounts read exactly in English and Arabic; refused text never reaches the API (decision 32)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Monetary input journey on desktop');
  test.slow();
  const MONEY_SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/money-input/', import.meta.url));
  const shot = async (name: string) => {
    if (process.env.CAPTURE_MONEY !== '1') return;
    mkdirSync(MONEY_SHOTS, { recursive: true });
    await page.screenshot({ path: `${MONEY_SHOTS}${name}.png`, fullPage: true });
  };
  // Every program write the page sends, with its body.
  const sent: { method: string; earning: Record<string, unknown> }[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      /\/v1\/retailers\/[^/]+\/programs(\/[^/]+)?$/.test(path) &&
      ['POST', 'PUT'].includes(request.method())
    )
      sent.push({ method: request.method(), earning: request.postDataJSON().earning });
  });
  const name = 'Amount check';
  const save = async (label: string) => {
    await page.getByRole('button', { name: label }).click();
    await confirmMfaIfAsked(page);
  };
  const refusedLocally = async (label: string, field: ReturnType<Page['getByLabel']>) => {
    const before = sent.length;
    await page.getByRole('button', { name: label }).click();
    await page.waitForTimeout(500);
    expect(await field.evaluate((input: HTMLInputElement) => input.validity.customError)).toBe(true);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(sent.length).toBe(before);
  };

  // English: "." decimal, "," grouping.
  await signIn(page, 'en', 'Synthetic Owner A', '/en/dashboard/programs/');
  await page.getByRole('button', { name: 'New program' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Visit Card/ })
    .click();
  await page.getByLabel('Program name').fill(name);
  await page.getByLabel('Reward as customers see it').fill('Gift');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 10));
  const minEn = page.getByLabel('Minimum spend in one transaction (in USD)');
  const preview = page.getByRole('region', { name: 'Customer terms preview' });
  await expect(page.getByText('Write amounts like ⁦1,234.50⁩: "." before the decimals')).toBeVisible();
  for (const typed of ['4,50', '1,2,3', '1 2', '$5', '1e3', '-5']) {
    // On bec2755 the first three became $450, $123 and $12 in the preview.
    await minEn.fill(typed);
    await expect(page.getByText(/This amount cannot be read\. Write it like ⁦1,234\.50⁩/)).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expect(minEn).toHaveValue(typed);
  }
  await minEn.fill('4,50');
  await shot('en-usd-refused');
  await refusedLocally('Save draft', minEn);
  await minEn.fill('4.505');
  await expect(page.getByText('Amounts in USD have at most two decimal places.')).toBeVisible();
  await minEn.fill('1,234.56');
  await expect(page.getByText(/cannot be read|decimal places/)).toHaveCount(0);
  await expect(preview).toContainText('Each purchase of at least $1,234.56 in one transaction');
  await shot('en-usd-accepted');
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.earning).toMatchObject({ mechanic: 'visits', currency: 'USD', minSpendMinor: 123_456 });
  expect(await storedAmounts(name)).toEqual({ spend_currency: 'USD', min_spend_minor: '123456' });

  // Switch to Arabic: the page reloads; the stored amount is shown and prefilled in Arabic form.
  let before = sent.length;
  await page.getByRole('link', { name: 'العربية' }).click();
  await page.waitForURL('**/ar/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('region', { name: 'معاينة الشروط كما يراها العملاء' })).toContainText(
    '1.234,56',
  );
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  const minAr = page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـUSD)');
  await expect(minAr).toHaveValue('1234,56');
  expect(sent.length).toBe(before);

  // Arabic: "," decimal, "." grouping; "4.50" is refused, never read as 4.50 or 450. Each amount
  // is saved as a new draft here; saving edits (PUT) is the decision 33 journey below.
  await minAr.fill('4.50');
  await expect(page.getByText(/تعذّرت قراءة هذا المبلغ\. اكتبه هكذا: ⁦1\.234,50⁩/)).toBeVisible();
  await expect(minAr).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'العودة إلى البرامج' }).click();

  const newArabicDraft = async (draftName: string) => {
    await page.getByRole('button', { name: 'برنامج جديد' }).click();
    await page
      .getByRole('group', { name: 'اختر قالبًا' })
      .getByRole('radio', { name: /^بطاقة الزيارات/ })
      .click();
    await page.getByLabel('اسم البرنامج').fill(draftName);
    await page.getByLabel('المكافأة كما يراها العملاء').fill('هدية');
    await page.getByLabel('تاريخ البدء', { exact: true }).fill(today);
    await page.getByLabel('تاريخ الانتهاء', { exact: true }).fill(plusDays(today, 10));
  };
  const previewAr = page.getByRole('region', { name: 'معاينة الشروط كما يراها العملاء' });
  await newArabicDraft(`${name} ar`);
  const minArNew = page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـUSD)');
  for (const typed of ['4.50', '1,234.56', '4,5,0', '4,505']) {
    await minArNew.fill(typed);
    await expect(previewAr).toHaveCount(0);
  }
  await minArNew.fill('4.50');
  await shot('ar-usd-refused');
  await refusedLocally('حفظ المسودة', minArNew);
  await minArNew.fill('٤٫٥٠'); // Arabic-Indic digits and the Arabic decimal separator
  await expect(previewAr).toContainText('⁦\u200f4,50 US$⁩');
  await minArNew.fill('4,50');
  await expect(previewAr).toContainText('بقيمة ⁦\u200f4,50 US$⁩ على الأقل');
  await shot('ar-usd-accepted');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.earning).toMatchObject({ currency: 'USD', minSpendMinor: 450 });
  expect(await storedAmounts(`${name} ar`)).toEqual({ spend_currency: 'USD', min_spend_minor: '450' });

  // LBP in Arabic: "450.000" groups; "450,000" would be decimals, which LBP does not have.
  await page.getByRole('button', { name: 'العودة إلى البرامج' }).click();
  await newArabicDraft(`${name} ar lbp`);
  await page.getByLabel('عملة الإنفاق').selectOption('LBP');
  const minLbp = page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـLBP)');
  await minLbp.fill('450,000');
  await expect(
    page.getByText(/المبالغ بعملة LBP لا تقبل كسورًا\. اكتب مبلغًا صحيحًا، مثل ⁦450\.000⁩/),
  ).toBeVisible();
  await refusedLocally('حفظ المسودة', minLbp);
  await minLbp.fill('450.000');
  await expect(previewAr).toContainText('450.000');
  await shot('ar-lbp-accepted');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.earning).toMatchObject({ currency: 'LBP', minSpendMinor: 450_000 });
  expect(await storedAmounts(`${name} ar lbp`)).toEqual({ spend_currency: 'LBP', min_spend_minor: '450000' });

  // An unsaved amount is not carried into another language: the switch reloads the page and
  // sends nothing; the stored amounts come back in the new language's form.
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  await page.getByLabel('عملة الإنفاق').selectOption('USD');
  await page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـUSD)').fill('4,5');
  before = sent.length;
  await page.getByRole('link', { name: 'English' }).click();
  await page.waitForURL('**/en/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(`${name} ar lbp`) }).click();
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Minimum spend in one transaction (in LBP)')).toHaveValue('450000');
  expect(sent.length).toBe(before);
  expect(await storedAmounts(`${name} ar lbp`)).toEqual({ spend_currency: 'LBP', min_spend_minor: '450000' });
  // The same text typed in English is refused, not read as 4.5 or 45.
  await page.getByLabel('Spend currency').selectOption('USD');
  await page.getByLabel('Minimum spend in one transaction (in USD)').fill('4,5');
  await expect(page.getByText(/This amount cannot be read/)).toBeVisible();
  // Every write the page made (an MFA retry repeats one) carried exactly the amounts above.
  expect(new Set(sent.map((write) => write.method))).toEqual(new Set(['POST']));
  expect([...new Set(sent.map((write) => write.earning.minSpendMinor))]).toEqual([123_456, 450, 450_000]);
});

/** Persisted monetary columns and revision of a program, by name (owner decision 33 evidence). */
async function storedTerms(name: string) {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-currency',
  });
  const db = createDb(pool);
  try {
    return await db
      .selectFrom('programs')
      .select([
        'draft_revision',
        'spend_currency',
        'min_spend_minor',
        'reward_amount_minor',
        'reward_currency',
      ])
      .where('retailer_id', '=', A.id)
      .where('name', '=', name)
      .executeTakeFirstOrThrow();
  } finally {
    await db.destroy();
  }
}

test('owner: saves edited drafts cross-origin and keeps every amount in its own currency (decision 33)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Draft editing journey on desktop');
  test.slow();
  // Every program write the page sends, with its body, and every PUT response. The dashboard
  // (localhost:4173) and the API (localhost:4100) are different origins, so each PUT is preceded by
  // a real CORS preflight; on 6be78ad the browser refused it before the request was sent.
  type Write = {
    method: string;
    earning: Record<string, unknown>;
    reward: Record<string, unknown>;
    draftRevision?: number;
  };
  const sent: Write[] = [];
  const putResponses: { status: number; allowOrigin: string | null }[] = [];
  const failed: string[] = [];
  const isProgramWrite = (url: string) =>
    /\/v1\/retailers\/[^/]+\/programs(\/[^/]+)?$/.test(new URL(url).pathname);
  page.on('request', (request) => {
    if (isProgramWrite(request.url()) && ['POST', 'PUT'].includes(request.method())) {
      const body = request.postDataJSON() as Write;
      sent.push({ ...body, method: request.method() });
    }
  });
  page.on('response', (response) => {
    if (isProgramWrite(response.url()) && response.request().method() === 'PUT')
      putResponses.push({
        status: response.status(),
        allowOrigin: response.headers()['access-control-allow-origin'] ?? null,
      });
  });
  page.on('requestfailed', (request) => {
    if (isProgramWrite(request.url())) failed.push(`${request.method()} ${request.failure()?.errorText}`);
  });
  const save = async (label: string) => {
    const before = putResponses.length + sent.filter((write) => write.method === 'POST').length;
    await page.getByRole('button', { name: label }).click();
    await confirmMfaIfAsked(page);
    await expect
      .poll(() => putResponses.length + sent.filter((write) => write.method === 'POST').length)
      .toBeGreaterThan(before);
  };
  /** The last PUT succeeded in the browser, with the CORS grant for the dashboard origin. */
  const putSucceeded = () => {
    expect(putResponses.at(-1)).toEqual({ status: 200, allowOrigin: 'http://localhost:4173' });
    expect(failed).toEqual([]);
  };
  const refusedLocally = async (label: string, field: ReturnType<Page['getByLabel']>) => {
    const before = sent.length;
    await page.getByRole('button', { name: label }).click();
    await page.waitForTimeout(500);
    expect(await field.evaluate((input: HTMLInputElement) => input.validity.customError)).toBe(true);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(sent.length).toBe(before);
  };
  const lbp = (amountMinor: number) => ({ amountMinor, currency: 'LBP' });
  const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });

  // 1. English: a stamp card with a fixed LBP 100,000 discount (the reported MI-02 defect).
  const stampName = 'Currency stamp card';
  await signIn(page, 'en', 'Synthetic Owner A', '/en/dashboard/programs/');
  await page.getByRole('button', { name: 'New program' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Item Stamp Card/ })
    .click();
  await page.getByLabel('Qualifying item, as customers see it').fill('coffee cup');
  await page.getByLabel('Program name').fill(stampName);
  await page.getByLabel('A fixed discount').check();
  await page.getByLabel('Reward as customers see it').fill('Discount');
  await page.getByLabel('Discount currency').selectOption('LBP');
  const amountLbp = page.getByLabel('Discount amount (in LBP)');
  await amountLbp.fill('100,000');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 10));
  const preview = page.getByRole('region', { name: 'Customer terms preview' });
  await expect(preview).toContainText(/Discount \(LBP\s100,000\)/);
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({ method: 'POST', reward: lbp(100_000) });
  expect(await storedTerms(stampName)).toMatchObject({
    draft_revision: 1,
    reward_amount_minor: '100000',
    reward_currency: 'LBP',
  });

  // 2-3. Reopen: the discount is still LBP 100,000, never USD.
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Discount currency')).toHaveValue('LBP');
  await expect(page.getByLabel('Discount amount (in LBP)')).toHaveValue('100000');
  await expect(page.getByLabel(/Discount amount \(in USD\)/)).toHaveCount(0);
  await expect(preview).toContainText(/Discount \(LBP\s100,000\)/);

  // 4-7. Save unchanged: the PUT succeeds cross-origin and carries exactly the stored terms.
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', draftRevision: 1, reward: lbp(100_000) });
  expect(await storedTerms(stampName)).toMatchObject({
    draft_revision: 2,
    reward_amount_minor: '100000',
    reward_currency: 'LBP',
  });

  // 8. Reopen again: unchanged.
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Discount amount (in LBP)')).toHaveValue('100000');

  // Malformed or over-precise text is refused before any request.
  const editLbp = page.getByLabel('Discount amount (in LBP)');
  await editLbp.fill('250.000'); // English: "." is a decimal point, and LBP has no decimals
  await expect(page.getByText(/Amounts in LBP have no decimals/)).toBeVisible();
  await refusedLocally('Save draft', editLbp);
  await editLbp.fill('250,00'); // groups of three only
  await refusedLocally('Save draft', editLbp);

  // 9-10. A deliberate edit is saved exactly.
  await editLbp.fill('250,000');
  await expect(preview).toContainText(/Discount \(LBP\s250,000\)/);
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', draftRevision: 2, reward: lbp(250_000) });
  expect(await storedTerms(stampName)).toMatchObject({
    draft_revision: 3,
    reward_amount_minor: '250000',
    reward_currency: 'LBP',
  });

  // Arabic, LBP: the same draft reopens as LBP 250000 and saves unchanged.
  await page.getByRole('link', { name: 'العربية' }).click();
  await page.waitForURL('**/ar/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(stampName) }).click();
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  await expect(page.getByLabel('عملة الخصم')).toHaveValue('LBP');
  await expect(page.getByLabel('مبلغ الخصم (بـLBP)')).toHaveValue('250000');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', draftRevision: 3, reward: lbp(250_000) });
  expect(await storedTerms(stampName)).toMatchObject({
    draft_revision: 4,
    reward_amount_minor: '250000',
    reward_currency: 'LBP',
  });
  // Arabic grouping for LBP: "1.500.000"; "1.500,5" would be decimals, which LBP does not have.
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  const arLbp = page.getByLabel('مبلغ الخصم (بـLBP)');
  await arLbp.fill('1.500,5');
  await refusedLocally('حفظ المسودة', arLbp);
  await arLbp.fill('١٬٥٠٠٬٠٠٠'); // Arabic-Indic digits and the Arabic grouping separator
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', draftRevision: 4, reward: lbp(1_500_000) });
  expect(await storedTerms(stampName)).toMatchObject({
    draft_revision: 5,
    reward_amount_minor: '1500000',
    reward_currency: 'LBP',
  });

  // Arabic, USD: a visit card with a USD minimum and a USD discount in the program currency.
  const visitName = 'Currency visit card';
  await page.getByRole('button', { name: 'العودة إلى البرامج' }).click();
  await page.getByRole('button', { name: 'برنامج جديد' }).click();
  await page
    .getByRole('group', { name: 'اختر قالبًا' })
    .getByRole('radio', { name: /^بطاقة الزيارات/ })
    .click();
  await page.getByLabel('اسم البرنامج').fill(visitName);
  await page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـUSD)').fill('4,50');
  await page.getByLabel('خصم بمبلغ ثابت').check();
  await page.getByLabel('المكافأة كما يراها العملاء').fill('خصم');
  // The discount follows the spend currency: there is one currency choice, not two.
  await expect(page.getByLabel('عملة الخصم')).toHaveCount(0);
  await page.getByLabel('مبلغ الخصم (بـUSD)').fill('2,50');
  await page.getByLabel('تاريخ البدء', { exact: true }).fill(today);
  await page.getByLabel('تاريخ الانتهاء', { exact: true }).fill(plusDays(today, 10));
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({
    method: 'POST',
    earning: { mechanic: 'visits', currency: 'USD', minSpendMinor: 450 },
    reward: usd(250),
  });
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  await expect(page.getByLabel('الحد الأدنى للإنفاق في عملية واحدة (بـUSD)')).toHaveValue('4,50');
  const arUsd = page.getByLabel('مبلغ الخصم (بـUSD)');
  await expect(arUsd).toHaveValue('2,50');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({
    method: 'PUT',
    draftRevision: 1,
    earning: { currency: 'USD', minSpendMinor: 450 },
    reward: usd(250),
  });
  expect(await storedTerms(visitName)).toEqual({
    draft_revision: 2,
    spend_currency: 'USD',
    min_spend_minor: '450',
    reward_amount_minor: '250',
    reward_currency: 'USD',
  });
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  await arUsd.fill('2.50'); // "." groups in Arabic: refused, never 2.50 or 250
  await refusedLocally('حفظ المسودة', arUsd);
  await arUsd.fill('1.234,56');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', draftRevision: 2, reward: usd(123_456) });
  expect(await storedTerms(visitName)).toMatchObject({
    draft_revision: 3,
    reward_amount_minor: '123456',
    reward_currency: 'USD',
  });

  // English, USD: the Arabic draft reopens in English grammar and saves unchanged.
  await page.getByRole('link', { name: 'English' }).click();
  await page.waitForURL('**/en/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(visitName) }).click();
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Minimum spend in one transaction (in USD)')).toHaveValue('4.50');
  await expect(page.getByLabel('Discount amount (in USD)')).toHaveValue('1234.56');
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  putSucceeded();
  expect(sent.at(-1)).toMatchObject({
    method: 'PUT',
    draftRevision: 3,
    earning: { currency: 'USD', minSpendMinor: 450 },
    reward: usd(123_456),
  });
  expect(await storedTerms(visitName)).toEqual({
    draft_revision: 4,
    spend_currency: 'USD',
    min_spend_minor: '450',
    reward_amount_minor: '123456',
    reward_currency: 'USD',
  });
  // Every PUT the browser sent succeeded; none was blocked by CORS.
  expect(putResponses.map((response) => response.status)).toEqual(Array(putResponses.length).fill(200));
});

/**
 * A Visit Card draft stored before revision R15, with a USD spend condition and a fixed LBP
 * 100,000 discount. The API no longer accepts such terms, so the synthetic fixture writes the row
 * directly, as only the earlier code could have stored it.
 */
async function storeMixedDraft(name: string) {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-r15',
  });
  const db = createDb(pool);
  const end = plusDays(today, 10);
  try {
    const now = new Date();
    const program = await db
      .insertInto('programs')
      .values({
        retailer_id: A.id,
        brand_id: A.brands.cedarCup.id,
        name,
        description: '',
        emblem: 'gift',
        mechanic: 'visits',
        threshold: 5,
        min_spend_minor: 500,
        spend_currency: 'USD',
        reward_kind: 'discount',
        reward_description: 'Discount',
        reward_amount_minor: 100_000,
        reward_currency: 'LBP',
        sharing: 'sharing',
        return_policy: 'honor_until_deadline',
        time_zone: 'Asia/Beirut',
        start_date: today,
        end_date: end,
        end_cutoff: '22:00',
        starts_at: zonedToUtc(today, '00:00', 'Asia/Beirut'),
        ends_at: zonedToUtc(end, '22:00', 'Asia/Beirut'),
        created_by: OWNER_A,
        created_at: now,
        updated_by: OWNER_A,
        updated_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('program_shops')
      .values(
        [CEDAR1, CEDAR2].map((shopId) => ({
          program_id: program.id,
          retailer_id: A.id,
          brand_id: A.brands.cedarCup.id,
          shop_id: shopId,
        })),
      )
      .execute();
    return program.id;
  } finally {
    await db.destroy();
  }
}

async function storedVersions(programId: string) {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-r15',
  });
  const db = createDb(pool);
  try {
    return await db
      .selectFrom('program_versions')
      .select(['version', 'terms'])
      .where('program_id', '=', programId)
      .execute();
  } finally {
    await db.destroy();
  }
}

test('owner: one currency for spend programs; a mixed draft from before R15 is shown, explained, corrected and published (decision 35); whole numbers in Arabic-Indic digits (decision 39)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'R15 journey on desktop');
  test.slow();
  const R15_SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/r15/', import.meta.url));
  const shot = async (name: string) => {
    if (process.env.CAPTURE_R15 !== '1') return;
    mkdirSync(R15_SHOTS, { recursive: true });
    await page.screenshot({ path: `${R15_SHOTS}${name}.png`, fullPage: true });
  };
  // Every program write the page sends (POST, PUT, publish), with its body.
  const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/v1\/retailers\/[^/]+\/programs(\/|$)/.test(path) && ['POST', 'PUT'].includes(request.method()))
      sent.push({
        method: request.method(),
        path,
        body: request.postDataJSON() as Record<string, unknown> | null,
      });
  });
  const save = async (label: string) => {
    const before = sent.length;
    await page.getByRole('button', { name: label }).click();
    await confirmMfaIfAsked(page);
    await expect.poll(() => sent.length).toBeGreaterThan(before);
  };

  // 1. English: a new USD Visit Card with a fixed discount has one currency choice.
  await signIn(page, 'en', 'Synthetic Owner A', '/en/dashboard/programs/');
  await page.getByRole('button', { name: 'New program' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Visit Card/ })
    .click();
  await page.getByLabel('Program name').fill('R15 visit card');
  await page.getByLabel('Minimum spend in one transaction (in USD)').fill('5.00');
  await page.getByLabel('A fixed discount').check();
  await page.getByLabel('Reward as customers see it').fill('Discount');
  await expect(page.getByLabel('Discount currency')).toHaveCount(0);
  await expect(page.getByText("A fixed discount uses the program's spend currency.")).toBeVisible();
  await page.getByLabel('Discount amount (in USD)').fill('2.50');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 10));
  await shot('en-new-visit-card');
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({
    earning: { currency: 'USD', minSpendMinor: 500 },
    reward: { amountMinor: 250, currency: 'USD' },
  });
  expect(await storedTerms('R15 visit card')).toEqual({
    draft_revision: 1,
    spend_currency: 'USD',
    min_spend_minor: '500',
    reward_amount_minor: '250',
    reward_currency: 'USD',
  });

  // 2. Arabic: a Stamp Card's fixed discount has its own currency field (here USD).
  await page.getByRole('link', { name: 'العربية' }).click();
  await page.waitForURL('**/ar/dashboard/programs/**');
  await page.getByRole('button', { name: 'برنامج جديد' }).click();
  await page
    .getByRole('group', { name: 'اختر قالبًا' })
    .getByRole('radio', { name: /^بطاقة أختام المنتجات/ })
    .click();
  await page.getByLabel('المنتج المؤهَّل كما يراه العملاء').fill('فنجان قهوة');
  await page.getByLabel('اسم البرنامج').fill('R15 stamp card');
  await page.getByLabel('خصم بمبلغ ثابت').check();
  await page.getByLabel('المكافأة كما يراها العملاء').fill('خصم');
  await expect(page.getByLabel('عملة الخصم')).toHaveValue('USD');
  await page.getByLabel('مبلغ الخصم (بـUSD)').fill('5,00');
  await page.getByLabel('تاريخ البدء', { exact: true }).fill(today);
  await page.getByLabel('تاريخ الانتهاء', { exact: true }).fill(plusDays(today, 10));
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({ reward: { amountMinor: 500, currency: 'USD' } });
  expect(await storedTerms('R15 stamp card')).toMatchObject({
    spend_currency: null,
    reward_amount_minor: '500',
    reward_currency: 'USD',
  });

  // 3. A mixed-currency draft stored before R15 opens exactly as stored, in English.
  const mixedName = 'R15 legacy visit card';
  const mixedId = await storeMixedDraft(mixedName);
  const original = await storedTerms(mixedName);
  expect(original).toEqual({
    draft_revision: 1,
    spend_currency: 'USD',
    min_spend_minor: '500',
    reward_amount_minor: '100000',
    reward_currency: 'LBP',
  });
  await page.getByRole('link', { name: 'English' }).click();
  await page.waitForURL('**/en/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(mixedName) }).click();
  const preview = page.getByRole('region', { name: 'Customer terms preview' });
  await expect(preview).toContainText(/Discount \(LBP\s100,000\)/);
  await expect(page.getByText(/This draft cannot be published yet: its fixed discount/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await shot('en-mixed-detail');
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Spend currency')).toHaveValue('USD');
  await expect(page.getByLabel('Minimum spend in one transaction (in USD)')).toHaveValue('5.00');
  const rewardCurrency = page.getByLabel('Discount currency');
  await expect(rewardCurrency).toHaveValue('LBP');
  await expect(page.getByLabel('Discount amount (in LBP)')).toHaveValue('100000');
  // 4. Explained beside the field, in words.
  await expect(
    page.getByText(
      /The fixed discount must use the same currency as the program's spend condition \(\u2066USD\u2069\)\. This discount is in \u2066LBP\u2069\./,
    ),
  ).toBeVisible();
  await expect(rewardCurrency).toHaveAttribute('aria-invalid', 'true');
  await shot('en-mixed-form');
  // Saving is refused in the browser: nothing is sent, nothing changes.
  let before = sent.length;
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.waitForTimeout(500);
  expect(await rewardCurrency.evaluate((select: HTMLSelectElement) => select.validity.customError)).toBe(
    true,
  );
  expect(sent.length).toBe(before);
  expect(await storedTerms(mixedName)).toEqual(original);

  // The same draft in Arabic: the message is localized and reads right to left.
  await page.getByRole('link', { name: 'العربية' }).click();
  await page.waitForURL('**/ar/dashboard/programs/**');
  await page.getByRole('button', { name: new RegExp(mixedName) }).click();
  await expect(page.getByText(/لا يمكن نشر هذه المسودة بعد/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'نشر', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  const arCurrency = page.getByLabel('عملة الخصم');
  await expect(arCurrency).toHaveValue('LBP');
  await expect(page.getByLabel('مبلغ الخصم (بـLBP)')).toHaveValue('100000');
  const arMessage = page.getByText(/يجب أن يكون الخصم الثابت بعملة شرط الإنفاق نفسها في البرنامج/);
  await expect(arMessage).toBeVisible();
  expect(await arMessage.evaluate((node) => getComputedStyle(node).direction)).toBe('rtl');
  await shot('ar-mixed-form');
  before = sent.length;
  await page.getByRole('button', { name: 'حفظ المسودة' }).click();
  await page.waitForTimeout(500);
  expect(sent.length).toBe(before);

  // 5-7. The owner's explicit correction: USD, then the intended amount. The text is never
  // converted: "100000" now reads as USD and is replaced by the amount the owner means.
  await arCurrency.selectOption('USD');
  await expect(arMessage).toHaveCount(0);
  const arAmount = page.getByLabel('مبلغ الخصم (بـUSD)');
  await expect(arAmount).toHaveValue('100000');
  await arAmount.fill('25,00');
  // The preview states the denomination before saving: USD 25, not LBP and not USD 100,000.
  await expect(page.getByRole('region', { name: 'معاينة الشروط كما يراها العملاء' })).toContainText(
    'Discount (\u2066\u200f25 US$\u2069)',
  );
  await shot('ar-mixed-corrected');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({
    method: 'PUT',
    body: {
      draftRevision: 1,
      earning: { mechanic: 'visits', currency: 'USD', minSpendMinor: 500 },
      reward: { amountMinor: 2_500, currency: 'USD' },
    },
  });
  expect(await storedTerms(mixedName)).toEqual({
    draft_revision: 2,
    spend_currency: 'USD',
    min_spend_minor: '500',
    reward_amount_minor: '2500',
    reward_currency: 'USD',
  });

  // 8. Published through the owner's normal workflow.
  await expect(page.getByText(/لا يمكن نشر هذه المسودة بعد/)).toHaveCount(0);
  await page.getByRole('button', { name: 'نشر', exact: true }).click();
  await confirmMfaIfAsked(page);
  await expect(page.getByText('نشط', { exact: true })).toBeVisible();
  const versions = await storedVersions(mixedId);
  expect(versions).toHaveLength(1);
  expect((versions[0]?.terms as { reward: unknown }).reward).toEqual({
    kind: 'discount',
    description: 'Discount',
    amountMinor: 2_500,
    currency: 'USD',
  });
  // No write the page sent ever carried a mixed-currency spend program.
  for (const write of sent) {
    const body = write.body as { earning?: { currency?: string }; reward?: { currency?: string } } | null;
    if (body?.earning?.currency && body.reward?.currency)
      expect(body.reward.currency, write.path).toBe(body.earning.currency);
  }

  // 9-14. Owner decision 39 (MI-04), in this signed-in journey to spare a browser sign-in (the
  // API allows 30 per address in 10 minutes): whole numbers typed with Arabic-Indic digits are
  // sent and stored exactly, shown in Western digits, and anything else is refused before sending.
  const MI04_SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/integer-input/', import.meta.url));
  const mi04Shot = async (name: string) => {
    if (process.env.CAPTURE_MI04 !== '1') return;
    mkdirSync(MI04_SHOTS, { recursive: true });
    await page.screenshot({ path: `${MI04_SHOTS}${name}.png`, fullPage: true });
  };
  const refusedBeforeSending = async (label: string, field: ReturnType<Page['getByLabel']>) => {
    const count = sent.length;
    await page.getByRole('button', { name: label }).click();
    await page.waitForTimeout(500);
    expect(await field.evaluate((input: HTMLInputElement) => input.validity.customError)).toBe(true);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(sent.length).toBe(count);
  };

  // 9. Arabic Stamp Card with a percentage discount, every count typed in Arabic-Indic digits.
  await page.getByRole('button', { name: 'العودة إلى البرامج' }).click();
  await page.getByRole('button', { name: 'برنامج جديد' }).click();
  await page
    .getByRole('group', { name: 'اختر قالبًا' })
    .getByRole('radio', { name: /^بطاقة أختام المنتجات/ })
    .click();
  await page.getByLabel('اسم البرنامج').fill('MI-04 stamp card');
  await page.getByLabel('المنتج المؤهَّل كما يراه العملاء').fill('فنجان قهوة');
  await page.getByLabel('خصم بنسبة مئوية').check();
  await page.getByLabel('المكافأة كما يراها العملاء').fill('خصم');
  await page.getByLabel('تاريخ البدء', { exact: true }).fill(today);
  await page.getByLabel('تاريخ الانتهاء', { exact: true }).fill(plusDays(today, 10));
  const arThreshold = page.getByLabel('عدد الأختام اللازمة للمكافأة');
  const arPerItem = page.getByLabel('أختام لكل منتج مؤهَّل');
  const arPercent = page.getByLabel('الخصم (%)');
  const arPreview = page.getByRole('region', { name: 'معاينة الشروط كما يراها العملاء' });
  // On 6d56bb4 pattern="[0-9]+" refused these and the model read them as NaN.
  await expect(arThreshold).not.toHaveAttribute('pattern');
  // 10. Technical and mixed formats are refused beside the field, in Arabic; the preview hides.
  for (const typed of ['1e1', '0x10', '4.5', '-1', '1,0', '١0']) {
    await arThreshold.fill(typed);
    await expect(
      page.getByText(/استخدم الأرقام فقط، من دون إشارات أو كسور أو مسافات أو فواصل/),
    ).toBeVisible();
    await expect(arPreview).toHaveCount(0);
    await expect(arThreshold).toHaveValue(typed);
  }
  await arThreshold.fill('١0');
  await mi04Shot('ar-threshold-mixed-refused');
  await refusedBeforeSending('حفظ المسودة', arThreshold);
  await arThreshold.fill('٠');
  await expect(page.getByText('أدخل عددًا صحيحًا من ⁦1⁩ إلى ⁦1000000⁩.')).toBeVisible();
  await arPerItem.fill('١١');
  await expect(page.getByText('أدخل عددًا صحيحًا من ⁦1⁩ إلى ⁦10⁩.')).toBeVisible();
  await arPercent.fill('١٠١');
  await expect(page.getByText('أدخل عددًا صحيحًا من ⁦1⁩ إلى ⁦100⁩.')).toBeVisible();
  await mi04Shot('ar-out-of-range-refused');
  await refusedBeforeSending('حفظ المسودة', arPercent);
  // 11. Valid Arabic-Indic digits: shown in Western digits on leaving the field, sent exactly.
  await arThreshold.fill('١٠');
  await arPerItem.fill('٢');
  await arPercent.fill('٢٠');
  await arThreshold.press('Tab');
  await expect(arThreshold).toHaveValue('10');
  await expect(arPerItem).toHaveValue('2');
  await arPerItem.press('Tab');
  await arPercent.press('Tab');
  await expect(arPercent).toHaveValue('20');
  await expect(arThreshold).toHaveCSS('direction', 'ltr');
  await expect(page.getByText(/استخدم الأرقام فقط|أدخل عددًا صحيحًا/)).toHaveCount(0);
  await expect(arPreview).toBeVisible();
  await mi04Shot('ar-stamp-card-normalized');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({
    method: 'POST',
    body: {
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 2 },
      reward: { kind: 'discount', percent: 20 },
    },
  });
  expect(await storedIntegers('MI-04 stamp card')).toEqual({
    draft_revision: 1,
    threshold: 10,
    stamps_per_item: 2,
    points_per_unit: null,
    reward_percent: 20,
    min_spend_minor: null,
  });

  // 12. Editing the draft: Western digits prefilled; an Extended Arabic-Indic edit saved exactly.
  await page.getByRole('button', { name: 'تعديل المسودة' }).click();
  await expect(arThreshold).toHaveValue('10');
  await expect(arPerItem).toHaveValue('2');
  await expect(arPercent).toHaveValue('20');
  await arThreshold.fill('۱۵');
  await save('حفظ المسودة');
  await expect(page.getByText('مسودة', { exact: true })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({
    method: 'PUT',
    body: { draftRevision: 1, earning: { threshold: 15, stampsPerItem: 2 }, reward: { percent: 20 } },
  });
  expect(await storedIntegers('MI-04 stamp card')).toMatchObject({ draft_revision: 2, threshold: 15 });

  // 13. English Visit Card: an Arabic-Indic threshold; the minimum spend keeps the money grammar.
  await page.getByRole('link', { name: 'English' }).click();
  await page.waitForURL('**/en/dashboard/programs/**');
  await page.getByRole('button', { name: 'New program' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Visit Card/ })
    .click();
  await page.getByLabel('Program name').fill('MI-04 visit card');
  await page.getByLabel('Reward as customers see it').fill('Gift');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 10));
  await page.getByLabel('Minimum spend in one transaction (in USD)').fill('4.50');
  const visitsField = page.getByLabel('Visits needed for the reward');
  await visitsField.fill('0x10');
  await expect(
    page.getByText('Use digits only, with no signs, decimals, spaces or separators.', { exact: false }),
  ).toBeVisible();
  await mi04Shot('en-visits-hex-refused');
  await refusedBeforeSending('Save draft', visitsField);
  await visitsField.fill('');
  await expect(page.getByText('Enter a whole number from ⁦1⁩ to ⁦1000000⁩.')).toBeVisible();
  await visitsField.fill('٥');
  await visitsField.press('Tab');
  await expect(visitsField).toHaveValue('5');
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({
    earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 450 },
  });
  expect(await storedIntegers('MI-04 visit card')).toMatchObject({ threshold: 5, min_spend_minor: '450' });

  // 14. English Spend Target: points threshold and points per unit typed in Arabic-Indic digits.
  await page.getByRole('button', { name: 'Back to programs' }).click();
  await page.getByRole('button', { name: 'New program' }).click();
  await page
    .getByRole('group', { name: 'Choose a template' })
    .getByRole('radio', { name: /^Spend Target/ })
    .click();
  await page.getByLabel('Program name').fill('MI-04 spend target');
  await page.getByLabel('Reward as customers see it').fill('Gift');
  await page.getByLabel('Start date', { exact: true }).fill(today);
  await page.getByLabel('End date', { exact: true }).fill(plusDays(today, 10));
  const pointsField = page.getByLabel('Points needed for the reward');
  const perUnitField = page.getByLabel('Points per earning unit');
  await perUnitField.fill('١٠٠١');
  await expect(page.getByText('Enter a whole number from ⁦1⁩ to ⁦1000⁩.')).toBeVisible();
  await refusedBeforeSending('Save draft', perUnitField);
  await pointsField.fill('١٠٠');
  await perUnitField.fill('٣');
  await perUnitField.press('Tab');
  await expect(pointsField).toHaveValue('100');
  await expect(perUnitField).toHaveValue('3');
  await expect(page.getByRole('region', { name: 'Customer terms preview' })).toBeVisible();
  await mi04Shot('en-spend-target-normalized');
  await save('Save draft');
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({
    earning: { mechanic: 'points', threshold: 100, pointsPerUnit: 3 },
  });
  expect(await storedIntegers('MI-04 spend target')).toMatchObject({ threshold: 100, points_per_unit: 3 });
  // Every whole number the page ever sent was an integer, never a string, NaN or a fraction.
  for (const write of sent) {
    const body = write.body as { earning?: Record<string, unknown>; reward?: Record<string, unknown> } | null;
    for (const value of [
      body?.earning?.threshold,
      body?.earning?.stampsPerItem,
      body?.earning?.pointsPerUnit,
      body?.reward?.percent,
    ])
      if (value !== undefined) expect(Number.isSafeInteger(value), write.path).toBe(true);
  }
});

/** Persisted whole-number columns of a program, by name (owner decision 39 evidence). */
async function storedIntegers(name: string) {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-mi04',
  });
  const db = createDb(pool);
  try {
    return await db
      .selectFrom('programs')
      .select([
        'draft_revision',
        'threshold',
        'stamps_per_item',
        'points_per_unit',
        'reward_percent',
        'min_spend_minor',
      ])
      .where('retailer_id', '=', A.id)
      .where('name', '=', name)
      .executeTakeFirstOrThrow();
  } finally {
    await db.destroy();
  }
}
