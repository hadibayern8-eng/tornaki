import { expect, test, type Page } from '@playwright/test';
import { createPool, SYNTHETIC_PERSONAS } from '@tornaki/db';

/**
 * ST-04 (owner decision 37) on the web dashboard, the shift endpoint's second caller: "Start
 * shift here" sends an Idempotency-Key; pressing it again after the answer was lost (the server
 * applied the start) repeats the same operation, which the server does not apply twice; the next
 * press after a success is a new operation.
 */
const MANAGER = SYNTHETIC_PERSONAS['synthetic-manager-a'];

async function signIn(page: Page, next: string) {
  await page.goto(`/en/sign-in/?next=${encodeURIComponent(next)}`);
  await page.locator(`.provider-${MANAGER.method}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(MANAGER.displayName, { exact: true }) })
    .click();
  await page.waitForURL(`**${next}**`);
}

async function shiftEventsSince(since: Date): Promise<number> {
  const pool = createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 1,
    applicationName: 'e2e-st04',
  });
  try {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_events
        WHERE action = 'shift.started' AND actor_user_id = $1 AND occurred_at >= $2`,
      [MANAGER.userId, since],
    );
    return rows[0]?.n ?? 0;
  } finally {
    await pool.end();
  }
}

test('a lost shift answer is retried with the same operation key and applied once', async ({ page }) => {
  const keys: string[] = [];
  let loseNext = true;
  await page.route('**/v1/shops/*/shift', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (loseNext) {
      loseNext = false;
      await route.fetch(); // the server applies the start ...
      return route.abort('connectionreset'); // ... and its answer never reaches the page
    }
    return route.continue();
  });
  const since = new Date(Date.now() - 1000);
  await signIn(page, '/en/dashboard/staff/');
  const start = page.getByRole('button', { name: 'Start shift here' }).first();

  await start.click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await shiftEventsSince(since)).toBe(1);

  await start.click();
  await expect(page.getByRole('status')).toContainText('Shift started at');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^web-[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(await shiftEventsSince(since)).toBe(1);

  // After a success, the next press is a new, deliberate operation.
  await start.click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).not.toBe(keys[0]);
  await expect.poll(() => shiftEventsSince(since)).toBe(2);
});
