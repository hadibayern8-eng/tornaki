import { expect, test, type Page } from '@playwright/test';
import { linkToken } from '../../../packages/domain/src/answer-checks';

/**
 * Owner decision 65D: the app shows a QR only when the website reads its token. Each link is opened as a
 * phone camera would, on the real export: `/c/` and `/r/` forward it, and the claim and collection pages
 * read it. What they read is compared with the app's own check. The API is answered here (signed out, and
 * a purchase nobody knows), so nothing is recorded. Synthetic tokens only.
 */
const API = 'http://localhost:4100';
const QRS = [
  { kind: 'purchase', route: '/c/', page: /\/en\/claim\/$/, token: `tq_${'aZ0_-'.repeat(8)}abc` },
  { kind: 'reward', route: '/r/', page: /\/en\/collect\/$/, token: `tc_${'aZ0_-'.repeat(8)}abc` },
] as const;

/** Signed out, with every body the page sends kept. */
async function answerApi(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const headers = {
      'access-control-allow-origin': new URL(page.url()).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
      'access-control-allow-methods': 'GET, POST',
      'content-type': 'application/json',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    sent.push(request.postData() ?? '');
    const code = request.url().includes('/claims') ? 'not_found' : 'session_expired';
    await route.fulfill({
      status: code === 'not_found' ? 404 : 401,
      headers,
      body: JSON.stringify({ code, message: code }),
    });
  });
  return sent;
}

for (const { kind, route, page: destination, token } of QRS) {
  for (const [name, fragment, read] of [
    ['#t= and its token', `#t=${token}`, true],
    ['#T= and its token', `#T=${token}`, false],
    ['no fragment', '', false],
    ['another name', `#token=${token}`, false],
    ['a token too short', `#t=${token.slice(0, -1)}`, false],
  ] as const) {
    test(`${kind} link with ${name}: the website and the app agree`, async ({ page, baseURL }) => {
      const sent = await answerApi(page);
      const link = `${baseURL}${route}${fragment}`;
      await page.goto(link);
      await expect(page).toHaveURL(destination);
      if (kind === 'reward') {
        const text = read ? /Sign in to confirm that you received/ : /Open this page by scanning/;
        await expect(page.getByText(text)).toBeVisible();
      } else {
        // A code it read is used at once; without one the page says that there is no purchase.
        await expect(page.locator(read ? '.alert-error' : '.alert-info')).toBeVisible();
        expect(sent.some((body) => body.includes(token))).toBe(read);
      }
      const accepted = linkToken(link, route);
      expect(accepted !== null && accepted.length === token.length).toBe(read);
    });
  }
}
