import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, createPool, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { SystemClock } from '@tornaki/platform';

/**
 * Owner decision 39 (MI-03): the platform console's bank-transfer proposal reads its amount as a
 * positive whole number of the invoice currency's minor units. Refused text is explained in English
 * and Arabic and never sent; a valid amount, in Western or Arabic-Indic digits, is sent and stored
 * exactly; the server still refuses an amount that differs from the invoice. One sign-in (the API
 * allows 30 per address in 10 minutes), desktop only. Synthetic retailers and invoices; the local
 * fake gateway. Set CAPTURE_MI03=1 to refresh the screenshots.
 */
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/integer-input/', import.meta.url));
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const OPERATOR = SYNTHETIC_PERSONAS['synthetic-finance-operator'].userId;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(new Date());

const withDb = async <T>(work: (db: ReturnType<typeof createDb>) => Promise<T>): Promise<T> => {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 2,
    applicationName: 'e2e-mi03',
  });
  const db = createDb(pool);
  try {
    return await work(db);
  } finally {
    await db.destroy();
  }
};

/** A synthetic retailer whose three-month invoice is open, as after its first shop approval. */
const openInvoice = (label: string) =>
  withDb(async (db) => {
    const clock = new SystemClock();
    const gateway = new FakePaymentGateway(
      mkdtempSync(join(tmpdir(), 'tornaki-e2e-mi03-gw-')),
      clock,
      'test',
      'synthetic-e2e-mi03-secret',
    );
    const deps: BillingDeps = { db, clock, gateway, settings: DEFAULT_SETTINGS };
    const retailer = await db
      .insertInto('retailers')
      .values({
        legal_name: `Synthetic Transfer ${label} ${Date.now()}`,
        is_synthetic: true,
        country_code: 'LB',
        billing_email: 'billing@example.invalid',
        created_by: OWNER,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await selectPlan(deps, {
      actorUserId: OWNER,
      retailerId: retailer.id,
      plan: 'basic',
      term: 3,
      renewalMode: 'manual',
    });
    const invoiceId = (await db
      .transaction()
      .execute((trx) => startFirstTerm(trx, deps, retailer.id))) as string;
    const invoice = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', invoiceId)
      .executeTakeFirstOrThrow();
    return {
      id: invoice.id,
      reference: invoice.reference as string,
      total: Number(invoice.total_minor),
      currency: invoice.currency,
    };
  });

const storedTransfers = (invoiceId: string) =>
  withDb((db) =>
    db
      .selectFrom('bank_transfers')
      .select(['amount_minor', 'currency', 'bank_reference', 'status', 'proposed_by'])
      .where('invoice_id', '=', invoiceId)
      .execute(),
  );

const toArabicIndic = (value: number) => [...String(value)].map((d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).join('');

async function confirmMfaIfAsked(page: Page) {
  const dialog = page.locator('dialog.modal');
  await page.waitForTimeout(500);
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('input').fill('000000');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
  }
}

test('finance: the bank-transfer amount is exact minor units; refused text is never sent (decision 39)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Finance console journey on desktop');
  test.slow();
  const shot = async (name: string) => {
    if (process.env.CAPTURE_MI03 !== '1') return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
  };
  const western = await openInvoice('western');
  const arabic = await openInvoice('arabic');
  // Every proposal the page sends, with its body and response status.
  const sent: { amountMinor: unknown; invoiceReference: string; bankReference: string; valueDate: string }[] =
    [];
  const statuses: number[] = [];
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname === '/v1/platform/finance/bank-transfers' &&
      request.method() === 'POST'
    )
      sent.push(request.postDataJSON());
  });
  page.on('response', (response) => {
    const request = response.request();
    if (
      new URL(request.url()).pathname === '/v1/platform/finance/bank-transfers' &&
      request.method() === 'POST'
    )
      statuses.push(response.status());
  });

  // 1. The finance operator opens the console's Finance tab (one sign-in for the whole journey).
  await page.goto(`/en/sign-in/?next=${encodeURIComponent('/en/admin/')}`);
  await page.locator('.provider-google').click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText('Synthetic Finance Operator', { exact: true }) })
    .click();
  await page.waitForURL('**/en/admin/**');
  await confirmMfaIfAsked(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Bank transfers awaiting approval' })).toBeVisible();

  // 2. The amount's meaning is stated beside it.
  const amount = page.getByLabel('Amount (minor units)');
  await expect(amount).toHaveAttribute('inputmode', 'numeric');
  await expect(amount).toHaveAttribute('dir', 'ltr');
  await expect(
    page.getByText(
      /The invoice total as a whole number in the smallest unit of the invoice currency, for example cents: ⁦USD 12\.50⁩ is ⁦1250⁩\. It is sent exactly as entered and never converted\./,
    ),
  ).toBeVisible();
  // Owner decision 40 (MI-06): the identifier fields are labelled in words; their ids and request
  // names are unchanged (the bodies below still carry invoiceReference, bankReference, valueDate).
  for (const [label, id] of [
    ['Invoice reference', 'bt-invoiceReference'],
    ['Bank reference', 'bt-bankReference'],
    ['Value date', 'bt-valueDate'],
  ] as const)
    await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('id', id);
  await expect(page.getByText(/^(invoiceReference|bankReference|valueDate)$/)).toHaveCount(0);
  await page.getByLabel('Invoice reference', { exact: true }).fill(western.reference);
  await page.getByLabel('Bank reference', { exact: true }).fill(`SYNTH-E2E-MI03-EN-${Date.now()}`);
  await page.getByLabel('Value date', { exact: true }).fill(today);

  // 3-4. Technical and malformed formats: explained, marked invalid, and nothing is sent.
  const form = page.locator('form', { has: amount });
  const propose = form.getByRole('button', { name: 'Propose' });
  for (const [typed, message] of [
    [
      '1e3',
      'Use digits only (a whole number of minor units), with no signs, decimals, spaces, separators or symbols.',
    ],
    [
      '0x10',
      'Use digits only (a whole number of minor units), with no signs, decimals, spaces, separators or symbols.',
    ],
    [
      '12.50',
      'Use digits only (a whole number of minor units), with no signs, decimals, spaces, separators or symbols.',
    ],
    [
      '-1250',
      'Use digits only (a whole number of minor units), with no signs, decimals, spaces, separators or symbols.',
    ],
    [
      '1,250',
      'Use digits only (a whole number of minor units), with no signs, decimals, spaces, separators or symbols.',
    ],
    ['0', 'The amount must be greater than zero.'],
    ['9007199254740992', 'This amount is too large.'],
    ['', 'Enter the amount.'],
  ] as const) {
    await amount.fill(typed);
    await propose.click();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(await amount.evaluate((input: HTMLInputElement) => input.validity.customError)).toBe(true);
    await expect(amount).toHaveValue(typed);
    if (typed === '1e3') await shot('en-finance-exponent-refused');
  }
  await page.waitForTimeout(300);
  expect(sent).toEqual([]);
  expect(await storedTransfers(western.id)).toEqual([]);

  // 7. A well-formed amount that differs from the invoice is sent, and the server refuses it.
  await amount.fill(String(western.total + 1));
  await propose.click();
  await expect.poll(() => statuses.length).toBe(1);
  expect(statuses).toEqual([409]);
  expect(sent.at(-1)?.amountMinor).toBe(western.total + 1);
  await expect(page.locator('.alert-error').first()).toBeVisible();
  expect(await storedTransfers(western.id)).toEqual([]);

  // 5. The exact total in Western digits is sent and stored exactly.
  await amount.fill(String(western.total));
  await expect(page.getByText(/Use digits only|greater than zero|too large|Enter the amount/)).toHaveCount(0);
  await propose.click();
  await expect.poll(() => statuses.length).toBe(2);
  expect(statuses[1]).toBeLessThan(300);
  expect(sent.at(-1)).toEqual({
    invoiceReference: western.reference,
    amountMinor: western.total,
    bankReference: expect.stringMatching(/^SYNTH-E2E-MI03-EN-/),
    valueDate: today,
  });
  await expect(page.locator('.card', { hasText: western.reference })).toBeVisible();
  const westernRows = await storedTransfers(western.id);
  expect(westernRows).toHaveLength(1);
  expect(westernRows[0]).toMatchObject({
    currency: western.currency,
    status: 'proposed',
    proposed_by: OPERATOR,
  });
  expect(Number(westernRows[0]?.amount_minor)).toBe(western.total);

  // 6. Arabic, right to left: refusals in Arabic, then Arabic-Indic digits sent as the same integer.
  await page.getByRole('link', { name: 'العربية' }).click();
  await page.waitForURL('**/ar/admin/**');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const arAmount = page.getByLabel('المبلغ (بأصغر وحدة)');
  await expect(page.getByText(/إجمالي الفاتورة عددًا صحيحًا بأصغر وحدة لعملة الفاتورة/)).toBeVisible();
  for (const [label, id] of [
    ['مرجع الفاتورة', 'bt-invoiceReference'],
    ['المرجع المصرفي', 'bt-bankReference'],
    ['تاريخ القيمة', 'bt-valueDate'],
  ] as const)
    await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('id', id);
  await expect(page.getByText(/^(invoiceReference|bankReference|valueDate)$/)).toHaveCount(0);
  await page.getByLabel('مرجع الفاتورة', { exact: true }).fill(arabic.reference);
  await page.getByLabel('المرجع المصرفي', { exact: true }).fill(`SYNTH-E2E-MI03-AR-${Date.now()}`);
  await page.getByLabel('تاريخ القيمة', { exact: true }).fill(today);
  const arPropose = page.locator('form', { has: arAmount }).getByRole('button', { name: 'اقترح' });
  const before = sent.length;
  for (const typed of ['١e٣', '٠x١٠', '١٢٫٥٠', '١2٥0']) {
    await arAmount.fill(typed);
    await arPropose.click();
    await expect(page.getByText(/استخدم الأرقام فقط \(عددًا صحيحًا بأصغر وحدة\)/)).toBeVisible();
    await expect(arAmount).toHaveAttribute('aria-invalid', 'true');
  }
  await arAmount.fill('٠');
  await arPropose.click();
  await expect(page.getByText('يجب أن يكون المبلغ أكبر من صفر.')).toBeVisible();
  await shot('ar-finance-zero-refused');
  await page.waitForTimeout(300);
  expect(sent.length).toBe(before);
  await arAmount.fill(toArabicIndic(arabic.total));
  await expect(arAmount).not.toHaveAttribute('aria-invalid', 'true');
  await expect(arAmount).toHaveCSS('direction', 'ltr');
  await shot('ar-finance-arabic-indic');
  await arPropose.click();
  await expect.poll(() => statuses.length).toBe(3);
  expect(statuses[2]).toBeLessThan(300);
  expect(sent.at(-1)).toMatchObject({
    invoiceReference: arabic.reference,
    amountMinor: arabic.total,
    valueDate: today,
  });
  const arabicRows = await storedTransfers(arabic.id);
  expect(arabicRows).toHaveLength(1);
  expect(Number(arabicRows[0]?.amount_minor)).toBe(arabic.total);
  expect(arabicRows[0]).toMatchObject({
    currency: arabic.currency,
    status: 'proposed',
    proposed_by: OPERATOR,
  });

  // Every proposal the page ever sent carried a safe integer, never a string, NaN or a fraction.
  expect(sent).toHaveLength(3);
  for (const body of sent) expect(Number.isSafeInteger(body.amountMinor)).toBe(true);
});
