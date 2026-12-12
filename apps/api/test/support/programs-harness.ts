import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  commitQuote,
  createQuote,
  payInvoice,
  processWebhookEvents,
  receiveWebhook,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import { FakeClock, InMemoryMailbox } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import { FakeIdentityProvider } from '../../src/auth/identity-provider.js';
import { SessionService, type Principal } from '../../src/auth/session.service.js';
import { AuthorizationService } from '../../src/authorization/authorization.service.js';
import { VerificationCodeKeyring } from '../../src/identity/code-keys.js';
import { IdentityService } from '../../src/identity/identity.service.js';
import { CashierProgramsService } from '../../src/loyalty/cashier.service.js';
import { ContactEmailService } from '../../src/loyalty/contact-email.service.js';
import { LedgerRefusal, recordEarning } from '../../src/loyalty/ledger.js';
import { ProgramsService } from '../../src/loyalty/programs.service.js';
import { TEST_CODE_KEYS, resetTestDatabase, testPool } from '../../../../tests/support/integration.js';

/**
 * Shared setup for the phase 03 program and ledger suites: real PostgreSQL, a fake clock, the
 * local fake gateway and the seeded synthetic tenants (Retailer A: Cedar Cup shops 1 and 2, Olive
 * Crumb shop 1; Retailer B: Harbor Pages). Synthetic data only.
 */
export const A = SYNTHETIC_TENANTS.retailerA;
export const B = SYNTHETIC_TENANTS.retailerB;
export const CEDAR = A.brands.cedarCup.id;
export const OLIVE = A.brands.oliveCrumb.id;
export const CEDAR1 = A.brands.cedarCup.shops.one.id;
export const CEDAR2 = A.brands.cedarCup.shops.two.id;
export const OLIVE1 = A.brands.oliveCrumb.shops.one.id;
export const HARBOR1 = B.brands.harborPages.shops.one.id;
export const OWNER_A = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
export const REVIEWER = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;
export const CUSTOMER_1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
export const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
export const BEIRUT = 'Asia/Beirut';
const SECRET = 'synthetic-test-only-webhook-secret-p03';

export interface Harness {
  db: Kysely<Database>;
  clock: FakeClock;
  sessions: SessionService;
  programs: ProgramsService;
  cashier: CashierProgramsService;
  contact: ContactEmailService;
  mailbox: InMemoryMailbox;
  gateway: FakePaymentGateway;
  deps: BillingDeps;
}

export function createHarness(poolSize = 12) {
  const pool = testPool(poolSize);
  const db: Kysely<Database> = createDb(pool);
  const h = { db } as Harness;
  let identities: IdentityService;
  let provider: FakeIdentityProvider;

  async function reset(start = '2027-06-01T07:00:00.000Z') {
    await resetTestDatabase(pool);
    h.clock = new FakeClock(start);
    h.sessions = new SessionService(db, h.clock, 'fake');
    identities = new IdentityService(db, h.clock, h.sessions);
    provider = new FakeIdentityProvider('test', h.clock);
    const authz = new AuthorizationService(db);
    h.programs = new ProgramsService(db, h.clock, authz, h.sessions);
    h.cashier = new CashierProgramsService(db, h.clock, authz);
    h.mailbox = new InMemoryMailbox(h.clock, 'test');
    h.contact = new ContactEmailService(
      db,
      h.clock,
      authz,
      h.sessions,
      h.mailbox,
      VerificationCodeKeyring.parse(TEST_CODE_KEYS, 'test'),
    );
    h.gateway = new FakePaymentGateway(
      await mkdtemp(join(tmpdir(), 'tornaki-p03-gw-')),
      h.clock,
      'test',
      SECRET,
    );
    h.deps = {
      db,
      clock: h.clock,
      gateway: h.gateway,
      settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true },
    };
  }

  /** A fresh session for a seeded persona, at the current fake time (MFA verified when asked). */
  async function as(persona: keyof typeof SYNTHETIC_PERSONAS, mfa = true): Promise<Principal> {
    const verified = await provider.verify(['fake', persona].join('-'));
    if (!verified.ok) throw new Error(persona);
    const outcome = await identities.signIn(verified.identity, 'web');
    if (!outcome.ok) throw new Error(outcome.code);
    if (mfa) await h.sessions.markMfaVerified(outcome.session.sessionId);
    const result = await h.sessions.authenticate(outcome.session.accessToken as string);
    if (!result.ok) throw new Error(result.code);
    return result.principal;
  }

  async function payByCard(retailerId: string, invoiceId: string) {
    const start = await payInvoice(h.deps, { actorUserId: OWNER_A, retailerId, invoiceId });
    if (start.status === 'succeeded') return;
    const { provider_reference: reference } = await db
      .selectFrom('payment_attempts')
      .select('provider_reference')
      .where('id', '=', start.attemptId)
      .executeTakeFirstOrThrow();
    h.gateway.completeCheckout(reference as string, 'pay');
    const event = h.gateway.signedEvent(reference as string, 'payment.succeeded');
    await receiveWebhook(h.deps, Buffer.from(event.body), event.headers);
    await processWebhookEvents(h.deps);
  }

  /**
   * Retailer A, verified and paid: a plan and term paid through the fake gateway, two add-on
   * shops, all three shops bound to paid slots, business and brand cases approved, contact email
   * confirmed and the owner's mobile number verified.
   */
  async function paidRetailerA(term: 1 | 3 | 12 = 12, mode: 'automatic' | 'manual' = 'manual') {
    await db
      .updateTable('retailers')
      .set({ country_code: 'LB', billing_email: 'owner-a@example.invalid', registered_at: h.clock.now() })
      .where('id', '=', A.id)
      .execute();
    await selectPlan(h.deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      plan: 'basic',
      term,
      renewalMode: mode,
    });
    const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, h.deps, A.id))) as string;
    await payByCard(A.id, invoiceId);
    const quote = await createQuote(h.deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      kind: 'addon',
      count: 2,
    });
    const committed = await commitQuote(h.deps, {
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
    // The seeded shops predate shops.activated_at (0004); record their verification and
    // activation now, as the review service does, so historical shop coverage has its evidence.
    await db
      .updateTable('shops')
      .set({ lifecycle_status: 'active', activated_at: h.clock.now() })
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
          created_at: h.clock.now(),
          decided_at: h.clock.now(),
          decided_by: REVIEWER,
        })
        .execute();
    }
    await db
      .updateTable('retailers')
      .set({
        contact_email_verified_at: h.clock.now(),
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
        verified_at: h.clock.now(),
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
    const created = await h.programs.createDraft(owner, A.id, draft(overrides) as never);
    const done = await h.programs.publish(owner, A.id, created.program.id);
    return done.program;
  }

  const earn = (
    programId: string,
    customerId: string,
    shopId: string,
    ref: string,
    inputs: Record<string, unknown> = { itemCount: 1 },
    occurredAt = h.clock.now(),
  ) =>
    db.transaction().execute((trx) =>
      recordEarning(trx, h.clock.now(), {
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

  return { h, db, pool, reset, as, payByCard, paidRetailerA, draft, published, earn };
}

/** The stable error code of a refusal (API error, ledger refusal or billing error). */
export async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LedgerRefusal) return error.code;
    const body = (error as HttpException).getResponse?.() as { code?: string } | undefined;
    if (body?.code) return body.code;
    const code =
      (error as { code?: string; constraint?: string }).constraint ?? (error as { code?: string }).code;
    if (code) return code;
    throw error;
  }
  throw new Error('expected a refusal');
}

export async function details(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error) {
    return ((error as HttpException).getResponse() as { details?: Record<string, unknown> }).details ?? {};
  }
  throw new Error('expected a refusal');
}
