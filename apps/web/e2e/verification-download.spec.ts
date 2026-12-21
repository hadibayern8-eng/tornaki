import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API,
  after,
  answered,
  apiAs,
  fates,
  gate,
  never,
  openAs,
  ownAddress,
  closeDb,
  db,
  replaceBy,
  rows,
  signOutIn,
  unique,
  withoutNotifications,
  type Fate,
} from './journeys';

/**
 * A verification document reaches only the reviewer who asked for it (owner decision 47, SEC-01: phase 02
 * maintenance), on the real static export, built API and PostgreSQL. Downloads, requests and the audit are
 * checked, not only the screen. The document is synthetic.
 */
const PDF = Buffer.from('%PDF-1.4\n% synthetic e2e document\n%%EOF\n');
const REVIEWER = { name: 'Synthetic Reviewer', provider: 'google' };
const REVIEWER_ID = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;
const SECOND = { name: 'Synthetic Reviewer 2', provider: 'google' };
const EVIDENCE = /\/v1\/platform\/verification\/cases\/[^/]+\/evidence\/[^/]+$/;

test.afterAll(closeDb);
test.beforeEach(({ context }) => ownAddress(context));

/** A submitted business case with its three documents, taken by the first reviewer. */
async function assignedCase() {
  const owner = await apiAs('synthetic-applicant-2', { mfa: true });
  const legalName = `Synthetic Files ${unique()}`;
  const { retailerId } = await owner<{ retailerId: string }>('/v1/retailers', {
    legalName,
    countryCode: 'LB',
    billingEmail: 'files@retailer.example.invalid',
  });
  const { business } = await owner<{ business: { id: string } }>(
    `/v1/retailers/${retailerId}/overview`,
    undefined,
    'GET',
  );
  for (const requirementCode of ['commercial_registration', 'authority_to_represent', 'representative_id'])
    await owner(`/v1/retailers/${retailerId}/cases/${business.id}/evidence`, {
      requirementCode,
      contentType: 'application/pdf',
      dataBase64: PDF.toString('base64'),
    });
  await owner(`/v1/retailers/${retailerId}/cases/${business.id}/submit`);
  const reviewer = await apiAs('synthetic-reviewer', { mfa: true });
  await reviewer(`/v1/platform/verification/cases/${business.id}/claim`);
  return { id: business.id, legalName };
}
type Case = Awaited<ReturnType<typeof assignedCase>>;

const dialog = (page: Page) => page.locator('dialog.modal');
async function confirmIdentity(page: Page) {
  await expect(dialog(page)).toBeVisible();
  await dialog(page).locator('input').fill('000000');
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page)).toBeHidden();
}
const labels = {
  en: { path: '/en/admin/', open: 'Open', view: 'Download' },
  ar: { path: '/ar/admin/', open: 'فتح', view: 'تنزيل' },
};
async function openCase(page: Page, file: Case, locale: 'en' | 'ar' = 'en') {
  await openAs(page, REVIEWER, `/${locale}/claim/`);
  await setMfa(REVIEWER_ID, '0 seconds');
  await page.goto(labels[locale].path);
  await page
    .locator('tr', { hasText: file.legalName })
    .getByRole('button', { name: labels[locale].open })
    .click();
  const button = page.getByRole('button', { name: labels[locale].view }).first();
  await expect(button).toBeVisible();
  return button;
}
/** What the browser saved. */
function savedFiles(page: Page) {
  const files: string[] = [];
  page.on('download', (file) => files.push(file.suggestedFilename()));
  return files;
}
/** Who was given a document of this case, and how many requests were refused after looking for it. */
async function audit(file: Case) {
  const events = await rows<{ action: string; actor: string }>(
    `SELECT action, actor_user_id AS actor FROM audit_events
      WHERE action IN ('evidence.accessed', 'evidence.access_denied') AND details->>'caseId' = $1
      ORDER BY occurred_at`,
    [file.id],
  );
  const by = (action: string) => events.filter((one) => one.action === action).map((one) => one.actor);
  return { given: by('evidence.accessed'), refused: by('evidence.access_denied') };
}
const setMfa = (userId: string, age: string) =>
  db().query(
    `UPDATE sessions SET mfa_verified_at = now() - $2::interval
      WHERE user_id = $1 AND client_kind = 'web' AND revoked_at IS NULL`,
    [userId, age],
  );
async function countObjectUrls(context: BrowserContext) {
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
}

for (const linked of [true, false])
  test(`a document reaches only the reviewer who asked for it, ${linked ? 'with' : 'without'} notifications between tabs (SEC-01)`, async ({
    page,
    context,
  }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
    test.slow();
    if (!linked) await withoutNotifications(context);
    await countObjectUrls(context);
    const file = await assignedCase();
    const button = await openCase(page, file);
    const files = savedFiles(page);
    const list: Fate[] = [];
    const sent = await fates(page, 'GET', EVIDENCE, list);

    // The document, for the reviewer on screen, audited once.
    const saved = page.waitForEvent('download');
    await button.click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await saved).createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(PDF)).toBe(true);
    expect(files[0]).toMatch(/^evidence(\.pdf)?$/);
    expect(sent.map((one) => one.account)).toEqual([REVIEWER_ID]);
    expect(await audit(file)).toEqual({ given: [REVIEWER_ID], refused: [] });

    // Expired access: refreshed for the same reviewer, whose second factor is kept.
    await db().query(
      `UPDATE sessions SET access_expires_at = now() - interval '1 second'
        WHERE user_id = $1 AND client_kind = 'web' AND revoked_at IS NULL`,
      [REVIEWER_ID],
    );
    await button.click();
    await expect.poll(() => files.length).toBe(2);
    expect(sent).toHaveLength(3);

    // The answer is on its way when another reviewer signs in: it is not saved for anyone.
    const other = await context.newPage();
    const late = gate();
    list.push(after(late.until));
    await button.click();
    await expect.poll(async () => (await audit(file)).given.length).toBe(3);
    await replaceBy(other, SECOND);
    late.open();
    await expect(page.locator('.workspace-top').getByText(SECOND.name)).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(files).toHaveLength(2);

    // The first reviewer again; signed out while the file is being read.
    await signOutIn(other);
    await openCase(page, file);
    await page.evaluate(() => {
      const read = Response.prototype.blob;
      Response.prototype.blob = async function (this: Response) {
        const blob = await read.call(this);
        await new Promise<void>((resolve) => Object.assign(window, { finishReading: resolve }));
        return blob;
      };
    });
    await button.click();
    await page.waitForFunction(() => 'finishReading' in window);
    await signOutIn(other);
    await page.evaluate(() => (window as unknown as { finishReading: () => void }).finishReading());
    await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(files).toHaveLength(2);
    // What the API gave is audited, whatever the browser did with it.
    expect(await audit(file)).toEqual({ given: Array(4).fill(REVIEWER_ID), refused: [] });
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { urls: { open: number } }).urls.open), {
        timeout: 15_000,
      })
      .toBe(0);
  });

test('without notifications, a page left by its reviewer cannot read as the next one (SEC-01)', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Two tabs on desktop');
  await withoutNotifications(context);
  const file = await assignedCase();
  const button = await openCase(page, file);
  const files = savedFiles(page);
  await replaceBy(await context.newPage(), SECOND);
  const answer = page.waitForResponse((response) => EVIDENCE.test(response.url()));
  await button.click();
  const refused = await answer;
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { code: string }).code).toBe('account_changed');
  await expect(page.locator('.workspace-top').getByText(SECOND.name)).toBeVisible();
  expect(files).toEqual([]);
  // Refused before the document, or even the case, was looked for.
  expect(await audit(file)).toEqual({ given: [], refused: [] });
});

test('an expired second factor is asked for again; other staff are refused (SEC-01)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Console on desktop');
  const file = await assignedCase();
  const button = await openCase(page, file);
  const files = savedFiles(page);
  await setMfa(REVIEWER_ID, '12 hours 1 second');
  // Not given: nothing is delivered.
  await button.click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('main').getByRole('alert')).toBeVisible();
  expect(files).toEqual([]);
  expect((await audit(file)).given).toEqual([]);
  // Given: the same document, without another click.
  const answered = page.waitForResponse((response) => EVIDENCE.test(response.url()) && response.ok());
  await button.click();
  await confirmIdentity(page);
  const url = new URL((await answered).url()).pathname;
  await expect.poll(() => files.length).toBe(1);
  expect((await audit(file)).given).toEqual([REVIEWER_ID]);

  for (const persona of ['synthetic-reviewer-2', 'synthetic-moderator', 'synthetic-platform-admin'])
    await expect((await apiAs(persona, { mfa: true }))(url, undefined, 'GET')).rejects.toThrow(/forbidden/);
  // Only the other reviewer has the capability, and so comes as far as the case.
  expect((await audit(file)).refused).toEqual([SYNTHETIC_PERSONAS['synthetic-reviewer-2'].userId]);
});

test('Arabic: a document that cannot be fetched or confirmed is not saved, and says why (SEC-01)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'narrow-mobile-chromium', 'Arabic on a narrow screen');
  const file = await assignedCase();
  const button = await openCase(page, file, 'ar');
  const files = savedFiles(page);
  await fates(page, 'GET', EVIDENCE, [never, answered(page, 403, { code: 'forbidden' })]);
  await button.click();
  await expect(page.locator('main').getByRole('alert')).toContainText('تعذّر الاتصال بـ Tornaki');
  await button.click();
  await expect(page.locator('main').getByRole('alert')).not.toContainText('تعذّر الاتصال بـ Tornaki');
  // The file arrives, but nobody can say whose session it is any more.
  await page.route(`${API}/v1/session`, (route) => route.abort(), { times: 1 });
  await button.click();
  await expect(page.getByText(/لذلك لم يُحفظ الملف/)).toBeVisible();
  expect(files).toEqual([]);
  await button.click();
  await expect.poll(() => files.length).toBe(1);
});
