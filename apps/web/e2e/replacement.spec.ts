import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API,
  after,
  altered,
  answered,
  committedThenLost,
  fates,
  gate,
  never,
  openAs,
  ownAddress,
  closeDb,
  db,
  replaceBy,
  rows,
  saleWithChoice,
  signIn,
  signOutIn,
  type Fate,
  type Sale,
} from './journeys';

/**
 * Before another purchase replaces an unfinished one, the shopper is warned, and the new code is not used
 * until they choose (owner decision 47, P04-21; business flow, revision R21), on the real static export,
 * built API and PostgreSQL. Scan requests and stored rows are counted, not only the screen. Synthetic
 * data only. Set CAPTURE_P0421=1 to refresh the screenshots.
 */
const SCAN = `${API}/v1/claims/scan`;
const CLAIM = `${API}/v1/claims`;
const SHOTS = fileURLToPath(new URL('../../../docs/ux/screenshots/phase-04/', import.meta.url));
/** A customer of these journeys only: the limit on claim attempts per customer is shared with other files. */
const A = { name: 'Synthetic Spare Apple', provider: 'apple' };
const B = { name: 'Synthetic Customer 1', provider: 'google' };
const words = {
  en: {
    path: '/en/claim/',
    title: 'You have an unfinished purchase',
    text: /could not confirm whether your previous purchase was credited\. Starting another purchase may remove your ability/,
    other: /the account that started it is not signed in/,
    changed: /changed in another tab/,
    finished: /no longer waiting in this browser/,
    kept: /still kept in this browser/,
    back: 'Return to previous purchase',
    next: 'Continue with new purchase',
    confirm: 'Claim my purchase',
    retry: 'Try again',
    unknown: /could not confirm whether your claim was recorded/,
    unreadable: /could not read the answer about this purchase code, so it may already have been used/,
  },
  ar: {
    path: '/ar/claim/',
    title: 'لديك عملية شراء غير مكتملة',
    text: /لم نتمكن من التأكد من إضافة رصيد عملية الشراء السابقة/,
    other: /والحساب الذي بدأها غير مسجّل الدخول/,
    changed: /في علامة تبويب أخرى/,
    finished: /لم تعد عملية الشراء السابقة بانتظارك/,
    kept: /لا تزال عملية الشراء غير المكتملة محفوظة/,
    back: 'العودة إلى عملية الشراء السابقة',
    next: 'المتابعة بعملية الشراء الجديدة',
    confirm: 'المطالبة بعملية الشراء',
    retry: 'أعد المحاولة',
    unknown: /لم نتمكن من التأكد من تسجيل مطالبتك/,
    unreadable: /تعذّرت قراءة الرد على رمز الشراء هذا/,
  },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const warning = (page: Page) => page.getByTestId('replace-warning');

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

interface Stored {
  pendingToken: string;
  expiresAt: string;
  account?: string;
  unresolved?: { key: string; programIds: string[] | null };
}
const stored = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem('tornaki.claim.pending.v1') ?? 'null') as unknown,
  ) as Promise<Stored | null>;

/** Everything a purchase can have changed in the database. */
async function effects(sale: Sale) {
  const [row] = await rows<Record<string, unknown>>(
    `SELECT s.status, s.version,
            (SELECT count(*)::int FROM qr_tokens q WHERE q.sale_id = s.id AND q.scanned_at IS NOT NULL) AS used,
            (SELECT count(*)::int FROM pending_claims p WHERE p.sale_id = s.id) AS pending,
            (SELECT count(*)::int FROM claims c WHERE c.sale_id = s.id) AS claims,
            (SELECT count(*)::int FROM ledger_entries l WHERE l.source_ref = s.id::text) AS credits,
            (SELECT count(*)::int FROM redemptions r WHERE r.sale_id = s.id) AS redemptions,
            (SELECT sum(remaining)::int FROM offer_branch_allocations) AS stock,
            (SELECT count(*)::int FROM audit_events e WHERE e.action = 'sale.scanned'
                AND e.details->>'saleId' = s.id::text) AS scans
       FROM sales s WHERE s.id = $1`,
    [sale.id],
  );
  return row;
}
const unused = { status: 'issued', used: 0, pending: 0, claims: 0, credits: 0, redemptions: 0, scans: 0 };
const scannedOnce = { ...unused, status: 'scanned', used: 1, pending: 1, scans: 1 };

/** A's claim for this purchase was sent and never answered; it did not reach the API. */
async function leaveUnfinished(page: Page, sale: Sale, locale: 'en' | 'ar' = 'en') {
  await openAs(page, A, words[locale].path);
  await openCode(page, sale, locale);
  const claims = await fates(page, 'POST', CLAIM, [never]);
  await page.getByRole('radio').last().check();
  await button(page, words[locale].confirm).click();
  await expect(page.getByText(words[locale].unknown)).toBeVisible();
  const record = await stored(page);
  expect(record?.unresolved?.programIds).toHaveLength(1);
  return { claims, record: record as Stored };
}
/** Opens the code as a phone camera does; in Arabic, on the Arabic claim page. */
async function openCode(page: Page, sale: Sale, locale: 'en' | 'ar' = 'en') {
  // A new document each time: a fragment alone would not reload the page.
  await page.goto('about:blank');
  await page.goto(locale === 'en' ? sale.link : `${words.ar.path}#${sale.link.split('#')[1]}`);
  await expect(page).toHaveURL(new RegExp(`${words[locale].path}$`));
}
/** The code is in no address, storage, history or document: it waits in memory. */
async function expectCodeHidden(page: Page, sale: Sale) {
  const token = sale.link.split('#t=')[1] as string;
  expect(token).toMatch(/^tq_/);
  const visible = await page.evaluate(() =>
    JSON.stringify([
      window.location.href,
      window.history.state,
      { ...localStorage },
      { ...sessionStorage },
      document.documentElement.outerHTML,
    ]),
  );
  expect(visible).not.toContain(token);
}

for (const locale of ['en', 'ar'] as const)
  test(`${locale}: warned before the new code is used; returning keeps everything, continuing uses it once (P04-21)`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== (locale === 'en' ? 'desktop-chromium' : 'narrow-mobile-chromium'),
      'English on desktop, Arabic on a narrow screen',
    );
    const say = words[locale];
    const [first, second] = [await saleWithChoice(), await saleWithChoice()];
    const { claims, record } = await leaveUnfinished(page, first, locale);
    const before = await effects(first);
    const incoming = await effects(second);
    expect(incoming).toMatchObject(unused);
    const scans = await fates(page, 'POST', SCAN);

    await openCode(page, second, locale);
    await expect(page.getByRole('heading', { name: say.title })).toBeVisible();
    await expect(warning(page).getByText(say.text)).toBeVisible();
    await expectCodeHidden(page, second);
    await expect(page.locator('.signin')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    // The safer action comes first and is the primary one; both are easy to touch, and nothing overflows.
    const [back, next] = [button(page, say.back), button(page, say.next)];
    await expect(back).toHaveClass(/button-primary/);
    await expect(next).toHaveClass(/button-secondary/);
    const [upper, lower] = [await back.boundingBox(), await next.boundingBox()];
    expect((upper?.y ?? 0) + (upper?.height ?? 0)).toBeLessThanOrEqual(lower?.y ?? 0);
    for (const box of [upper, lower]) expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.CAPTURE_P0421 === '1')
      await page.screenshot({ path: `${SHOTS}replace-warning-${locale}.png`, fullPage: true });

    // The warning alone does nothing, however long it is shown.
    await page.waitForTimeout(1_500);
    await expect(warning(page)).toBeVisible();
    expect(scans).toHaveLength(0);
    expect(await effects(second)).toEqual(incoming);
    expect(await effects(first)).toEqual(before);
    expect(await stored(page)).toEqual(record);

    // Return: the same purchase, choice, key and deadline, and nothing is sent by itself.
    await back.click();
    await expect(page.getByText(say.unknown)).toBeVisible();
    await expect(page.getByRole('radio').last()).toBeChecked();
    expect(await stored(page)).toEqual(record);
    expect([scans.length, claims.length]).toEqual([0, 1]);
    expect(await effects(second)).toEqual(incoming);

    // The code is still good. A reload drops it from the page, unused; the camera can open it again.
    await openCode(page, second, locale);
    await expect(warning(page)).toBeVisible();
    await page.reload();
    await expect(page.getByText(say.unknown)).toBeVisible();
    expect(scans).toHaveLength(0);
    await openCode(page, second, locale);
    // Continue, pressed twice at once.
    await next.evaluate((element: HTMLElement) => {
      element.click();
      element.click();
    });
    await expect(warning(page)).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(2);
    await expect(page.getByText(say.unknown)).toHaveCount(0);
    expect(scans).toHaveLength(1);
    expect(await effects(second)).toMatchObject(scannedOnce);
    const replaced = await stored(page);
    expect(replaced?.pendingToken).not.toBe(record.pendingToken);
    expect(replaced?.unresolved).toBeUndefined();

    // The new purchase is claimed as usual, once; the first is as it was.
    await page.getByRole('radio').last().check();
    await button(page, say.confirm).click();
    await expect(page.getByTestId('claim-receipt')).toBeVisible();
    expect(await effects(second)).toMatchObject({ claims: 1, credits: 1, scans: 1, pending: 1 });
    expect(await effects(first)).toEqual(before);
    expect(await stored(page)).toBeNull();
  });

test('returning, the same customer recovers exactly the first claim (P04-21)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const { claims } = await leaveUnfinished(page, first);
  await openCode(page, second);
  await button(page, words.en.back).click();
  await button(page, words.en.retry).click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  expect(claims).toHaveLength(2);
  expect(claims[1]).toEqual(claims[0]);
  expect(await effects(first)).toMatchObject({ claims: 1, credits: 1, scans: 1 });
  expect(await stored(page)).toBeNull();
  // Nothing is unfinished now: the second purchase opens without a warning.
  const scans = await fates(page, 'POST', SCAN);
  await openCode(page, second);
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(warning(page)).toHaveCount(0);
  expect(scans).toHaveLength(1);
});

test('a new code that is refused, expired or cut off leaves the unfinished purchase as it was (P04-21)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  test.slow();
  const [first, second, late] = [await saleWithChoice(), await saleWithChoice(), await saleWithChoice()];
  const { record } = await leaveUnfinished(page, first);
  const list: Fate[] = [];
  const scans = await fates(page, 'POST', SCAN, list);
  const expectKept = async () => {
    await expect(page.getByText(words.en.kept)).toBeVisible();
    expect(await stored(page)).toEqual(record);
    await button(page, words.en.back).click();
    await expect(page.getByText(words.en.unknown)).toBeVisible();
    expect(await stored(page)).toEqual(record);
  };

  // Not a code Tornaki made.
  await openCode(page, { id: '', link: `/en/claim/#t=tq_${'x'.repeat(43)}` });
  await button(page, words.en.next).click();
  await expect(page.locator('.alert-error')).toBeVisible();
  await expect(button(page, words.en.retry)).toHaveCount(0);
  await expectKept();

  // Past its five minutes.
  await db().query(
    `UPDATE qr_tokens SET first_scan_deadline = now() - interval '1 second' WHERE sale_id = $1`,
    [late.id],
  );
  await openCode(page, late);
  await button(page, words.en.next).click();
  await expect(page.locator('.alert-error')).toContainText(/expired/);
  await expectKept();
  expect(await effects(late)).toMatchObject({ ...unused, status: 'qr_expired' });

  // Lost before it arrived: said, never repeated by itself, and the person may try the same code again.
  list.push(never);
  await openCode(page, second);
  await button(page, words.en.next).click();
  await expect(page.getByText(/We cannot reach Tornaki/)).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(scans).toHaveLength(3);
  expect(await effects(second)).toMatchObject(unused);
  await expect(page.getByText(words.en.kept)).toBeVisible();
  expect(await stored(page)).toEqual(record);
  await button(page, words.en.retry).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  expect(await effects(second)).toMatchObject(scannedOnce);
  expect((await stored(page))?.pendingToken).not.toBe(record.pendingToken);
});

test('a new code whose answer is lost after it was used replaces nothing, and is used once (P04-21)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const { record, claims } = await leaveUnfinished(page, first);
  // Then an answer without its private token, which is no answer either.
  const scans = await fates(page, 'POST', SCAN, [committedThenLost, answered(page, 200, { claim: {} })]);
  await openCode(page, second);
  await button(page, words.en.next).click();
  await expect(page.getByText(words.en.kept)).toBeVisible();
  expect(scans).toHaveLength(1);
  await button(page, words.en.retry).click();
  await expect.poll(() => scans.length).toBe(2);
  await expect(page.getByText(words.en.kept)).toBeVisible();
  // Asked again by the person, the API gives its one answer for a used code.
  await button(page, words.en.retry).click();
  await expect(page.getByText('This purchase was already scanned or claimed.')).toBeVisible();
  expect(await effects(second)).toMatchObject(scannedOnce);
  expect(await stored(page)).toEqual(record);
  await button(page, words.en.back).click();
  await button(page, words.en.retry).click();
  await expect(page.getByTestId('claim-receipt')).toContainText('Harbor points');
  expect(claims).toHaveLength(2);
  expect(await effects(first)).toMatchObject({ claims: 1, credits: 1 });
});

/** The scan's answer as the API gave it, with its purchase changed. */
const claimChanged = (change: (claim: Record<string, unknown>) => unknown) =>
  altered((body) => ({ ...body, claim: change(body.claim as Record<string, unknown>) }));
/** Errors the page did not handle; none is ever expected. */
function uncaught(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

for (const locale of ['en', 'ar'] as const)
  test(`${locale}: a used code whose answer has its token and deadline but no shop replaces nothing (P04-22)`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== (locale === 'en' ? 'desktop-chromium' : 'narrow-mobile-chromium'),
      'English on desktop, Arabic on a narrow screen',
    );
    const say = words[locale];
    const errors = uncaught(page);
    const [first, second] = [await saleWithChoice(), await saleWithChoice()];
    const { record, claims } = await leaveUnfinished(page, first, locale);
    const before = await effects(first);
    // The answer accepted on dcde093: a valid private token and deadline, the rest cut away.
    const scans = await fates(page, 'POST', SCAN, [claimChanged(({ shop: _shop, ...rest }) => rest)]);
    await openCode(page, second, locale);
    await button(page, say.next).click();

    await expect(page.getByText(say.unreadable)).toBeVisible();
    await expect(page.getByText(say.kept)).toBeVisible();
    await expect(page.locator('.signin')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    // The API used the code; the browser stored nothing of it, and asks before anything is sent again.
    expect(await effects(second)).toMatchObject(scannedOnce);
    expect(await stored(page)).toEqual(record);
    await page.waitForTimeout(1_000);
    expect(scans).toHaveLength(1);
    await expect(button(page, say.retry)).toBeVisible();

    // The first purchase comes back exactly as it was, and its own claim is repeated, under its key.
    await button(page, say.back).click();
    await expect(page.getByText(say.unknown)).toBeVisible();
    await expect(page.getByRole('radio').last()).toBeChecked();
    expect(await stored(page)).toEqual(record);
    await button(page, say.retry).click();
    await expect(page.getByTestId('claim-receipt')).toBeVisible();
    expect(claims).toHaveLength(2);
    expect(claims[1]).toEqual(claims[0]);
    expect(claims[1]?.key).toBe(record.unresolved?.key);
    expect(before).toMatchObject({ claims: 0, credits: 0 });
    expect(await effects(first)).toMatchObject({ claims: 1, credits: 1, scans: 1 });
    expect(await stored(page)).toBeNull();
    expect(errors).toEqual([]);
  });

test('no incomplete, malformed or cut-off answer to a used code replaces the unfinished purchase (P04-22)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  test.slow();
  const errors = uncaught(page);
  const first = await saleWithChoice();
  const { record } = await leaveUnfinished(page, first);
  const answers: Record<string, ReturnType<typeof altered>> = {
    'no selection': claimChanged(({ selection: _selection, ...rest }) => rest),
    'options not a list': claimChanged((claim) => ({
      ...claim,
      selection: { automatic: false, options: 'x' },
    })),
    'a program without its name or quantity': claimChanged((claim) => ({
      ...claim,
      selection: { automatic: true, options: [{ kind: 'sharing_set', programs: [{ programId: 'p' }] }] },
    })),
    'no transaction': claimChanged(({ transactionId: _id, ...rest }) => rest),
    'an unknown status': claimChanged((claim) => ({ ...claim, status: 'pending' })),
    'a malformed offer': claimChanged((claim) => ({ ...claim, offer: { title: 'Coffee', valueMinor: '5' } })),
    'an empty body': altered(() => ''),
    'a cut-off body': altered((body) => JSON.stringify(body).slice(0, 60)),
  };
  for (const [name, answer] of Object.entries(answers)) {
    const sale = await saleWithChoice();
    const scans = await fates(page, 'POST', SCAN, [answer]);
    await openCode(page, sale);
    await button(page, words.en.next).click();
    await expect(page.getByText(words.en.unreadable), name).toBeVisible();
    await expect(page.getByText(words.en.kept), name).toBeVisible();
    expect({ name, stored: await stored(page) }).toEqual({ name, stored: record });
    expect({ name, scans: scans.length, sale: await effects(sale) }).toMatchObject({
      name,
      scans: 1,
      sale: scannedOnce,
    });
    await page.unroute(SCAN);
  }
  // After all of them, the first purchase is still recoverable as it was.
  await button(page, words.en.back).click();
  await expect(page.getByText(words.en.unknown)).toBeVisible();
  await expect(page.getByRole('radio').last()).toBeChecked();
  expect(await stored(page)).toEqual(record);
  expect(errors).toEqual([]);
});

test('a complete answer still replaces the unfinished purchase once the shopper agreed (P04-22)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const { record } = await leaveUnfinished(page, first);
  // Fields the page does not read may be absent.
  await fates(page, 'POST', SCAN, [
    claimChanged(({ serverTime: _time, offerRefusal: _refusal, ...rest }) => rest),
  ]);
  await openCode(page, second);
  await button(page, words.en.next).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  const replaced = await stored(page);
  expect(replaced?.pendingToken).not.toBe(record.pendingToken);
  expect(replaced?.unresolved).toBeUndefined();
});

test('the same purchase opened again is warned about too, and continuing does not lose its claim (P04-21)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const sale = await saleWithChoice();
  const { record } = await leaveUnfinished(page, sale);
  await openCode(page, sale);
  await button(page, words.en.next).click();
  // The API recognizes the browser that scanned it.
  await expect(page.getByText(words.en.unknown)).toBeVisible();
  await expect(page.getByRole('radio').last()).toBeChecked();
  expect(await stored(page)).toEqual(record);
  expect(await effects(sale)).toMatchObject(scannedOnce);
});

/** The warning in one tab, and the first purchase open in another. */
async function twoTabs(page: Page, context: BrowserContext) {
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const { record } = await leaveUnfinished(page, first);
  const scans = await fates(page, 'POST', SCAN);
  await openCode(page, second);
  await expect(warning(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(words.en.path);
  await expect(other.getByText(words.en.unknown)).toBeVisible();
  return { first, second, record, scans, other };
}

test('the first purchase finished in another tab is not offered again, and the new one goes on (P04-21)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  const { first, second, scans, other } = await twoTabs(page, context);
  await button(other, words.en.retry).click();
  await expect(other.getByTestId('claim-receipt')).toBeVisible();
  await button(page, words.en.back).click();
  await expect(page.getByText(words.en.finished)).toBeVisible();
  await expect(button(page, words.en.back)).toHaveCount(0);
  expect(scans).toHaveLength(0);
  expect(await effects(second)).toMatchObject(unused);
  await button(page, words.en.next).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  expect(scans).toHaveLength(1);
  expect(await effects(first)).toMatchObject({ claims: 1, credits: 1 });
  expect(await effects(second)).toMatchObject(scannedOnce);
});

test('a purchase that expires while the warning is shown is not kept, and the new one goes on (P04-21)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  await leaveUnfinished(page, first);
  await openCode(page, second);
  await expect(warning(page)).toBeVisible();
  await page.evaluate(() => {
    const key = 'tornaki.claim.pending.v1';
    const record = JSON.parse(localStorage.getItem(key) as string) as object;
    const expiresAt = new Date(Date.now() - 1).toISOString();
    localStorage.setItem(key, JSON.stringify({ ...record, expiresAt }));
  });
  await button(page, words.en.back).click();
  await expect(page.getByText(words.en.finished)).toBeVisible();
  expect(await effects(second)).toMatchObject(unused);
  await button(page, words.en.next).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  expect(await effects(second)).toMatchObject(scannedOnce);
});

test('an answer to an older warning does not replace a newer unfinished purchase (P04-21)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  const { second, record, scans, other } = await twoTabs(page, context);
  // In the other tab the first is finished, and a third purchase is left unfinished.
  await button(other, words.en.retry).click();
  await expect(other.getByTestId('claim-receipt')).toBeVisible();
  await openCode(other, await saleWithChoice());
  await fates(other, 'POST', CLAIM, [never]);
  await other.getByRole('radio').first().check();
  await button(other, words.en.confirm).click();
  await expect(other.getByText(words.en.unknown)).toBeVisible();
  const newer = await stored(other);
  expect(newer?.pendingToken).not.toBe(record.pendingToken);

  await button(page, words.en.next).click();
  await expect(page.getByText(words.en.changed)).toBeVisible();
  expect(scans).toHaveLength(0);
  expect(await stored(page)).toEqual(newer);
  expect(await effects(second)).toMatchObject(unused);
  // Asked about the present one, the shopper may return to it.
  await button(page, words.en.back).click();
  await expect(page.getByText(words.en.unknown)).toBeVisible();
  await expect(page.getByRole('radio').first()).toBeChecked();
  expect(await stored(page)).toEqual(newer);
});

test('a new purchase answered late does not replace a claim sent since (P04-21)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  await openAs(page, A, words.en.path);
  await openCode(page, first);
  await expect(page.getByRole('radio')).toHaveCount(2);
  // Nothing is unfinished yet, so the second code is used without a warning; its answer is slow.
  const other = await context.newPage();
  const late = gate();
  const scans = await fates(other, 'POST', SCAN, [after(late.until)]);
  await other.goto(second.link);
  await expect.poll(async () => (await effects(second))?.status).toBe('scanned');
  await fates(page, 'POST', CLAIM, [never]);
  await page.getByRole('radio').last().check();
  await button(page, words.en.confirm).click();
  await expect(page.getByText(words.en.unknown)).toBeVisible();
  const record = await stored(page);
  late.open();
  await expect(other.getByRole('radio')).toHaveCount(2);
  expect(scans).toHaveLength(1);
  expect(await stored(page)).toEqual(record);
  // Each purchase is finished in its own tab.
  await other.getByRole('radio').last().check();
  await button(other, words.en.confirm).click();
  await expect(other.getByTestId('claim-receipt')).toBeVisible();
  expect(await stored(page)).toEqual(record);
  await button(page, words.en.retry).click();
  await expect(page.getByTestId('claim-receipt')).toBeVisible();
  for (const sale of [first, second]) expect(await effects(sale)).toMatchObject({ claims: 1, credits: 1 });
});

test('another account, or nobody, is warned without being told whose or what it is (P04-21)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  test.slow();
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const { record, claims } = await leaveUnfinished(page, first);
  const scans = await fates(page, 'POST', SCAN);
  const expectNothingOfIt = async () => {
    await expect(warning(page).getByText(words.en.other)).toBeVisible();
    const html = await page.locator('main').innerHTML();
    const { account, pendingToken, unresolved } = record;
    const secrets = [account, pendingToken, unresolved?.key, ...(unresolved?.programIds ?? [])];
    for (const secret of [A.name, 'Harbor', ...secrets]) expect(html).not.toContain(secret as string);
  };
  const other = await context.newPage();
  await signOutIn(other);
  await openCode(page, second);
  await expectNothingOfIt();
  // An account may arrive while the warning is shown: still nothing is used.
  await signIn(other, B);
  await expect(other.getByText(`Signed in as ${B.name}`)).toBeVisible();
  await expectNothingOfIt();
  await button(page, words.en.back).click();
  await expect(page.getByText(/Another account started claiming this purchase/)).toBeVisible();
  for (const name of [words.en.confirm, words.en.retry]) await expect(button(page, name)).toHaveCount(0);
  expect(await stored(page)).toEqual(record);
  expect(scans).toHaveLength(0);

  // Its own account is spoken to as its owner; the page changes with the account.
  await replaceBy(other, A);
  await openCode(page, second);
  await expect(warning(page).getByText(words.en.text)).toBeVisible();
  await replaceBy(other, B);
  await expectNothingOfIt();
  // The other customer goes on with their own purchase. Nothing of the first is passed to it.
  await button(page, words.en.next).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  const mine = await stored(page);
  expect([mine?.account, mine?.unresolved]).toEqual([undefined, undefined]);
  await page.getByRole('radio').last().check();
  await button(page, words.en.confirm).click();
  await expect(page.getByTestId('claim-receipt')).toBeVisible();
  expect(claims).toHaveLength(2);
  expect(claims[1]?.key).not.toBe(record.unresolved?.key);
  expect(claims[1]?.account).not.toBe(record.account);
  expect(await effects(first)).toMatchObject({ claims: 0, credits: 0 });
  expect(await effects(second)).toMatchObject({ claims: 1, credits: 1, scans: 1 });
});

test('with nothing unfinished, a code is used at once, also before signing in (P04-21)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'English on desktop');
  const [first, second] = [await saleWithChoice(), await saleWithChoice()];
  const scans = await fates(page, 'POST', SCAN);
  await openCode(page, first);
  await expect(page.getByRole('link', { name: 'Sign in to claim' })).toBeVisible();
  // Scanned but never claimed: nothing is uncertain, so the next purchase replaces it as before.
  await openCode(page, second);
  await page.getByRole('link', { name: 'Sign in to claim' }).click();
  await signIn(page, A);
  await page.waitForURL(`**${words.en.path}`);
  await page.getByRole('radio').last().check();
  // A refusal is an outcome: nothing is left uncertain by it.
  await fates(page, 'POST', CLAIM, [answered(page, 409, { code: 'credit_refused' })]);
  await button(page, words.en.confirm).click();
  await expect(page.locator('.alert-error')).toBeVisible();
  await openCode(page, second);
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(warning(page)).toHaveCount(0);
  expect(scans).toHaveLength(3);
  expect(await effects(second)).toMatchObject(scannedOnce);
});
