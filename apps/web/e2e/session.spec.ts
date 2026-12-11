import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createPool } from '@tornaki/db';

/**
 * Web session coordination (phase 01 review corrections 2 and 3) through the real static export
 * and API: CSRF restore after a reload, several tabs refreshing one session, and lost refresh
 * responses. The API ends a session on any second use of a rotated refresh token, so these
 * journeys pass only if the client never sends one by accident.
 */
const API = 'http://localhost:4100';
const REFRESH = '**/v1/auth/sessions/refresh';

async function signIn(page: Page): Promise<void> {
  await page.goto('/en/sign-in/');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.getByRole('button', { name: 'Synthetic Customer 1' }).click();
  await expect(page.getByRole('status')).toHaveText('Signed in as Synthetic Customer 1');
}

async function expectSignedIn(page: Page): Promise<void> {
  await expect(page.getByRole('status')).toHaveText('Signed in as Synthetic Customer 1');
}

/** Audit events in the disposable test database the API under test uses. */
async function auditCount(action: string): Promise<number> {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL ?? '',
    max: 1,
    applicationName: 'tornaki-e2e',
  });
  try {
    const { rows } = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM audit_events WHERE action = $1',
      [action],
    );
    return rows[0]?.n ?? 0;
  } finally {
    await pool.end();
  }
}

/** Whether the browser's cookies still name a live session, asked directly of the API. */
async function sessionStatus(context: BrowserContext): Promise<number> {
  return (await context.request.get(`${API}/v1/session`)).status();
}

test('a reload restores the session and its CSRF token, and sign-out still works', async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.reload();
  await expectSignedIn(page);
  expect(await sessionStatus(context)).toBe(200);
  // Sign-out is a cookie-authenticated DELETE: it needs the restored CSRF token.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(await sessionStatus(context)).toBe(401);
});

test('several tabs reloading at once keep one session, and sign-out reaches every tab', async ({
  page,
  context,
}) => {
  await signIn(page);
  const second = await context.newPage();
  const third = await context.newPage();
  await Promise.all([second.goto('/en/sign-in/'), third.goto('/en/sign-in/')]);
  await Promise.all([expectSignedIn(second), expectSignedIn(third)]);

  let refreshes = 0;
  await context.route(REFRESH, async (route) => {
    refreshes += 1;
    await route.continue();
  });
  // Every tab reloads at the same moment: no tab has state to share, so they refresh under one lock.
  await Promise.all([page.reload(), second.reload(), third.reload()]);
  await Promise.all([expectSignedIn(page), expectSignedIn(second), expectSignedIn(third)]);
  expect(refreshes).toBeGreaterThanOrEqual(1);
  expect(await sessionStatus(context)).toBe(200);

  // The first tab signs out with the CSRF token another tab's refresh produced.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(third.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(await sessionStatus(context)).toBe(401);
});

test('a refresh lost before it reached the API is retried and the session continues', async ({
  page,
  context,
}) => {
  await signIn(page);
  let aborted = false;
  await context.route(REFRESH, async (route) => {
    if (!aborted) {
      aborted = true;
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expectSignedIn(page);
  expect(aborted).toBe(true);
  expect(await sessionStatus(context)).toBe(200);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('a refresh whose response is lost after the API rotated ends that session safely', async ({
  page,
  context,
}) => {
  await signIn(page);
  // Every cookie, including the refresh cookie scoped to /v1/auth/sessions.
  const before = await context.cookies();
  expect(before.map((cookie) => cookie.name).sort()).toEqual([
    '__Host-tornaki_access',
    '__Secure-tornaki_refresh',
  ]);
  const reuseBefore = await auditCount('session.refresh_reuse');
  let lost = false;
  await context.route(REFRESH, async (route) => {
    if (!lost) {
      lost = true;
      // The API rotates, but neither the response nor its cookies reach the browser.
      await route.fetch();
      await context.clearCookies();
      await context.addCookies(before);
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  await page.reload();
  // The client saw its cookies were no longer recognized, replayed the old token on purpose so the
  // API revoked the orphaned session, and signed out instead of looping.
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(lost).toBe(true);
  expect(await sessionStatus(context)).toBe(401);
  // The API recognized the replayed old token and revoked the session whose new tokens were lost.
  expect(await auditCount('session.refresh_reuse')).toBe(reuseBefore + 1);
  // Session tokens never reach script-readable storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/tk[arc]_/);
});

test('session tokens stay out of script-readable storage', async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expectSignedIn(page);
  const visible = await page.evaluate(() => ({
    cookies: document.cookie,
    storage: JSON.stringify({ ...localStorage, ...sessionStorage }),
  }));
  expect(visible.cookies).not.toContain('tornaki');
  expect(visible.storage).not.toMatch(/tk[arc]_/);
});
