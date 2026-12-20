import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  payInvoice,
  processWebhookEvents,
  receiveWebhook,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import {
  SYNTHETIC_PERSONAS,
  SYNTHETIC_TENANTS,
  assertDisposableDatabase,
  createDb,
  createPool,
  type Database,
} from '@tornaki/db';
import { addLocalDays, localDateOf } from '@tornaki/domain';
import { SystemClock, appEnvSchema, type AppEnv } from '@tornaki/platform';
import { SessionService } from '../auth/session.service.js';
import { AuthorizationService } from '../authorization/authorization.service.js';
import { ProgramsService } from '../loyalty/programs.service.js';

/**
 * Phase 04 demonstration data (docs/operations/local-development.md, checkout demonstration), for
 * local and test databases only (the disposable-database guard refuses anything else). It never
 * runs in the API process and adds no endpoint: synthetic offers come only from here and from test
 * fixtures (owner decision 41, D1).
 *
 * Synthetic Retailer B (Harbor Pages Shop 1) becomes a verified retailer paid through the local fake
 * gateway (settled in-process, nothing leaves the machine), with three published Basic programs
 * (an item stamp card, a visit card and an exclusive spend target), one synthetic capped offer,
 * Synthetic Owner B's number verified, and, with --record-outage, a recorded platform outage that
 * just ended (after the programs' publication). Idempotent: each part is skipped when present.
 */
const B = SYNTHETIC_TENANTS.retailerB;
export const DEMO_SHOP = B.brands.harborPages.shops.one.id;
const BRAND = B.brands.harborPages.id;
const OWNER_B = SYNTHETIC_PERSONAS['synthetic-owner-b'].userId;
const REVIEWER = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;
const ZONE = 'Asia/Beirut';
const SECRET = 'synthetic-demo-only-webhook-secret-0001';

export interface DemoSummary {
  shopId: string;
  programs: { id: string; name: string }[];
  offerId: string;
  /** Recorded only on request (`--record-outage`), once the programs are older than the window. */
  outage: { startedAt: string; restoredAt: string } | null;
}

async function paidRetailerB(db: Kysely<Database>, clock: SystemClock) {
  const existing = await db
    .selectFrom('subscriptions')
    .select('id')
    .where('retailer_id', '=', B.id)
    .executeTakeFirst();
  if (existing) return;
  const gateway = new FakePaymentGateway(
    mkdtempSync(join(tmpdir(), 'tornaki-demo-gw-')),
    clock,
    'test',
    SECRET,
  );
  const deps: BillingDeps = { db, clock, gateway, settings: DEFAULT_SETTINGS };
  await db
    .updateTable('retailers')
    .set({ country_code: 'LB', billing_email: 'owner-b@example.invalid', registered_at: clock.now() })
    .where('id', '=', B.id)
    .execute();
  await selectPlan(deps, {
    actorUserId: OWNER_B,
    retailerId: B.id,
    plan: 'platinum',
    term: 12,
    renewalMode: 'manual',
  });
  const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, B.id))) as string;
  const start = await payInvoice(deps, { actorUserId: OWNER_B, retailerId: B.id, invoiceId });
  if (start.status !== 'succeeded') {
    const row = await db
      .selectFrom('payment_attempts')
      .select('provider_reference')
      .where('id', '=', start.attemptId)
      .executeTakeFirstOrThrow();
    gateway.completeCheckout(row.provider_reference as string, 'pay');
    const event = gateway.signedEvent(row.provider_reference as string, 'payment.succeeded');
    await receiveWebhook(deps, Buffer.from(event.body), event.headers);
    await processWebhookEvents(deps);
  }
  await db
    .updateTable('subscription_slots')
    .set({ shop_id: DEMO_SHOP })
    .where('retailer_id', '=', B.id)
    .where('kind', '=', 'included')
    .execute();
  await db
    .updateTable('shops')
    .set({ lifecycle_status: 'active', activated_at: clock.now() })
    .where('id', '=', DEMO_SHOP)
    .execute();
  for (const [subject, brandId] of [
    ['business', null],
    ['brand', BRAND],
  ] as const) {
    await db
      .insertInto('verification_cases')
      .values({
        retailer_id: B.id,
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
      contact_email_verified_address: 'owner-b@example.invalid',
    })
    .where('id', '=', B.id)
    .execute();
  await db
    .insertInto('verified_phones')
    .values({
      user_id: OWNER_B,
      e164: '+12025550130',
      verified_via: 'whatsapp_code',
      verified_at: clock.now(),
    })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}

async function programsB(db: Kysely<Database>, clock: SystemClock) {
  const existing = await db
    .selectFrom('programs')
    .select(['id', 'name'])
    .where('retailer_id', '=', B.id)
    .where('status', '=', 'published')
    .orderBy('name')
    .execute();
  if (existing.length > 0) return existing;
  const sessions = new SessionService(db, clock, 'fake');
  const issued = await sessions.issue({
    userId: OWNER_B,
    identityId: null,
    clientKind: 'web',
    authenticatedAt: clock.now(),
  });
  await sessions.markMfaVerified(issued.sessionId);
  const auth = await sessions.authenticate(issued.accessToken);
  if (!auth.ok) throw new Error('demo owner session');
  const programs = new ProgramsService(db, clock, new AuthorizationService(db), sessions);
  const today = localDateOf(clock.now(), ZONE);
  const base = {
    brandId: BRAND,
    shopIds: [DEMO_SHOP],
    description: 'Synthetic demonstration program.',
    returnPolicy: 'honor_until_deadline' as const,
    schedule: { timeZone: ZONE, startDate: today, endDate: addLocalDays(today, 60), endCutoff: '22:00' },
  };
  const drafts = [
    {
      ...base,
      name: 'Harbor coffee card',
      emblem: 'cup' as const,
      earning: { mechanic: 'stamps' as const, threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
      reward: { kind: 'item' as const, description: 'Free coffee' },
      sharing: 'sharing' as const,
    },
    {
      ...base,
      name: 'Harbor visits',
      emblem: 'star' as const,
      earning: { mechanic: 'visits' as const, threshold: 5, currency: 'USD' as const, minSpendMinor: 500 },
      reward: { kind: 'item' as const, description: 'Free pastry' },
      sharing: 'sharing' as const,
    },
    {
      ...base,
      name: 'Harbor points',
      emblem: 'book' as const,
      earning: {
        mechanic: 'points' as const,
        threshold: 100,
        currency: 'USD' as const,
        unitMinor: 100,
        pointsPerUnit: 1,
      },
      reward: { kind: 'item' as const, description: 'Book voucher' },
      sharing: 'exclusive' as const,
    },
  ];
  const published = [];
  for (const draft of drafts) {
    const created = await programs.createDraft(auth.principal, B.id, draft as never);
    const done = await programs.publish(auth.principal, B.id, created.program.id);
    published.push({ id: done.program.id, name: draft.name });
  }
  return published;
}

async function offerB(db: Kysely<Database>, clock: SystemClock): Promise<string> {
  const existing = await db
    .selectFrom('offers')
    .select('id')
    .where('retailer_id', '=', B.id)
    .where('is_synthetic', '=', true)
    .where('ends_at', '>', clock.now())
    .executeTakeFirst();
  if (existing) return existing.id;
  const now = clock.now();
  const offer = await db
    .insertInto('offers')
    .values({
      retailer_id: B.id,
      brand_id: BRAND,
      title: 'Synthetic first coffee',
      kind: 'capped',
      value_minor: 350,
      currency: 'USD',
      earns_loyalty: true,
      once_per_number: true,
      starts_at: now,
      ends_at: new Date(now.getTime() + 30 * 24 * 3600_000),
      global_cap: 3,
      global_remaining: 3,
      is_synthetic: true,
      created_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('offer_branch_allocations')
    .values({ offer_id: offer.id, retailer_id: B.id, shop_id: DEMO_SHOP, allocated: 3, remaining: 3 })
    .execute();
  return offer.id;
}

/**
 * A recorded outage that has just ended: it starts after the programs were published (a purchase
 * before publication earns nothing) and at most 15 minutes ago, and ended a few seconds ago, so a
 * purchase inside it can be claimed now. Null when the programs were published too recently.
 */
export async function recordDemoOutage(db: Kysely<Database>, now = new Date()) {
  const published = await db
    .selectFrom('programs')
    .select((eb) => eb.fn.max('published_at').as('latest'))
    .where('retailer_id', '=', B.id)
    .executeTakeFirst();
  const latest = published?.latest ? new Date(published.latest as unknown as string).getTime() : 0;
  const startedAt = new Date(Math.max(now.getTime() - 15 * 60_000, latest + 1_000));
  const restoredAt = new Date(now.getTime() - 2_000);
  if (restoredAt.getTime() - startedAt.getTime() < 6_000) return null;
  return db
    .insertInto('service_outages')
    .values({
      started_at: startedAt,
      restored_at: restoredAt,
      note: 'Synthetic demonstration outage',
      is_synthetic: true,
      created_at: now,
    })
    .returning(['started_at', 'restored_at'])
    .executeTakeFirstOrThrow();
}

export async function prepareCheckoutDemo(
  db: Kysely<Database>,
  options: { recordOutage?: boolean } = {},
): Promise<DemoSummary> {
  const clock = new SystemClock();
  await paidRetailerB(db, clock);
  // The demonstration shop's POS can suspend a bill, so parking can be shown (owner decision 42).
  await db.updateTable('shops').set({ pos_parking: 'supported' }).where('id', '=', DEMO_SHOP).execute();
  const programs = await programsB(db, clock);
  const offerId = await offerB(db, clock);
  const window = options.recordOutage ? await recordDemoOutage(db, clock.now()) : null;
  return {
    shopId: DEMO_SHOP,
    programs,
    offerId,
    outage: window
      ? { startedAt: window.started_at.toISOString(), restoredAt: window.restored_at.toISOString() }
      : null,
  };
}

/** `node apps/api/dist/demo/checkout-demo.js` with APP_ENV=local (or test) and DATABASE_URL. */
async function main() {
  const appEnv: AppEnv = appEnvSchema.parse(process.env.APP_ENV ?? 'local');
  const pool = createPool({
    connectionString: process.env.DATABASE_URL ?? '',
    max: 4,
    applicationName: 'tornaki-demo',
  });
  try {
    await assertDisposableDatabase(pool, appEnv, 'prepare the checkout demonstration');
    const summary = await prepareCheckoutDemo(createDb(pool), {
      recordOutage: process.argv.includes('--record-outage'),
    });
    console.log(JSON.stringify({ event: 'checkout_demo_ready', ...summary }, null, 2));
  } finally {
    await pool.end().catch(() => undefined);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main();
}
