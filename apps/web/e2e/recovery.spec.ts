import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { createDb, createPool, SYNTHETIC_TENANTS } from '@tornaki/db';

/**
 * Phase 04 fourth corrective pass (owner decision 45; docs/decisions/0020, sections 3 and 5) on the real
 * static export, built API and PostgreSQL. P04-13: two people share a browser, and what the first left
 * pending never reaches the second, with or without notifications between tabs. P04-14: a purchase claim
 * and a manager's decision whose answers are lost are sent again unchanged and take effect once.
 * Requests, their account and the stored rows are checked, not only the screen. Synthetic data only.
 * These journeys use their own client address, as checkout.spec.ts does.
 */
const API = 'http://localhost:4100';
const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
const CLIENT = { 'x-forwarded-for': '198.51.100.206' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const PROOF = { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') };
const withClient = (route: Route) => ({ ...route.request().headers(), ...CLIENT });
const A = { name: 'Synthetic Customer 2', provider: 'apple' };
const B = { name: 'Synthetic Customer 1', provider: 'google' };
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };
type Person = typeof A;
const pool = createPool({
  connectionString: process.env.TEST_DATABASE_URL as string,
  max: 3,
  applicationName: 'e2e-recovery',
});
type Window = { started_at: Date; restored_at: Date };
let recordDemoOutage: () => Promise<Window | null>;
let demo: { programs: { id: string; name: string }[] };
let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`.toUpperCase();

test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<typeof demo>;
    recordDemoOutage: (db: unknown) => Promise<Window | null>;
  };
  recordDemoOutage = () => module.recordDemoOutage(createDb(pool));
  demo = await module.prepareCheckoutDemo(createDb(pool));
});
test.afterAll(() => pool.end());
test.beforeEach(async ({ context }) => {
  await context.route(`${API}/**`, (route) => route.continue({ headers: withClient(route) }));
});

// ---- The browser and its people ------------------------------------------------------------------

/** Tabs never hear from each other, as when notifications are unavailable, delayed or missed. */
const withoutNotifications = (context: BrowserContext) =>
  context.addInitScript(() => {
    class Silent {
      postMessage() {}
      addEventListener() {}
      close() {}
    }
    window.BroadcastChannel = Silent as unknown as typeof BroadcastChannel;
  });
async function signIn(page: Page, person: Person) {
  await page.locator(`.provider-${person.provider}`).click();
  await page
    .locator('.personas button')
    .filter({ has: page.getByText(person.name, { exact: true }) })
    .click();
}
async function openAs(page: Page, person: Person, path: string) {
  await page.goto(`/en/sign-in/?next=${encodeURIComponent(path)}`);
  await signIn(page, person);
  await page.waitForURL(`**${path}`);
}
/** In another tab of the same browser: sign out, then sign in as someone else. */
async function replaceBy(other: Page, person: Person, between?: () => Promise<void>) {
  await other.goto('/en/sign-in/');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.locator('.providers')).toBeVisible();
  await between?.();
  await signIn(other, person);
  await expect(other.getByText(`Signed in as ${person.name}`)).toBeVisible();
}
/** The tab is hidden, then shown again, as a phone does with a suspended page. */
async function setVisible(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

// ---- Lost answers --------------------------------------------------------------------------------

type Fate = (route: Route) => Promise<void>;
interface Sent {
  key: string;
  body: string;
  account: string | undefined;
}
/** What happens to each request in turn; after the last one, everything passes. */
async function fates(page: Page, url: string | RegExp, list: Fate[]) {
  const sent: Sent[] = [];
  await page.route(url, async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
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
const never: Fate = (route) => route.abort('connectionfailed');
/** The server really processes the request; the browser gets something else, or nothing. */
const committedThen =
  (answer: { status: number; body: string } | null, until?: Promise<void>): Fate =>
  async (route) => {
    const real = await route.fetch({ headers: withClient(route) });
    expect(real.ok(), await real.text()).toBe(true);
    await until;
    if (!answer) return route.abort('connectionreset');
    const headers = real.headers();
    delete headers['content-length'];
    delete headers['content-encoding'];
    await route.fulfill({ status: answer.status, headers, body: answer.body });
  };
/** An answer the API itself could give, without the request reaching it. */
const answered =
  (page: Page, status: number, code: string): Fate =>
  (route) =>
    route.fulfill({
      status,
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code, message: code }),
    });
/** Every request was the same operation, sent for the same account. */
function sameOperation(sent: Sent[], count: number) {
  expect(sent).toHaveLength(count);
  expect(new Set(sent.map((one) => JSON.stringify(one))).size).toBe(1);
  expect(sent[0]?.account).toMatch(/^[0-9a-f-]{36}$/);
}

// ---- Data ----------------------------------------------------------------------------------------

async function rows<T extends object>(text: string, values: unknown[]): Promise<T[]> {
  return (await pool.query<T>(text, values)).rows;
}
/** Who owns the claims recorded for a receipt, and how many proofs each has. */
const recorded = (receipt: string) =>
  rows<{ owner: string; proofs: number }>(
    `SELECT u.display_name AS owner, (SELECT count(*)::int FROM outage_evidence e WHERE e.outage_claim_id = o.id) AS proofs
       FROM outage_claims o JOIN users u ON u.id = o.customer_id WHERE o.receipt_reference = $1`,
    [receipt],
  );
async function recordOutage() {
  await pool.query(
    `INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
     VALUES (now() - interval '10 minutes', now() - interval '1 second', 'Synthetic browser outage', true, now())`,
  );
}
const purchase = () => new Date(Math.floor(Date.now() / 1000) * 1000 - 5 * 60_000);
const localInput = (at: Date) =>
  new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);

/** A signed-in API client, as the app calls it. */
async function apiAs(persona: string) {
  const headers = { 'content-type': 'application/json', ...CLIENT };
  const signedIn = await fetch(`${API}/v1/auth/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
  });
  const { accessToken } = (await signedIn.json()) as { accessToken: string };
  return async <T>(path: string, body: unknown): Promise<T> => {
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: {
        ...headers,
        authorization: `Bearer ${accessToken}`,
        'idempotency-key': `e2e-rec-${unique()}`,
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as T;
    if (!response.ok) throw new Error(`${path}: ${JSON.stringify(payload)}`);
    return payload;
  };
}

const outage = {
  submit: (page: Page) => page.getByRole('button', { name: 'Send for review' }),
  retry: (page: Page) => page.getByRole('button', { name: 'Try again' }),
  unknown: (page: Page) => page.getByText(/could not confirm whether your claim arrived/),
  receipt: (page: Page) => page.getByLabel('Receipt reference'),
  replaced: (page: Page) => page.getByText('You are now signed in with another account.'),
  async fill(page: Page, receipt: string) {
    await page.getByLabel('Search by shop or brand name').fill('Harbor Pages');
    await page.getByRole('radio', { name: /Harbor Pages · Shop 1/ }).check();
    await page.getByLabel('Receipt reference').fill(receipt);
    await page.getByLabel('Date and time of purchase').fill(localInput(purchase()));
    await page.getByLabel(/Photo or PDF/).setInputFiles(PROOF);
  },
};
/** Nothing of the earlier account is left on the page, and the form is empty for the present one. */
async function expectCleared(page: Page, receipt: string) {
  await expect(outage.receipt(page)).toHaveValue('');
  await expect(outage.receipt(page)).toBeEnabled();
  await expect(outage.submit(page)).toBeVisible();
  await expect(outage.unknown(page)).toHaveCount(0);
  await expect(page.getByText('No shop chosen yet.')).toBeVisible();
  expect(
    await page.getByLabel(/Photo or PDF/).evaluate((input: HTMLInputElement) => input.files?.length),
  ).toBe(0);
  expect(await page.content()).not.toContain(receipt);
}

// ---- P04-13 --------------------------------------------------------------------------------------

test('two tabs: a sign-out clears a pending outage claim, and late answers and files never reach the next account (P04-13)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  await recordOutage();
  const receipt = `I1-${unique()}`;
  await openAs(page, A, '/en/outage/');
  await outage.fill(page, receipt);
  // The claim is recorded for A; its answer is held back until B is signed in.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const sent = await fates(page, `${API}/v1/outage-claims`, [
    committedThen(null),
    committedThen({ status: 201, body: `{"claim":{"id":"x","receiptReference":"${receipt}"}}` }, held),
  ]);
  await outage.submit(page).click();
  await expect(outage.unknown(page)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toHaveCount(1);
  await outage.retry(page).click();
  await expect.poll(() => sent.length).toBe(2);

  const other = await context.newPage();
  await replaceBy(other, B, async () => {
    // Signed out in the other tab: nothing private is left in this one.
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
    expect(await page.content()).not.toContain(receipt);
  });
  await expect(outage.replaced(page)).toBeVisible();
  await expectCleared(page, receipt);
  release();
  await page.waitForTimeout(500);
  await expect(page.getByText('Sent. The shop manager will review it.')).toHaveCount(0);
  await expectCleared(page, receipt);
  sameOperation(sent, 2);
  expect(await recorded(receipt)).toEqual([{ owner: A.name, proofs: 1 }]);

  // B's proof is still being read from the device when A signs in again: it is never sent.
  const second = `I2-${unique()}`;
  await outage.fill(page, second);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function (this: File) {
      await new Promise<void>((resolve) => Object.assign(window, { finishReading: resolve }));
      return read.call(this);
    };
  });
  await outage.submit(page).click();
  await page.waitForFunction(() => 'finishReading' in window);
  await replaceBy(other, A);
  await expect(outage.receipt(page)).toHaveValue('');
  await page.evaluate(() => (window as unknown as { finishReading: () => void }).finishReading());
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(2);
  expect(await recorded(second)).toEqual([]);
  // A finds the claim that did arrive.
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toHaveCount(1);
});

test('without notifications: the same account recovers after another tab rotates its session, another account never does, and a resumed tab asks first (P04-13)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await withoutNotifications(context);
  await recordOutage();
  const receipt = `N1-${unique()}`;
  await openAs(page, A, '/en/outage/');
  await outage.fill(page, receipt);
  const failures: Fate[] = [never, committedThen(null), committedThen({ status: 502, body: '<html>' })];
  const sent = await fates(page, `${API}/v1/outage-claims`, failures);
  await outage.submit(page).click();
  await expect(outage.unknown(page)).toBeVisible();
  expect(await recorded(receipt)).toEqual([]);

  // Another tab of the same account rotates the session: this tab's CSRF token is stale.
  const other = await context.newPage();
  await other.goto('/en/sign-in/');
  await expect(other.getByText(`Signed in as ${A.name}`)).toBeVisible();
  const answers: number[] = [];
  page.on('response', (response) => {
    if (response.url() === `${API}/v1/outage-claims` && response.request().method() === 'POST')
      answers.push(response.status());
  });
  // The stale token is refused once, renewed for the same account, and the same request is repeated.
  failures.splice(0, 0, (route) => route.continue({ headers: withClient(route) }));
  await outage.retry(page).click();
  await expect.poll(() => sent.length).toBe(3);
  await expect(outage.unknown(page)).toBeVisible();
  await expect(outage.retry(page)).toBeEnabled();
  expect(answers).toEqual([403]);
  expect(await recorded(receipt)).toEqual([{ owner: A.name, proofs: 1 }]);

  // Hidden, then resumed without a connection: nothing private is shown, and nothing is lost.
  await setVisible(page, 'hidden');
  await expect(outage.receipt(page)).toBeHidden();
  await page.route(`${API}/v1/session`, (route) => route.abort(), { times: 1 });
  await setVisible(page, 'visible');
  await expect(page.getByText(/could not confirm which account is signed in/)).toBeVisible();
  await expect(outage.receipt(page)).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toBeHidden();
  await outage.retry(page).first().click();
  await expect(outage.unknown(page)).toBeVisible();
  await expect(outage.receipt(page)).toHaveValue(receipt);

  // B signs in. This tab was not told and still shows A; its retry is refused and clears it.
  await replaceBy(other, B);
  await expect(outage.unknown(page)).toBeVisible();
  failures.length = 0;
  await outage.retry(page).click();
  await expect(outage.replaced(page)).toBeVisible();
  await expectCleared(page, receipt);
  expect(answers.at(-1)).toBe(403);
  expect(await recorded(receipt)).toEqual([{ owner: A.name, proofs: 1 }]);
  sameOperation(sent, 4);

  // The same for B's file, still being read when A signs in: refused, recorded for nobody.
  const second = `N2-${unique()}`;
  await outage.fill(page, second);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function (this: File) {
      await new Promise<void>((resolve) => Object.assign(window, { finishReading: resolve }));
      return read.call(this);
    };
  });
  await outage.submit(page).click();
  await page.waitForFunction(() => 'finishReading' in window);
  await replaceBy(other, A);
  await page.evaluate(() => (window as unknown as { finishReading: () => void }).finishReading());
  await expect.poll(() => answers.length).toBe(3);
  await expectCleared(page, second);
  expect(answers.at(-1)).toBe(403);
  expect(await recorded(second)).toEqual([]);

  // A suspended tab learns of the change when it is resumed, before showing anything or being used.
  await expect(page.getByRole('listitem').filter({ hasText: receipt })).toBeVisible();
  await outage.receipt(page).fill('LEFT-BY-A');
  await setVisible(page, 'hidden');
  await replaceBy(other, B);
  await setVisible(page, 'visible');
  await expectCleared(page, receipt);
  // Signed out while suspended: the same.
  await setVisible(page, 'hidden');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.locator('.providers')).toBeVisible();
  await setVisible(page, 'visible');
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('form')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).toBe(
    '[{},{}]',
  );
});

// ---- P04-14: the ordinary claim ------------------------------------------------------------------

const claimText = {
  en: {
    path: '/en/claim/',
    confirm: 'Claim my purchase',
    unknown: /could not confirm whether your claim was recorded/,
    retry: 'Try again',
  },
  ar: {
    path: '/ar/claim/',
    confirm: 'المطالبة بعملية الشراء',
    unknown: /لم نتمكن من التأكد من تسجيل مطالبتك/,
    retry: 'أعد المحاولة',
  },
};
/** A purchase with two ways to count it, and its scan link. */
async function saleWithChoice() {
  const cashier = await apiAs('synthetic-cashier-b');
  await cashier(`/v1/shops/${SHOP}/shift`, {});
  const id = (name: string) => demo.programs.find((program) => program.name === name)?.id;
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
/** The business effects of a claimed purchase. */
async function claimed(saleId: string) {
  const [row] = await rows<Record<string, unknown>>(
    `SELECT (SELECT count(*)::int FROM claims WHERE sale_id = $1) AS claims,
            (SELECT count(*)::int FROM ledger_entries WHERE source_ref = $1::text) AS credits,
            (SELECT u.display_name FROM claims c JOIN users u ON u.id = c.customer_id WHERE c.sale_id = $1) AS owner`,
    [saleId],
  );
  return row;
}
const stored = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('tornaki.claim.pending.v1') ?? 'null') as unknown);
const pointsOnly = (page: Page): Locator => page.getByRole('radio').last();

async function claimJourney(page: Page, locale: 'en' | 'ar', person: typeof A = A) {
  const words = claimText[locale];
  const sale = await saleWithChoice();
  await openAs(page, person, words.path);
  await page.goto(sale.link);
  await page.waitForURL('**/claim/');
  await expect(page.getByRole('radio')).toHaveCount(2);
  if (locale === 'ar') await page.goto(words.path);
  const confirm = page.getByRole('button', { name: words.confirm });
  const retry = page.getByRole('button', { name: words.retry });
  const unknown = page.getByText(words.unknown);
  const failures: Fate[] = [
    never,
    committedThen({ status: 500, body: '{"statusCode":500}' }),
    committedThen({ status: 503, body: '' }),
    committedThen({ status: 504, body: '<html>Gateway timeout</html>' }),
    committedThen({ status: 201, body: '' }),
    committedThen({ status: 201, body: '{"receipt":{"transactionId":"' }),
    committedThen({ status: 201, body: '{"receipt":{"transactionId":"x","credits":[]}}' }),
    committedThen(null),
  ];
  const sent = await fates(page, `${API}/v1/claims`, failures);
  await expect(confirm).toBeDisabled();
  await pointsOnly(page).check();
  await confirm.click();
  await expect(unknown).toBeVisible();
  expect(await claimed(sale.id)).toMatchObject({ claims: 0, credits: 0 });

  // A reload keeps the exact claim: its choice is shown and cannot be changed.
  await page.reload();
  await expect(unknown).toBeVisible();
  await expect(pointsOnly(page)).toBeChecked();
  for (const radio of await page.getByRole('radio').all()) await expect(radio).toBeDisabled();
  await expect(confirm).toHaveCount(0);
  for (let attempt = 2; attempt <= 8; attempt += 1) {
    await retry.click();
    await expect.poll(() => sent.length).toBe(attempt);
    await expect(unknown).toBeVisible();
    await expect(retry).toBeEnabled();
    await expect(page.getByTestId('claim-receipt')).toHaveCount(0);
    expect(await stored(page)).toMatchObject({ unresolved: { key: sent[0]?.key } });
  }
  await retry.click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  await expect(page.getByTestId('claim-receipt')).not.toContainText('Harbor coffee card');
  sameOperation(sent, 9);
  expect(await claimed(sale.id)).toEqual({ claims: 1, credits: 1, owner: person.name });
  expect(await stored(page)).toBeNull();
}

test('a purchase claim whose answers are lost or broken is sent again unchanged, across a reload, and counts once (P04-14)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English claim on desktop');
  await claimJourney(page, 'en');
});

test('Arabic: the same recovery of a purchase claim on a narrow screen (P04-14)', async ({ page }, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic claim on a narrow screen');
  // Its own customer (owner decision 53): its nine attempts, with the English journey's nine and the other
  // journeys' claims as Customer 2, could exceed that customer's 30 claim attempts in one fixed 10-minute
  // window when the suite runs faster than 10 minutes (CI runs 51158662641 and 51166158474).
  await claimJourney(page, 'ar', { name: 'Synthetic Newcomer 1', provider: 'google' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('a claim sent by one account cannot be finished by another; a refusal frees the choice (P04-14, P04-13)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  const sale = await saleWithChoice();
  // Scanned before anyone signed in, as a phone camera does.
  await page.goto(sale.link);
  await page.getByRole('link', { name: 'Sign in to claim' }).click();
  await signIn(page, A);
  await page.waitForURL('**/en/claim/');
  const confirm = page.getByRole('button', { name: 'Claim my purchase' });
  const failures: Fate[] = [answered(page, 409, 'credit_refused'), never, committedThen(null)];
  const sent = await fates(page, `${API}/v1/claims`, failures);
  await page.getByRole('radio').first().check();
  await confirm.click();
  await expect(page.locator('.alert-error')).toHaveText(
    'This purchase cannot be credited. Ask the shop manager.',
  );
  // Judged: another choice is a new operation.
  await pointsOnly(page).check();
  await confirm.click();
  await expect(page.getByText(claimText.en.unknown)).toBeVisible();
  expect(sent[1]?.key).not.toBe(sent[0]?.key);

  const other = await context.newPage();
  await replaceBy(other, B);
  await expect(page.getByText(`Signed in as ${B.name}`)).toBeVisible();
  await expect(page.getByText(/Another account started claiming this purchase/)).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(await claimed(sale.id)).toMatchObject({ claims: 0, credits: 0 });

  // A returns and sends that same claim. It is recorded, but its answer is lost too.
  await replaceBy(other, A);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => sent.length).toBe(3);
  await expect(page.getByText(claimText.en.unknown)).toBeVisible();
  // Still nothing for B, not even that it was completed; A returns to the receipt, without sending again.
  await replaceBy(other, B);
  await expect(page.getByText(/Another account started claiming this purchase/)).toBeVisible();
  await expect(page.getByTestId('claim-receipt')).toHaveCount(0);
  await replaceBy(other, A);
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  expect(await stored(page)).not.toHaveProperty('unresolved');
  expect(sent).toHaveLength(3);
  expect(sent[2]).toEqual(sent[1]);
  expect(await claimed(sale.id)).toEqual({ claims: 1, credits: 1, owner: A.name });
  // Another account replaces A: the receipt leaves the screen.
  await replaceBy(other, B);
  await expect(page.getByTestId('claim-receipt')).toHaveCount(0);
});

// ---- P04-14: the manager's decision ----------------------------------------------------------------

const DECISION = /\/v1\/shops\/[^/]+\/outage-claims\/[^/]+\/decision$/;
/** `at`: a purchase time inside an outage already recorded; without one, an outage is recorded too. */
async function outageClaim(persona: string, at?: Date): Promise<{ id: string; receipt: string }> {
  if (!at) await recordOutage();
  const receipt = `D-${unique()}`;
  const customer = await apiAs(persona);
  const { claim } = await customer<{ claim: { id: string } }>('/v1/outage-claims', {
    shopId: SHOP,
    purchasedAt: (at ?? purchase()).toISOString(),
    receiptReference: receipt,
    evidence: { contentType: 'image/png', dataBase64: PNG },
  });
  return { id: claim.id, receipt };
}
/** The business effects of a decided outage claim. */
async function decided(claimId: string) {
  const [row] = await rows<Record<string, unknown>>(
    `SELECT o.status, o.version,
            (SELECT count(*)::int FROM ledger_entries WHERE source_ref = o.id::text) AS credits,
            (SELECT count(*)::int FROM audit_events WHERE action = 'outage_claim.decided'
                AND details->>'outageClaimId' = o.id::text) AS audits,
            (SELECT count(*)::int FROM idempotency_records WHERE command = 'checkout.outage_decide'
                AND response_body->>'outageClaimId' = o.id::text) AS operations
       FROM outage_claims o WHERE o.id = $1`,
    [claimId],
  );
  return row;
}
const reviewText = {
  en: {
    path: '/en/dashboard/outage/',
    open: 'Review',
    reason: 'Reason',
    approve: 'Approve credit',
    reject: 'Reject',
    refer: 'Send to support',
    unknown: /could not confirm whether your decision was recorded/,
    retry: 'Try again',
    done: 'Decision recorded.',
    support: 'With support',
    pending: 'To review',
  },
  ar: {
    path: '/ar/dashboard/outage/',
    open: 'مراجعة',
    reason: 'السبب',
    approve: 'الموافقة على الرصيد',
    reject: 'رفض',
    refer: 'إحالة إلى الدعم',
    unknown: /لم نتمكن من التأكد من تسجيل قرارك \(رفض\)/,
    retry: 'أعد المحاولة',
    done: 'سُجّل القرار.',
    support: 'لدى الدعم',
    pending: 'للمراجعة',
  },
};
function review(page: Page, locale: 'en' | 'ar', receipt: string) {
  const words = reviewText[locale];
  const card = page.getByTestId('outage-claim').filter({ hasText: receipt });
  const button = (name: string) => card.getByRole('button', { name, exact: true });
  return { words, card, button, unknown: card.getByText(words.unknown) };
}
/** While the outcome is unknown there is one thing to do, and nothing to change. */
async function expectOnlyRetry({ words, card, button, unknown }: ReturnType<typeof review>) {
  await expect(unknown).toBeVisible();
  await expect(button(words.retry)).toBeEnabled();
  for (const name of [words.approve, words.reject, words.refer]) await expect(button(name)).toHaveCount(0);
  for (const field of await card.getByRole('textbox').all()) await expect(field).toBeDisabled();
}
/** Rejects a claim: lost before the server, kept while the manager looks elsewhere, then lost after it. */
async function rejectJourney(page: Page, locale: 'en' | 'ar') {
  const claim = await outageClaim('synthetic-customer-2');
  await openAs(page, MANAGER, reviewText[locale].path);
  const on = review(page, locale, claim.receipt);
  const { words, card, button } = on;
  await button(words.open).click();
  await card.getByLabel(words.reason).fill('No such receipt in the POS');
  const sent = await fates(page, DECISION, [
    never,
    committedThen({ status: 504, body: '<html>Gateway timeout</html>' }),
    committedThen({ status: 200, body: '{"claim":{"id":"' }),
  ]);
  await button(words.reject).click();
  await expectOnlyRetry(on);
  expect(await decided(claim.id)).toMatchObject({ status: 'pending', audits: 0 });
  // Leaving the list and coming back does not offer a different decision.
  await page.getByRole('tab', { name: words.support }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('tab', { name: words.pending }).click();
  await expectOnlyRetry(on);
  await expect(button(words.open)).toHaveCount(0);
  for (const attempt of [2, 3]) {
    await button(words.retry).click();
    await expect.poll(() => sent.length).toBe(attempt);
    await expectOnlyRetry(on);
  }
  await button(words.retry).click();
  await expect(page.getByText(words.done)).toBeVisible();
  await expect(card).toHaveCount(0);
  sameOperation(sent, 4);
  expect(await decided(claim.id)).toEqual({
    status: 'rejected',
    version: 2,
    credits: 0,
    audits: 1,
    operations: 1,
  });
}

test('an approval whose answers are lost or broken credits once; refusals stay actionable (P04-14)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English approval on desktop');
  test.slow();
  // Only programs published before the purchase can be credited: an outage since then, once long enough.
  let window: Window | null = null;
  await expect.poll(async () => (window = await recordDemoOutage()) !== null, { timeout: 20_000 }).toBe(true);
  const { started_at, restored_at } = window as unknown as Window;
  const middle = Math.floor((started_at.getTime() + restored_at.getTime()) / 2000) * 1000;
  const claim = await outageClaim('synthetic-customer-1', new Date(middle));
  await openAs(page, MANAGER, reviewText.en.path);
  const on = review(page, 'en', claim.receipt);
  const { words, card, button } = on;
  await button(words.open).click();
  await card.getByRole('textbox', { name: /Harbor coffee card/ }).fill('2');
  await button('Check what it earns').click();
  await card.getByLabel(words.reason).fill('Matched the POS receipt');
  const failures: Fate[] = [answered(page, 409, 'evidence_not_clean')];
  const sent = await fates(page, DECISION, failures);
  await button(words.approve).click();
  await expect(card.getByText('The proof has not passed scanning.')).toBeVisible();
  // A definite refusal: every decision is offered again, as a new operation.
  await expect(button(words.reject)).toBeEnabled();
  failures.push(
    committedThen({ status: 500, body: '{"statusCode":500,"message":"Internal server error"}' }),
    committedThen({ status: 502, body: '<html>Bad gateway</html>' }),
    committedThen({ status: 503, body: '' }),
    committedThen({ status: 200, body: '' }),
    committedThen({ status: 200, body: `{"claim":{"id":"${claim.id}","status":"pending"}}` }),
    committedThen(null),
    // Stopped by an expired session: refreshed for the same account and repeated by the client itself.
    answered(page, 401, 'session_expired'),
  );
  // Approve and Reject pressed in one instant send one decision.
  await card.evaluate(
    (element, names) => {
      const buttons = [...element.querySelectorAll('button')];
      for (const name of names) buttons.find((one) => one.textContent === name)?.click();
    },
    [words.approve, words.reject],
  );
  for (let attempt = 2; attempt <= 7; attempt += 1) {
    await expect.poll(() => sent.length).toBe(attempt);
    await expectOnlyRetry(on);
    await button(words.retry).click();
  }
  await expect(page.getByText(words.done)).toBeVisible();
  await expect(card).toHaveCount(0);
  const operation = sent.slice(1);
  sameOperation(operation, 8);
  expect(JSON.parse(operation[0]?.body ?? '{}')).toMatchObject({ decision: 'approve', expectedVersion: 1 });
  expect(operation[0]?.key).not.toBe(sent[0]?.key);
  expect(await decided(claim.id)).toEqual({
    status: 'approved',
    version: 2,
    credits: 1,
    audits: 1,
    operations: 1,
  });
});

test('Arabic: a rejection is recovered on a narrow screen, also after leaving the list (P04-14)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic rejection on a narrow screen');
  await rejectJourney(page, 'ar');
});

test('a decision left unresolved by one account is never sent by another, without notifications (P04-14, P04-13)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  await withoutNotifications(context);
  const claim = await outageClaim('synthetic-customer-2');
  await openAs(page, MANAGER, reviewText.en.path);
  const on = review(page, 'en', claim.receipt);
  await on.button(on.words.open).click();
  await on.card.getByLabel(on.words.reason).fill('No such receipt in the POS');
  const sent = await fates(page, DECISION, [never]);
  await on.button(on.words.reject).click();
  await expectOnlyRetry(on);
  const other = await context.newPage();
  await replaceBy(other, B);
  const refused = page.waitForResponse((response) => DECISION.test(response.url()));
  await on.button(on.words.retry).click();
  expect((await refused).status()).toBe(403);
  // The dashboard is the other account's now, with nothing of the manager's review.
  await expect(page.locator('.workspace-top').getByText(B.name)).toBeVisible();
  await expect(on.card).toHaveCount(0);
  await expect(page.getByText('Only a shop manager reviews outage claims.')).toBeVisible();
  sameOperation(sent, 2);
  expect(await decided(claim.id)).toEqual({
    status: 'pending',
    version: 1,
    credits: 0,
    audits: 0,
    operations: 0,
  });
});
