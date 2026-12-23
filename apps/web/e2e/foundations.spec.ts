import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { SYNTHETIC_TENANTS } from '@tornaki/db';
import { apiAs, closeDb, committedThenLost, fates, openAs, ownAddress, rows } from './journeys';

/**
 * Phase 06 checkpoint 2 (owner decision 59): feature-flag administration in the platform console
 * (revision R26; FLG-01 to FLG-04 in the browser) and shop opening hours in the shop page (D15), in
 * English and Arabic. Desktop only (one sign-in per journey). Synthetic data and the local fakes.
 * Set CAPTURE_P06_CP2=1 to refresh the screenshots in docs/ux/screenshots/phase06-foundations/.
 */
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase06-foundations/', import.meta.url));
const FAKE = 'proximity.fake_adapter';
const SHOP1 = SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.one.id;
const RETAILER_A = SYNTHETIC_TENANTS.retailerA.id;

test.afterAll(closeDb);

async function confirmMfaIfAsked(page: Page) {
  const dialog = page.locator('dialog.modal');
  await page.waitForTimeout(500);
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('input').fill('000000');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
  }
}

const shot = async (page: Page, name: string) => {
  if (process.env.CAPTURE_P06_CP2 !== '1') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
};

const changes = () =>
  rows<{ new_state: string; new_version: string; reason: string }>(
    `SELECT new_state, new_version, reason FROM feature_flag_changes
      WHERE key = $1 AND scope_kind = 'global' ORDER BY new_version`,
    [FAKE],
  );

test('feature flags: an administrator changes, sees history, meets a stale version, rolls back, in English and Arabic', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Platform console journey on desktop');
  test.slow();
  await ownAddress(page.context());
  await openAs(page, { name: 'Synthetic Platform Admin', provider: 'google' }, '/en/admin/');
  await confirmMfaIfAsked(page);
  await page.reload();
  await page.getByRole('tab', { name: 'Feature flags' }).click();
  await expect(page.getByText(/Flags only narrow what is already allowed/)).toBeVisible();

  // A blocked feature cannot be switched on.
  const choose = page.getByLabel('Feature flags', { exact: true });
  await choose.selectOption({ label: 'Real background geofencing alerts' });
  await expect(page.getByText('Blocked: cannot be switched on')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'On' })).toBeDisabled();
  await expect(page.getByTestId('flag-explanation')).toHaveText(
    'Off: this feature is blocked whatever the settings say.',
  );

  // The fake adapter: off with no rows; switched on everywhere with a reason and a confirmation.
  await choose.selectOption({ label: 'Proximity pilot through the fake adapter (synthetic events)' });
  await expect(page.getByText('No scope is set. The flag is off everywhere.')).toBeVisible();
  await expect(page.getByTestId('flag-explanation')).toHaveText('Off: no scope sets an explicit state.');
  await page.getByRole('radio', { name: 'On' }).check();
  await page.getByLabel('Reason for this change').fill('short');
  await page.getByRole('button', { name: 'Save the change' }).click();
  await expect(page.getByText('The reason needs at least 10 characters.')).toBeVisible();
  expect(await changes()).toEqual([]);
  await page.getByLabel('Reason for this change').fill('Pilot of the synthetic fake adapter');
  await page.getByRole('checkbox', { name: /I confirm this change to/ }).check();
  await page.getByRole('button', { name: 'Save the change' }).click();
  await confirmMfaIfAsked(page);
  await expect(page.getByText('Saved. The flag is now at version 1.')).toBeVisible();
  await expect(page.getByTestId('flag-explanation')).toHaveText('On, decided by: Everywhere.');
  await expect(page.getByText('Everywhere: Inherit → On (version 1)')).toBeVisible();
  await shot(page, 'en-flags-saved');

  // Another administrator changes it meanwhile: this page's version is stale.
  const other = await apiAs('synthetic-platform-admin', { mfa: true });
  await other(
    `/v1/platform/flags/${FAKE}/scopes/global/global`,
    { state: 'off', expectedVersion: 1, reason: 'Turned off by another administrator' },
    'PUT',
  );
  await page.getByRole('radio', { name: 'Inherit' }).check();
  await page.getByLabel('Reason for this change').fill('Return to inherit for the pilot');
  await page.getByRole('checkbox', { name: /I confirm this change to/ }).check();
  await page.getByRole('button', { name: 'Save the change' }).click();
  await expect(
    page.getByText(/Someone changed this setting since you opened it\. It is now Off at version 2\./),
  ).toBeVisible();
  await expect(page.getByText('Current version: 2')).toBeVisible();
  expect((await changes()).map((row) => row.new_version)).toEqual(['1', '2']);
  await shot(page, 'en-flags-stale');

  // A rollback is a new change to the earlier state, citing the version it reverts. Its answer is lost once:
  // sending again uses the same key, and the server records it once.
  const sent = await fates(page, 'PUT', /\/v1\/platform\/flags\//, [committedThenLost]);
  await page.getByRole('button', { name: 'Roll back to On' }).first().click();
  await expect(page.getByLabel('Reason for this change')).toHaveValue(
    'Rollback of the change at version 2: ',
  );
  await page
    .getByLabel('Reason for this change')
    .fill('Rollback of the change at version 2: the pilot continues');
  await page.getByRole('checkbox', { name: /I confirm this change to/ }).check();
  await page.getByRole('button', { name: 'Save the change' }).click();
  await expect(page.getByText(/We could not confirm whether the change was saved/)).toBeVisible();
  // Unconfirmed: the button now offers Try again, which resends the same change (owner decision 60, D3).
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Saved. The flag is now at version 3.')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]?.key).toBe(sent[1]?.key);
  expect(sent[0]?.body).toBe(sent[1]?.body);
  expect(await changes()).toEqual([
    { new_state: 'on', new_version: '1', reason: 'Pilot of the synthetic fake adapter' },
    { new_state: 'off', new_version: '2', reason: 'Turned off by another administrator' },
    { new_state: 'on', new_version: '3', reason: 'Rollback of the change at version 2: the pilot continues' },
  ]);
  const audits = await rows<{ n: string }>(
    `SELECT count(*) AS n FROM audit_events WHERE action = 'platform_flag.changed'
      AND details->>'key' = $1 AND details->>'scopeKind' = 'global'`,
    [FAKE],
  );
  expect(audits[0]?.n).toBe('3');

  // Arabic, right to left.
  await page.goto('/ar/admin/');
  await page.getByRole('tab', { name: 'مفاتيح الميزات' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page
    .getByLabel('مفاتيح الميزات', { exact: true })
    .selectOption({ label: 'تجربة القرب عبر المحوّل التجريبي (أحداث اصطناعية)' });
  await expect(page.getByTestId('flag-explanation')).toHaveText('مُشغَّل، والقرار من: في كل مكان.');
  await expect(page.getByRole('heading', { name: 'السجل' })).toBeVisible();
  await expect(page.getByText('في كل مكان: متوقف ← مُشغَّل (الإصدار 3)')).toBeVisible();
  await shot(page, 'ar-flags');

  // Restricted: a moderator's console has no feature-flag tab, and the API refuses the routes.
  const context = await browser.newContext();
  const moderator = await context.newPage();
  await ownAddress(context);
  await openAs(moderator, { name: 'Synthetic Moderator', provider: 'google' }, '/en/admin/');
  await expect(moderator.getByRole('tab', { name: 'Moderation' })).toBeVisible();
  await expect(moderator.getByRole('tab', { name: 'Feature flags' })).toHaveCount(0);
  const asModerator = await apiAs('synthetic-moderator', { mfa: true });
  await expect(asModerator('/v1/platform/flags', undefined, 'GET')).rejects.toThrow(/"forbidden"/);
  await context.close();
});

test('opening hours: the owner saves a week with overnight periods, is told about overlaps and a stale week, in English and Arabic', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Shop settings journey on desktop');
  test.slow();
  await ownAddress(page.context());
  await openAs(page, { name: 'Synthetic Owner A', provider: 'google' }, '/en/dashboard/shops/');
  // Each shop's opening hours are read only when their section is opened (owner decision 60, D4).
  const open = () => page.locator(`button[aria-controls="hours-panel-${SHOP1}"]`).click();
  await open();
  const form = page.locator(`form[aria-labelledby="hours-${SHOP1}"]`);
  await expect(form.getByRole('heading', { name: 'Opening hours' })).toBeVisible();
  await expect(form.getByText('Times are local to this shop: ⁦Asia/Beirut⁩.')).toBeVisible();
  await expect(form.getByText(/No opening hours are set/)).toBeVisible();
  const day = (weekday: number) => form.locator(`fieldset[data-weekday="${weekday}"]`);
  let addLabel = 'Add hours';
  const set = async (weekday: number, index: number, opens: string, closes: string) => {
    if ((await day(weekday).locator('input').count()) < (index + 1) * 2)
      await day(weekday).getByRole('button', { name: addLabel }).click();
    await form.locator(`#hours-${SHOP1}-${weekday}-${index}-opens`).fill(opens);
    await form.locator(`#hours-${SHOP1}-${weekday}-${index}-closes`).fill(closes);
  };
  await set(1, 0, '09:00', '18:00');
  await set(2, 0, '09:00', '13:00');
  await set(2, 1, '15:00', '20:00');
  await set(5, 0, '18:00', '02:00');
  await set(7, 0, '22:00', '02:00');
  await expect(day(5).getByText('Closes the next day')).toBeVisible();
  // Saturday 01:00 overlaps Friday's overnight period: explained, nothing sent.
  await set(6, 0, '01:00', '05:00');
  const puts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/opening-hours'))
      puts.push(request.postData() ?? '');
  });
  await form.getByRole('button', { name: 'Save opening hours' }).click();
  await expect(
    day(6).getByText('These hours overlap other hours of this shop (also across midnight).'),
  ).toBeVisible();
  await shot(page, 'en-hours-overlap');
  expect(puts).toEqual([]);
  await day(6).getByRole('button', { name: 'Remove' }).click();
  await form.getByRole('button', { name: 'Save opening hours' }).click();
  await confirmMfaIfAsked(page);
  await expect(form.getByText('Opening hours saved.')).toBeVisible();
  const stored = await rows<{ weekday: number; opens_at: string; closes_at: string }>(
    `SELECT weekday, opens_at::text, closes_at::text FROM shop_opening_hours WHERE shop_id = $1 ORDER BY weekday, opens_at`,
    [SHOP1],
  );
  expect(stored.map((row) => `${row.weekday} ${row.opens_at}-${row.closes_at}`)).toEqual([
    '1 09:00:00-18:00:00',
    '2 09:00:00-13:00:00',
    '2 15:00:00-20:00:00',
    '5 18:00:00-02:00:00',
    '7 22:00:00-02:00:00',
  ]);
  // Save and reload.
  await page.reload();
  await open();
  await expect(form.locator(`#hours-${SHOP1}-2-1-opens`)).toHaveValue('15:00');
  await expect(form.locator(`#hours-${SHOP1}-7-0-closes`)).toHaveValue('02:00');
  await expect(day(3).getByText('Closed')).toBeVisible();
  await shot(page, 'en-hours-saved');

  // Someone else saves meanwhile: this page's week is stale; the current one is shown.
  const owner = await apiAs('synthetic-owner-a', { mfa: true });
  const current = await owner<{ revision: string }>(
    `/v1/retailers/${RETAILER_A}/shops/${SHOP1}/opening-hours`,
    undefined,
    'GET',
  );
  await owner(
    `/v1/retailers/${RETAILER_A}/shops/${SHOP1}/opening-hours`,
    { expectedRevision: current.revision, periods: [{ weekday: 3, opensAt: '10:00', closesAt: '16:00' }] },
    'PUT',
  );
  await set(4, 0, '09:00', '17:00');
  await form.getByRole('button', { name: 'Save opening hours' }).click();
  await expect(form.getByText(/These opening hours were changed since you opened them/)).toBeVisible();
  await expect(form.locator(`#hours-${SHOP1}-3-0-opens`)).toHaveValue('10:00');
  await expect(day(1).getByText('Closed')).toBeVisible();

  // Arabic, right to left, with Arabic-Indic digits accepted.
  await page.goto('/ar/dashboard/shops/');
  await open();
  addLabel = 'إضافة ساعات';
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(form.getByRole('heading', { name: 'ساعات العمل' })).toBeVisible();
  await expect(day(1).getByText('الاثنين')).toBeVisible();
  await expect(form.locator(`#hours-${SHOP1}-3-0-closes`)).toHaveValue('16:00');
  await set(1, 0, '٠٩:٠٠', '١٨:٠٠');
  await form.getByRole('button', { name: 'حفظ ساعات العمل' }).click();
  await confirmMfaIfAsked(page);
  await expect(form.getByText('تم حفظ ساعات العمل.')).toBeVisible();
  const arabic = await rows<{ weekday: number; opens_at: string }>(
    `SELECT weekday, opens_at::text FROM shop_opening_hours WHERE shop_id = $1 ORDER BY weekday`,
    [SHOP1],
  );
  expect(arabic).toEqual([
    { weekday: 1, opens_at: '09:00:00' },
    { weekday: 3, opens_at: '10:00:00' },
  ]);
  await shot(page, 'ar-hours-saved');
});
