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
});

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

  // Arabic: "," decimal, "." grouping; "4.50" is refused, never read as 4.50 or 450. Edits are
  // not saved here: the API's CORS policy does not allow PUT from the dashboard origin (a
  // pre-existing gap recorded in the handover), so each amount is saved as a new draft.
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
