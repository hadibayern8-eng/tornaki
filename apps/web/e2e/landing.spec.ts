import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Landing page (owner decision 6; phase 02 visual refinement): both languages, desktop and narrow
 * mobile. Prices come from the provisional catalog; the calculator follows the business-flow
 * examples (BRF: six Basic shops cost $35 a month and $350 a year). Set CAPTURE_LANDING=1 to
 * refresh the screenshots in docs/landing/screenshots/refinement (the earlier captures in
 * docs/landing/screenshots are kept for comparison).
 */
const SHOTS = fileURLToPath(new URL('../../../docs/landing/screenshots/refinement/', import.meta.url));

for (const locale of ['en', 'ar'] as const) {
  test(`renders every section in ${locale} with the right direction and no horizontal overflow`, async ({
    page,
  }) => {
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
  });

  test(`hero media, feature motifs and self-hosted fonts in ${locale}`, async ({ page }) => {
    const external: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname !== 'localhost') external.push(request.url());
    });
    await page.goto(`/${locale}/`);
    const hero = page.locator('.hero-media');
    await expect(hero.locator('figcaption')).toBeVisible();
    // The hero image resolves in the static export and reserves its space (no layout shift).
    const image = hero.locator('.hero-frame > img');
    await expect(image).toHaveAttribute('width', /\d+/);
    await expect(image).toHaveAttribute('fetchpriority', 'high');
    await expect
      .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBeGreaterThan(0);
    // Both languages show the same photograph (owner's choice), with localized alt and caption.
    await expect(image).toHaveAttribute('alt', locale === 'en' ? /stamp card/ : /بطاقة أختام/);
    await expect(hero.locator('figcaption')).toContainText(
      locale === 'en' ? 'not a real shop' : 'وليست متجرًا حقيقيًا',
    );
    // The concept's curved apricot brush stroke under the headline's last words.
    const brush = page.locator('.hero h1 .underline svg.brush path');
    await expect(brush).toHaveCount(1);
    expect(await brush.getAttribute('d')).toMatch(/C/);
    expect(await page.locator('.hero h1 .brush').evaluate((element) => getComputedStyle(element).fill)).toBe(
      'rgb(255, 171, 120)',
    );
    await expect(page.locator('.hero h1 .underline')).toHaveText(
      locale === 'en' ? 'back for.' : 'تستحق العودة.',
    );
    // Feature cards: localized stamp card and reward ticket, decorative only.
    await expect(page.locator('.stamp-card-art')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('.stamp-card-art .stamp.earned')).toHaveCount(3);
    await expect(page.locator('.unlock-visual .reward-pill')).toContainText(
      locale === 'en' ? 'Free coffee' : 'قهوة مجانية',
    );
    // No QR artwork outside the labelled, non-functional cashier preview (no static merchant QR).
    await expect(page.locator('img[src*="qr" i]')).toHaveCount(0);
    await expect(page.locator('.qr-mock')).toHaveCount(1);
    await expect(page.locator('.hero .qr-mock, .features-trio .qr-mock')).toHaveCount(0);
    // Typography: the self-hosted faces load; nothing is requested from another origin.
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() =>
      [...document.fonts]
        .filter((face) => face.status === 'loaded')
        .map((face) => face.family.replaceAll('"', '')),
    );
    for (const family of locale === 'en'
      ? ['Libre Baskerville', 'Inter']
      : ['Noto Naskh Arabic', 'Noto Sans Arabic'])
      expect(loaded).toContain(family);
    // The font each role actually renders with (ADR 0012 table), not just the declared stack.
    const roles =
      locale === 'en'
        ? {
            // The header shows the Logo A artwork, not text (brand.spec.ts).
            '.hero h1': 'Libre Baskerville',
            '.hero .lead': 'Inter',
            '.hero .button-primary': 'Inter',
            '.hero .eyebrow': 'IBM Plex Mono',
            '.hero-ticket .ticket-label': 'IBM Plex Mono',
          }
        : {
            '.hero h1': 'Noto Naskh Arabic',
            '.feature h2': 'Noto Naskh Arabic',
            '.hero .lead': 'Noto Sans Arabic',
            '.hero .button-primary': 'Noto Sans Arabic',
            '.hero .eyebrow': 'Noto Sans Arabic',
            '.hero-ticket .ticket-label': 'Noto Sans Arabic',
          };
    for (const [selector, family] of Object.entries(roles))
      // Chromium may append the face's style, e.g. "IBM Plex Mono Medium".
      expect(await renderedFont(page, selector), selector).toMatch(new RegExp(`^${family}`));
    expect(external).toEqual([]);
  });
}

/** The family that renders most glyphs of an element, as Chromium reports it. */
async function renderedFont(page: Page, selector: string): Promise<string> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  await cdp.detach();
  return [...fonts].sort((a, b) => b.glyphCount - a.glyphCount)[0]?.familyName ?? '';
}

test('the public typography does not reach the retailer dashboard', async ({ page }) => {
  await page.goto('/en/sign-in/');
  const body = await page.locator('body').evaluate((element) => getComputedStyle(element).fontFamily);
  expect(body).not.toContain('Inter');
  expect(await page.locator('.public-site').count()).toBe(0);
});

test('fits a 320 px screen in both languages with the menu reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  for (const locale of ['en', 'ar'] as const) {
    await page.goto(`/${locale}/`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.locator('.mobile-menu summary').click();
    await expect(page.locator('.mobile-menu .panel a[href$="/register/"]')).toBeVisible();
  }
});

/**
 * Refinement evidence: full-page and above-the-fold captures at 1440 and 1280 px desktop and a
 * 390 px phone, in both languages. Only with CAPTURE_LANDING=1, once (desktop project).
 */
test('captures refinement screenshots', async ({ browser }, info) => {
  test.skip(process.env.CAPTURE_LANDING !== '1' || info.project.name !== 'desktop-chromium');
  mkdirSync(SHOTS, { recursive: true });
  const viewports = [
    { name: 'desktop-1440', width: 1440, height: 900, mobile: false },
    { name: 'desktop-1280', width: 1280, height: 800, mobile: false },
    { name: 'mobile-390', width: 390, height: 844, mobile: true },
  ];
  for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.mobile ? 2 : 1,
      isMobile: viewport.mobile,
      hasTouch: viewport.mobile,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    for (const locale of ['en', 'ar'] as const) {
      await page.goto(`/${locale}/`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${SHOTS}${locale}-${viewport.name}-fold.png` });
      await page.screenshot({ path: `${SHOTS}${locale}-${viewport.name}-full.png`, fullPage: true });
    }
    await context.close();
  }
});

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
