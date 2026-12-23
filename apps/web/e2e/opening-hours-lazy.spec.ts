import { expect, test, type Page, type Request } from '@playwright/test';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  after,
  altered,
  apiAs,
  closeDb,
  committedThenLost,
  db,
  fates,
  gate,
  never,
  openAs,
  ownAddress,
  rows,
} from './journeys';

/**
 * Owner decision 60, D4 (P06-08): the shop list reads no opening hours until the owner opens a shop's
 * section; each section reads its own shop once, keeps unsaved edits while closed, never shows another
 * shop's answer, and holds a save without a confirmed result until it is confirmed or refused. Measured with
 * synthetic retailers of 1, 10, 50 and 100 shops, owned by Synthetic Owner A and named to sort after
 * Retailers A and B (whose pages the other journeys open); their ownership is revoked after this file.
 */
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const OWNER_A = { name: 'Synthetic Owner A', provider: 'google' };
const SIZES = [1, 10, 50, 100] as const;
const HOURS = /\/opening-hours$/;

const retailerOf = (n: number) => `00000000-0000-4000-8060-${String(n).padStart(12, '0')}`;
const shopOf = (n: number, i: number) =>
  `00000000-0000-4000-8062-${(n * 1000 + i).toString(16).padStart(12, '0')}`;
const REMOVED = `00000000-0000-4000-8062-${(10 * 1000 + 999).toString(16).padStart(12, '0')}`;

test.beforeAll(async () => {
  for (const n of SIZES) {
    const id = retailerOf(n);
    const brand = `00000000-0000-4000-8061-${String(n).padStart(12, '0')}`;
    await db().query(
      `INSERT INTO retailers (id, legal_name, is_synthetic) VALUES ($1, $2, true) ON CONFLICT DO NOTHING`,
      [id, `Synthetic Retailer Z${String(n).padStart(3, '0')}`],
    );
    await db().query(
      `INSERT INTO brands (id, retailer_id, name) VALUES ($1, $2, 'Synthetic Z Brand') ON CONFLICT DO NOTHING`,
      [brand, id],
    );
    await db().query(
      `INSERT INTO shops (id, retailer_id, brand_id, name, time_zone)
       SELECT ('00000000-0000-4000-8062-' || lpad(to_hex($3::int * 1000 + i), 12, '0'))::uuid, $1, $2,
              'Synthetic Z shop ' || i, 'Asia/Beirut'
         FROM generate_series(1, $3::int) i ON CONFLICT DO NOTHING`,
      [id, brand, n],
    );
    await db().query(
      `INSERT INTO role_assignments (id, user_id, role, retailer_id, shop_id, granted_at)
       SELECT gen_random_uuid(), $1, 'owner', $2, NULL, now() WHERE NOT EXISTS
         (SELECT 1 FROM role_assignments WHERE user_id = $1 AND retailer_id = $2 AND role = 'owner' AND status = 'active')`,
      [OWNER, id],
    );
  }
  // A removed shop keeps its restrictions: no opening-hours section.
  await db().query(
    `INSERT INTO shops (id, retailer_id, brand_id, name, time_zone, lifecycle_status)
     VALUES ($1, $2, $3, 'Synthetic Z removed shop', 'Asia/Beirut', 'removed') ON CONFLICT DO NOTHING`,
    [REMOVED, retailerOf(10), `00000000-0000-4000-8061-${String(10).padStart(12, '0')}`],
  );
});

test.afterAll(async () => {
  await db().query(
    `UPDATE role_assignments SET status = 'revoked', revoked_at = now(), revoked_by = $1,
            revoke_reason = 'Synthetic opening-hours measurement finished'
      WHERE user_id = $1 AND retailer_id = ANY($2::uuid[]) AND status = 'active'`,
    [OWNER, SIZES.map(retailerOf)],
  );
  await closeDb();
});

/** Every opening-hours read the page sends, in order. */
function reads(page: Page) {
  const urls: string[] = [];
  page.on('request', (request: Request) => {
    if (request.method() === 'GET' && HOURS.test(request.url())) urls.push(request.url());
  });
  return urls;
}
const toggle = (page: Page, shop: string) => page.locator(`button[aria-controls="hours-panel-${shop}"]`);
const form = (page: Page, shop: string) => page.locator(`form[aria-labelledby="hours-${shop}"]`);
const settled = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
};

async function signInOwner(page: Page) {
  await ownAddress(page.context());
  await openAs(page, OWNER_A, '/en/dashboard/');
  await db().query(`UPDATE sessions SET mfa_verified_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
    OWNER,
  ]);
}

test('measured: the shop list reads no opening hours until a section is opened (1, 10, 50, 100 shops)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Shop settings journey on desktop');
  test.slow();
  await signInOwner(page);
  const urls = reads(page);
  for (const n of SIZES) {
    urls.length = 0;
    await page.goto(`/en/dashboard/shops/?retailer=${retailerOf(n)}`);
    await expect(page.getByText(`Synthetic Z shop ${n}`, { exact: true })).toBeVisible();
    await settled(page);
    const initial = urls.length;
    await toggle(page, shopOf(n, 1)).click();
    await expect(form(page, shopOf(n, 1)).getByText(/No opening hours are set/)).toBeVisible();
    await settled(page);
    const first = urls.length;
    let second = first;
    if (n > 1) {
      await toggle(page, shopOf(n, n)).click();
      await expect(form(page, shopOf(n, n))).toBeVisible();
      await settled(page);
      second = urls.length;
    }
    // Closing and opening again reads nothing.
    await toggle(page, shopOf(n, 1)).click();
    await expect(form(page, shopOf(n, 1))).toBeHidden();
    await toggle(page, shopOf(n, 1)).click();
    await expect(form(page, shopOf(n, 1))).toBeVisible();
    await settled(page);
    const reopened = urls.length;
    console.log(
      `P06-08 after: ${n} shops -> initial ${initial}, after one shop ${first}, after another ${second}, after reopening ${reopened}`,
    );
    expect(initial).toBe(0);
    expect(first).toBe(1);
    expect(second).toBe(n > 1 ? 2 : 1);
    expect(reopened).toBe(second);
    expect(urls.every((url) => url.includes(`/retailers/${retailerOf(n)}/`))).toBe(true);
  }
  // The removed shop is listed without an opening-hours section.
  await page.goto(`/en/dashboard/shops/?retailer=${retailerOf(10)}`);
  await expect(page.getByText('Synthetic Z removed shop', { exact: true })).toBeVisible();
  await expect(toggle(page, REMOVED)).toHaveCount(0);
});

test('sections: failures, late answers, kept edits, an uncertain save held and resent, a replaced week, in English and Arabic', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Shop settings journey on desktop');
  test.slow();
  await signInOwner(page);
  const n = 10;
  const [one, two, three] = [shopOf(n, 1), shopOf(n, 2), shopOf(n, 3)];
  await db().query(
    `INSERT INTO shop_opening_hours (retailer_id, shop_id, weekday, opens_at, closes_at, created_at, created_by)
     VALUES ($1, $2, 1, '07:00', '11:00', now(), $3)`,
    [retailerOf(n), two, OWNER],
  );
  const urls = reads(page);
  await page.goto(`/en/dashboard/shops/?retailer=${retailerOf(n)}`);
  await expect(page.getByText(`Synthetic Z shop ${n}`, { exact: true })).toBeVisible();

  // A read that fails is explained with Try again, which reads once more.
  await fates(page, 'GET', HOURS, [never]);
  await toggle(page, three).click();
  await expect(
    page.locator(`#hours-panel-${three}`).getByRole('button', { name: 'Try again' }),
  ).toBeVisible();
  await page.locator(`#hours-panel-${three}`).getByRole('button', { name: 'Try again' }).click();
  await expect(form(page, three)).toBeVisible();
  // An answer about another shop, or a malformed one, is never shown.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await fates(page, 'GET', HOURS, [altered((body) => ({ ...body, shopId: two }))]);
  const four = shopOf(n, 4);
  await toggle(page, four).click();
  await expect(page.locator(`#hours-panel-${four}`).getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(form(page, four)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // A late answer stays with its own shop: shop 1's read is held back while shop 2 opens and answers.
  const late = gate();
  await fates(page, 'GET', HOURS, [after(late.until)]);
  await toggle(page, one).click();
  await toggle(page, two).click();
  await expect(form(page, two).locator(`#hours-${two}-1-0-opens`)).toHaveValue('07:00');
  late.open();
  await expect(form(page, one).getByText(/No opening hours are set/)).toBeVisible();
  await expect(form(page, two).locator(`#hours-${two}-1-0-opens`)).toHaveValue('07:00');
  await expect(form(page, one).locator(`#hours-${one}-1-0-opens`)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // Unsaved edits survive closing and switching sections, with no new read.
  await settled(page);
  const before = urls.length;
  await form(page, one)
    .locator('fieldset[data-weekday="2"]')
    .getByRole('button', { name: 'Add hours' })
    .click();
  await form(page, one).locator(`#hours-${one}-2-0-opens`).fill('08:00');
  await form(page, one).locator(`#hours-${one}-2-0-closes`).fill('16:00');
  await toggle(page, one).click();
  await toggle(page, two).click();
  await toggle(page, two).click();
  await toggle(page, one).click();
  await expect(form(page, one).locator(`#hours-${one}-2-0-opens`)).toHaveValue('08:00');
  await settled(page);
  expect(urls.length).toBe(before);

  // The approved interpretations: 09:00 to 09:00 and 00:00 to 00:00 are refused and explained; 00:00 to
  // 24:00 is a whole day. Nothing is sent for a refused week.
  const day = (weekday: number) => form(page, one).locator(`fieldset[data-weekday="${weekday}"]`);
  await day(3).getByRole('button', { name: 'Add hours' }).click();
  await form(page, one).locator(`#hours-${one}-3-0-opens`).fill('00:00');
  await form(page, one).locator(`#hours-${one}-3-0-closes`).fill('00:00');
  const puts = await fates(page, 'PUT', HOURS, []);
  await form(page, one).getByRole('button', { name: 'Save opening hours' }).click();
  await expect(
    day(3).getByText('Opening and closing times are the same. For all day, use 00:00 to 24:00.'),
  ).toBeVisible();
  expect(puts).toEqual([]);
  await form(page, one).locator(`#hours-${one}-3-0-closes`).fill('24:00');
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // An uncertain save: committed, answer lost. The section cannot close; Try again resends the same
  // request and key; one replacement and one audit event.
  const audits = async () =>
    Number(
      (
        await rows<{ n: string }>(
          `SELECT count(*) AS n FROM audit_events WHERE action = 'shop.opening_hours_replaced' AND shop_id = $1`,
          [one],
        )
      )[0]?.n,
    );
  const sent = await fates(page, 'PUT', HOURS, [committedThenLost]);
  await form(page, one).getByRole('button', { name: 'Save opening hours' }).click();
  await expect(
    form(page, one).getByText(/We could not confirm whether the opening hours were saved/),
  ).toBeVisible();
  await expect(toggle(page, one)).toBeDisabled();
  await expect(page.getByText(/A save of these opening hours has no confirmed result yet/)).toBeVisible();
  await expect(form(page, one).locator(`#hours-${one}-3-0-opens`)).toBeDisabled();
  expect(await audits()).toBe(1);
  await form(page, one).getByRole('button', { name: 'Try again' }).click();
  await expect(form(page, one).getByText('Opening hours saved.')).toBeVisible();
  await expect(toggle(page, one)).toBeEnabled();
  expect(sent).toHaveLength(2);
  expect(sent[1]?.key).toBe(sent[0]?.key);
  expect(sent[1]?.body).toBe(sent[0]?.body);
  expect(await audits()).toBe(1);
  const stored = await rows<{ day: string }>(
    `SELECT weekday || ' ' || opens_at::text || '-' || closes_at::text AS day FROM shop_opening_hours WHERE shop_id = $1 ORDER BY weekday`,
    [one],
  );
  expect(stored.map((row) => row.day)).toEqual(['2 08:00:00-16:00:00', '3 00:00:00-24:00:00']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // A complete answer about another shop, or an empty one, never ends the save.
  for (const fate of [altered((body) => ({ ...body, shopId: two })), altered(() => '')]) {
    const attempt = await fates(page, 'PUT', HOURS, [fate]);
    await day(4).getByRole('button', { name: 'Add hours' }).click();
    const index = (await day(4).locator('input').count()) / 2 - 1;
    await form(page, one)
      .locator(`#hours-${one}-4-${index}-opens`)
      .fill(`0${index + 1}:00`);
    await form(page, one)
      .locator(`#hours-${one}-4-${index}-closes`)
      .fill(`0${index + 1}:30`);
    await form(page, one).getByRole('button', { name: 'Save opening hours' }).click();
    await expect(
      form(page, one).getByText(/We could not confirm whether the opening hours were saved/),
    ).toBeVisible();
    await expect(toggle(page, one)).toBeDisabled();
    await form(page, one).getByRole('button', { name: 'Try again' }).click();
    await expect(form(page, one).getByText('Opening hours saved.')).toBeVisible();
    expect(attempt[1]?.key).toBe(attempt[0]?.key);
    expect(attempt[1]?.body).toBe(attempt[0]?.body);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect(await audits()).toBe(3);

  // Lost before it arrived, and the week was replaced meanwhile by another save: Try again is refused as
  // stale, the current week is shown, and nothing of this page is recorded.
  await fates(page, 'PUT', HOURS, [never]);
  await day(6).getByRole('button', { name: 'Add hours' }).click();
  await form(page, one).locator(`#hours-${one}-6-0-opens`).fill('10:00');
  await form(page, one).locator(`#hours-${one}-6-0-closes`).fill('14:00');
  await form(page, one).getByRole('button', { name: 'Save opening hours' }).click();
  await expect(
    form(page, one).getByText(/We could not confirm whether the opening hours were saved/),
  ).toBeVisible();
  const owner = await apiAs('synthetic-owner-a', { mfa: true });
  const path = `/v1/retailers/${retailerOf(n)}/shops/${one}/opening-hours`;
  const current = await owner<{ revision: string }>(path, undefined, 'GET');
  await owner(
    path,
    { expectedRevision: current.revision, periods: [{ weekday: 7, opensAt: '12:00', closesAt: '13:00' }] },
    'PUT',
  );
  await form(page, one).getByRole('button', { name: 'Try again' }).click();
  await expect(
    form(page, one).getByText(/These opening hours were changed since you opened them/),
  ).toBeVisible();
  await expect(form(page, one).locator(`#hours-${one}-7-0-opens`)).toHaveValue('12:00');
  await expect(toggle(page, one)).toBeEnabled();
  expect(await audits()).toBe(4);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // Committed, then replaced by another save before the resend: the replay answers with the week as it is
  // now, which is shown and explained as such.
  await fates(page, 'PUT', HOURS, [committedThenLost]);
  await day(1).getByRole('button', { name: 'Add hours' }).click();
  await form(page, one).locator(`#hours-${one}-1-0-opens`).fill('09:00');
  await form(page, one).locator(`#hours-${one}-1-0-closes`).fill('17:00');
  await form(page, one).getByRole('button', { name: 'Save opening hours' }).click();
  await expect(
    form(page, one).getByText(/We could not confirm whether the opening hours were saved/),
  ).toBeVisible();
  const afterCommit = await owner<{ revision: string }>(path, undefined, 'GET');
  await owner(
    path,
    {
      expectedRevision: afterCommit.revision,
      periods: [{ weekday: 5, opensAt: '18:00', closesAt: '02:00' }],
    },
    'PUT',
  );
  await form(page, one).getByRole('button', { name: 'Try again' }).click();
  await expect(
    form(page, one).getByText(
      'Your save was recorded, but these opening hours were changed again since. The current hours are shown.',
    ),
  ).toBeVisible();
  await expect(form(page, one).locator(`#hours-${one}-5-0-closes`)).toHaveValue('02:00');
  expect(await audits()).toBe(6);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // Arabic, right to left: closed until opened, the same rules and messages.
  urls.length = 0;
  await page.goto(`/ar/dashboard/shops/?retailer=${retailerOf(n)}`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(toggle(page, three)).toHaveText('عرض ساعات العمل');
  await settled(page);
  expect(urls).toEqual([]);
  await toggle(page, three).click();
  await expect(toggle(page, three)).toHaveText('إخفاء ساعات العمل');
  await expect(form(page, three).getByRole('heading', { name: 'ساعات العمل' })).toBeVisible();
  const arDay = form(page, three).locator('fieldset[data-weekday="1"]');
  await arDay.getByRole('button', { name: 'إضافة ساعات' }).click();
  await form(page, three).locator(`#hours-${three}-1-0-opens`).fill('٠٩:٠٠');
  await form(page, three).locator(`#hours-${three}-1-0-closes`).fill('٠٩:٠٠');
  await form(page, three).getByRole('button', { name: 'حفظ ساعات العمل' }).click();
  await expect(
    arDay.getByText('وقتا الفتح والإغلاق متساويان. لطوال اليوم، استخدم من 00:00 إلى 24:00.'),
  ).toBeVisible();
  await form(page, three).locator(`#hours-${three}-1-0-opens`).fill('٠٠:٠٠');
  await form(page, three).locator(`#hours-${three}-1-0-closes`).fill('٢٤:٠٠');
  const arabic = await fates(page, 'PUT', HOURS, [committedThenLost]);
  await form(page, three).getByRole('button', { name: 'حفظ ساعات العمل' }).click();
  await expect(
    form(page, three).getByText('تعذّر علينا تأكيد حفظ ساعات العمل. احفظها مجددًا: لن تُطبَّق مرتين.'),
  ).toBeVisible();
  await expect(page.getByText(/لم تُؤكَّد نتيجة حفظ ساعات العمل هذه بعد/)).toBeVisible();
  await expect(toggle(page, three)).toBeDisabled();
  await form(page, three).getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(form(page, three).getByText('تم حفظ ساعات العمل.')).toBeVisible();
  expect(arabic[1]?.key).toBe(arabic[0]?.key);
  expect(arabic[1]?.body).toBe(arabic[0]?.body);
  expect(
    (
      await rows<{ day: string }>(
        `SELECT weekday || ' ' || opens_at::text || '-' || closes_at::text AS day FROM shop_opening_hours WHERE shop_id = $1`,
        [three],
      )
    ).map((row) => row.day),
  ).toEqual(['1 00:00:00-24:00:00']);
});

test('narrow screens: the section opens and fits in English and Arabic', async ({ page }, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Layout check on the narrow project');
  await signInOwner(page);
  for (const locale of ['en', 'ar'] as const) {
    await page.goto(`/${locale}/dashboard/shops/?retailer=${retailerOf(1)}`);
    await toggle(page, shopOf(1, 1)).click();
    await expect(form(page, shopOf(1, 1))).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, locale).toBeLessThanOrEqual(0);
  }
});
