import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API,
  SHOP,
  apiAs,
  fates,
  never,
  openAs,
  ownAddress,
  closeDb,
  db,
  rows,
  saleWithChoice,
  setVisible,
  silent,
  unique,
  withClient,
  type Fate,
} from './journeys';

/**
 * Refreshes that are never answered (owner decision 47, P04-20; docs/decisions/0005, section 5), with the
 * browser's own requests and locks, the real static export, the built API and PostgreSQL. The connection
 * really stays open: only the page's own limit ends it, so these journeys take that long. Waiting times,
 * requests and stored sessions are checked. Synthetic data only.
 */
const REFRESH = `${API}/v1/auth/sessions/refresh`;
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };
const MANAGER_ID = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
const CUSTOMER = { name: 'Synthetic Customer 2', provider: 'apple' };
const CUSTOMER_ID = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const REVIEW = '/en/dashboard/outage/';
/** One request, with room for a busy machine; two of them end after 16 seconds. */
const ONE_LIMIT = { from: 7_500, to: 12_000 };
const unconfirmed = (page: Page) => page.getByText(/could not confirm which account is signed in/);
const retry = (page: Page) => page.getByRole('button', { name: 'Try again' });

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

/** Their web sessions' access has expired, as after fifteen minutes: the next request needs a refresh. */
const expireAccess = (userId: string) =>
  db().query(
    `UPDATE sessions SET access_expires_at = now() - interval '1 second'
      WHERE user_id = $1 AND client_kind = 'web' AND revoked_at IS NULL`,
    [userId],
  );
/** The newest web session of an account, and how often a used token was presented again. */
async function session(userId: string) {
  const [row] = await rows<{ reason: string | null; refreshes: number; replays: number }>(
    `SELECT s.revoke_reason AS reason, s.refresh_count AS refreshes,
            (SELECT count(*)::int FROM audit_events e WHERE e.action = 'session.refresh_reuse'
                AND e.details->>'sessionId' = s.id::text) AS replays
       FROM sessions s WHERE s.user_id = $1 AND s.client_kind = 'web' ORDER BY s.created_at DESC LIMIT 1`,
    [userId],
  );
  return row as { reason: string | null; refreshes: number; replays: number };
}
/** Whether any tab of this browser holds or waits for the refresh lock. */
const lockState = (page: Page) =>
  page.evaluate(async () => {
    const { held, pending } = await navigator.locks.query();
    const ours = (list?: LockInfo[]) =>
      list?.filter((lock) => lock.name === 'tornaki-session-refresh').length;
    return { held: ours(held), waiting: ours(pending) };
  });
async function timed(work: () => Promise<void>) {
  const from = Date.now();
  await work();
  return Date.now() - from;
}
function expectOneLimit(ms: number, what: string) {
  test.info().annotations.push({ type: 'waited', description: `${what}: ${ms} ms` });
  console.log(`waited: ${what}: ${ms} ms`);
  expect(ms).toBeGreaterThan(ONE_LIMIT.from);
  expect(ms).toBeLessThan(ONE_LIMIT.to);
}

async function outageClaim(): Promise<{ id: string; receipt: string }> {
  await db().query(
    `INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
     VALUES (now() - interval '10 minutes', now() - interval '1 second', 'Synthetic browser outage', true, now())`,
  );
  const receipt = `R-${unique()}`;
  // An account of its own: the daily limit of outage claims is per customer.
  const customer = await apiAs('synthetic-spare-facebook');
  const { claim } = await customer<{ claim: { id: string } }>('/v1/outage-claims', {
    shopId: SHOP,
    purchasedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 5 * 60_000).toISOString(),
    receiptReference: receipt,
    evidence: {
      contentType: 'image/png',
      dataBase64:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    },
  });
  return { id: claim.id, receipt };
}

test('a manager whose refresh is never answered can try again, and keeps the unresolved decision (P04-20)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Dashboard on desktop');
  test.slow();
  const claim = await outageClaim();
  await openAs(page, MANAGER, REVIEW);
  const card = page.getByTestId('outage-claim').filter({ hasText: claim.receipt });
  const undecided = card.getByText(/could not confirm whether your decision was recorded/);
  await card.getByRole('button', { name: 'Review', exact: true }).click();
  await card.getByLabel('Reason').fill('No such receipt in the POS');
  const sent = await fates(page, 'POST', /\/outage-claims\/[^/]+\/decision$/, [never]);
  await card.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(undecided).toBeVisible();

  await expireAccess(MANAGER_ID);
  const list: Fate[] = [silent, silent];
  const refreshes = await fates(page, 'POST', REFRESH, list);
  await setVisible(page, 'hidden');
  await setVisible(page, 'visible');
  expectOneLimit(
    await timed(async () => {
      await expect.poll(() => refreshes.length).toBe(1);
      expect(await lockState(page)).toEqual({ held: 1, waiting: 0 });
      await expect(card).toBeHidden();
      await expect(page.locator('.workspace-top').getByText(MANAGER.name)).toHaveCount(0);
      await expect(unconfirmed(page)).toBeVisible({ timeout: 20_000 });
    }),
    'resumed dashboard, refresh unanswered',
  );
  await expect(card).toBeHidden();
  await expect.poll(() => lockState(page)).toEqual({ held: 0, waiting: 0 });
  // Nothing repeats it by itself.
  await page.waitForTimeout(2_000);
  expect(refreshes).toHaveLength(1);

  // Still no connection: another try ends the same way. Then it is back.
  await retry(page).first().click();
  await expect(page.locator('main').getByText('Loading…')).toBeVisible();
  await expect(unconfirmed(page)).toBeVisible({ timeout: 20_000 });
  expect(refreshes).toHaveLength(2);
  await retry(page).first().click();
  await expect(undecided).toBeVisible();
  await expect(unconfirmed(page)).toHaveCount(0);
  expect(refreshes).toHaveLength(3);
  expect(await session(MANAGER_ID)).toMatchObject({ reason: null, replays: 0 });

  // The same decision, under the same key and account, recorded once.
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Decision recorded.')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[1]?.account).toBe(MANAGER_ID);
  expect(await rows('SELECT status, version FROM outage_claims WHERE id = $1', [claim.id])).toEqual([
    { status: 'rejected', version: 2 },
  ]);
});

test('a shopper’s claim survives a refresh that is never answered, unchanged (P04-20)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  test.slow();
  const sale = await saleWithChoice();
  await openAs(page, CUSTOMER, '/en/claim/');
  await page.goto(sale.link);
  await page.getByRole('radio').last().check();
  await expireAccess(CUSTOMER_ID);
  const refreshes = await fates(page, 'POST', REFRESH, [silent]);
  const claims = await fates(page, 'POST', `${API}/v1/claims`);
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  expectOneLimit(
    await timed(() =>
      expect(page.getByText(/could not confirm whether your claim was recorded/)).toBeVisible({
        timeout: 20_000,
      }),
    ),
    'purchase claim, refresh unanswered',
  );
  expect([claims.length, refreshes.length]).toEqual([1, 1]);
  await retry(page).click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  // The refused first send, then after the refresh the same operation again.
  expect(claims.length).toBeGreaterThan(1);
  for (const one of claims) expect(one).toEqual(claims[0]);
  expect(claims[0]?.account).toBe(CUSTOMER_ID);
  expect(
    await rows(
      `SELECT (SELECT count(*)::int FROM claims WHERE sale_id = $1) AS claims,
              (SELECT count(*)::int FROM ledger_entries WHERE source_ref = $1::text) AS credits`,
      [sale.id],
    ),
  ).toEqual([{ claims: 1, credits: 1 }]);
  expect(await session(CUSTOMER_ID)).toMatchObject({ reason: null, replays: 0 });
});

for (const locale of ['en', 'ar'] as const)
  test(`${locale}: a page that cannot restore its session says so instead of asking to sign in, and recovers (P04-20)`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== (locale === 'en' ? 'desktop-chromium' : 'narrow-mobile-chromium'),
      'English on desktop, Arabic on a narrow screen',
    );
    test.slow();
    const say =
      locale === 'en'
        ? { text: /could not confirm which account is signed in/, retry: 'Try again', signIn: 'Sign in' }
        : {
            text: /لم نتمكن من التأكد من الحساب المسجّل دخوله/,
            retry: 'أعد المحاولة',
            signIn: 'تسجيل الدخول',
          };
    await openAs(page, MANAGER, `/${locale}/dashboard/outage/`);
    await expect(page.locator('.workspace-top').getByText(MANAGER.name)).toBeVisible();
    const list: Fate[] = [silent];
    await fates(page, 'POST', REFRESH, list);
    await page.reload();
    expectOneLimit(
      await timed(() => expect(page.getByText(say.text)).toBeVisible({ timeout: 20_000 })),
      `${locale} dashboard opened, refresh unanswered`,
    );
    await expect(page.locator('main').getByRole('link', { name: say.signIn })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: say.retry }).click();
    await expect(page.locator('.workspace-top').getByText(MANAGER.name)).toBeVisible();
    await expect(page.getByText(say.text)).toHaveCount(0);

    // The shopper's pages say the same.
    for (const path of ['claim', 'outage']) {
      list.push(silent);
      await page.goto(`/${locale}/${path}/`);
      await expect(page.getByText(say.text)).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: say.retry }).click();
      await expect(page.getByText(say.text)).toHaveCount(0);
    }
    expect(await session(MANAGER_ID)).toMatchObject({ reason: null, replays: 0 });
  });

test('two tabs that need a refresh send one, give up together, and recover with one (P04-20)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await openAs(page, MANAGER, REVIEW);
  const other = await context.newPage();
  await other.goto(REVIEW);
  const names = [page, other].map((tab) => tab.locator('.workspace-top').getByText(MANAGER.name));
  for (const name of names) await expect(name).toBeVisible();
  await expireAccess(MANAGER_ID);
  const list: Fate[] = [silent];
  const refreshes = await fates(context, 'POST', REFRESH, list);
  const before = await session(MANAGER_ID);
  for (const tab of [page, other]) {
    await setVisible(tab, 'hidden');
    await setVisible(tab, 'visible');
  }
  await expect.poll(() => refreshes.length).toBe(1);
  for (const tab of [page, other]) await expect(unconfirmed(tab)).toBeVisible({ timeout: 25_000 });
  await expect.poll(() => lockState(page)).toEqual({ held: 0, waiting: 0 });
  expect(refreshes).toHaveLength(1);
  await Promise.all([page, other].map((tab) => retry(tab).first().click()));
  for (const name of names) await expect(name).toBeVisible();
  expect(refreshes).toHaveLength(2);
  expect(await session(MANAGER_ID)).toEqual({ ...before, refreshes: before.refreshes + 1 });
});

test('a lock another tab never frees is waited for only so long (P04-20)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await openAs(page, MANAGER, REVIEW);
  const name = page.locator('.workspace-top').getByText(MANAGER.name);
  await expect(name).toBeVisible();
  // As a tab of the earlier release does while its refresh has no answer.
  const stuck = await context.newPage();
  await stuck.goto('/en/');
  await stuck.evaluate(() => {
    void navigator.locks.request('tornaki-session-refresh', () => new Promise(() => undefined));
  });
  const refreshes = await fates(page, 'POST', REFRESH);
  await setVisible(page, 'hidden');
  await setVisible(page, 'visible');
  expectOneLimit(
    await timed(() => expect(unconfirmed(page)).toBeVisible({ timeout: 20_000 })),
    'lock held by another tab',
  );
  expect(refreshes).toHaveLength(0);
  await stuck.close();
  await retry(page).first().click();
  await expect(name).toBeVisible();
});

/** The browser keeps the cookies it had: the answer that would have replaced them never arrives. */
const rotatedWithoutAnswer =
  (context: BrowserContext): Fate =>
  async (route) => {
    const before = await context.cookies();
    expect((await route.fetch({ headers: withClient(route) })).status()).toBe(200);
    await context.clearCookies();
    await context.addCookies(before);
  };

test('a refresh the API made but never answered ends that session on purpose (P04-20)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Dashboard on desktop');
  test.slow();
  await openAs(page, MANAGER, REVIEW);
  await expect(page.locator('.workspace-top').getByText(MANAGER.name)).toBeVisible();
  await expireAccess(MANAGER_ID);
  const refreshes = await fates(page, 'POST', REFRESH, [rotatedWithoutAnswer(context)]);
  await setVisible(page, 'hidden');
  await setVisible(page, 'visible');
  await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('.workspace-top').getByText(MANAGER.name)).toHaveCount(0);
  // The rotation, then the old token once more, which makes the API revoke the orphaned session.
  expect(refreshes).toHaveLength(2);
  expect(await session(MANAGER_ID)).toMatchObject({ reason: 'refresh_reuse', replays: 1 });
});

test('an answer whose body never ends is given up like no answer (P04-20)', async ({
  page,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Dashboard on desktop');
  test.slow();
  let closed = 0;
  const server: Server = createServer((request, response) => {
    response.writeHead(200, {
      'access-control-allow-origin': baseURL as string,
      'access-control-allow-credentials': 'true',
      'content-type': 'application/json',
    });
    response.write('{"csrfToken":"tkc_');
    request.on('close', () => (closed += 1));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await openAs(page, MANAGER, REVIEW);
    const name = page.locator('.workspace-top').getByText(MANAGER.name);
    await expect(name).toBeVisible();
    await expireAccess(MANAGER_ID);
    await fates(page, 'POST', REFRESH, [(route) => route.continue({ url })]);
    await setVisible(page, 'hidden');
    await setVisible(page, 'visible');
    expectOneLimit(
      await timed(() => expect(unconfirmed(page)).toBeVisible({ timeout: 20_000 })),
      'headers came, body never ended',
    );
    // The browser really closed the connection.
    await expect.poll(() => closed).toBe(1);
    await retry(page).first().click();
    await expect(name).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
