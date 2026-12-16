import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { CODE_SINK_DIR } from './paths';

/**
 * UX-01 for the sign-in screens: English and Arabic journeys through the real static export
 * and API (local fake providers, synthetic identities only).
 */
async function latestCode(e164: string): Promise<string> {
  const prefix = `${e164.slice(1)}-`;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const names = (await readdir(CODE_SINK_DIR)).filter((name) => name.startsWith(prefix));
    const messages = await Promise.all(
      names.map(
        async (name) =>
          JSON.parse(await readFile(join(CODE_SINK_DIR, name), 'utf8')) as {
            code: string;
            deliveredAt: string;
          },
      ),
    );
    messages.sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt));
    const code = messages.at(-1)?.code;
    if (code) return code;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`no code for ${e164}`);
}

const arabicDigits = (digits: string) =>
  digits.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));

/** Numbers differ per browser project: one code per number per minute is the send limit. */
function numbers(projectName: string) {
  return projectName.startsWith('desktop')
    ? { existing: '+12025550101', display: '+1 202 555 0101', wrongCode: '+12025550125' }
    : { existing: '+12025550124', display: '+1 202 555 0124', wrongCode: '+12025550126' };
}

async function expectDirection(page: Page, lang: string, dir: string) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  expect(await page.evaluate(() => getComputedStyle(document.body).direction)).toBe(dir);
}

test('English: sign in with a social method through the local fake, then sign out', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/en/sign-in/');
  await expectDirection(page, 'en', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to Tornaki');

  // Left to right: the logo sits at the start (left), the language switch at the end.
  const word = await page.locator('.signin-header .brand-logo').boundingBox();
  const language = await page.getByRole('link', { name: 'العربية' }).boundingBox();
  expect(word && language && word.x < language.x).toBe(true);

  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Local synthetic sign-in' })).toBeVisible();
  await page.getByRole('button', { name: 'Synthetic Customer 1' }).click();
  await expect(page.getByRole('status')).toHaveText('Signed in as Synthetic Customer 1');
  await page.screenshot({ path: testInfo.outputPath('en-signed-in.png'), fullPage: true });

  const cookies = await context.cookies('http://localhost:4100');
  const access = cookies.find((cookie) => cookie.name === '__Host-tornaki_access');
  expect(access).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
  expect(await page.evaluate(() => document.cookie)).not.toContain('tornaki_access');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('Arabic: right-to-left layout and phone sign-in with a WhatsApp code typed in Arabic-Indic digits', async ({
  page,
}, testInfo) => {
  const { existing, display } = numbers(testInfo.project.name);
  await page.goto('/ar/sign-in/');
  await expectDirection(page, 'ar', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('تسجيل الدخول إلى Tornaki');

  // Mirrored layout: the logo sits at the start (right), the language switch at the end (left).
  const word = await page.locator('.signin-header .brand-logo').boundingBox();
  const language = await page.getByRole('link', { name: 'English' }).boundingBox();
  expect(word && language && word.x > language.x).toBe(true);
  // The phone field stays left to right so digits keep their order.
  await expect(page.locator('#phone')).toHaveAttribute('dir', 'ltr');
  await page.screenshot({ path: testInfo.outputPath('ar-start.png'), fullPage: true });

  await page.getByLabel('رقم الهاتف المحمول').fill(display);
  await page.getByRole('button', { name: 'إرسال الرمز عبر واتساب' }).click();
  await expect(page.getByText('أدخل الرمز المؤلّف من 6 أرقام')).toBeVisible();
  // The masked number is its own left-to-right run inside the Arabic sentence.
  const masked = page.locator('label[for="code"] bdi');
  await expect(masked).toHaveAttribute('dir', 'ltr');
  await expect(masked).toHaveText(/^\+\d{3}•+\d{2}$/);
  expect(await masked.evaluate((element) => getComputedStyle(element).direction)).toBe('ltr');
  await expect(page.locator('.code-boxes')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('timer')).toContainText('يمكنك إعادة الإرسال بعد');

  await page.locator('#code').fill(arabicDigits(await latestCode(existing)));
  await expect(page.locator('.code-boxes .box').first()).not.toHaveText('');
  await page.getByRole('button', { name: 'تحقّق وسجّل الدخول' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('تم تسجيل دخولك');
  await expect(page.getByRole('status')).toContainText('مسجَّل الدخول باسم');
  await page.screenshot({ path: testInfo.outputPath('ar-signed-in.png'), fullPage: true });

  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page.getByRole('button', { name: 'إرسال الرمز عبر واتساب' })).toBeVisible();
});

test('Arabic: invalid number and wrong code show Arabic errors, and recovery is possible', async ({
  page,
}, testInfo) => {
  const { wrongCode } = numbers(testInfo.project.name);
  await page.goto('/ar/sign-in/');
  await page.getByLabel('رقم الهاتف المحمول').fill('12345');
  await page.getByRole('button', { name: 'إرسال الرمز عبر واتساب' }).click();
  // Next.js renders its own empty route announcer with role="alert"; target the form's error.
  const alert = page.locator('p.alert.error');
  await expect(alert).toHaveText('أدخل رقم هاتف محمول صحيحًا مع رمز البلد.');

  await page.getByLabel('رقم الهاتف المحمول').fill(wrongCode);
  await page.getByRole('button', { name: 'إرسال الرمز عبر واتساب' }).click();
  await expect(page.getByText('أدخل الرمز المؤلّف من 6 أرقام')).toBeVisible();
  const right = await latestCode(wrongCode);
  await page.locator('#code').fill(right === '111111' ? '222222' : '111111');
  await page.getByRole('button', { name: 'تحقّق وسجّل الدخول' }).click();
  await expect(alert).toHaveText('الرمز غير صحيح. المحاولات المتبقية: 4.');
  await page.screenshot({ path: testInfo.outputPath('ar-wrong-code.png'), fullPage: true });

  await page.locator('#code').fill(right);
  await page.getByRole('button', { name: 'تحقّق وسجّل الدخول' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('تم تسجيل دخولك');
});

test('the language switch moves between the English and Arabic screens', async ({ page }) => {
  await page.goto('/en/sign-in/');
  await page.getByRole('link', { name: 'العربية' }).click();
  await expect(page).toHaveURL(/\/ar\/sign-in\/$/);
  await expectDirection(page, 'ar', 'rtl');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\/$/);
});
