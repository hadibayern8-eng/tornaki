#!/usr/bin/env node
// Synthetic state for the decision 54 Android emulator evidence (apps/mobile/e2e/phase05/*-p54*.yaml), on a
// disposable local database, prepared through the local API as the app, the cashier and support send it.
// Synthetic people and data only; local fakes only.
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase05-p54-setup.mjs http://127.0.0.1:4200 <rulesFile>
//
// Prepares three open refusal complaints of Synthetic Customer 1 (A, B, C), each on its own reward, and
// writes the fault proxy rules file: complaint A's escalation is answered without its `actions` (P05-20 A),
// complaint B's escalation is followed, once the API committed it, by a support decision that rejects B,
// and its answer is delivered 8 s late (P05-21), and complaint C's escalation is answered with `actions:
// null` (the Arabic flow). The rules hold a short-lived synthetic support session token: the file belongs
// under .local/ and is never committed. Prints the complaint references for the flows.
import { writeFileSync } from 'node:fs';
import { createDb, createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../apps/api/dist/demo/checkout-demo.js';
import { SessionService } from '../../apps/api/dist/auth/session.service.js';
import { AuthorizationService } from '../../apps/api/dist/authorization/authorization.service.js';
import { ProgramsService } from '../../apps/api/dist/loyalty/programs.service.js';
import { addLocalDays, localDateOf } from '../../packages/domain/dist/index.js';
import { SystemClock } from '../../packages/platform/dist/index.js';

const API = process.argv[2] ?? 'http://127.0.0.1:4200';
const rulesFile = process.argv[3];
if (!rulesFile) {
  console.error('usage: phase05-p54-setup.mjs <apiBaseUrl> <rulesFile>');
  process.exit(2);
}
const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 3, applicationName: 'p54-setup' });
const db = createDb(pool);
const clock = new SystemClock();
let n = 0;
const key = () => `p54-setup-${Date.now().toString(36)}-${(n += 1)}`;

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

/** A staff session whose second factor is recorded as verified now (the decision 52 setup's way). */
async function verifiedSession(sessions, persona) {
  const issued = await sessions.issue({
    userId: SYNTHETIC_PERSONAS[persona].userId,
    identityId: null,
    clientKind: 'web',
    authenticatedAt: clock.now(),
  });
  await sessions.markMfaVerified(issued.sessionId);
  return issued.accessToken;
}

try {
  await prepareCheckoutDemo(db);
  const sessions = new SessionService(db, clock, 'fake');
  const ownerToken = await verifiedSession(sessions, 'synthetic-owner-b');
  const owner = await sessions.authenticate(ownerToken);
  const programs = new ProgramsService(db, clock, new AuthorizationService(db), sessions);
  const today = localDateOf(clock.now(), 'Asia/Beirut');
  const shop = (await pool.query('SELECT retailer_id, brand_id FROM shops WHERE id = $1', [DEMO_SHOP]))
    .rows[0];
  // Three one-stamp cards: one purchase gives Customer 1 a reward of each.
  const cards = [];
  for (const letter of ['A', 'B', 'C']) {
    const draft = await programs.createDraft(owner.principal, shop.retailer_id, {
      brandId: shop.brand_id,
      shopIds: [DEMO_SHOP],
      name: `Harbor report card ${letter}`,
      description: 'Synthetic program for the decision 54 evidence.',
      emblem: 'star',
      earning: { mechanic: 'stamps', threshold: 1, stampsPerItem: 1, qualifyingItem: 'Scone' },
      reward: { kind: 'item', description: `Free scone ${letter}` },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: {
        timeZone: 'Asia/Beirut',
        startDate: today,
        endDate: addLocalDays(today, 60),
        endCutoff: '22:00',
      },
    });
    cards.push((await programs.publish(owner.principal, shop.retailer_id, draft.program.id)).program.id);
  }
  const cashier = await as('synthetic-cashier-b');
  await cashier('POST', `/v1/shops/${DEMO_SHOP}/shift`);
  const customer = await as('synthetic-customer-1');
  const { qr } = await cashier('POST', `/v1/shops/${DEMO_SHOP}/sales`, {
    programs: cards.map((programId) => ({ programId, itemCount: 1 })),
  });
  const scan = await fetch(`${API}/v1/claims/scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ qrToken: qr.claimUrl.slice(qr.claimUrl.indexOf('#t=') + 3) }),
  });
  await customer('POST', '/v1/claims', { pendingToken: (await scan.json()).pendingToken });
  const complaints = {};
  for (const [index, letter] of ['A', 'B', 'C'].entries()) {
    const reward = (
      await pool.query('SELECT id FROM program_rewards WHERE program_id = $1 AND customer_id = $2', [
        cards[index],
        SYNTHETIC_PERSONAS['synthetic-customer-1'].userId,
      ])
    ).rows[0].id;
    complaints[letter] = await customer('POST', `/v1/me/rewards/${reward}/complaints`, {
      shopId: DEMO_SHOP,
      description: `Scone ${letter} refused at the till`,
    });
  }
  const supportToken = await verifiedSession(sessions, 'synthetic-support');
  const escalation = (letter) => `/v1/me/complaints/${complaints[letter].id}/escalation`;
  writeFileSync(
    rulesFile,
    JSON.stringify({
      alterOnce: [
        { method: 'POST', pathEndsWith: escalation('A'), drop: 'actions' },
        { method: 'POST', pathEndsWith: escalation('C'), set: { actions: null } },
      ],
      thenOnce: [
        {
          method: 'POST',
          pathEndsWith: escalation('B'),
          request: {
            method: 'POST',
            path: `/v1/platform/support/complaints/${complaints.B.id}/decision`,
            headers: {
              authorization: `Bearer ${supportToken}`,
              'idempotency-key': key(),
              'content-type': 'application/json',
            },
            body: { outcome: 'rejected', reason: 'Checked with the shop: the scone was given' },
          },
        },
      ],
      delay: [{ method: 'POST', pathEndsWith: escalation('B'), ms: 8000 }],
    }),
  );
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(complaints).map(([letter, complaint]) => [
          letter,
          { id: complaint.id, reference: complaint.reference },
        ]),
      ),
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
