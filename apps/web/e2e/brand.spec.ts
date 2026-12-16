import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Logo A integration (owner decision 34; docs/brand/guidelines.md). On every web surface that
 * shows the identity: the approved variant for its background, the artwork's own ratio with no
 * transform or mirroring, the catalog's accessible name, the inline-start position in English
 * (left) and Arabic (right), and at least one rendered apricot dot of clear space measured from the
 * visible artwork. Also the website icons: same-origin links whose files the static export serves
 * byte for byte. Set CAPTURE_BRAND=1 to refresh docs/ux/screenshots/logo-a (desktop project).
 */
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/logo-a/', import.meta.url));

/** Canvas size and the apricot dot's diameter in canvas units (circle r = 20.6 at the lockup's symbol scale). */
const LOCKUPS = {
  horizontal: { width: 840, height: 232, dot: 41.2 },
  compact: { width: 752, height: 162, dot: 41.2 * 0.665 },
} as const;

const HOME = { en: 'Tornaki home', ar: 'الصفحة الرئيسية لـ Tornaki' } as const;

type Box = { left: number; top: number; right: number; bottom: number };

/** The bounds of the logo's visible (non-transparent) pixels, in CSS pixels. */
async function artworkBox(logo: Locator): Promise<Box> {
  return logo.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const rect = element.getBoundingClientRect();
    const scale = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(rect.width * scale);
    canvas.height = Math.round(rect.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d context');
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let left = canvas.width;
    let top = canvas.height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < canvas.height; y += 1)
      for (let x = 0; x < canvas.width; x += 1)
        if ((data[(y * canvas.width + x) * 4 + 3] ?? 0) > 0) {
          left = Math.min(left, x);
          right = Math.max(right, x + 1);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y + 1);
        }
    if (right < 0) throw new Error('logo rendered no pixels');
    return {
      left: rect.left + left / scale,
      top: rect.top + top / scale,
      right: rect.left + right / scale,
      bottom: rect.top + bottom / scale,
    };
  });
}

/** Distance between two boxes (0 when they overlap). */
function gap(a: Box, b: Box): number {
  const dx = Math.max(b.left - a.right, a.left - b.right, 0);
  const dy = Math.max(b.top - a.bottom, a.top - b.bottom, 0);
  return Math.hypot(dx, dy);
}

async function boxOf(locator: Locator): Promise<Box> {
  const rect = await locator.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

/**
 * Checks one placement: file, load, ratio, no transform, accessible name, inline-start position
 * inside `frame`, and clear space from `frame`'s edges, the viewport and every `neighbours` box.
 */
async function expectLogo(
  page: Page,
  {
    logo,
    file,
    lockup,
    name,
    frame,
    neighbours,
    rtl,
  }: {
    logo: Locator;
    file: string;
    lockup: keyof typeof LOCKUPS;
    name: string;
    frame: Locator;
    neighbours: Locator[];
    rtl: boolean;
  },
) {
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute('src', `/images/brand/${file}`);
  await expect(logo).toHaveAttribute('alt', name);
  await expect
    .poll(() => logo.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);

  const { width, height, dot } = LOCKUPS[lockup];
  const shown = await boxOf(logo);
  const ratio = (shown.right - shown.left) / (shown.bottom - shown.top);
  expect(Math.abs(ratio - width / height) / (width / height), 'aspect ratio').toBeLessThan(0.01);
  // Never transformed: no mirror, rotation, skew or scale on the image or its link.
  for (const target of [logo, logo.locator('xpath=..')]) {
    const style = await target.evaluate((element) => {
      const computed = getComputedStyle(element);
      return { transform: computed.transform, rotate: computed.rotate, scale: computed.scale };
    });
    expect(style).toEqual({ transform: 'none', rotate: 'none', scale: 'none' });
  }

  // Inline start: left in English, right in Arabic.
  const box = await boxOf(frame);
  const art = await artworkBox(logo);
  const middle = (box.left + box.right) / 2;
  if (rtl) expect(art.left, 'Arabic: logo on the right').toBeGreaterThan(middle);
  else expect(art.right, 'English: logo on the left').toBeLessThan(middle);

  // Clear space: one rendered apricot dot around the visible artwork.
  const space = (dot / height) * (shown.bottom - shown.top);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('no viewport');
  expect(art.top - box.top, 'space above').toBeGreaterThanOrEqual(space);
  expect(box.bottom - art.bottom, 'space below').toBeGreaterThanOrEqual(space);
  expect(art.left, 'space from the left edge').toBeGreaterThanOrEqual(space);
  expect(viewport.width - art.right, 'space from the right edge').toBeGreaterThanOrEqual(space);
  for (const neighbour of neighbours) {
    if (!(await neighbour.isVisible())) continue;
    expect(gap(art, await boxOf(neighbour)), `space to ${neighbour.toString()}`).toBeGreaterThanOrEqual(
      space,
    );
  }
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

/** Brand files requested by the page, and any request leaving the origin. */
function watchRequests(page: Page) {
  const brand: { url: string; status: number }[] = [];
  const external: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/images/brand/'))
      brand.push({ url: url.pathname, status: response.status() });
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.hostname !== 'localhost') external.push(request.url());
  });
  return { brand, external };
}

for (const locale of ['en', 'ar'] as const) {
  const rtl = locale === 'ar';

  test(`public header and footer show the horizontal lockups in ${locale}`, async ({ page }) => {
    const requests = watchRequests(page);
    for (const path of ['/', '/legal/privacy/']) {
      await page.goto(`/${locale}${path}`);
      const header = page.locator('.site-header');
      const link = header.getByRole('link', { name: HOME[locale], exact: true });
      await expect(link).toHaveAttribute('href', `/${locale}/`);
      await expectLogo(page, {
        logo: link.locator('img'),
        file: 'horizontal-primary.svg',
        lockup: 'horizontal',
        name: HOME[locale],
        frame: header,
        neighbours: [header.locator('.site-nav'), header.locator('.mobile-menu summary')],
        rtl,
      });
      // The old typeset wordmark is gone.
      await expect(page.locator('.wordmark, .mini-wordmark')).toHaveCount(0);

      const footer = page.locator('.site-footer');
      const footerLink = footer.getByRole('link', { name: HOME[locale], exact: true });
      await footerLink.scrollIntoViewIfNeeded();
      await expectLogo(page, {
        logo: footerLink.locator('img'),
        file: 'horizontal-reverse.svg',
        lockup: 'horizontal',
        name: HOME[locale],
        frame: footer,
        neighbours: [footer.locator('nav'), footer.locator('p')],
        rtl,
      });
      // Reverse goes on the plum footer.
      expect(await footer.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
        'rgb(53, 24, 47)',
      );
    }

    // The language switch still works from a page with the logo, at this width.
    await page.goto(`/${locale}/`);
    const menu = page.locator('.mobile-menu summary');
    if (await menu.isVisible()) await menu.click();
    await page
      .getByRole('link', { name: rtl ? 'English' : 'العربية' })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page.locator('html')).toHaveAttribute('lang', rtl ? 'en' : 'ar');
    await expect(page.locator('.site-header img.brand-logo')).toHaveAttribute(
      'src',
      '/images/brand/horizontal-primary.svg',
    );

    // Decorative illustrations use the approved artwork, hidden from assistive technology.
    await expect(page.locator('[aria-hidden="true"] img.mini-logo')).toHaveCount(2);
    await expect(page.locator('[aria-hidden="true"] img.mini-logo').first()).toHaveAttribute(
      'src',
      '/images/brand/wordmark-primary.svg',
    );
    // The stamp card's round postmark stays clear of its logo in both directions.
    const stampLogo = await boxOf(page.locator('.stamp-card-head .mini-logo'));
    const postmark = await boxOf(page.locator('.stamp-card-inner .round-stamp'));
    expect(gap(stampLogo, postmark), 'postmark beside the stamp-card logo').toBeGreaterThan(0);
    // The plum card behind the stamp card is mostly covered, so it carries no logo at all.
    await expect(page.locator('.stamp-card-back')).toBeEmpty();

    expect(requests.brand.length).toBeGreaterThan(0);
    for (const response of requests.brand) expect(response.status, response.url).toBeLessThan(400);
    expect(requests.external).toEqual([]);
  });

  test(`sign-in shows the compact lockup at the inline start in ${locale}`, async ({ page }) => {
    await page.goto(`/${locale}/sign-in/`);
    const header = page.locator('.signin-header');
    await expectLogo(page, {
      logo: header.getByRole('img', { name: 'Tornaki', exact: true }),
      file: 'compact-primary.svg',
      lockup: 'compact',
      name: 'Tornaki',
      frame: page.locator('.signin'),
      neighbours: [header.locator('.language')],
      rtl,
    });
    await header.locator('.language').click();
    await expect(page.locator('html')).toHaveAttribute('lang', rtl ? 'en' : 'ar');
  });

  test(`retailer dashboard and platform console show the compact lockup in ${locale}`, async ({ page }) => {
    for (const [persona, path] of [
      ['Synthetic Owner A', `/${locale}/dashboard/`],
      ['Synthetic Reviewer', `/${locale}/admin/`],
    ] as const) {
      await page.context().clearCookies();
      await signIn(page, locale, persona, path);
      await expect(page.locator('.workspace-top button.button-secondary')).toBeVisible();
      const top = page.locator('.workspace-top');
      const link = top.getByRole('link', { name: HOME[locale], exact: true });
      await expect(link).toHaveAttribute('href', `/${locale}/`);
      await expectLogo(page, {
        logo: link.locator('img'),
        file: 'compact-primary.svg',
        lockup: 'compact',
        name: HOME[locale],
        frame: top,
        neighbours: [top.locator('.bar > .row')],
        rtl,
      });
      // Navigation still works beside the logo.
      await expect(page.locator('.side-nav a[aria-current="page"]')).toBeVisible();
    }
  });
}

test('the website icons are same-origin and served byte for byte', async ({ page, request }) => {
  for (const path of ['/', '/en/', '/ar/', '/en/sign-in/', '/ar/dashboard/', '/en/legal/terms/']) {
    await page.goto(path);
    const links = await page
      .locator('head link[rel~="icon"], head link[rel="apple-touch-icon"]')
      .evaluateAll((elements) =>
        elements.map((element) => ({
          rel: element.getAttribute('rel'),
          href: (element as HTMLLinkElement).href,
          sizes: element.getAttribute('sizes'),
        })),
      );
    expect(
      links.map((link) => [link.rel, new URL(link.href).pathname]),
      path,
    ).toEqual([
      ['icon', '/images/brand/icons/favicon.ico'],
      ['icon', '/images/brand/icons/favicon.svg'],
      ['icon', '/images/brand/icons/favicon-32x32.png'],
      ['icon', '/images/brand/icons/favicon-16x16.png'],
      ['apple-touch-icon', '/images/brand/icons/apple-touch-icon-180x180.png'],
    ]);
    for (const link of links) {
      const url = new URL(link.href);
      expect(url.origin, link.href).toBe(new URL(page.url()).origin);
      const response = await request.get(url.pathname);
      expect(response.status(), url.pathname).toBe(200);
      expect(Buffer.compare(await response.body(), readFileSync(`${PUBLIC}${url.pathname.slice(1)}`))).toBe(
        0,
      );
    }
    // The robots policy and the absence of a web manifest are unchanged.
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    await expect(page.locator('head link[rel="manifest"]')).toHaveCount(0);
  }
});

/** Evidence screenshots for the assignment report (CAPTURE_BRAND=1, desktop project only). */
test('captures logo screenshots', async ({ browser }, info) => {
  test.skip(process.env.CAPTURE_BRAND !== '1' || info.project.name !== 'desktop-chromium');
  test.slow();
  mkdirSync(SHOTS, { recursive: true });
  const sizes = [
    { name: 'desktop', width: 1280, height: 800, scale: 1, mobile: false },
    { name: 'narrow', width: 360, height: 760, scale: 2, mobile: true },
  ];
  for (const size of sizes) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
      isMobile: size.mobile,
      hasTouch: size.mobile,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    for (const locale of ['en', 'ar'] as const) {
      const shot = (what: string) => `${SHOTS}${locale}-${size.name}-${what}.png`;
      await page.goto(`/${locale}/`, { waitUntil: 'networkidle' });
      await page.screenshot({ path: shot('landing') });
      await page.locator('.site-footer').screenshot({ path: shot('footer') });
      if (size.name === 'desktop') {
        await page.locator('.stamp-card-art').screenshot({ path: shot('stamp-card') });
        await page.locator('.mini-app').screenshot({ path: shot('mini-app') });
      }
      await page.goto(`/${locale}/sign-in/`, { waitUntil: 'networkidle' });
      await page.screenshot({ path: shot('sign-in') });
      for (const [persona, path, what] of [
        ['Synthetic Owner A', `/${locale}/dashboard/`, 'dashboard'],
        ['Synthetic Reviewer', `/${locale}/admin/`, 'admin'],
      ] as const) {
        await context.clearCookies();
        await signIn(page, locale, persona, path);
        await expect(page.locator('.workspace-top button.button-secondary')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await page.screenshot({ path: shot(what) });
      }
      await context.clearCookies();
    }
    await context.close();
  }
});
