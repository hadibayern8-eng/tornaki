import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/**
 * Landing page (owner decision 6): both languages, desktop and narrow mobile. Prices come from
 * the provisional catalog; the calculator follows the business-flow examples (BRF: six Basic
 * shops cost $35 a month and $350 a year). Set CAPTURE_LANDING=1 to refresh the screenshots in
 * docs/landing/screenshots.
 */
const SHOTS = fileURLToPath(new URL('../../../docs/landing/screenshots/', import.meta.url));

for (const locale of ['en', 'ar'] as const) {
  test(`renders every section in ${locale} with the right direction and no horizontal overflow`, async ({
    page,
  }, info) => {
    await page.goto(`/${locale}/`);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const title = locale === 'en' ? 'Make every visit worth coming back for.' : 'اجعل كل زيارة تستحق العودة.';
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    for (const id of ['how', 'customers', 'plans', 'faq'])
      await expect(page.locator(`#${id}`)).toBeAttached();
    await expect(page.locator('.plan-card')).toHaveCount(3);
    await expect(page.locator('.plan-card .chip').first()).toBeVisible();
    await expect(page.locator('footer a[href*="/legal/"]')).toHaveCount(5);
    await expect(
      page.getByRole('link', { name: locale === 'en' ? 'Get started' : 'ابدأ الآن' }).first(),
    ).toHaveAttribute('href', `/${locale}/register/`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    // Illustrative previews are labelled as such.
    expect(
      await page.getByText(locale === 'en' ? 'Illustrative preview' : 'معاينة توضيحية').count(),
    ).toBeGreaterThan(1);
    if (process.env.CAPTURE_LANDING === '1') {
      mkdirSync(SHOTS, { recursive: true });
      const viewport = info.project.name.includes('mobile') ? 'mobile' : 'desktop';
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.screenshot({ path: `${SHOTS}${locale}-${viewport}.png`, fullPage: true });
    }
  });
}

test('computes term and additional-shop prices on the page', async ({ page }) => {
  await page.goto('/en/#plans');
  const basic = page.locator('.plan-card').first();
  await expect(basic.locator('.price')).toHaveText('$100');
  const add = page.getByRole('button', { name: 'Add a shop' });
  for (let index = 0; index < 5; index += 1) await add.click();
  await expect(page.locator('.stepper output')).toHaveText('6');
  await expect(basic.locator('.price')).toHaveText('$350');
  await expect(basic).toContainText('5 additional at $50 each');
  await page.getByRole('button', { name: 'Monthly' }).click();
  await expect(basic.locator('.price')).toHaveText('$35');
  await expect(page.locator('.plan-card').nth(1).locator('.price')).toHaveText('$60');
  await expect(page.locator('.plan-card').nth(2).locator('.price')).toHaveText('$90');
  await expect(page.getByRole('button', { name: 'Remove a shop' })).toBeEnabled();
});

test('is usable by keyboard: skip link first, visible focus, FAQ toggles', async ({ page }) => {
  await page.goto('/en/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  const question = page.locator('.faq summary').first();
  await question.focus();
  const outline = await question.evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.locator('.faq details').first()).toHaveAttribute('open', '');
});

test('shows a placeholder for legal pages instead of invented terms', async ({ page }) => {
  await page.goto('/ar/legal/account-deletion/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('حذف حسابك');
});
