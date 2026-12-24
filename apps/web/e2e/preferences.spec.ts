import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import { isolateLtr, t, type MessageKey } from '@tornaki/i18n';
import {
  answered,
  altered,
  apiAs,
  closeDb,
  committedThenLost,
  fates,
  never,
  openAs,
  ownAddress,
  replaceBy,
  rows,
  unique,
} from './journeys';
import { stampCard } from './returns-fixtures';

/**
 * Phase 06 checkpoint 3 (owner decisions 61 and 62) on the real static export, the built API and PostgreSQL: the
 * customer's Account · Preferences. Consent is off by default and changed only by an explicit desired state;
 * brand and program mutes never touch it; an answer that is lost, refused by a gateway or malformed is never
 * shown as confirmed, its exact request is retried under its key or checked against what is saved; another
 * account in the same browser never receives it; the brand list is paged with one request per page (the
 * database queries behind it are counted in phase06-corrections.int.test.ts). A closed brand can still be left
 * and muted; a retry that a newer change replaced shows the newer state. English on
 * a desktop and Arabic on a phone-sized screen. Synthetic data only. Set CAPTURE_P06_CP3=1 to refresh the
 * screenshots in docs/ux/screenshots/preferences/.
 */
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/preferences/', import.meta.url));
const B = SYNTHETIC_TENANTS.retailerB;
const CUSTOMER_1 = { name: 'Synthetic Customer 1', provider: 'google' };
const CUSTOMER_2 = { name: 'Synthetic Customer 2', provider: 'apple' };
const C1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId as string;
const C2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId as string;
const CONSENT = /\/v1\/me\/brands\/[0-9a-f-]+\/marketing-consent$/;
const MUTE = /\/v1\/me\/brands\/[0-9a-f-]+\/mute$/;

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

const shot = async (page: Page, name: string) => {
  if (process.env.CAPTURE_P06_CP3 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
};

/** A new visible brand of Retailer B (an active shop) that the customer has a preference row for. */
async function freshBrand(customerId: string, label = 'Brand'): Promise<{ id: string; name: string }> {
  const name = `${label} ${unique()}`;
  const [brand] = await rows<{ id: string }>(
    'INSERT INTO brands (retailer_id, name) VALUES ($1, $2) RETURNING id',
    [B.id, name],
  );
  await rows(
    `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status) VALUES ($1, $2, $3, 'Asia/Beirut', 'active')`,
    [B.id, brand?.id, `${name} shop`],
  );
  // A relationship without consent: what a brand mute and unmute leave behind.
  await rows(
    `INSERT INTO marketing_preferences (customer_id, retailer_id, brand_id, created_at, updated_at) VALUES ($1, $2, $3, now(), now())`,
    [customerId, B.id, brand?.id],
  );
  return { id: brand?.id as string, name };
}

/** The customer joins a new published Harbor Pages program (a membership). */
async function membership(customerId: string): Promise<{ id: string; name: string }> {
  const programId = await stampCard();
  const [entry] = await rows<{ id: string }>(
    `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
       source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
     VALUES ($1, $2, 1, $3, $4, 'earn', 1, 'synthetic', $5, '{"itemCount":1}', now(), now()) RETURNING id`,
    [B.id, programId, customerId, B.brands.harborPages.shops.one.id, `e2e-pref-${unique()}`],
  );
  await rows(
    `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, updated_at)
     VALUES ($1, $2, $3, 1, 1, $4, now())`,
    [programId, B.id, customerId, entry?.id],
  );
  const [program] = await rows<{ name: string }>('SELECT name FROM programs WHERE id = $1', [programId]);
  return { id: programId, name: program?.name as string };
}

const events = (customerId: string, brandId: string) =>
  rows<{ action: string; language: string; capture_channel: string; surface: string; operation_key: string }>(
    `SELECT action, language, capture_channel, surface, operation_key FROM marketing_consent_events
      WHERE customer_id = $1 AND brand_id = $2 ORDER BY sequence`,
    [customerId, brandId],
  );
const preference = async (customerId: string, brandId: string) =>
  (
    await rows<{ consented: boolean; brand_muted: boolean }>(
      'SELECT consented, brand_muted FROM marketing_preferences WHERE customer_id = $1 AND brand_id = $2',
      [customerId, brandId],
    )
  )[0];

async function openPreferences(page: Page, person: typeof CUSTOMER_1, locale: 'en' | 'ar' = 'en') {
  await openAs(page, person, `/${locale}/account/`);
  await page.getByRole('tab', { name: locale === 'en' ? 'Preferences' : 'التفضيلات' }).click();
  await expect(page.getByTestId('preferences')).toBeVisible();
}
const brandCard = (page: Page, brandId: string) =>
  page.locator(`[data-testid="brand-preference"][data-brand-id="${brandId}"]`);

test('English: off by default; explicit consent and withdrawal recorded with their evidence; mutes never touch consent; one program only', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Customer journey on desktop');
  test.slow();
  const brand = await freshBrand(C2, 'Cedar Lane');
  const program = await membership(C2);
  const reads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/v1/me/marketing')) reads.push(request.url());
  });
  await openPreferences(page, CUSTOMER_2);
  const card = brandCard(page, brand.id);
  await expect(card).toHaveAttribute('data-consented', 'false');
  await expect(card.getByText('Marketing is off')).toBeVisible();
  await expect(page.getByTestId('consent-wording')).toContainText('Tornaki notifications');
  await expect(
    page.getByText('Draft wording for development and testing. It is not legally approved.'),
  ).toBeVisible();
  await expect(page.getByText(/Never by email, WhatsApp or SMS/)).toBeVisible();
  await expect(page.getByText(/continue whatever you choose here/)).toBeVisible();
  // One read for the whole first page: no request per brand or program.
  expect(reads).toHaveLength(1);
  await shot(page, 'en-desktop-default');

  await card.getByRole('button', { name: `Turn on marketing from ${brand.name}` }).click();
  await expect(page.getByTestId('prefs-notice')).toHaveText(`Saved: marketing from ${brand.name} is on.`);
  await expect(card).toHaveAttribute('data-consented', 'true');
  expect(
    (await events(C2, brand.id)).map((row) => [row.action, row.language, row.capture_channel, row.surface]),
  ).toEqual([['granted', 'en', 'web', 'settings']]);
  await card.getByRole('button', { name: `Mute ${brand.name}` }).click();
  await expect(card).toHaveAttribute('data-muted', 'true');
  expect(await preference(C2, brand.id)).toEqual({ consented: true, brand_muted: true });
  await card.getByRole('button', { name: `Unmute ${brand.name}` }).click();
  await expect(card).toHaveAttribute('data-muted', 'false');
  expect(await preference(C2, brand.id)).toEqual({ consented: true, brand_muted: false });
  await card.getByRole('button', { name: `Turn off marketing from ${brand.name}` }).click();
  await expect(card).toHaveAttribute('data-consented', 'false');
  expect((await events(C2, brand.id)).map((row) => row.action)).toEqual(['granted', 'withdrawn']);
  await shot(page, 'en-desktop-changed');

  // A program mute: that program only; the brand's consent stays off and no consent event is written.
  const harbor = brandCard(page, B.brands.harborPages.id);
  const row = harbor.locator(`[data-testid="program-preference"][data-program-id="${program.id}"]`);
  await row.getByRole('button', { name: `Mute ${program.name}` }).click();
  await expect(row).toHaveAttribute('data-muted', 'true');
  const mutes = await rows<{ program_id: string; muted: boolean }>(
    'SELECT program_id, muted FROM program_mutes WHERE customer_id = $1',
    [C2],
  );
  expect(mutes).toEqual([{ program_id: program.id, muted: true }]);
  expect(await events(C2, B.brands.harborPages.id)).toEqual([]);
});

test('a withdrawal committed with its answer lost is retried as the same withdrawal; a gateway refusal and a malformed answer are checked', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Customer journey on desktop');
  test.slow();
  const brand = await freshBrand(C1, 'Olive Row');
  const other = await freshBrand(C1, 'Pine Hill');
  await openPreferences(page, CUSTOMER_1);
  const card = brandCard(page, brand.id);
  await card.getByRole('button', { name: `Turn on marketing from ${brand.name}` }).click();
  await expect(card).toHaveAttribute('data-consented', 'true');

  const consents = await fates(page, 'POST', CONSENT, [committedThenLost]);
  await card.getByRole('button', { name: `Turn off marketing from ${brand.name}` }).click();
  await expect(page.getByTestId('prefs-uncertain')).toContainText(`turn off marketing from ${brand.name}`);
  // Held: still shown as on, and nothing else can be sent, not even the opposite change.
  await expect(card).toHaveAttribute('data-consented', 'true');
  await expect(brandCard(page, other.id).getByRole('button', { name: /Turn on marketing/ })).toBeDisabled();
  await expect(card.getByRole('button', { name: /Mute/ })).toBeDisabled();
  await shot(page, 'en-desktop-uncertain');
  await page.getByRole('button', { name: 'Retry the same change' }).click();
  await expect(card).toHaveAttribute('data-consented', 'false');
  await expect(page.getByTestId('prefs-uncertain')).toHaveCount(0);
  expect(consents.map((sent) => sent.key)).toEqual([consents[0]?.key, consents[0]?.key]);
  expect(consents.map((sent) => JSON.parse(sent.body).granted)).toEqual([false, false]);
  expect(consents.every((sent) => sent.account === C1)).toBe(true);
  expect((await events(C1, brand.id)).map((row) => row.action)).toEqual(['granted', 'withdrawn']);

  // A gateway's 502 before the API: unknown; Check finds it not saved; Dismiss starts over.
  const mutes = await fates(page, 'POST', MUTE, [answered(page, 502, { message: 'Bad gateway' })]);
  await card.getByRole('button', { name: `Mute ${brand.name}` }).click();
  await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
  await page.getByRole('button', { name: 'Check what is saved' }).click();
  await expect(
    page.getByText('Checked: what is saved now is different. Your change was not saved, or a newer change'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card).toHaveAttribute('data-muted', 'false');
  expect((await preference(C1, brand.id))?.brand_muted).toBe(false);

  // A successful answer about another brand: unknown; Check finds it saved.
  const second = await fates(page, 'POST', MUTE, [
    altered((body) => ({ ...body, brand: { ...(body.brand as object), brandId: other.id } })),
  ]);
  await card.getByRole('button', { name: `Mute ${brand.name}` }).click();
  await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
  await page.getByRole('button', { name: 'Check what is saved' }).click();
  await expect(page.getByText('Checked: what is saved now matches your change.')).toBeVisible();
  await expect(card).toHaveAttribute('data-muted', 'true');
  expect((await preference(C1, brand.id))?.brand_muted).toBe(true);
  expect((await preference(C1, other.id))?.brand_muted).toBe(false);
  // One mute request per fault: the 502 (never resent: dismissed) and the altered one (settled by Check).
  expect([mutes.length, second.length]).toEqual([1, 1]);

  // Too many changes: not sent, nothing is held, and the message says how long to wait (decision 62).
  await fates(page, 'POST', MUTE, [answered(page, 429, { code: 'rate_limited', retryAfterSeconds: 42 })]);
  await card.getByRole('button', { name: `Unmute ${brand.name}` }).click();
  await expect(page.getByTestId('prefs-notice')).toContainText('42');
  await expect(page.getByTestId('prefs-uncertain')).toHaveCount(0);
});

test('another account signs in during an unresolved change: nothing is resent or shown to it', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Customer journey on desktop');
  test.slow();
  const brand = await freshBrand(C2, 'Shared Device');
  await freshBrand(C1, 'Other Account');
  await openPreferences(page, CUSTOMER_2);
  const consents = await fates(page, 'POST', CONSENT, [never]);
  await brandCard(page, brand.id)
    .getByRole('button', { name: `Turn on marketing from ${brand.name}` })
    .click();
  await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
  const other = await context.newPage();
  await replaceBy(other, CUSTOMER_1);
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  // The unresolved change belonged to customer 2's page: it is gone with it, never sent as customer 1.
  await expect(page.getByTestId('prefs-uncertain')).toHaveCount(0, { timeout: 15_000 });
  expect(consents).toHaveLength(1);
  expect(await events(C1, brand.id)).toEqual([]);
  expect(await events(C2, brand.id)).toEqual([]);
  expect(await preference(C1, brand.id)).toBeUndefined();
});

test('Arabic on a phone-sized screen: right to left, the Arabic wording recorded with the consent, no horizontal overflow', async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== 'narrow-mobile-chromium',
    'Arabic customer journey on a phone-sized screen',
  );
  test.slow();
  const brand = await freshBrand(C1, 'Arz');
  await openPreferences(page, CUSTOMER_1, 'ar');
  await expect(page.locator('[dir="rtl"]').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'تفضيلات التسويق' })).toBeVisible();
  await expect(page.getByTestId('consent-wording')).toContainText('إشعارات تورناكي');
  const card = brandCard(page, brand.id);
  await expect(card.getByText('التسويق متوقف')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, 'ar-narrow-default');
  await card.getByRole('button', { name: /تفعيل التسويق من/ }).click();
  await expect(card).toHaveAttribute('data-consented', 'true');
  await expect(page.getByTestId('prefs-notice')).toContainText('تم الحفظ');
  expect((await events(C1, brand.id)).map((row) => [row.action, row.language])).toEqual([['granted', 'ar']]);
  await shot(page, 'ar-narrow-granted');
});

test('English on a phone-sized screen and many brands: pages of 20 with one read each, every brand reachable', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Paging on a phone-sized screen');
  test.slow();
  const created: string[] = [];
  for (let i = 0; i < 25; i += 1)
    created.push((await freshBrand(C2, `Paged ${String(i).padStart(2, '0')}`)).id);
  const reads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/v1/me/marketing')) reads.push(request.url());
  });
  await openPreferences(page, CUSTOMER_2);
  await expect(page.getByTestId('brand-preference')).toHaveCount(20);
  expect(reads).toHaveLength(1);
  await shot(page, 'en-narrow-paged');
  let pages = 1;
  while (await page.getByRole('button', { name: 'Show more' }).isVisible()) {
    await page.getByRole('button', { name: 'Show more' }).click();
    pages += 1;
    await expect.poll(() => reads.length).toBe(pages);
  }
  const shown = await page
    .getByTestId('brand-preference')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-brand-id')));
  for (const id of created) expect(shown).toContain(id);
  expect(new Set(shown).size).toBe(shown.length);
});

const setShops = (brandId: string, status: 'active' | 'removed') =>
  rows('UPDATE shops SET lifecycle_status = $2 WHERE brand_id = $1', [brandId, status]);
const MARKETING = /\/v1\/me\/marketing\?/;

for (const locale of ['en', 'ar'] as const) {
  const project = locale === 'en' ? 'desktop-chromium' : 'narrow-mobile-chromium';
  const screenName = locale === 'en' ? 'en-desktop' : 'ar-narrow';
  const say = (key: MessageKey, names: Record<string, string> = {}) =>
    t(
      locale,
      key,
      Object.fromEntries(
        Object.entries(names).map(([name, value]) => [name, locale === 'ar' ? isolateLtr(value) : value]),
      ),
    );

  test(`${locale}: a brand that closed, with no usable wording: marketing is turned off, confirmed by a retry, muted, and stays off (P06-09)`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== project, `${locale} journey on ${project}`);
    test.slow();
    const brand = await freshBrand(C1, 'Closed Corner');
    const names = { brand: brand.name };
    const app = await apiAs('synthetic-customer-1');
    const [wording] = await rows<{ id: string }>(
      'SELECT id FROM consent_wordings WHERE language = $1 ORDER BY version DESC LIMIT 1',
      [locale],
    );
    await app(`/v1/me/brands/${brand.id}/marketing-consent`, {
      granted: true,
      wordingId: wording?.id,
      surface: 'settings',
    });
    await setShops(brand.id, 'removed');
    // As the server answers where no wording is approved.
    await page.route(MARKETING, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as object;
      await route.fulfill({ response, json: { ...body, wordings: [], consentAvailable: false } });
    });
    await openPreferences(page, CUSTOMER_1, locale);
    const card = brandCard(page, brand.id);
    await expect(card).toHaveAttribute('data-consented', 'true');
    await expect(page.getByText(say('prefs.wording.unavailable'))).toBeVisible();
    const sent = await fates(page, 'POST', CONSENT, [committedThenLost]);
    await card.getByRole('button', { name: say('prefs.consent.turnOff', names) }).click();
    await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
    await page.getByRole('button', { name: say('prefs.retry') }).click();
    await expect(page.getByTestId('prefs-notice')).toHaveText(say('prefs.saved.consentOff', names));
    await expect(card).toHaveAttribute('data-consented', 'false');
    expect(sent.map((one) => [one.key, JSON.parse(one.body)])).toEqual(
      Array.from({ length: 2 }, () => [sent[0]?.key, { granted: false, surface: 'settings' }]),
    );
    await expect(card.getByRole('button', { name: say('prefs.consent.turnOn', names) })).toBeDisabled();
    await card.getByRole('button', { name: say('prefs.brand.mute', names) }).click();
    await expect(card).toHaveAttribute('data-muted', 'true');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await shot(page, `${screenName}-closed-brand`);
    await setShops(brand.id, 'active');
    await page.reload();
    await page.getByRole('tab', { name: locale === 'en' ? 'Preferences' : 'التفضيلات' }).click();
    await expect(card).toHaveAttribute('data-consented', 'false');
    await expect(card).toHaveAttribute('data-muted', 'true');
    expect((await events(C1, brand.id)).map((row) => row.action)).toEqual(['granted', 'withdrawn']);
    expect(await preference(C1, brand.id)).toEqual({ consented: false, brand_muted: true });
  });

  test(`${locale}: a lost answer, then the opposite change in the app: the retry shows the newer state and says so (P06-11)`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== project, `${locale} journey on ${project}`);
    test.slow();
    // One customer per language: the unchanged limit is 30 changes in 10 minutes for each customer.
    const [customer, person, persona] =
      locale === 'en'
        ? ([C2, CUSTOMER_2, 'synthetic-customer-2'] as const)
        : ([C1, CUSTOMER_1, 'synthetic-customer-1'] as const);
    const brand = await freshBrand(customer, 'Changed Twice');
    const program = await membership(customer);
    const app = await apiAs(persona);
    await openPreferences(page, person, locale);
    const card = brandCard(page, brand.id);
    const programRow = page.locator(`[data-testid="program-preference"][data-program-id="${program.id}"]`);
    const wordingId = await page.getByTestId('consent-wording').getAttribute('data-wording-id');
    const elsewhere = (granted: boolean) =>
      app(`/v1/me/brands/${brand.id}/marketing-consent`, {
        granted,
        ...(granted ? { wordingId } : {}),
        surface: 'settings',
      });
    const replaced = async (
      button: MessageKey,
      url: RegExp,
      change: () => Promise<unknown>,
      notice: MessageKey,
    ) => {
      const names = { brand: brand.name, program: program.name };
      await fates(page, 'POST', url, [committedThenLost]);
      await page.getByRole('button', { name: say(button, names), exact: true }).click();
      await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
      await change();
      await page.getByRole('button', { name: say('prefs.retry') }).click();
      await expect(page.getByTestId('prefs-notice')).toHaveText(say(notice, names));
      await expect(page.getByTestId('prefs-uncertain')).toHaveCount(0);
      await page.unroute(url);
    };
    // A: turned on here, turned off in the app.
    await replaced('prefs.consent.turnOn', CONSENT, () => elsewhere(false), 'prefs.superseded.consentOff');
    await expect(card).toHaveAttribute('data-consented', 'false');
    await shot(page, `${screenName}-superseded`);
    // B: turned off here, turned on in the app.
    await card.getByRole('button', { name: say('prefs.consent.turnOn', { brand: brand.name }) }).click();
    await expect(card).toHaveAttribute('data-consented', 'true');
    await replaced('prefs.consent.turnOff', CONSENT, () => elsewhere(true), 'prefs.superseded.consentOn');
    await expect(card).toHaveAttribute('data-consented', 'true');
    // The brand's mute and one program's mute, which never touch the consent.
    // (Harbor Pages is older than this customer's other brands, so it can be on a later page.)
    while ((await programRow.count()) === 0) {
      const before = await page.getByTestId('brand-preference').count();
      await page.getByRole('button', { name: locale === 'en' ? 'Show more' : 'عرض المزيد' }).click();
      await expect.poll(() => page.getByTestId('brand-preference').count()).toBeGreaterThan(before);
    }
    await replaced(
      'prefs.brand.mute',
      MUTE,
      () => app(`/v1/me/brands/${brand.id}/mute`, { muted: false }),
      'prefs.superseded.brandUnmuted',
    );
    await expect(card).toHaveAttribute('data-muted', 'false');
    await replaced(
      'prefs.program.mute',
      /\/v1\/me\/programs\/[0-9a-f-]+\/mute$/,
      () => app(`/v1/me/programs/${program.id}/mute`, { muted: false }),
      'prefs.superseded.programUnmuted',
    );
    await expect(programRow).toHaveAttribute('data-muted', 'false');
    expect((await events(customer, brand.id)).map((row) => [row.action, row.capture_channel])).toEqual([
      ['granted', 'web'],
      ['withdrawn', 'app'],
      ['granted', 'web'],
      ['withdrawn', 'web'],
      ['granted', 'app'],
    ]);
    expect(await preference(customer, brand.id)).toEqual({ consented: true, brand_muted: false });
    await page.reload();
    await page.getByRole('tab', { name: locale === 'en' ? 'Preferences' : 'التفضيلات' }).click();
    await expect(card).toHaveAttribute('data-consented', 'true');
    await expect(card).toHaveAttribute('data-muted', 'false');
  });
}

test('Check reads on to a later page, shows the newer state there without reloading the list, and a malformed read settles nothing', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Paging on a phone-sized screen');
  test.slow();
  const target = await freshBrand(C1, 'Last Page');
  await rows(`UPDATE brands SET created_at = '2020-01-01' WHERE id = $1`, [target.id]);
  for (let i = 0; i < 21; i += 1) await freshBrand(C1, `Ahead ${String(i).padStart(2, '0')}`);
  const app = await apiAs('synthetic-customer-1');
  await openPreferences(page, CUSTOMER_1);
  const card = brandCard(page, target.id);
  await expect(page.getByTestId('brand-preference').first()).toBeVisible();
  let pages = 1;
  while ((await card.count()) === 0) {
    await page.getByRole('button', { name: 'Show more' }).click();
    pages += 1;
    await expect.poll(() => page.getByTestId('brand-preference').count()).toBeGreaterThan(20 * (pages - 1));
  }
  expect(pages).toBeGreaterThan(1);
  const shownBefore = await page.getByTestId('brand-preference').count();
  await fates(page, 'POST', MUTE, [committedThenLost]);
  await card.getByRole('button', { name: `Mute ${target.name}` }).click();
  await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
  // Unmuted in the app, with marketing turned on there: neither is this change, and both are shown.
  const wordingId = await page.getByTestId('consent-wording').getAttribute('data-wording-id');
  await app(`/v1/me/brands/${target.id}/mute`, { muted: false });
  await app(`/v1/me/brands/${target.id}/marketing-consent`, {
    granted: true,
    wordingId,
    surface: 'settings',
  });
  const broken = await fates(page, 'GET', MARKETING, [altered(() => '{"brands":')]);
  await page.getByRole('button', { name: 'Check what is saved' }).click();
  await expect(page.getByTestId('prefs-notice')).toHaveAttribute('role', 'alert');
  await expect(page.getByTestId('prefs-uncertain')).toBeVisible();
  expect(broken).toHaveLength(1);
  await page.getByRole('button', { name: 'Check what is saved' }).click();
  await expect(page.getByTestId('prefs-notice')).toContainText('what is saved now is different');
  await expect(card).toHaveAttribute('data-consented', 'true');
  await expect(card).toHaveAttribute('data-muted', 'false');
  // One request per page up to the brand's, and the list keeps every page it had.
  expect(broken).toHaveLength(1 + pages);
  await expect(page.getByTestId('brand-preference')).toHaveCount(shownBefore);
  await page.getByRole('button', { name: 'Retry the same change' }).click();
  await expect(page.getByTestId('prefs-notice')).toContainText('a newer change replaced it');
  expect(await preference(C1, target.id)).toEqual({ consented: true, brand_muted: false });
});
