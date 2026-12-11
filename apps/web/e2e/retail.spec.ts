import { expect, test, type Page } from '@playwright/test';

/**
 * Retailer and reviewer journeys (UX-01 for phase 02): an English-speaking owner registers,
 * chooses a plan, submits evidence, adds a brand and a shop; an Arabic-speaking reviewer
 * approves the cases in RTL; the owner pays through the synthetic hosted checkout and the
 * subscription becomes active only after the server confirms the payment with the provider.
 */
const PDF = Buffer.from('%PDF-1.4\n% synthetic e2e document\n%%EOF\n');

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
  await owner.getByLabel('Map pin latitude').fill('33.8938');
  await owner.getByLabel('Map pin longitude').fill('35.5018');
  await owner.getByRole('button', { name: 'Add a shop' }).click();
  const shop = owner.getByRole('region', { name: 'Location verification · E2E Bakery · Hamra' });
  await shop
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'lease.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(shop.getByText('Ready')).toBeVisible();
  await shop.getByRole('button', { name: 'Submit for review' }).click();
  await expect(shop.getByText('Pending review')).toBeVisible();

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
