import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  commitQuote,
  createQuote,
  payInvoice,
  processDueRenewals,
  processWebhookEvents,
  receiveWebhook,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import { HOUR_MS, zonedToUtc } from '@tornaki/domain';
import { FakeClock, InMemoryMailbox } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import { FakeIdentityProvider } from '../src/auth/identity-provider.js';
import { SessionService, type Principal } from '../src/auth/session.service.js';
import { AuthorizationService } from '../src/authorization/authorization.service.js';
import { VerificationCodeKeyring } from '../src/identity/code-keys.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { CashierProgramsService } from '../src/loyalty/cashier.service.js';
import { ContactEmailService } from '../src/loyalty/contact-email.service.js';
import {
  LedgerRefusal,
  adjustProgress,
  reconcileProgress,
  recordEarning,
  reverseEntry,
} from '../src/loyalty/ledger.js';
import { ProgramsService } from '../src/loyalty/programs.service.js';
import { TEST_CODE_KEYS, resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Phase 03 acceptance (docs/delivery/phases/03-programs.md) in-process against real PostgreSQL,
 * with a fake clock for local cutoffs, coverage and grace, the local fake gateway for genuinely
 * paid synthetic retailers, and the seeded synthetic tenants (Retailer A: Cedar Cup shops 1 and 2,
 * Olive Crumb shop 1; Retailer B: Harbor Pages). Synthetic data only.
 */
const pool = testPool(12);
const db: Kysely<Database> = createDb(pool);
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const CEDAR = A.brands.cedarCup.id;
const OLIVE = A.brands.oliveCrumb.id;
const CEDAR1 = A.brands.cedarCup.shops.one.id;
const CEDAR2 = A.brands.cedarCup.shops.two.id;
const OLIVE1 = A.brands.oliveCrumb.shops.one.id;
const HARBOR1 = B.brands.harborPages.shops.one.id;
const OWNER_A = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const REVIEWER = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;
const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const SECRET = 'synthetic-test-only-webhook-secret-p03';
const BEIRUT = 'Asia/Beirut';

let clock: FakeClock;
let sessions: SessionService;
let identities: IdentityService;
let provider: FakeIdentityProvider;
let authz: AuthorizationService;
let programs: ProgramsService;
let cashier: CashierProgramsService;
let contact: ContactEmailService;
let mailbox: InMemoryMailbox;
let gateway: FakePaymentGateway;
let deps: BillingDeps;

beforeEach(async () => {
  await resetTestDatabase(pool);
  // June 1, 2027, 10:00 in Beirut (UTC+3).
  clock = new FakeClock('2027-06-01T07:00:00.000Z');
  sessions = new SessionService(db, clock, 'fake');
  identities = new IdentityService(db, clock, sessions);
  provider = new FakeIdentityProvider('test', clock);
  authz = new AuthorizationService(db);
  programs = new ProgramsService(db, clock, authz, sessions);
  cashier = new CashierProgramsService(db, clock, authz);
  mailbox = new InMemoryMailbox(clock, 'test');
  contact = new ContactEmailService(
    db,
    clock,
    authz,
    sessions,
    mailbox,
    VerificationCodeKeyring.parse(TEST_CODE_KEYS, 'test'),
  );
  gateway = new FakePaymentGateway(await mkdtemp(join(tmpdir(), 'tornaki-p03-gw-')), clock, 'test', SECRET);
  deps = { db, clock, gateway, settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true } };
});

afterAll(async () => {
  await db.destroy();
});

/** A fresh session for a seeded persona, at the current fake time (MFA verified when asked). */
async function as(persona: keyof typeof SYNTHETIC_PERSONAS, mfa = true): Promise<Principal> {
  const verified = await provider.verify(['fake', persona].join('-'));
  if (!verified.ok) throw new Error(persona);
  const outcome = await identities.signIn(verified.identity, 'web');
  if (!outcome.ok) throw new Error(outcome.code);
  if (mfa) await sessions.markMfaVerified(outcome.session.sessionId);
  const result = await sessions.authenticate(outcome.session.accessToken as string);
  if (!result.ok) throw new Error(result.code);
  return result.principal;
}

/** The stable error code of an API refusal. */
async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LedgerRefusal) return error.code;
    const body = (error as HttpException).getResponse?.() as { code?: string } | undefined;
    if (body?.code) return body.code;
    throw error;
  }
  throw new Error('expected a refusal');
}

async function details(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error) {
    return ((error as HttpException).getResponse() as { details?: Record<string, unknown> }).details ?? {};
  }
  throw new Error('expected a refusal');
}

async function payByCard(retailerId: string, invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER_A, retailerId, invoiceId });
  if (start.status === 'succeeded') return;
  const { provider_reference: reference } = await db
    .selectFrom('payment_attempts')
    .select('provider_reference')
    .where('id', '=', start.attemptId)
    .executeTakeFirstOrThrow();
  gateway.completeCheckout(reference as string, 'pay');
  const event = gateway.signedEvent(reference as string, 'payment.succeeded');
  await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
}

/**
 * Retailer A, verified and paid: a plan and term paid through the fake gateway, two add-on shops,
 * all three shops bound to paid slots, business and brand cases approved, contact email confirmed
 * and the owner's mobile number verified.
 */
async function paidRetailerA(term: 1 | 3 | 12 = 12, mode: 'automatic' | 'manual' = 'manual') {
  await db
    .updateTable('retailers')
    .set({ country_code: 'LB', billing_email: 'owner-a@example.invalid', registered_at: clock.now() })
    .where('id', '=', A.id)
    .execute();
  await selectPlan(deps, { actorUserId: OWNER_A, retailerId: A.id, plan: 'basic', term, renewalMode: mode });
  const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, A.id))) as string;
  await payByCard(A.id, invoiceId);
  const quote = await createQuote(deps, { actorUserId: OWNER_A, retailerId: A.id, kind: 'addon', count: 2 });
  const committed = await commitQuote(deps, {
    actorUserId: OWNER_A,
    retailerId: A.id,
    quoteId: quote.quoteId,
  });
  await payByCard(A.id, committed.invoiceId);
  const slots = await db
    .selectFrom('subscription_slots')
    .select(['id', 'kind'])
    .where('retailer_id', '=', A.id)
    .orderBy('kind', 'desc') // included first
    .orderBy('created_at')
    .execute();
  for (const [index, shopId] of [CEDAR1, CEDAR2, OLIVE1].entries()) {
    await db
      .updateTable('subscription_slots')
      .set({ shop_id: shopId })
      .where('id', '=', slots[index]?.id as string)
      .execute();
  }
  // The seeded shops predate shops.activated_at (0004): record their verification and activation
  // now, as the review service does, so historical shop coverage has its evidence.
  await db
    .updateTable('shops')
    .set({ lifecycle_status: 'active', activated_at: clock.now() })
    .where('id', 'in', [CEDAR1, CEDAR2, OLIVE1])
    .execute();
  for (const [subject, brandId] of [
    ['business', null],
    ['brand', CEDAR],
    ['brand', OLIVE],
  ] as const) {
    await db
      .insertInto('verification_cases')
      .values({
        retailer_id: A.id,
        subject_kind: subject,
        brand_id: brandId,
        policy: 'LB-v1',
        status: 'approved',
        created_at: clock.now(),
        decided_at: clock.now(),
        decided_by: REVIEWER,
      })
      .execute();
  }
  await db
    .updateTable('retailers')
    .set({
      contact_email_verified_at: clock.now(),
      contact_email_verified_address: 'owner-a@example.invalid',
    })
    .where('id', '=', A.id)
    .execute();
  await db
    .insertInto('verified_phones')
    .values({
      user_id: OWNER_A,
      e164: '+12025550111',
      verified_via: 'whatsapp_code',
      verified_at: clock.now(),
    })
    .execute();
}

const draft = (overrides: Record<string, unknown> = {}) => ({
  brandId: CEDAR,
  shopIds: [CEDAR1, CEDAR2],
  name: 'Christmas Royal',
  description: 'Ten coffees, the next one on us.',
  emblem: 'cup' as const,
  earning: { mechanic: 'stamps' as const, threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
  reward: { kind: 'item' as const, description: 'Free coffee' },
  sharing: 'sharing' as const,
  returnPolicy: 'honor_until_deadline' as const,
  schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '22:00' },
  ...overrides,
});

async function published(overrides: Record<string, unknown> = {}) {
  const owner = await as('synthetic-owner-a');
  const created = await programs.createDraft(owner, A.id, draft(overrides) as never);
  const done = await programs.publish(owner, A.id, created.program.id);
  return done.program;
}

const earn = (
  programId: string,
  customerId: string,
  shopId: string,
  ref: string,
  inputs: Record<string, unknown> = { itemCount: 1 },
  occurredAt = clock.now(),
) =>
  db.transaction().execute((trx) =>
    recordEarning(trx, clock.now(), {
      programId,
      customerId,
      shopId,
      sourceKind: 'synthetic',
      sourceRef: ref,
      inputs,
      occurredAt,
      actorUserId: null,
    }),
  );

describe('drafts, publication and scope', () => {
  it('1-3. a verified paid retailer creates a program; a manager drafts within their shop; only the owner publishes', async () => {
    await paidRetailerA();
    const owner = await as('synthetic-owner-a');
    const ownDraft = await programs.createDraft(owner, A.id, draft() as never);
    expect(ownDraft.program).toMatchObject({ status: 'draft', phase: 'draft', draftRevision: 1 });

    const manager = await as('synthetic-manager-a', false);
    // The manager may draft at Cedar Cup shop 1 (their shop) without MFA...
    const managerDraft = await programs.createDraft(
      manager,
      A.id,
      draft({ shopIds: [CEDAR1], name: 'Morning stamps' }) as never,
    );
    expect(managerDraft.program.shops.map((shop) => shop.id)).toEqual([CEDAR1]);
    // ...but not at a shop outside their scope, nor publish.
    expect(
      await refusal(programs.createDraft(manager, A.id, draft({ shopIds: [CEDAR1, CEDAR2] }) as never)),
    ).toBe('forbidden');
    expect(await refusal(programs.publish(manager, A.id, managerDraft.program.id))).toBe('forbidden');
    // A manager cannot widen an existing draft beyond their shops either.
    expect(
      await refusal(
        programs.updateDraft(manager, A.id, managerDraft.program.id, {
          ...draft({ shopIds: [CEDAR1, CEDAR2] }),
          draftRevision: 1,
        } as never),
      ),
    ).toBe('forbidden');
    // The cashier cannot draft at all, and another retailer's owner cannot touch Retailer A.
    expect(
      await refusal(
        programs.createDraft(
          await as('synthetic-cashier-a', false),
          A.id,
          draft({ shopIds: [CEDAR1] }) as never,
        ),
      ),
    ).toBe('forbidden');
    expect(await refusal(programs.createDraft(await as('synthetic-owner-b'), A.id, draft() as never))).toBe(
      'forbidden',
    );
    expect(await refusal(programs.list(await as('synthetic-owner-b'), A.id))).toBe('forbidden');
    // The owner's writes need MFA.
    expect(
      await refusal(programs.publish(await as('synthetic-owner-a', false), A.id, managerDraft.program.id)),
    ).toBe('mfa_required');

    // The owner publishes the manager's draft: one immutable version 1, audited.
    const result = await programs.publish(owner, A.id, managerDraft.program.id);
    expect(result.program).toMatchObject({ status: 'published', phase: 'active', currentVersion: 1 });
    expect(result.versions).toEqual([expect.objectContaining({ version: 1, changeKind: 'publication' })]);
    // A repeated publication returns the published program and writes nothing new.
    const again = await programs.publish(owner, A.id, managerDraft.program.id);
    expect(again.versions).toHaveLength(1);
    const audits = await db
      .selectFrom('audit_events')
      .select('action')
      .where('action', '=', 'program.published')
      .execute();
    expect(audits).toHaveLength(1);
    // The manager sees programs at their shop only; the owner sees all.
    expect((await programs.list(manager, A.id)).programs.map((program) => program.id).sort()).toEqual(
      [managerDraft.program.id, ownDraft.program.id].sort(),
    );
    expect((await programs.list(owner, A.id)).programs).toHaveLength(2);
    // A stale draft revision is refused.
    expect(
      await refusal(
        programs.updateDraft(owner, A.id, ownDraft.program.id, { ...draft(), draftRevision: 7 } as never),
      ),
    ).toBe('draft_stale');
    // A published program cannot be edited as a draft.
    expect(
      await refusal(
        programs.updateDraft(owner, A.id, managerDraft.program.id, {
          ...draft({ shopIds: [CEDAR1] }),
          draftRevision: 1,
        } as never),
      ),
    ).toBe('program_published');
  });

  it('4. rejects cross-brand participating shops, in the service and in the database', async () => {
    await paidRetailerA();
    const owner = await as('synthetic-owner-a');
    const outcome = details(programs.createDraft(owner, A.id, draft({ shopIds: [CEDAR1, OLIVE1] }) as never));
    expect(await outcome).toEqual({ shopIds: [OLIVE1] });
    // Another retailer's shop is simply not in scope.
    expect(
      await refusal(programs.createDraft(owner, A.id, draft({ shopIds: [CEDAR1, HARBOR1] }) as never)),
    ).toBe('forbidden');
    // Even a direct insert cannot attach an Olive Crumb shop to a Cedar Cup program.
    const created = await programs.createDraft(owner, A.id, draft() as never);
    await expect(
      db
        .insertInto('program_shops')
        .values({ program_id: created.program.id, retailer_id: A.id, brand_id: CEDAR, shop_id: OLIVE1 })
        .execute(),
    ).rejects.toMatchObject({ constraint: 'program_shops_shop_fkey' });
  });

  it('requires verified contact details and verification before going live', async () => {
    await paidRetailerA();
    await db
      .updateTable('retailers')
      .set({ contact_email_verified_at: null, contact_email_verified_address: null })
      .where('id', '=', A.id)
      .execute();
    const owner = await as('synthetic-owner-a');
    const created = await programs.createDraft(owner, A.id, draft() as never);
    expect(await details(programs.publish(owner, A.id, created.program.id))).toEqual({
      emailVerified: false,
      mobileVerified: true,
    });

    // The contact email is confirmed with a one-time code; a wrong code counts an attempt.
    const challenge = await contact.start(owner, A.id);
    expect(challenge.sentTo).toBe('o***@example.invalid');
    const code = /\b(\d{6})\b/.exec(mailbox.sent.at(-1)?.text ?? '')?.[1] as string;
    expect(await refusal(contact.confirm(owner, A.id, code === '000000' ? '111111' : '000000'))).toBe(
      'invalid_code',
    );
    const stored = await db
      .selectFrom('contact_email_challenges')
      .selectAll()
      .where('id', '=', challenge.challengeId)
      .executeTakeFirstOrThrow();
    expect(stored.attempts).toBe(1);
    expect(stored.code_digest).not.toContain(code);
    await contact.confirm(owner, A.id, code);

    // A shop that is not yet verified blocks publication.
    await db
      .updateTable('shops')
      .set({ lifecycle_status: 'pending_verification' })
      .where('id', '=', CEDAR2)
      .execute();
    expect(await details(programs.publish(owner, A.id, created.program.id))).toEqual({
      businessApproved: true,
      brandApproved: true,
      unverifiedShopIds: [CEDAR2],
    });
    await db.updateTable('shops').set({ lifecycle_status: 'active' }).where('id', '=', CEDAR2).execute();
    expect((await programs.publish(owner, A.id, created.program.id)).program.status).toBe('published');
  });
});

describe('paid coverage, local cutoff and lifecycle', () => {
  it('5. rejects publication beyond confirmed paid coverage and shows the latest allowed end date', async () => {
    await paidRetailerA(1); // paid through July 1, 2027, 10:00 Beirut
    const owner = await as('synthetic-owner-a');
    const created = await programs.createDraft(owner, A.id, draft() as never);
    expect((await programs.get(owner, A.id, created.program.id)).maxEndDate).toBe('2027-06-30');
    expect(await refusal(programs.publish(owner, A.id, created.program.id))).toBe('beyond_paid_coverage');
    expect(await details(programs.publish(owner, A.id, created.program.id))).toEqual({
      maxEndDate: '2027-06-30',
    });
    // An expected future renewal does not count; the paid term's last day does.
    const fixed = await programs.updateDraft(owner, A.id, created.program.id, {
      ...draft({
        schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-06-30', endCutoff: '22:00' },
      }),
      draftRevision: 1,
    } as never);
    expect((await programs.publish(owner, A.id, fixed.program.id)).program.status).toBe('published');
    // A start date before today (in the program's zone) is refused.
    const old = await programs.createDraft(
      owner,
      A.id,
      draft({
        schedule: { timeZone: BEIRUT, startDate: '2027-05-31', endDate: '2027-06-20', endCutoff: '22:00' },
      }) as never,
    );
    expect(await refusal(programs.publish(owner, A.id, old.program.id))).toBe('start_in_past');
  });

  it('6. opens at local midnight and closes exactly at the published local cutoff (controlled clock)', async () => {
    await paidRetailerA();
    clock.set('2027-06-14T08:00:00.000Z');
    const program = await published({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-15', endDate: '2027-07-15', endCutoff: '22:00' },
    });
    const cashierA = async () =>
      (await cashier.tiles(await as('synthetic-cashier-a', false), CEDAR1)).tiles.map(
        (tile) => tile.programId,
      );
    expect(program.phase).toBe('scheduled');
    expect(await cashierA()).toEqual([]);
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'sale-early'))).toBe('program_not_active');

    clock.set(zonedToUtc('2027-06-15', '00:00', BEIRUT)); // 2027-06-14T21:00Z
    expect(await cashierA()).toEqual([program.id]);
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-first')).balance).toBe(1);

    const cutoff = zonedToUtc('2027-07-15', '22:00', BEIRUT); // 2027-07-15T19:00Z
    clock.set(new Date(cutoff.getTime() - 1)); // 21:59:59.999 local
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-last-minute')).balance).toBe(2);
    clock.set(cutoff);
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'sale-at-cutoff'))).toBe('program_not_active');
    expect(await cashierA()).toEqual([]);
    expect((await programs.get(await as('synthetic-owner-a'), A.id, program.id)).program.phase).toBe(
      'expired',
    );
    // A purchase made before the cutoff but posted after it is judged at its original time.
    const late = await earn(
      program.id,
      CUSTOMER_1,
      CEDAR1,
      'sale-posted-late',
      { itemCount: 1 },
      new Date(cutoff.getTime() - 60_000),
    );
    expect(late.balance).toBe(3);
  });

  it('13. expiry and the confirmation grace hold with the worker stopped', async () => {
    await paidRetailerA(1, 'automatic');
    const program = await published({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-06-30', endCutoff: '22:00' },
    });
    const paidThrough = (
      await db
        .selectFrom('subscriptions')
        .select('paid_through')
        .where('retailer_id', '=', A.id)
        .executeTakeFirstOrThrow()
    ).paid_through as Date;
    // An automatic renewal charge times out at the renewal date: grace for 72 hours.
    gateway.queueCharges('timeout_after');
    clock.set(paidThrough);
    await processDueRenewals(deps, 10);
    const tileStatus = async () => cashier.tiles(await as('synthetic-cashier-a', false), CEDAR1);
    clock.set(new Date(paidThrough.getTime() + 72 * HOUR_MS - 1));
    expect((await tileStatus()).operationalStatus).toBe('payment_pending');
    // No worker runs: at 72 hours benefits stop by the clock alone.
    clock.set(new Date(paidThrough.getTime() + 72 * HOUR_MS));
    const frozen = await tileStatus();
    expect(frozen.operationalStatus).toBe('frozen');
    expect(
      (
        await db
          .selectFrom('subscriptions')
          .select('status')
          .where('retailer_id', '=', A.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('renewal_pending_confirmation'); // the stored status is stale; effective entitlement decides
    const owner = await as('synthetic-owner-a');
    const other = await programs.createDraft(
      owner,
      A.id,
      draft({
        schedule: { timeZone: BEIRUT, startDate: '2027-07-05', endDate: '2027-07-20', endCutoff: '22:00' },
      }) as never,
    );
    expect(await refusal(programs.publish(owner, A.id, other.program.id))).toBe('subscription_frozen');
    expect(await refusal(programs.extend(owner, A.id, program.id, '2027-07-01'))).toBe('subscription_frozen');
  });

  it('a frozen subscription freezes tiles and earning; earned progress stays', async () => {
    await paidRetailerA(1);
    clock.set('2027-06-10T07:00:00.000Z');
    const program = await published({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-10', endDate: '2027-06-30', endCutoff: '22:00' },
    });
    await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-before-freeze', { itemCount: 4 });
    // A failed renewal inside the program window, as the worker records it.
    await db
      .updateTable('subscriptions')
      .set({ status: 'frozen', frozen_at: clock.now(), freeze_reason: 'renewal_failed' })
      .where('retailer_id', '=', A.id)
      .execute();
    const tiles = await cashier.tiles(await as('synthetic-cashier-a', false), CEDAR1);
    expect(tiles.tiles.map((tile) => tile.status)).toEqual(['frozen']);
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'sale-while-frozen'))).toBe(
      'earning_not_allowed',
    );
    expect(
      (
        await db
          .selectFrom('program_progress')
          .select('balance')
          .where('program_id', '=', program.id)
          .executeTakeFirstOrThrow()
      ).balance,
    ).toBe('4'); // bigint, read as exact text
  });
});

describe('extension, corrections and immutability', () => {
  it('7-8. extends a live program without losing progress or duplicating awards; never shortens or reopens', async () => {
    await paidRetailerA(12);
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 3, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    const owner = await as('synthetic-owner-a');
    for (const ref of ['s1', 's2', 's3']) await earn(program.id, CUSTOMER_1, CEDAR1, ref);
    expect(
      (await db.selectFrom('program_rewards').selectAll().where('program_id', '=', program.id).execute())
        .length,
    ).toBe(1);

    const preview = await programs.previewExtension(owner, A.id, program.id, '2027-08-31');
    expect(preview).toMatchObject({
      previousEndDate: '2027-07-15',
      newEndDate: '2027-08-31',
      outcome: 'extend',
    });
    expect(preview.previousEndsAt).toBe('2027-07-15T19:00:00.000Z');
    expect(preview.newEndsAt).toBe('2027-08-31T19:00:00.000Z');

    // Two concurrent identical requests and a repeat: one new version.
    const [first, second] = await Promise.all([
      programs.extend(owner, A.id, program.id, '2027-08-31'),
      programs.extend(owner, A.id, program.id, '2027-08-31'),
    ]);
    expect([first.extended, second.extended].sort()).toEqual([false, true]);
    const repeat = await programs.extend(owner, A.id, program.id, '2027-08-31');
    expect(repeat.extended).toBe(false);
    expect(repeat.program).toMatchObject({
      id: program.id,
      currentVersion: 2,
      endsAt: '2027-08-31T19:00:00.000Z',
    });
    expect(repeat.versions.map((version) => version.changeKind)).toEqual(['publication', 'extension']);
    // Progress, the reward and the one-reward rule are untouched; earning continues after the old end.
    clock.set('2027-07-20T07:00:00.000Z');
    const after = await earn(program.id, CUSTOMER_1, CEDAR1, 's4');
    expect(after).toMatchObject({ balance: 4, completedNow: false });
    expect(
      (await db.selectFrom('program_rewards').selectAll().where('program_id', '=', program.id).execute())
        .length,
    ).toBe(1);
    // The required events are recorded for the later notification and expiry consumers.
    const events = await db
      .selectFrom('outbox')
      .select(['topic', 'payload'])
      .where('topic', 'in', ['program.lifecycle', 'program.expiry_rescheduled'])
      .execute();
    expect(events.map((event) => event.topic).sort()).toEqual([
      'program.expiry_rescheduled',
      'program.lifecycle',
      'program.lifecycle',
    ]);

    // Never shorter, never beyond paid coverage, never reopened. (A new session after the clock moved.)
    const later = await as('synthetic-owner-a');
    expect(await refusal(programs.extend(later, A.id, program.id, '2027-08-30'))).toBe(
      'shortening_not_allowed',
    );
    expect(await refusal(programs.extend(later, A.id, program.id, '2028-07-15'))).toBe(
      'beyond_paid_coverage',
    );
    clock.set('2027-09-01T07:00:00.000Z');
    expect(
      await refusal(programs.extend(await as('synthetic-owner-a'), A.id, program.id, '2027-09-30')),
    ).toBe('program_expired');
    // The database refuses a shortening even from a direct write.
    await expect(
      db
        .updateTable('programs')
        .set({ ends_at: new Date('2027-08-01T00:00:00Z') })
        .where('id', '=', program.id)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'programs_never_shortened' });
  });

  it('allows content corrections as new versions; earning terms and shops stay fixed', async () => {
    await paidRetailerA();
    const program = await published();
    const owner = await as('synthetic-owner-a');
    const corrected = await programs.correct(owner, A.id, program.id, {
      name: 'Christmas Royale',
      reason: 'Typo in the name',
    } as never);
    expect(corrected.program.terms.name).toBe('Christmas Royale');
    expect(corrected.versions.map((version) => version.changeKind)).toEqual([
      'publication',
      'content_correction',
    ]);
    await expect(
      db.updateTable('programs').set({ threshold: 5 }).where('id', '=', program.id).execute(),
    ).rejects.toMatchObject({ constraint: 'programs_published_terms_immutable' });
    await expect(
      db.deleteFrom('program_shops').where('program_id', '=', program.id).execute(),
    ).rejects.toMatchObject({ constraint: 'program_shops_published_fixed' });
    await expect(
      db
        .updateTable('program_versions')
        .set({ reason: 'rewrite' })
        .where('program_id', '=', program.id)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'program_versions_append_only' });
  });
});

describe('ledger and derived progress', () => {
  it('10. ledger entries and derived progress reconcile after earns, reversals and adjustments', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 2, qualifyingItem: 'Coffee cup' },
    });
    const shared = await published({
      name: 'Points club',
      shopIds: [CEDAR1],
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    });
    const a = await earn(program.id, CUSTOMER_1, CEDAR1, 'r1', { itemCount: 3 });
    expect(a).toMatchObject({ quantity: 6, balance: 6, duplicate: false });
    await earn(program.id, CUSTOMER_1, CEDAR2, 'r2', { itemCount: 1 }); // the other Cedar Cup shop counts too
    await earn(shared.id, CUSTOMER_1, CEDAR1, 'r1', { spendMinor: 1_299, currency: 'USD' }); // same sale, other program
    const reversal = await db.transaction().execute((trx) =>
      reverseEntry(trx, clock.now(), {
        entryId: a.entryId,
        quantity: 2,
        sourceKind: 'sale',
        sourceRef: 'return-1',
        reason: 'One cup returned',
        actorUserId: OWNER_A,
      }),
    );
    expect(reversal.balance).toBe(6);
    // The same return is recorded once; more than what remains is refused.
    await db.transaction().execute((trx) =>
      reverseEntry(trx, clock.now(), {
        entryId: a.entryId,
        quantity: 2,
        sourceKind: 'sale',
        sourceRef: 'return-1',
        reason: 'One cup returned',
        actorUserId: OWNER_A,
      }),
    );
    expect(
      await refusal(
        db.transaction().execute((trx) =>
          reverseEntry(trx, clock.now(), {
            entryId: a.entryId,
            quantity: 5,
            sourceKind: 'sale',
            sourceRef: 'return-2',
            reason: 'Too much',
            actorUserId: OWNER_A,
          }),
        ),
      ),
    ).toBe('reversal_exceeds_entry');
    await db.transaction().execute((trx) =>
      adjustProgress(trx, clock.now(), {
        programId: program.id,
        customerId: CUSTOMER_1,
        shopId: CEDAR1,
        quantity: -1,
        sourceRef: 'fix-1',
        reason: 'Cashier double entry',
        actorUserId: OWNER_A,
      }),
    );
    expect(
      await refusal(
        db.transaction().execute((trx) =>
          adjustProgress(trx, clock.now(), {
            programId: program.id,
            customerId: CUSTOMER_1,
            shopId: CEDAR1,
            quantity: -50,
            sourceRef: 'fix-2',
            reason: 'Too much',
            actorUserId: OWNER_A,
          }),
        ),
      ),
    ).toBe('balance_negative');
    const progress = await db
      .selectFrom('program_progress')
      .selectAll()
      .where('program_id', '=', program.id)
      .executeTakeFirstOrThrow();
    expect(progress.balance).toBe('5'); // 6 + 2 - 2 - 1 (bigint, read as exact text)
    expect(await reconcileProgress(db)).toEqual([]);
    // History is never edited.
    await expect(
      db.updateTable('ledger_entries').set({ quantity: 100 }).where('id', '=', a.entryId).execute(),
    ).rejects.toMatchObject({
      constraint: 'ledger_entries_append_only',
    });
    // A reconciliation check detects a progress row that drifted from the ledger.
    await db
      .updateTable('program_progress')
      .set({ balance: 99 })
      .where('program_id', '=', program.id)
      .execute();
    expect(await reconcileProgress(db, program.id)).toEqual([
      expect.objectContaining({
        programId: program.id,
        customerId: CUSTOMER_1,
        balance: '99',
        ledgerSum: '5',
      }),
    ]);
  });

  it('11. duplicate and concurrent earning never duplicates progress or completion', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    // The same sale five times at once: one entry.
    const same = await Promise.all(
      Array.from({ length: 5 }, () => earn(program.id, CUSTOMER_1, CEDAR1, 'sale-x', { itemCount: 2 })),
    );
    expect(same.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(new Set(same.map((result) => result.entryId)).size).toBe(1);
    // A sale credited to one customer cannot be claimed by another.
    expect(await refusal(earn(program.id, CUSTOMER_2, CEDAR1, 'sale-x', { itemCount: 2 }))).toBe(
      'source_already_credited',
    );
    // Twelve different sales at once cross the threshold: exact balance, one completion, one reward.
    const many = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        earn(program.id, CUSTOMER_1, index % 2 ? CEDAR1 : CEDAR2, `sale-${index}`),
      ),
    );
    expect(many.filter((result) => result.completedNow)).toHaveLength(1);
    const progress = await db
      .selectFrom('program_progress')
      .selectAll()
      .where('program_id', '=', program.id)
      .executeTakeFirstOrThrow();
    expect(progress.balance).toBe('14');
    expect(progress.entry_count).toBe(13);
    expect(progress.completed_at).not.toBeNull();
    expect(
      await db.selectFrom('program_rewards').selectAll().where('program_id', '=', program.id).execute(),
    ).toHaveLength(1);
    expect(
      await db.selectFrom('outbox').select('id').where('topic', '=', 'loyalty.reward_earned').execute(),
    ).toHaveLength(1);
    expect(await reconcileProgress(db, program.id)).toEqual([]);
  });

  it('keeps unrelated brands and programs apart (LED-01 foundation)', async () => {
    await paidRetailerA();
    const dior = await published({ name: 'Cedar card' });
    const guerlain = await published({ name: 'Olive card', brandId: OLIVE, shopIds: [OLIVE1] });
    await earn(dior.id, CUSTOMER_1, CEDAR1, 'a');
    await earn(dior.id, CUSTOMER_1, CEDAR2, 'b');
    await earn(guerlain.id, CUSTOMER_1, OLIVE1, 'c');
    // Olive Crumb's shop cannot earn in the Cedar Cup program, and the reverse.
    expect(await refusal(earn(dior.id, CUSTOMER_1, OLIVE1, 'd'))).toBe('shop_not_participating');
    const balances = await db
      .selectFrom('program_progress')
      .select(['program_id', 'balance'])
      .where('customer_id', '=', CUSTOMER_1)
      .execute();
    expect(Object.fromEntries(balances.map((row) => [row.program_id, Number(row.balance)]))).toEqual({
      [dior.id]: 2,
      [guerlain.id]: 1,
    });
  });
});

describe('cashier tiles and the sharing/exclusive preview', () => {
  it('12. cashier tiles show only authorized, currently available programs', async () => {
    await paidRetailerA();
    const owner = await as('synthetic-owner-a');
    const live = await published({ name: 'Live at shop 1', shopIds: [CEDAR1] });
    await published({ name: 'Shop 2 only', shopIds: [CEDAR2] });
    await programs.createDraft(owner, A.id, draft({ name: 'Draft only', shopIds: [CEDAR1] }) as never);
    await published({
      name: 'Starts later',
      shopIds: [CEDAR1],
      schedule: { timeZone: BEIRUT, startDate: '2027-06-20', endDate: '2027-07-15', endCutoff: '22:00' },
    });
    const cashierA = await as('synthetic-cashier-a', false);
    const tiles = await cashier.tiles(cashierA, CEDAR1);
    expect(tiles.tiles.map((tile) => [tile.name, tile.status])).toEqual([['Live at shop 1', 'available']]);
    expect(tiles.tiles[0]).toMatchObject({
      programId: live.id,
      earning: { mechanic: 'stamps' },
      reward: { description: 'Free coffee' },
    });
    // Not assigned at Olive Crumb; never another retailer's shop; owners are not cashiers.
    expect(await refusal(cashier.tiles(cashierA, OLIVE1))).toBe('forbidden');
    expect(await refusal(cashier.tiles(cashierA, HARBOR1))).toBe('forbidden');
    expect(await refusal(cashier.tiles(await as('synthetic-cashier-b', false), CEDAR1))).toBe('forbidden');
    // Revoking the assignment denies the next request.
    await db
      .updateTable('role_assignments')
      .set({
        status: 'revoked',
        revoked_at: clock.now(),
        revoked_by: OWNER_A,
        revoke_reason: 'Left the shop',
      })
      .where('user_id', '=', SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId)
      .where('shop_id', '=', CEDAR1)
      .execute();
    expect(await refusal(cashier.tiles(cashierA, CEDAR1))).toBe('forbidden');
  });

  it('9. three programs: sharing A and B, exclusive C offer A+B or C alone', async () => {
    await paidRetailerA();
    const a = await published({ name: 'A sharing' });
    const b = await published({
      name: 'B sharing',
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 2 },
    });
    const c = await published({ name: 'C exclusive', sharing: 'exclusive' });
    const manager = await as('synthetic-manager-a', false);
    const preview = await cashier.selectionPreview(manager, CEDAR1, {
      currency: 'USD',
      programs: [
        { programId: a.id, itemCount: 2 },
        { programId: b.id, eligibleSpendMinor: 1_050 },
        { programId: c.id, itemCount: 2 },
      ],
    });
    expect(preview.automatic).toBe(false);
    expect(
      preview.options.map((option) => [option.kind, option.programs.map((program) => program.name).sort()]),
    ).toEqual([
      ['sharing_set', ['A sharing', 'B sharing']],
      ['exclusive', ['C exclusive']],
    ]);
    const credited = Object.fromEntries(
      preview.options.flatMap((option) =>
        option.programs.map((program) => [program.programId, program.quantity]),
      ),
    );
    expect(credited).toEqual({ [a.id]: 2, [b.id]: 20, [c.id]: 2 });
    // Missing spend leaves B out with a reason; nothing is combined across programs.
    const items = {
      programs: [
        { programId: a.id, itemCount: 1 },
        { programId: c.id, itemCount: 1 },
      ],
    };
    const noSpend = await cashier.selectionPreview(manager, CEDAR1, items);
    expect(noSpend.excluded).toEqual([expect.objectContaining({ programId: b.id, reason: 'missing_spend' })]);
    // All sharing: automatic. Frozen: nothing to offer.
    await db
      .updateTable('subscriptions')
      .set({ status: 'frozen', frozen_at: clock.now(), freeze_reason: 'renewal_failed' })
      .where('retailer_id', '=', A.id)
      .execute();
    const frozen = await cashier.selectionPreview(manager, CEDAR1, items);
    expect(frozen.options).toEqual([]);
    expect(new Set(frozen.excluded.map((entry) => entry.reason))).toEqual(new Set(['subscription_inactive']));
  });
});
