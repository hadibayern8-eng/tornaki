#!/usr/bin/env node
// Synthetic state for the decision 52 Android emulator evidence (apps/mobile/e2e/phase05/*-p52*.yaml),
// prepared through the local API exactly as the app, the cashier and the manager send it, on a disposable
// local database. Synthetic people and data only; local fakes only.
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase05-corrections-setup.mjs http://127.0.0.1:4200
//
// Prepares: Retailer B paid with its demonstration programs, and a "Harbor pause card" (return policy
// pause_until_requalified). Synthetic Customer 1: a Harbor coffee card reward ready to collect whose upheld
// complaint window (7 days) ends before the program (the pickup notice must show the program's end), 30
// earlier notices, and a pause-card reward whose reported handover a return then paused. Synthetic
// Customer 2: a handover review A answered "not received" and a newer review B still waiting. Prints the IDs.
import { createDb, createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../apps/api/dist/demo/checkout-demo.js';
import { SessionService } from '../../apps/api/dist/auth/session.service.js';
import { AuthorizationService } from '../../apps/api/dist/authorization/authorization.service.js';
import { ProgramsService } from '../../apps/api/dist/loyalty/programs.service.js';
import { addLocalDays, localDateOf } from '../../packages/domain/dist/index.js';
import { SystemClock } from '../../packages/platform/dist/index.js';

const API = process.argv[2] ?? 'http://127.0.0.1:4200';
const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 3, applicationName: 'p52-setup' });
const db = createDb(pool);
const clock = new SystemClock();
let n = 0;
const key = () => `p52-setup-${Date.now().toString(36)}-${(n += 1)}`;

async function as(persona) {
  const signedIn = await fetch(`${API}/v1/auth/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ credential: `fake-${persona}`, client: 'mobile' }),
  });
  const { accessToken } = await signedIn.json();
  return async (method, path, body) => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        'idempotency-key': key(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${text}`);
    return text ? JSON.parse(text) : {};
  };
}

try {
  const demo = await prepareCheckoutDemo(db);
  const coffee = demo.programs.find((program) => program.name === 'Harbor coffee card').id;
  // A pause-policy card through the programs service, as the demonstration publishes its own.
  const owner = SYNTHETIC_PERSONAS['synthetic-owner-b'].userId;
  const sessions = new SessionService(db, clock, 'fake');
  const issued = await sessions.issue({
    userId: owner,
    identityId: null,
    clientKind: 'web',
    authenticatedAt: clock.now(),
  });
  await sessions.markMfaVerified(issued.sessionId);
  const auth = await sessions.authenticate(issued.accessToken);
  const programs = new ProgramsService(db, clock, new AuthorizationService(db), sessions);
  const today = localDateOf(clock.now(), 'Asia/Beirut');
  const retailerId = (await pool.query('SELECT retailer_id FROM shops WHERE id = $1', [DEMO_SHOP])).rows[0]
    .retailer_id;
  const draft = await programs.createDraft(auth.principal, retailerId, {
    brandId: (await pool.query('SELECT brand_id FROM shops WHERE id = $1', [DEMO_SHOP])).rows[0].brand_id,
    shopIds: [DEMO_SHOP],
    name: 'Harbor pause card',
    description: 'Synthetic pause-policy program.',
    emblem: 'star',
    earning: { mechanic: 'stamps', threshold: 5, stampsPerItem: 1, qualifyingItem: 'Muffin' },
    reward: { kind: 'item', description: 'Free muffin' },
    sharing: 'sharing',
    returnPolicy: 'pause_until_requalified',
    schedule: {
      timeZone: 'Asia/Beirut',
      startDate: today,
      endDate: addLocalDays(today, 60),
      endCutoff: '22:00',
    },
  });
  const pause = (await programs.publish(auth.principal, retailerId, draft.program.id)).program.id;

  const cashier = await as('synthetic-cashier-b');
  await cashier('POST', `/v1/shops/${DEMO_SHOP}/shift`);
  const buy = async (persona, items) => {
    const customer = await as(persona);
    const { sale, qr } = await cashier('POST', `/v1/shops/${DEMO_SHOP}/sales`, { programs: items });
    const scan = await fetch(`${API}/v1/claims/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ qrToken: qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3) }),
    });
    const { pendingToken } = await scan.json();
    await customer('POST', '/v1/claims', { pendingToken });
    return { sale, customer };
  };
  const rewardOf = async (programId, persona) =>
    (
      await pool.query('SELECT id FROM program_rewards WHERE program_id = $1 AND customer_id = $2', [
        programId,
        SYNTHETIC_PERSONAS[persona].userId,
      ])
    ).rows[0].id;
  const reportHandover = async (customer, rewardId) => {
    const { code } = await customer('POST', `/v1/me/rewards/${rewardId}/code`);
    const attempt = await cashier('POST', `/v1/shops/${DEMO_SHOP}/reward-collections`, { code });
    await cashier('POST', `/v1/reward-collections/${attempt.attemptId}/qr`);
    await cashier('POST', `/v1/reward-collections/${attempt.attemptId}/handover-report`, {});
    return (await pool.query('SELECT id FROM reward_cases WHERE attempt_id = $1', [attempt.attemptId]))
      .rows[0].id;
  };

  // Customer 1: a coffee reward, and a pause-card reward whose reported handover a return then paused.
  const one = await buy('synthetic-customer-1', [
    { programId: coffee, itemCount: 10 },
    { programId: pause, itemCount: 5 },
  ]);
  const coffeeOne = await rewardOf(coffee, 'synthetic-customer-1');
  const pauseOne = await rewardOf(pause, 'synthetic-customer-1');
  const pausedReview = await reportHandover(one.customer, pauseOne);
  const manager = await as('synthetic-manager-b');
  await manager('POST', `/v1/shops/${DEMO_SHOP}/purchases/sale/${one.sale.id}/returns`, {
    reason: 'One muffin returned',
    returned: { programs: [{ programId: pause, itemCount: 1 }] },
  });
  // An upheld complaint's seven-day window, earlier than the program's end, and the pickup notice.
  const customerOne = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
  await pool.query(
    `UPDATE program_rewards SET individual_collect_until = now() + interval '7 days' WHERE id = $1`,
    [coffeeOne],
  );
  await pool.query(
    `INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
     SELECT $1, $2, 'return_recorded', $3, gen_random_uuid(), now() - (i || ' minutes')::interval
       FROM generate_series(1, 30) AS i`,
    [customerOne, retailerId, coffeeOne],
  );
  await pool.query(
    `INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
     VALUES ($1, $2, 'pickup_available', $3, gen_random_uuid(), now())`,
    [customerOne, retailerId, coffeeOne],
  );

  // Customer 2: review A answered "not received", then review B waiting for an answer.
  const two = await buy('synthetic-customer-2', [{ programId: coffee, itemCount: 10 }]);
  const coffeeTwo = await rewardOf(coffee, 'synthetic-customer-2');
  const reviewA = await reportHandover(two.customer, coffeeTwo);
  await two.customer('POST', `/v1/me/rewards/${coffeeTwo}/handover`, {
    reviewId: reviewA,
    answer: 'not_received',
  });
  const reviewB = await reportHandover(two.customer, coffeeTwo);
  const ends = (await pool.query('SELECT ends_at FROM programs WHERE id = $1', [coffee])).rows[0].ends_at;
  console.log(
    JSON.stringify(
      { coffee, pause, coffeeOne, pauseOne, pausedReview, coffeeTwo, reviewA, reviewB, coffeeEndsAt: ends },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
