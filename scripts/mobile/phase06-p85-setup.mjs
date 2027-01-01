#!/usr/bin/env node
// Synthetic state for the decision 85 Android emulator evidence (apps/mobile/e2e/phase06/reports-p85*.yaml), on a
// disposable local database, prepared through the local API as the app, the shop and support send it. Synthetic
// people and data only; local fakes only.
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase06-p85-setup.mjs http://127.0.0.1:4200 <rulesFile>
//
// Run it once on a freshly seeded database. It gives Synthetic Customer 1 one report in every state a report can
// be in, and for each journey (English and Arabic) four rewards of its own: one without a report, one whose report
// was filed for the other shop from another phone, one whose submission loses its answer, and one the manager
// replied to and whose escalation loses its answer. The fault proxy's rules for these are written to <rulesFile>.
// Only the passage of time is written to the database directly: it cannot be waited for.
import { writeFileSync } from 'node:fs';
import { createDb, createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../apps/api/dist/demo/checkout-demo.js';
import { SessionService } from '../../apps/api/dist/auth/session.service.js';
import { AuthorizationService } from '../../apps/api/dist/authorization/authorization.service.js';
import { ProgramsService } from '../../apps/api/dist/loyalty/programs.service.js';
import {
  deliverPhase05Notices,
  escalateOverdueComplaints,
  takeOverExpiredRetailers,
} from '../../apps/worker/dist/rewards.js';
import { addLocalDays, localDateOf } from '../../packages/domain/dist/index.js';
import { SystemClock } from '../../packages/platform/dist/index.js';

const API = process.argv[2] ?? 'http://127.0.0.1:4200';
const rulesFile = process.argv[3];
if (!rulesFile) {
  console.error('usage: phase06-p85-setup.mjs <apiBaseUrl> <rulesFile>');
  process.exit(2);
}
const SECOND_SHOP = '00000000-0000-4000-8000-0000000085c2';
const CUSTOMER = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 3, applicationName: 'p85-setup' });
const db = createDb(pool);
const clock = new SystemClock();
let n = 0;
const key = () => `p85-setup-${Date.now().toString(36)}-${(n += 1)}`;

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
  const body = { credential: `fake-${persona}`, client: 'mobile' };
  const { accessToken } = await call(null, 'POST', '/v1/auth/sessions', body);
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
/** The report, and every step of it, happened this much earlier. */
async function earlier(complaint, hours) {
  await timeTravel(
    `UPDATE reward_complaints SET filed_at = filed_at - make_interval(hours => $2),
       first_response_due_at = first_response_due_at - make_interval(hours => $2),
       first_responded_at = first_responded_at - make_interval(hours => $2),
       escalated_at = escalated_at - make_interval(hours => $2),
       escalation_due_at = escalation_due_at - make_interval(hours => $2),
       decided_at = decided_at - make_interval(hours => $2),
       escalation_allowed_until = escalation_allowed_until - make_interval(hours => $2) WHERE id = $1`,
    [complaint.id, hours],
  );
  await timeTravel(
    `UPDATE complaint_actions SET created_at = created_at - make_interval(hours => $2) WHERE complaint_id = $1`,
    [complaint.id, hours],
  );
}

try {
  await prepareCheckoutDemo(db);
  const shop = (await pool.query('SELECT retailer_id, brand_id FROM shops WHERE id = $1', [DEMO_SHOP]))
    .rows[0];
  // A second shop of the same brand, paid for, so that a reward has two places it can be refused at.
  await pool.query(
    `INSERT INTO shops (id, retailer_id, brand_id, name, time_zone, lifecycle_status, activated_at)
     VALUES ($1, $2, $3, 'Harbor Pages · Shop 2', 'Asia/Beirut', 'active', now())`,
    [SECOND_SHOP, shop.retailer_id, shop.brand_id],
  );
  await pool.query(
    `INSERT INTO subscription_slots (retailer_id, subscription_id, kind, shop_id, status, subscribed_at, created_at, activated_at)
     SELECT retailer_id, id, 'addon', $2, 'active', now(), now(), now() FROM subscriptions WHERE retailer_id = $1`,
    [shop.retailer_id, SECOND_SHOP],
  );

  const sessions = new SessionService(db, clock, 'fake');
  const verified = async (persona) => {
    const issued = await sessions.issue({
      userId: SYNTHETIC_PERSONAS[persona].userId,
      identityId: null,
      clientKind: 'web',
      authenticatedAt: clock.now(),
    });
    await sessions.markMfaVerified(issued.sessionId);
    return issued.accessToken;
  };
  const ownerToken = await verified('synthetic-owner-b');
  const managerToken = await verified('synthetic-manager-b');
  const supportToken = await verified('synthetic-support');
  const owner = await sessions.authenticate(ownerToken);
  const programs = new ProgramsService(db, clock, new AuthorizationService(db), sessions);
  const today = localDateOf(clock.now(), 'Asia/Beirut');

  const names = [
    ...['Pasta', 'Cookie', 'Bagel', 'Donut', 'Waffle', 'Pizza'],
    ...['Coffee', 'Cake', 'Juice', 'Bread'],
    ...['Tea', 'Salad', 'Soup', 'Muffin'],
  ];
  const cashier = await as('synthetic-cashier-b');
  await cashier('POST', `/v1/shops/${DEMO_SHOP}/shift`);
  const customer = await as('synthetic-customer-1');
  const reward = {};
  for (const name of names) {
    const draft = await programs.createDraft(owner.principal, shop.retailer_id, {
      brandId: shop.brand_id,
      shopIds: [DEMO_SHOP, SECOND_SHOP],
      name: `${name} card`,
      description: 'Synthetic program for the decision 85 evidence.',
      emblem: 'star',
      earning: { mechanic: 'stamps', threshold: 1, stampsPerItem: 1, qualifyingItem: name },
      reward: { kind: 'item', description: `Free ${name.toLowerCase()}` },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: {
        timeZone: 'Asia/Beirut',
        startDate: today,
        endDate: addLocalDays(today, 60),
        endCutoff: '22:00',
      },
    });
    const programId = (await programs.publish(owner.principal, shop.retailer_id, draft.program.id)).program
      .id;
    const { qr } = await cashier('POST', `/v1/shops/${DEMO_SHOP}/sales`, {
      programs: [{ programId, itemCount: 1 }],
    });
    const qrToken = qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3);
    const { pendingToken } = await call(null, 'POST', '/v1/claims/scan', { qrToken });
    await customer('POST', '/v1/claims', { pendingToken });
    reward[name] = (
      await pool.query('SELECT id FROM program_rewards WHERE program_id = $1 AND customer_id = $2', [
        programId,
        CUSTOMER,
      ])
    ).rows[0].id;
  }

  const report = {};
  const file = async (name, description, shopId = DEMO_SHOP) =>
    (report[name] = await customer('POST', `/v1/me/rewards/${reward[name]}/complaints`, {
      shopId,
      description,
    }));
  const manager = (name, command, body) =>
    call(managerToken, 'POST', `/v1/shops/${DEMO_SHOP}/complaints/${report[name].id}/${command}`, body);
  const support = (name, body) =>
    call(supportToken, 'POST', `/v1/platform/support/complaints/${report[name].id}/decision`, body);
  const escalate = (name) => customer('POST', `/v1/me/complaints/${report[name].id}/escalation`);

  // Taken over by support: the shop's subscription had ended. The only open report at that moment.
  await file('Pasta', 'The cashier said the card was no longer valid.');
  await timeTravel(
    `UPDATE subscriptions SET cancel_at_period_end = true, paid_through = now() - interval '1 minute' WHERE retailer_id = $1`,
    [shop.retailer_id],
  );
  const taken = await takeOverExpiredRetailers(db, clock);
  await timeTravel(
    `UPDATE subscriptions SET cancel_at_period_end = false, paid_through = now() + interval '300 days' WHERE retailer_id = $1`,
    [shop.retailer_id],
  );
  await earlier(report.Pasta, 190);

  // Escalated by itself: no first response in 24 hours.
  await file(
    'Cookie',
    'The shop said it had run out of cookies and would not give another day.',
    SECOND_SHOP,
  );
  await earlier(report.Cookie, 30);
  const missed = await escalateOverdueComplaints(db, clock);

  // Rejected by the shop, and told to the customer, who has time to ask support.
  await file('Bagel', 'They did not accept my reward.');
  await manager('Bagel', 'decision', {
    outcome: 'rejected',
    reason: 'The bagel was already given at the till.',
  });
  // Rejected by support: final.
  await file('Donut', 'The cashier refused my reward and gave no reason.');
  await manager('Donut', 'responses', { message: 'We are checking with the cashier of that day.' });
  await escalate('Donut');
  await support('Donut', { outcome: 'rejected', reason: 'The shop showed that the reward was offered.' });
  // Upheld by support, and the pickup arranged.
  await file('Waffle', 'Refused although my card was complete.');
  await escalate('Waffle');
  await support('Waffle', {
    outcome: 'upheld',
    reason: 'The card was complete. The shop will hand it over.',
  });
  for (let round = 0; round < 5; round += 1) await deliverPhase05Notices(db, clock);
  for (const [name, hours] of [
    ['Bagel', 26],
    ['Donut', 80],
    ['Waffle', 100],
  ])
    await earlier(report[name], hours);

  // Collected after all, which closes the report.
  await file('Pizza', 'Refused on my first visit.');
  const { code } = await customer('POST', `/v1/me/rewards/${reward.Pizza}/code`);
  const attempt = await cashier('POST', `/v1/shops/${DEMO_SHOP}/reward-collections`, { code });
  const issued = await cashier('POST', `/v1/reward-collections/${attempt.attemptId}/qr`);
  const url = issued.qr?.collectUrl ?? issued.qr?.url ?? issued.collectUrl ?? JSON.stringify(issued);
  const token = /#[a-z]=([A-Za-z0-9_-]+)/.exec(url)?.[1];
  if (!token) throw new Error(`no collection token in ${Object.keys(issued.qr ?? issued)}`);
  await customer('POST', '/v1/collections/confirm', { token });
  await earlier(report.Pizza, 50);

  // The journeys' own: the other shop's report, and the one a manager replied to.
  const rules = { alterOnce: [], loseOnce: [] };
  for (const [other, lost, replied] of [
    ['Cake', 'Juice', 'Bread'],
    ['Salad', 'Soup', 'Muffin'],
  ]) {
    await file(other, 'Sent from my other phone: refused at the second shop.', SECOND_SHOP);
    // The reward was opened before that: its page does not know the report yet.
    rules.alterOnce.push({
      method: 'GET',
      pathEndsWith: `/v1/me/rewards/${reward[other]}`,
      set: { complaint: null },
    });
    rules.loseOnce.push({ method: 'POST', pathEndsWith: `/v1/me/rewards/${reward[lost]}/complaints` });
    await file(replied, 'The cashier asked me to come back another day.');
    await manager(replied, 'responses', { message: 'Please visit us again and ask for the manager.' });
    await earlier(report[replied], 5);
    rules.loseOnce.push({
      method: 'POST',
      pathEndsWith: `/v1/me/complaints/${report[replied].id}/escalation`,
    });
  }
  // The reports filed here do not count toward the customer's own limit for a day.
  await pool.query('DELETE FROM rate_limit_counters');
  writeFileSync(rulesFile, JSON.stringify(rules));
  const { rows } = await pool.query(
    `SELECT p.name, c.status, c.decided_by_role AS by, c.escalation_cause AS cause, c.escalation_allowed_until AS until
       FROM reward_complaints c JOIN programs p ON p.id = c.program_id ORDER BY c.filed_at`,
  );
  console.table(rows);
  console.log({ taken, missed });
} finally {
  await pool.end();
}
