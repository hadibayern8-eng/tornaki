import { expect, test, type Page, type Route } from '@playwright/test';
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
  replaceBy,
  rows,
  withClient,
  withoutNotifications,
  type Fate,
} from './journeys';

/**
 * Owner decision 60, D3 (P06-07): a feature-flag change on its way or without a confirmed result survives
 * a change of flag, is resent exactly (same flag, scope, version, state, reason, path, key and account),
 * and only the complete record of that change ends it. Every case checks the database: one logical change
 * gives at most one history row and one audit event;
 * the scope is the Growth plan of the marketing-reminders flag, which no other journey changes. Desktop only (one sign-in per journey).
 */
/** Blocked (checkpoints 5 and 6), so it moves between Off and Inherit; no other journey uses it. */
const FLAG = 'messaging.marketing_reminders';
const OTHER_FLAG = 'discovery.foreground';
const ADMIN = SYNTHETIC_PERSONAS['synthetic-platform-admin'].userId;
const ADMIN_PERSON = { name: 'Synthetic Platform Admin', provider: 'google' };
const MODERATOR = { name: 'Synthetic Moderator', provider: 'google' };
const PUT_FLAG = /\/v1\/platform\/flags\/[^/]+\/scopes\//;

test.afterAll(closeDb);

const byId = (page: Page, id: string) => page.locator(`[id="${id}"]`);
const form = (page: Page) => page.locator(`form[aria-labelledby="change-${FLAG}"]`);
const submit = (page: Page) => form(page).locator('button[type="submit"]');

type State = 'off' | 'inherit';
const other = (state: State): State => (state === 'off' ? 'inherit' : 'off');
const LABEL: Record<State, string> = { off: 'Off', inherit: 'Inherit' };

/** The Growth plan scope of the flag, the state, the reason and the confirmation. */
async function describeChange(page: Page, state: State, reason: string) {
  await byId(page, `scope-kind-${FLAG}`).selectOption('plan');
  await byId(page, `scope-ref-${FLAG}`).selectOption('growth');
  await form(page).locator(`input[type="radio"][value="${state}"]`).check();
  await byId(page, `reason-${FLAG}`).fill(reason);
  await form(page).locator('input[type="checkbox"]').check();
}

/** The Growth scope's history and audit trail, as stored. */
const growth = async () => ({
  changes: await rows<{
    new_state: string;
    new_version: string;
    actor_user_id: string;
    operation_key: string;
  }>(
    `SELECT new_state, new_version, actor_user_id, operation_key FROM feature_flag_changes
      WHERE key = $1 AND scope_kind = 'plan' AND scope_ref = 'growth' ORDER BY new_version`,
    [FLAG],
  ),
  audits: Number(
    (
      await rows<{ n: string }>(
        `SELECT count(*) AS n FROM audit_events WHERE action = 'platform_flag.changed'
          AND details->>'key' = $1 AND details->>'scopeKind' = 'plan' AND details->>'scopeRef' = 'growth'`,
        [FLAG],
      )
    )[0]?.n,
  ),
});
const version = async () => (await growth()).changes.length;
/** A state other than the stored one, so the form has a change to send. */
const nextState = async (): Promise<State> =>
  (
    await rows<{ state: string }>(
      `SELECT state FROM feature_flags WHERE key = $1 AND scope_kind = 'plan' AND scope_ref = 'growth'`,
      [FLAG],
    )
  )[0]?.state === 'off'
    ? 'inherit'
    : 'off';

/** Locked while a change is held: the visible selector, its handler and the console's other tabs. */
async function expectHeld(page: Page) {
  const chooser = page.locator('#flag-key');
  await expect(chooser).toBeDisabled();
  // The handler is protected too: a change event that reaches it anyway changes nothing.
  await chooser.evaluate((select: HTMLSelectElement, other) => {
    select.value = other;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, OTHER_FLAG);
  await expect(chooser).toHaveValue(FLAG);
  await expect(form(page)).toBeVisible();
  for (const tab of await page.getByRole('tab').all())
    if ((await tab.getAttribute('aria-selected')) !== 'true') await expect(tab).toBeDisabled();
}

/** The server records the change; the browser then gets a failure status instead of its answer. */
const committedThen =
  (page: Page, status: number, body: string, contentType: string): Fate =>
  async (route: Route) => {
    await route.fetch({ headers: withClient(route) });
    await route.fulfill({
      status,
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
        'content-type': contentType,
      },
      body,
    });
  };

async function openConsole(page: Page, locale: 'en' | 'ar') {
  await page.goto(`/${locale}/admin/`);
  await page.getByRole('tab', { name: locale === 'en' ? 'Feature flags' : 'مفاتيح الميزات' }).click();
  await page.locator('#flag-key').selectOption(FLAG);
  await expect(form(page)).toBeVisible();
}

/** Signed in as the platform administrator, second factor verified (recorded directly, as `apiAs` does). */
async function signInAdmin(page: Page) {
  await ownAddress(page.context());
  await openAs(page, ADMIN_PERSON, '/en/admin/');
  await db().query(`UPDATE sessions SET mfa_verified_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
    ADMIN,
  ]);
}

test('flag changes survive a change of flag, resend exactly, and close only on their own complete record (P06-07)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Platform console journey on desktop');
  test.slow();
  await signInAdmin(page);
  await openConsole(page, 'en');
  const start = await version();

  // A normal change, then another flag and back: nothing is held, so the selection is free.
  await describeChange(page, 'off', 'Growth reminders explicitly off');
  await submit(page).click();
  await expect(page.getByText(`Saved. The flag is now at version ${start + 1}.`)).toBeVisible();
  await expect(page.locator('#flag-key')).toBeEnabled();
  await page.locator('#flag-key').selectOption(OTHER_FLAG);
  await expect(page.locator(`form[aria-labelledby="change-${OTHER_FLAG}"]`)).toBeVisible();
  await page.locator('#flag-key').selectOption(FLAG);

  // A delayed write: the server has recorded it, the answer is held back. The flag cannot change meanwhile.
  const late = gate();
  const sent = await fates(page, 'PUT', PUT_FLAG, [after(late.until)]);
  await describeChange(page, 'inherit', 'Growth reminders back to inherit');
  await submit(page).click();
  await expect.poll(version).toBe(start + 2);
  await expectHeld(page);
  late.open();
  await expect(page.getByText(`Saved. The flag is now at version ${start + 2}.`)).toBeVisible();
  await expect(page.locator('#flag-key')).toBeEnabled();
  expect(sent).toHaveLength(1);

  // Committed, then lost, failed or answered unusably: each stays uncertain, holds the flag, and Try again
  // resends the identical request under the same key; the server answers with what it recorded.
  const cases: [string, Fate][] = [
    ['connection lost after the commit', committedThenLost],
    [
      '500 after the commit',
      committedThen(page, 500, '{"code":"internal","message":"Internal error"}', 'application/json'),
    ],
    [
      '502 from a gateway after the commit',
      committedThen(page, 502, '<html>Bad gateway</html>', 'text/html'),
    ],
    ['an empty successful answer', altered(() => '')],
    ['a malformed successful answer', altered(() => '{"flag": {"key"')],
    [
      'the right version for another flag',
      altered((body) => ({ ...body, flag: { ...(body.flag as object), key: OTHER_FLAG } })),
    ],
    [
      'the right version for another scope',
      altered((body) => ({ ...body, flag: { ...(body.flag as object), scopeRef: 'basic' } })),
    ],
    [
      'the change made by someone else',
      altered((body) => ({
        ...body,
        change: {
          ...(body.change as object),
          actor: { id: SYNTHETIC_PERSONAS['synthetic-moderator'].userId, displayName: null },
        },
      })),
    ],
  ];
  let state: State = 'off';
  for (const [name, fate] of cases) {
    const before = await growth();
    const attempt = await fates(page, 'PUT', PUT_FLAG, [fate]);
    await describeChange(page, state, `Growth step: ${name}`);
    await submit(page).click();
    await expect(page.getByText(/We could not confirm whether the change was saved/), name).toBeVisible();
    await expect(submit(page)).toHaveText('Try again');
    await expectHeld(page);
    await expect(page.getByText(/Other flags and the console's other tabs open again/)).toBeVisible();
    const after = await growth();
    expect(after.changes.length, name).toBe(before.changes.length + 1);
    await submit(page).click();
    await expect(
      page.getByText(`Saved. The flag is now at version ${after.changes.length}.`),
      name,
    ).toBeVisible();
    await expect(page.locator('#flag-key')).toBeEnabled();
    // Exactly the same request, key and account; one history row and one audit event.
    expect(attempt, name).toHaveLength(2);
    expect(attempt[1]?.key, name).toBe(attempt[0]?.key);
    expect(attempt[1]?.body, name).toBe(attempt[0]?.body);
    expect(attempt[1]?.account, name).toBe(ADMIN);
    expect(JSON.parse(attempt[0]?.body ?? '{}'), name).toMatchObject({
      state,
      expectedVersion: before.changes.length,
    });
    const final = await growth();
    expect(final.changes.length, name).toBe(before.changes.length + 1);
    expect(final.audits, name).toBe(before.audits + 1);
    expect(final.changes.at(-1)?.operation_key, name).toBe(attempt[0]?.key);
    state = other(state);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }

  // Never reached the server, and another administrator changes the scope meanwhile: Try again is refused
  // as stale (a legitimate conflict), nothing of this page is recorded, and the flag is free again.
  const base = await version();
  await fates(page, 'PUT', PUT_FLAG, [never]);
  await describeChange(page, state, 'Growth change that never arrived');
  await submit(page).click();
  await expect(page.getByText(/We could not confirm whether the change was saved/)).toBeVisible();
  expect(await version()).toBe(base);
  const colleague = await apiAs('synthetic-platform-admin', { mfa: true });
  await colleague(
    `/v1/platform/flags/${FLAG}/scopes/plan/growth`,
    { state, expectedVersion: base, reason: 'Another administrator makes the same change first' },
    'PUT',
  );
  await submit(page).click();
  await expect(
    page.getByText(
      new RegExp(
        `Someone changed this setting since you opened it\\. It is now ${LABEL[state]} at version ${base + 1}\\.`,
      ),
    ),
  ).toBeVisible();
  await expect(page.locator('#flag-key')).toBeEnabled();
  const conflict = await growth();
  expect(conflict.changes.length).toBe(base + 1);
  expect(conflict.audits).toBe(base + 1);

  // Arabic, right to left: the same holding and resending.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openConsole(page, 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const arabic = await fates(page, 'PUT', PUT_FLAG, [committedThenLost]);
  await describeChange(page, other(state), 'تغيير تذكيرات خطة النمو مجددًا');
  await submit(page).click();
  await expect(page.getByText('تعذّر علينا تأكيد حفظ التغيير. أرسله مجددًا: لن يُطبَّق مرتين.')).toBeVisible();
  await expect(submit(page)).toHaveText('أعد المحاولة');
  await expect(page.getByText(/لم تُؤكَّد نتيجة هذا التغيير بعد/)).toBeVisible();
  await expectHeld(page);
  await submit(page).click();
  await expect(page.getByText(`تم الحفظ. المفتاح الآن في الإصدار ${base + 2}.`)).toBeVisible();
  expect(arabic[1]?.key).toBe(arabic[0]?.key);
  expect(arabic[1]?.body).toBe(arabic[0]?.body);
  const end = await growth();
  expect(end.changes.length).toBe(base + 2);
  expect(end.audits).toBe(base + 2);
  expect(new Set(end.changes.map((change) => change.operation_key)).size).toBe(end.changes.length);
});

test('another account during recovery: a late answer shows nothing, and a resend is refused, never sent as the new account (P06-07)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await signInAdmin(page);
  await openConsole(page, 'en');

  // The answer is on its way when the moderator signs in in another tab: it is not shown to anyone.
  const before = await version();
  const late = gate();
  await fates(page, 'PUT', PUT_FLAG, [after(late.until)]);
  await describeChange(page, await nextState(), 'Growth change before another account');
  await submit(page).click();
  await expect.poll(version).toBe(before + 1);
  const otherTab = await context.newPage();
  await replaceBy(otherTab, MODERATOR);
  await expect(page.locator('.workspace-top').getByText(MODERATOR.name)).toBeVisible();
  late.open();
  await expect(page.getByRole('tab', { name: 'Feature flags' })).toHaveCount(0);
  await expect(page.getByText(/Saved\. The flag is now at version/)).toHaveCount(0);
  const recorded = await growth();
  expect(recorded.changes.length).toBe(before + 1);
  expect(recorded.changes.at(-1)?.actor_user_id).toBe(ADMIN);
  expect(recorded.audits).toBe(before + 1);
  await otherTab.close();
});

test('without notifications, Try again after another account signed in is refused before it is judged (P06-07)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await withoutNotifications(context);
  await signInAdmin(page);
  await openConsole(page, 'en');
  const before = await version();
  const sent = await fates(page, 'PUT', PUT_FLAG, [never]);
  await describeChange(page, await nextState(), 'Growth change that another account must not send');
  await submit(page).click();
  await expect(page.getByText(/We could not confirm whether the change was saved/)).toBeVisible();
  await replaceBy(await context.newPage(), MODERATOR);
  const answer = page.waitForResponse((response) => PUT_FLAG.test(response.url()));
  await submit(page).click();
  const refused = await answer;
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { code: string }).code).toBe('account_changed');
  // The same request and key, bound to the administrator's account, refused; nothing recorded.
  expect(sent).toHaveLength(2);
  expect(sent[1]?.key).toBe(sent[0]?.key);
  expect(sent[1]?.body).toBe(sent[0]?.body);
  expect(sent.map((one) => one.account)).toEqual([ADMIN, ADMIN]);
  await expect(page.locator('.workspace-top').getByText(MODERATOR.name)).toBeVisible();
  const after = await growth();
  expect(after.changes.length).toBe(before);
  expect(after.audits).toBe(before);
});
