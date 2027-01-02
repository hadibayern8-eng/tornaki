#!/usr/bin/env node
// Synthetic state for the decision 87 Android emulator evidence (apps/mobile/e2e/phase06/home-p87*.yaml), on a
// disposable local database, prepared through the local API as the app, the shop and its manager send it. Synthetic
// people and data only; local fakes only.
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase06-p87-setup.mjs http://127.0.0.1:4200
//
// Run it once on a freshly seeded database. Synthetic Customer 1: a reward a cashier says was handed over (a
// question), two ready rewards, one of whose pickup ends today, a paused reward, and two cards on the way, with
// notices not seen yet. Synthetic Newcomer 1: three cards on the way and no reward. Synthetic Customer 2: nothing.
// Only the passage of time is written to the database directly: it cannot be waited for.
import { createDb, createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../apps/api/dist/demo/checkout-demo.js';
import { SessionService } from '../../apps/api/dist/auth/session.service.js';
import { AuthorizationService } from '../../apps/api/dist/authorization/authorization.service.js';
import { ProgramsService } from '../../apps/api/dist/loyalty/programs.service.js';
import { deliverPhase05Notices } from '../../apps/worker/dist/rewards.js';
import { addLocalDays, localDateOf } from '../../packages/domain/dist/index.js';
import { SystemClock } from '../../packages/platform/dist/index.js';

const API = process.argv[2] ?? 'http://127.0.0.1:4200';
const ZONE = 'Asia/Beirut';
const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 3, applicationName: 'p87-setup' });
const db = createDb(pool);
const clock = new SystemClock();
let n = 0;
const key = () => `p87-setup-${Date.now().toString(36)}-${(n += 1)}`;

async function call(token, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}`, 'idempotency-key': key() } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${text}`);
  return text ? JSON.parse(text) : {};
}
const as = async (persona) => {
  const { accessToken } = await call(null, 'POST', '/v1/auth/sessions', {
    credential: `fake-${persona}`,
    client: 'mobile',
  });
  return (method, path, sent) => call(accessToken, method, path, sent);
};

/** One statement with the history guards off: for the passage of time only. */
async function timeTravel(sql, values) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    await client.query(sql, values);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

try {
  await prepareCheckoutDemo(db);
  const shop = (await pool.query('SELECT retailer_id, brand_id FROM shops WHERE id = $1', [DEMO_SHOP]))
    .rows[0];
  const sessions = new SessionService(db, clock, 'fake');
  const issued = await sessions.issue({
    userId: SYNTHETIC_PERSONAS['synthetic-owner-b'].userId,
    identityId: null,
    clientKind: 'web',
    authenticatedAt: clock.now(),
  });
  await sessions.markMfaVerified(issued.sessionId);
  const owner = await sessions.authenticate(issued.accessToken);
  const programs = new ProgramsService(db, clock, new AuthorizationService(db), sessions);
  const today = localDateOf(clock.now(), ZONE);

  const program = {};
  for (const [name, threshold, days, returnPolicy] of [
    ['Juice', 6, 50, 'honor_until_deadline'],
    ['Tea', 5, 40, 'honor_until_deadline'],
    ['Bakery', 8, 20, 'honor_until_deadline'],
    ['Muffin', 5, 60, 'pause_until_requalified'],
    ['Coffee', 10, 45, 'honor_until_deadline'],
    ['Sandwich', 12, 30, 'honor_until_deadline'],
    ['Soup', 7, 55, 'honor_until_deadline'],
  ]) {
    const draft = await programs.createDraft(owner.principal, shop.retailer_id, {
      brandId: shop.brand_id,
      shopIds: [DEMO_SHOP],
      name: `${name} card`,
      description: 'Synthetic program for the decision 87 evidence.',
      emblem: 'star',
      earning: { mechanic: 'stamps', threshold, stampsPerItem: 1, qualifyingItem: name },
      reward: { kind: 'item', description: `Free ${name.toLowerCase()}` },
      sharing: 'sharing',
      returnPolicy,
      schedule: { timeZone: ZONE, startDate: today, endDate: addLocalDays(today, days), endCutoff: '22:00' },
    });
    program[name] = (await programs.publish(owner.principal, shop.retailer_id, draft.program.id)).program.id;
  }

  const cashier = await as('synthetic-cashier-b');
  const manager = await as('synthetic-manager-b');
  await cashier('POST', `/v1/shops/${DEMO_SHOP}/shift`);
  const buy = async (customer, items) => {
    const { sale, qr } = await cashier('POST', `/v1/shops/${DEMO_SHOP}/sales`, {
      programs: Object.entries(items).map(([name, itemCount]) => ({ programId: program[name], itemCount })),
    });
    const qrToken = qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3);
    const { pendingToken } = await call(null, 'POST', '/v1/claims/scan', { qrToken });
    await customer('POST', '/v1/claims', { pendingToken });
    return sale;
  };

  const one = await as('synthetic-customer-1');
  await buy(one, { Juice: 6, Tea: 5, Bakery: 8, Coffee: 8, Sandwich: 7 });
  const muffins = await buy(one, { Muffin: 5 });
  await manager('POST', `/v1/shops/${DEMO_SHOP}/purchases/sale/${muffins.id}/returns`, {
    reason: 'One muffin returned',
    returned: { programs: [{ programId: program.Muffin, itemCount: 1 }] },
  });
  const juice = (
    await pool.query('SELECT id FROM program_rewards WHERE program_id = $1 AND customer_id = $2', [
      program.Juice,
      SYNTHETIC_PERSONAS['synthetic-customer-1'].userId,
    ])
  ).rows[0].id;
  const { code } = await one('POST', `/v1/me/rewards/${juice}/code`);
  const attempt = await cashier('POST', `/v1/shops/${DEMO_SHOP}/reward-collections`, { code });
  await cashier('POST', `/v1/reward-collections/${attempt.attemptId}/qr`);
  await cashier('POST', `/v1/reward-collections/${attempt.attemptId}/handover-report`, {});

  const newcomer = await as('synthetic-newcomer-1');
  await buy(newcomer, { Coffee: 9, Sandwich: 5, Soup: 2 });

  // Pickup of the tea ends today, at the cutoff where its program is.
  await timeTravel(
    `UPDATE programs SET end_date = $2::date, ends_at = ($2::date + time '23:30') AT TIME ZONE $3 WHERE id = $1`,
    [program.Tea, today, ZONE],
  );
  for (let round = 0; round < 5; round += 1) await deliverPhase05Notices(db, clock);
  await pool.query('DELETE FROM rate_limit_counters');

  const cards = (await one('GET', '/v1/me/wallet?view=current')).programs;
  console.table(cards.map(({ name, balance, threshold, endsAt }) => ({ name, balance, threshold, endsAt })));
  console.log('notices', await one('GET', '/v1/me/notices?limit=1'));
} finally {
  await pool.end();
}
