import { chromium, expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createDb, createPool, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';

/**
 * Phase 04 fifth corrective pass (owner decision 46) on the real static export, built API and PostgreSQL.
 * P04-16: a proof of purchase is delivered only to the account that asked for it. P04-17: another account
 * is never shown which program was chosen. P04-18: a resumed dashboard shows nothing until the API confirms
 * its account. P04-19: a late answer about one purchase never changes the record of another. Requests,
 * downloads and stored rows are checked, not only the screen. Synthetic data only.
 */
const API = 'http://localhost:4100';
const SHOP = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id;
const RETAILER = SYNTHETIC_TENANTS.retailerB.id;
const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const MANAGER_B = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const A = { name: 'Synthetic Customer 2', provider: 'apple' };
const B = { name: 'Synthetic Customer 1', provider: 'google' };
const MANAGER = { name: 'Synthetic Manager B', provider: 'google' };
/** Made a manager of the same shop for these journeys, so two managers may both read its proofs. */
const SECOND = B;
const OWNER_A = { name: 'Synthetic Owner A', provider: 'google' };
const OWNER_B = { name: 'Synthetic Owner B', provider: 'google' };
type Person = typeof A;
const pool = createPool({
  connectionString: process.env.TEST_DATABASE_URL as string,
  max: 3,
  applicationName: 'e2e-continuity',
});
let demo: { programs: { id: string; name: string }[] };
let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`.toUpperCase();
/** Each journey has its own client address, so the unchanged sign-in and scan limits apply to it alone. */
let address = '';
const withClient = (route: Route) => ({ ...route.request().headers(), 'x-forwarded-for': address });

test.beforeAll(async () => {
  const module = (await import(new URL('../../api/dist/demo/checkout-demo.js', import.meta.url).href)) as {
    prepareCheckoutDemo: (db: unknown) => Promise<typeof demo>;
  };
  demo = await module.prepareCheckoutDemo(createDb(pool));
  await pool.query(
    `INSERT INTO role_assignments (user_id, role, retailer_id, shop_id, granted_at)
     VALUES ($1, 'manager', $2, $3, now()) ON CONFLICT DO NOTHING`,
    [CUSTOMER_1, RETAILER, SHOP],
  );
});
test.afterAll(async () => {
  await pool.query('DELETE FROM role_assignments WHERE user_id = $1 AND shop_id = $2', [CUSTOMER_1, SHOP]);
  await pool.end();
});
test.beforeEach(async ({ context }) => {
  address = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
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
  await page.goto(`/${path.split('/')[1]}/sign-in/?next=${encodeURIComponent(path)}`);
  await signIn(page, person);
  await page.waitForURL(`**${path}`);
}
async function signOutIn(other: Page) {
  await other.goto('/en/sign-in/');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(other.locator('.providers')).toBeVisible();
}
/** In another tab of the same browser: sign out, then sign in as someone else. */
async function replaceBy(other: Page, person: Person) {
  await signOutIn(other);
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

// ---- Answers -------------------------------------------------------------------------------------

type Fate = (route: Route) => Promise<void>;
interface Sent {
  key: string;
  body: string;
  account: string | undefined;
}
/** What happens to each such request in turn; after the last one, everything passes. */
async function fates(page: Page, method: string, url: string | RegExp, list: Fate[]) {
  const sent: Sent[] = [];
  await page.route(url, async (route) => {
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
const never: Fate = (route) => route.abort('connectionfailed');
function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}
/** The server answers at once; the browser gets that answer only later. */
const after =
  (until: Promise<void>): Fate =>
  async (route) => {
    const response = await route.fetch({ headers: withClient(route) });
    await until;
    await route.fulfill({ response });
  };
/** An answer the API itself could give, without the request reaching it. */
const answered =
  (page: Page, status: number, code: string, until?: Promise<void>): Fate =>
  async (route) => {
    await until;
    await route.fulfill({
      status,
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code, message: code }),
    });
  };

// ---- Data ----------------------------------------------------------------------------------------

async function rows<T extends object>(text: string, values: unknown[]): Promise<T[]> {
  return (await pool.query<T>(text, values)).rows;
}
/** A signed-in API client, as the app calls it. */
async function apiAs(persona: string) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': address };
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
        'idempotency-key': `e2e-con-${unique()}`,
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as T;
    if (!response.ok) throw new Error(`${path}: ${JSON.stringify(payload)}`);
    return payload;
  };
}
async function outageClaim(): Promise<{ id: string; receipt: string }> {
  await pool.query(
    `INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
     VALUES (now() - interval '10 minutes', now() - interval '1 second', 'Synthetic browser outage', true, now())`,
  );
  const receipt = `C-${unique()}`;
  // An account of its own: the other journeys need the ten claims a day of Customers 1 and 2.
  const customer = await apiAs('synthetic-spare-facebook');
  const { claim } = await customer<{ claim: { id: string } }>('/v1/outage-claims', {
    shopId: SHOP,
    purchasedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 5 * 60_000).toISOString(),
    receiptReference: receipt,
    evidence: { contentType: 'image/png', dataBase64: PNG },
  });
  return { id: claim.id, receipt };
}
/** Who read a claim's proof, as audited. */
async function readers(claimId: string) {
  const events = await rows<{ actor: string }>(
    `SELECT actor_user_id AS actor FROM audit_events
      WHERE action = 'outage_evidence.accessed' AND details->>'outageClaimId' = $1 ORDER BY occurred_at`,
    [claimId],
  );
  return events.map((event) => event.actor);
}
interface Sale {
  id: string;
  link: string;
}
/** A purchase with two ways to count it, and its scan link. */
async function saleWithChoice(): Promise<Sale> {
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
interface Stored {
  pendingToken: string;
  account?: string;
  unresolved?: { key: string; programIds: string[] | null };
}
const stored = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem('tornaki.claim.pending.v1') ?? 'null') as unknown,
  ) as Promise<Stored | null>;

// ---- P04-16 --------------------------------------------------------------------------------------

const EVIDENCE = /\/v1\/shops\/[^/]+\/outage-claims\/[^/]+\/evidence$/;
const REVIEW = '/en/dashboard/outage/';
const reviewCard = (page: Page, receipt: string) =>
  page.getByTestId('outage-claim').filter({ hasText: receipt });

for (const linked of [true, false])
  test(`a proof reaches only the manager who asked for it, ${linked ? 'with' : 'without'} notifications between tabs (P04-16)`, async ({
    page,
    context,
  }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
    test.slow();
    if (!linked) await withoutNotifications(context);
    // Counts the object URLs that are not released.
    await context.addInitScript(() => {
      const urls = { open: 0 };
      const { createObjectURL, revokeObjectURL } = URL;
      URL.createObjectURL = (file: Blob) => {
        urls.open += 1;
        return createObjectURL(file);
      };
      URL.revokeObjectURL = (url: string) => {
        urls.open -= 1;
        revokeObjectURL(url);
      };
      Object.assign(window, { urls });
    });
    const claim = await outageClaim();
    await openAs(page, MANAGER, REVIEW);
    const card = reviewCard(page, claim.receipt);
    const button = card.getByRole('button', { name: 'Download proof' });
    const files: string[] = [];
    page.on('download', (file) => files.push(file.suggestedFilename()));
    const failures: Fate[] = [];
    const sent = await fates(page, 'GET', EVIDENCE, failures);

    // The file, for the account on screen, audited once.
    const saved = page.waitForEvent('download');
    await button.click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await saved).createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString('base64')).toBe(PNG);
    expect(files).toEqual(['proof-of-purchase.png']);
    expect(sent.map((one) => one.account)).toEqual([MANAGER_B]);
    expect(await readers(claim.id)).toEqual([MANAGER_B]);

    // An expired session is refreshed for the same account; a lost connection says so and saves nothing.
    failures.push(answered(page, 401, 'session_expired'));
    await button.click();
    await expect.poll(() => files.length).toBe(2);
    expect(sent).toHaveLength(3);
    expect(await readers(claim.id)).toHaveLength(2);
    failures.push(never);
    await button.click();
    await expect(card.getByText(/We cannot reach Tornaki/)).toBeVisible();

    // The answer is on its way when another manager of the same shop replaces this one.
    const other = await context.newPage();
    const late = gate();
    failures.push(after(late.until));
    await button.click();
    await expect.poll(async () => (await readers(claim.id)).length).toBe(3);
    await replaceBy(other, SECOND);
    late.open();
    await expect(page.locator('.workspace-top').getByText(SECOND.name)).toBeVisible();
    await expect(button).toBeEnabled();
    expect(files).toHaveLength(2);

    // The next manager reads it as themselves.
    await button.click();
    await expect.poll(() => files.length).toBe(3);
    expect(sent.at(-1)?.account).toBe(CUSTOMER_1);
    expect(await readers(claim.id)).toEqual([MANAGER_B, MANAGER_B, MANAGER_B, CUSTOMER_1]);

    // The file has arrived, but reading it has not ended, when they sign out.
    await page.evaluate(() => {
      const read = Response.prototype.blob;
      Response.prototype.blob = async function (this: Response) {
        const file = await read.call(this);
        await new Promise<void>((resolve) => Object.assign(window, { finishReading: resolve }));
        return file;
      };
    });
    await button.click();
    await page.waitForFunction(() => 'finishReading' in window);
    await signOutIn(other);
    await page.evaluate(() => (window as unknown as { finishReading: () => void }).finishReading());
    await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(card).toHaveCount(0);

    // Every object URL is released, and nothing more was saved.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { urls: { open: number } }).urls.open), {
        timeout: 15_000,
      })
      .toBe(0);
    expect(files).toHaveLength(3);
  });

test('without notifications, a page left by its manager cannot read a proof as the next one (P04-16)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  await withoutNotifications(context);
  const claim = await outageClaim();
  await openAs(page, MANAGER, REVIEW);
  const button = reviewCard(page, claim.receipt).getByRole('button', { name: 'Download proof' });
  await expect(button).toBeVisible();
  const files: string[] = [];
  page.on('download', (file) => files.push(file.suggestedFilename()));
  await replaceBy(await context.newPage(), SECOND);
  const refused = page.waitForResponse((response) => EVIDENCE.test(response.url()));
  await button.click();
  expect((await refused).status()).toBe(403);
  await expect(page.locator('.workspace-top').getByText(SECOND.name)).toBeVisible();
  expect(files).toEqual([]);
  expect(await readers(claim.id)).toEqual([]);
});

// ---- P04-17 --------------------------------------------------------------------------------------

const claimText = {
  en: {
    path: '/en/claim/',
    confirm: 'Claim my purchase',
    unknown: /could not confirm whether your claim was recorded/,
    other: /Another account started claiming this purchase/,
    retry: 'Try again',
  },
  ar: {
    path: '/ar/claim/',
    confirm: 'المطالبة بعملية الشراء',
    unknown: /لم نتمكن من التأكد من تسجيل مطالبتك/,
    other: /بدأ حساب آخر المطالبة بعملية الشراء هذه/,
    retry: 'أعد المحاولة',
  },
};
async function choiceJourney(page: Page, context: BrowserContext, locale: 'en' | 'ar') {
  const words = claimText[locale];
  const radios = page.getByRole('radio');
  const sale = await saleWithChoice();
  // Scanned before anyone signed in, as a phone camera does.
  await page.goto(sale.link);
  await page.waitForURL('**/claim/');
  await expect(radios).toHaveCount(2);
  await openAs(page, A, words.path);
  const sent = await fates(page, 'POST', `${API}/v1/claims`, [never]);
  await radios.last().check();
  await page.getByRole('button', { name: words.confirm }).click();
  await expect(page.getByText(words.unknown)).toBeVisible();
  const mine = await stored(page);
  const chosen = mine?.unresolved?.programIds ?? [];
  expect(chosen).toHaveLength(1);

  /** Both options look the same, whatever was chosen, and nothing of the operation is on the page. */
  const expectNothingOfIt = async () => {
    await expect(page.getByText(words.other)).toBeVisible();
    await expect(radios).toHaveCount(2);
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    for (const radio of await radios.all()) await expect(radio).toBeDisabled();
    for (const name of [words.confirm, words.retry])
      await expect(page.getByRole('button', { name })).toHaveCount(0);
    const html = await page.locator('main').innerHTML();
    expect(html).not.toContain('checked');
    for (const secret of [A.name, mine?.account, mine?.unresolved?.key, ...chosen])
      expect(html).not.toContain(secret as string);
    expect(await stored(page)).toEqual(mine);
  };
  const other = await context.newPage();
  await signOutIn(other);
  await expect(page.getByText(A.name)).toHaveCount(0);
  await expectNothingOfIt();
  await signIn(other, B);
  await expect(page.getByText(B.name)).toBeVisible();
  await expectNothingOfIt();
  await page.reload();
  await expect(page.getByText(B.name)).toBeVisible();
  await expectNothingOfIt();

  await replaceBy(other, A);
  await expect(radios.last()).toBeChecked();
  await page.getByRole('button', { name: words.retry }).click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  await expect(page.getByTestId('claim-receipt')).not.toContainText('Harbor coffee card');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await claimed(sale.id)).toEqual({ claims: 1, credits: 1, owner: A.name });
  expect(await stored(page)).toBeNull();
}
test('another account is not shown which program was chosen, and its owner recovers it (P04-17)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  await choiceJourney(page, context, 'en');
});
test('Arabic: another account is not shown which program was chosen (P04-17)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic on a narrow screen');
  await choiceJourney(page, context, 'ar');
});

// ---- P04-18 --------------------------------------------------------------------------------------

const DECISION = /\/v1\/shops\/[^/]+\/outage-claims\/[^/]+\/decision$/;
const LIST = /\/v1\/shops\/[^/]+\/outage-claims\?/;
/** The session questions and refreshes a page sends. */
function traffic(page: Page) {
  const count = { asked: 0, refreshed: 0 };
  page.on('request', (request) => {
    if (request.url() === `${API}/v1/session` && request.method() === 'GET') count.asked += 1;
    if (request.url() === `${API}/v1/auth/sessions/refresh`) count.refreshed += 1;
  });
  return count;
}

test('a resumed dashboard keeps the same account its work, and asks before showing it (P04-18)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Dashboard on desktop');
  await withoutNotifications(context);
  const claim = await outageClaim();
  await openAs(page, MANAGER, REVIEW);
  const card = reviewCard(page, claim.receipt);
  const reason = card.getByLabel('Reason');
  const name = page.locator('.workspace-top').getByText(MANAGER.name);
  const unknown = card.getByText(/could not confirm whether your decision was recorded/);
  await card.getByRole('button', { name: 'Review', exact: true }).click();
  await reason.fill('No such receipt in the POS');
  await reason.focus();
  const count = traffic(page);
  const sent = await fates(page, 'POST', DECISION, [never]);

  // Hidden at once, before any answer; then shown as it was, after one question and no refresh.
  await setVisible(page, 'hidden');
  await expect(card).toBeHidden();
  await expect(name).toHaveCount(0);
  expect(count).toEqual({ asked: 0, refreshed: 0 });
  await setVisible(page, 'visible');
  await expect(name).toBeVisible();
  await expect(reason).toHaveValue('No such receipt in the POS');
  await expect(reason).toBeFocused();
  expect(count).toEqual({ asked: 1, refreshed: 0 });

  await card.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(unknown).toBeVisible();

  // Ten quick returns: one question at a time, and at most two in all.
  await page.evaluate(() => {
    for (let index = 0; index < 10; index += 1)
      for (const state of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        document.dispatchEvent(new Event('visibilitychange'));
      }
  });
  await expect(unknown).toBeVisible();
  expect(count.asked).toBeLessThanOrEqual(3);
  expect(count.refreshed).toBe(0);

  // Expired access: one refresh of the same account.
  await setVisible(page, 'hidden');
  await page.route(`${API}/v1/session`, answered(page, 401, 'session_expired'), { times: 1 });
  await setVisible(page, 'visible');
  await expect(unknown).toBeVisible();
  expect(count.refreshed).toBe(1);

  // No answer: hidden, with a way to ask again. The unresolved decision is still there, sent unchanged.
  await setVisible(page, 'hidden');
  await page.route(`${API}/v1/session`, (route) => route.abort(), { times: 1 });
  await setVisible(page, 'visible');
  await expect(page.getByText(/could not confirm which account is signed in/)).toBeVisible();
  await expect(card).toBeHidden();
  await expect(name).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(unknown).toBeVisible();
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Decision recorded.')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(
    await rows(
      `SELECT o.status, o.version, (SELECT count(*)::int FROM audit_events WHERE action = 'outage_claim.decided'
              AND details->>'outageClaimId' = o.id::text) AS audits FROM outage_claims o WHERE o.id = $1`,
      [claim.id],
    ),
  ).toEqual([{ status: 'rejected', version: 2, audits: 1 }]);
});

test('without notifications, a resumed dashboard drops an account that left or was replaced (P04-18)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  await withoutNotifications(context);
  const claim = await outageClaim();
  const card = reviewCard(page, claim.receipt);
  const header = page.locator('.workspace-top');
  const undecided = card.getByText(/could not confirm whether your decision/);
  const other = await context.newPage();
  const sent = await fates(page, 'POST', DECISION, [never, never, never]);
  const held: Fate[] = [];
  const lists = await fates(page, 'GET', LIST, held);
  /** The manager's decision stays unresolved, and the tab is suspended. */
  const leaveDecision = async () => {
    await openAs(page, MANAGER, REVIEW);
    await card.getByRole('button', { name: 'Review', exact: true }).click();
    await card.getByLabel('Reason').fill('LEFT-BY-MANAGER');
    await card.getByRole('button', { name: 'Reject', exact: true }).click();
    await expect(undecided).toBeVisible();
    await setVisible(page, 'hidden');
  };

  // Signed out while suspended.
  await leaveDecision();
  await signOutIn(other);
  await setVisible(page, 'visible');
  await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toBeVisible();
  for (const left of [claim.receipt, 'LEFT-BY-MANAGER', MANAGER.name])
    expect(await page.content()).not.toContain(left);

  // Another manager of the same shop: the same claim, with nothing of the earlier decision.
  await leaveDecision();
  await replaceBy(other, SECOND);
  await setVisible(page, 'visible');
  await expect(header.getByText(SECOND.name)).toBeVisible();
  await expect(page.getByText('You are now signed in with another account.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Review', exact: true })).toBeEnabled();
  await expect(undecided).toHaveCount(0);
  for (const left of ['LEFT-BY-MANAGER', MANAGER.name]) expect(await page.content()).not.toContain(left);

  // An account of another retailer, while an answer for the manager is still on its way.
  await signOutIn(other);
  await leaveDecision();
  await setVisible(page, 'visible');
  await expect(undecided).toBeVisible();
  const late = gate();
  const seen = lists.length;
  held.push(after(late.until), after(late.until));
  await page.getByRole('tab', { name: 'With support' }).click();
  await page.getByRole('tab', { name: 'To review' }).click();
  await expect.poll(() => lists.length).toBe(seen + 2);
  await setVisible(page, 'hidden');
  await replaceBy(other, OWNER_A);
  await setVisible(page, 'visible');
  await expect(header.getByText(OWNER_A.name)).toBeVisible();
  await expect(page.getByText('Only a shop manager reviews outage claims.')).toBeVisible();
  late.open();
  await page.waitForTimeout(500);
  for (const left of [claim.receipt, 'Harbor']) expect(await page.content()).not.toContain(left);

  // Nothing was ever decided.
  expect(sent).toHaveLength(3);
  expect(await rows('SELECT status, version FROM outage_claims WHERE id = $1', [claim.id])).toEqual([
    { status: 'pending', version: 1 },
  ]);
});

test('a second-factor prompt and the chosen retailer stay with their account (P04-18)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  await withoutNotifications(context);
  await openAs(page, OWNER_B, '/en/dashboard/shops/');
  await page.goto(`/en/dashboard/shops/?retailer=${RETAILER}`);
  const dialog = page.locator('dialog.modal');
  const brand = page.locator('#brand-name');
  await brand.fill('LEFT-BY-OWNER');
  await brand.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.locator('input').fill('1234');

  await setVisible(page, 'hidden');
  await expect(dialog).toBeHidden();
  await setVisible(page, 'visible');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input')).toHaveValue('1234');

  await setVisible(page, 'hidden');
  await replaceBy(await context.newPage(), OWNER_A);
  await setVisible(page, 'visible');
  await expect(page.locator('.workspace-top').getByText(OWNER_A.name)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(dialog.locator('input')).toHaveValue('');
  await expect(brand).toHaveValue('');
  expect(page.url()).not.toContain('retailer=');
  for (const left of [RETAILER, 'Harbor']) expect(await page.content()).not.toContain(left);
});

test('Arabic: a resumed dashboard without an answer says so, and recovers (P04-18)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic on a narrow screen');
  const claim = await outageClaim();
  await openAs(page, MANAGER, '/ar/dashboard/outage/');
  const card = reviewCard(page, claim.receipt);
  await expect(card).toBeVisible();
  await setVisible(page, 'hidden');
  await page.route(`${API}/v1/session`, (route) => route.abort(), { times: 1 });
  await setVisible(page, 'visible');
  await expect(page.getByText(/لذلك أُخفيت هذه الصفحة/)).toBeVisible();
  await expect(card).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'أعد المحاولة' }).click();
  await expect(card).toBeVisible();
});

test('a dashboard restored by the back button is confirmed first (P04-18)', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Back-forward cache in Chromium');
  // Off by default in Playwright, and missing from its headless shell: the full browser has it.
  const browser = await chromium.launch({
    channel: 'chromium',
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  });
  try {
    const context = await browser.newContext({ baseURL });
    await withoutNotifications(context);
    await context.addInitScript(() => {
      window.addEventListener('pageshow', (event) => {
        // What the person sees first, before any answer.
        if (event.persisted) Object.assign(window, { restoredWith: document.body.innerText });
      });
    });
    // Requests cannot be given an address here without turning that cache off, so these two sign-ins are
    // made outside the page: they must not use up the address every earlier journey shares.
    const signInAs = async (persona: string) => {
      const answer = await context.request.post(`${API}/v1/auth/sessions`, {
        headers: { 'x-forwarded-for': address },
        data: { credential: `fake-${persona}`, client: 'web' },
      });
      expect(answer.status()).toBe(201);
    };
    const claim = await outageClaim();
    const page = await context.newPage();
    await signInAs('synthetic-manager-b');
    await page.goto(REVIEW);
    const card = reviewCard(page, claim.receipt);
    await card.getByRole('button', { name: 'Review', exact: true }).click();
    await card.getByLabel('Reason').fill('Kept by the browser');
    const goBack = async () => {
      await page.goBack({ waitUntil: 'commit' });
      await page.waitForFunction(() => 'restoredWith' in window);
      const first = await page.evaluate(() => {
        const { restoredWith } = window as unknown as { restoredWith: string };
        Reflect.deleteProperty(window, 'restoredWith');
        return restoredWith;
      });
      for (const left of [claim.receipt, MANAGER.name]) expect(first).not.toContain(left);
    };
    await page.goto('/en/');
    await goBack();
    await expect(card.getByLabel('Reason')).toBeVisible();
    await expect(card.getByLabel('Reason')).toHaveValue('Kept by the browser');

    await page.goto('/en/');
    await signInAs('synthetic-owner-a');
    await goBack();
    await expect(page.locator('.workspace-top').getByText(OWNER_A.name)).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await browser.close();
  }
});

// ---- P04-19 --------------------------------------------------------------------------------------

const lateAnswers: Record<string, (page: Page, until: Promise<void>) => Fate> = {
  'a recorded claim': (_, until) => after(until),
  'a final refusal': (page, until) => answered(page, 410, 'claim_expired', until),
  'a refusal that frees the choice': (page, until) => answered(page, 409, 'credit_refused', until),
};
for (const [kind, answer] of Object.entries(lateAnswers))
  test(`${kind} for one purchase, answered late, leaves the purchase scanned since (P04-19)`, async ({
    page,
    context,
  }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
    const recorded = kind === 'a recorded claim';
    const [first, second] = [await saleWithChoice(), await saleWithChoice()];
    const confirm = (on: Page) => on.getByRole('button', { name: 'Claim my purchase' });
    await openAs(page, A, '/en/claim/');
    await page.goto(first.link);
    await page.getByRole('radio').last().check();
    const late = gate();
    const sent = await fates(page, 'POST', `${API}/v1/claims`, [answer(page, late.until)]);
    await confirm(page).click();
    await expect.poll(() => sent.length).toBe(1);
    const before = await stored(page);

    const other = await context.newPage();
    await other.goto(second.link);
    // The first claim is still unanswered, so its replacement is the shopper's choice (P04-21).
    await other.getByRole('button', { name: 'Continue with new purchase' }).click();
    await expect(other.getByRole('radio')).toHaveCount(2);
    const newer = await stored(other);
    expect(newer?.pendingToken).not.toBe(before?.pendingToken);
    late.open();
    await expect(recorded ? page.getByTestId('claim-receipt') : page.locator('.alert-error')).toBeVisible();
    expect(await stored(page)).toEqual(newer);

    // The newer purchase is still there after a reload, and is claimed once.
    await other.goto('/en/claim/');
    await other.getByRole('radio').first().check();
    await confirm(other).click();
    // The first way to count it credits two programs that share: one entry each.
    await expect(other.getByTestId('claim-receipt').getByRole('listitem')).toHaveCount(2);
    expect(await claimed(second.id)).toEqual({ claims: 1, credits: 2, owner: A.name });
    expect(await stored(page)).toBeNull();
    if (!recorded) {
      // The first page goes on by itself, with the same choice and key.
      expect(await claimed(first.id)).toMatchObject({ claims: 0, credits: 0 });
      await confirm(page).click();
      await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
      expect(sent[1]).toEqual(sent[0]);
    }
    expect(await claimed(first.id)).toEqual({ claims: 1, credits: 1, owner: A.name });
    expect(await stored(page)).toBeNull();
  });

test('a scan answered late does not replace the purchase scanned after it (P04-19)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const late = gate();
  const scans = await fates(page, 'POST', `${API}/v1/claims/scan`, [after(late.until)]);
  await page.goto(first.link);
  await expect.poll(() => scans.length).toBe(1);
  const other = await context.newPage();
  await other.goto(second.link);
  await expect(other.getByRole('radio')).toHaveCount(2);
  const newer = await stored(other);
  expect(newer).not.toBeNull();
  late.open();
  // Nobody is signed in: its own page still shows the first purchase.
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Sign in to claim' })).toBeVisible();
  expect(await stored(page)).toEqual(newer);
});

test('one purchase claimed in two tabs is one operation and one claim (P04-19)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  const sale = await saleWithChoice();
  await openAs(page, A, '/en/claim/');
  await page.goto(sale.link);
  await expect(page.getByRole('radio')).toHaveCount(2);
  const other = await context.newPage();
  await other.goto('/en/claim/');
  await page.getByRole('radio').last().check();
  await other.getByRole('radio').first().check();
  const late = gate();
  const one = await fates(page, 'POST', `${API}/v1/claims`, [after(late.until)]);
  const two = await fates(other, 'POST', `${API}/v1/claims`, []);
  await page.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect.poll(async () => (await claimed(sale.id))?.claims).toBe(1);
  // The other tab learns of it instead of sending its own choice; its retry is the same operation.
  await other.getByRole('button', { name: 'Claim my purchase' }).click();
  await expect(other.getByText(claimText.en.unknown)).toBeVisible();
  await expect(other.getByRole('radio').last()).toBeChecked();
  expect(two).toHaveLength(0);
  await other.getByRole('button', { name: 'Try again' }).click();
  await expect(other.getByTestId('claim-receipt')).toContainText('Harbor points');
  late.open();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  expect(two).toEqual(one);
  expect(await claimed(sale.id)).toEqual({ claims: 1, credits: 1, owner: A.name });
  expect(await stored(page)).toBeNull();
});
