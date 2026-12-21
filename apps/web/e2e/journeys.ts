import { expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createDb, createPool, SYNTHETIC_TENANTS } from '@tornaki/db';

type Pool = ReturnType<typeof createPool>;

/**
 * What the owner decision 47 journeys share: people, tabs and requests of one browser, and synthetic data
 * made through the built API. Each journey has its own client address, so the unchanged sign-in and scan
 * limits apply to it alone.
 */
export const API = 'http://localhost:4100';
export const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;

export interface Person {
  name: string;
  provider: string;
}

let current: Pool | null = null;
/** The test database, opened when first used. Spec files in one worker share this module. */
export const db = (): Pool =>
  (current ??= createPool({
    connectionString: process.env.TEST_DATABASE_URL as string,
    max: 3,
    applicationName: 'e2e-journeys',
  }));
/** For each spec file's `afterAll`: the next one opens its own. */
export async function closeDb(): Promise<void> {
  const open = current;
  current = null;
  await open?.end();
}
export async function rows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await db().query<T>(text, values)).rows;
}

let address = '';
export const withClient = (route: Route) => ({ ...route.request().headers(), 'x-forwarded-for': address });
export async function ownAddress(context: BrowserContext) {
  address = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
  await context.route(`${API}/**`, (route) => route.continue({ headers: withClient(route) }));
}

/** Tabs never hear from each other, as when notifications are unavailable, delayed or missed. */
export const withoutNotifications = (context: BrowserContext) =>
  context.addInitScript(() => {
    class Silent {
      postMessage() {}
      addEventListener() {}
      close() {}
    }
    window.BroadcastChannel = Silent as unknown as typeof BroadcastChannel;
  });

export async function signIn(page: Page, person: Person) {
  await page.locator(`.provider-${person.provider}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(person.name, { exact: true }) })
    .click();
}
export async function openAs(page: Page, person: Person, path: string) {
  await page.goto(`/${path.split('/')[1]}/sign-in/?next=${encodeURIComponent(path)}`);
  await signIn(page, person);
  await page.waitForURL(`**${path}`);
}
export async function signOutIn(other: Page) {
  await other.goto('/en/sign-in/');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.locator('.providers')).toBeVisible();
}
/** In another tab of the same browser: sign out, then sign in as someone else. */
export async function replaceBy(other: Page, person: Person) {
  await signOutIn(other);
  await signIn(other, person);
  await expect(other.getByText(`Signed in as ${person.name}`)).toBeVisible();
}
/** The tab is hidden, then shown again, as a phone does with a suspended page. */
export async function setVisible(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

export type Fate = (route: Route) => Promise<void>;
export interface Sent {
  key: string;
  body: string;
  account: string | undefined;
}
/** What happens to each such request in turn; after the last one, everything passes. */
export async function fates(
  on: Page | BrowserContext,
  method: string,
  url: string | RegExp,
  list: Fate[] = [],
) {
  const sent: Sent[] = [];
  await on.route(url, async (route) => {
    const request = route.request();
    if (request.method() !== method) return route.fallback();
    const headers = request.headers();
    sent.push({
      key: headers['idempotency-key'] ?? '',
      body: request.postData() ?? '',
      account: headers['x-tornaki-account'],
    });
    const fate = list.shift();
    await (fate ? fate(route) : route.continue({ headers: withClient(route) }));
  });
  return sent;
}
export const never: Fate = (route) => route.abort('connectionfailed');
/** The connection stays open and nothing ever comes: only the page's own limit ends it. */
export const silent: Fate = () => Promise.resolve();
/** The server does it, and the connection is lost before its answer arrives. */
export const committedThenLost: Fate = async (route) => {
  await route.fetch({ headers: withClient(route) });
  await route.abort('connectionreset');
};
export function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}
/** The server answers at once; the browser gets that answer only later, if it still waits. */
export const after =
  (until: Promise<void>): Fate =>
  async (route) => {
    const response = await route.fetch({ headers: withClient(route) });
    await until;
    await route.fulfill({ response }).catch(() => undefined);
  };
/** The server does it, and its successful answer arrives changed: cut, incomplete or malformed (P04-22). */
export const altered =
  (change: (body: Record<string, unknown>) => unknown): Fate =>
  async (route) => {
    const response = await route.fetch({ headers: withClient(route) });
    const body = (await response.json()) as Record<string, unknown>;
    const text = change(body);
    await route.fulfill({ response, body: typeof text === 'string' ? text : JSON.stringify(text) });
  };
/** An answer the API itself could give, without the request reaching it. */
export const answered =
  (page: Page, status: number, body: object): Fate =>
  (route) =>
    route.fulfill({
      status,
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });

let counter = 0;
export const unique = () => `${Date.now().toString(36)}${(counter += 1)}`.toUpperCase();

/**
 * A signed-in API client, as the app calls it. `mfa`: its second factor was verified just now, recorded
 * directly, so the unchanged limit on attempts is left to the journeys that enter a code.
 */
export async function apiAs(persona: string, { mfa = false } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': address };
  const signedIn = await fetch(`${API}/v1/auth/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
  });
  const { accessToken, sessionId } = (await signedIn.json()) as { accessToken: string; sessionId: string };
  if (mfa) await db().query('UPDATE sessions SET mfa_verified_at = now() WHERE id = $1', [sessionId]);
  const call = async <T>(path: string, body: unknown = {}, method = 'POST'): Promise<T> => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...headers,
        authorization: `Bearer ${accessToken}`,
        'idempotency-key': `e2e-jrn-${unique()}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${text}`);
    return (text === '' ? {} : JSON.parse(text)) as T;
  };
  return call;
}

export interface Sale {
  id: string;
  link: string;
}
interface Demo {
  programs: { id: string; name: string }[];
}
let demo: Demo | null = null;
/** A purchase with two ways to count it, and its scan link. */
export async function saleWithChoice(): Promise<Sale> {
  if (!demo) {
    const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
      prepareCheckoutDemo: (db: unknown) => Promise<Demo>;
    };
    demo = await module.prepareCheckoutDemo(createDb(db()));
  }
  const { programs } = demo;
  const id = (name: string) => programs.find((program) => program.name === name)?.id;
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`);
  const { sale, qr } = await cashier<{ sale: { id: string }; qr: { claimUrl: string } }>(
    `/v1/shops/${SHOP}/sales`,
    {
      currency: 'USD',
      transactionSpendMinor: 600,
      programs: [
        { programId: id('Harbor coffee card'), itemCount: 1 },
        { programId: id('Harbor points'), eligibleSpendMinor: 450 },
      ],
    },
  );
  return { id: sale.id, link: qr.claimUrl.replace(/^https?:\/\/[^/]+/, '') };
}
