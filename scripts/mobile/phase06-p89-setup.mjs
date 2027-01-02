#!/usr/bin/env node
// Synthetic state for the decision 89 Android emulator evidence (apps/mobile/e2e/phase06/till-p89*.yaml), on a
// disposable local database. Synthetic people and data only; local fakes only.
//
//   DATABASE_URL=postgres://…/tornaki_test node scripts/mobile/phase06-p89-setup.mjs
//
// Run it once on a freshly seeded database. Harbor Pages · Shop 1 gets six programs: the three of the checkout
// demonstration and three more with a long, an Arabic and a mixed name. An offer without loyalty credit stands
// beside the demonstration's own. Synthetic Manager B also works at a second shop, which has no program.
import { createDb, createPool, SYNTHETIC_PERSONAS } from '../../packages/db/dist/index.js';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../apps/api/dist/demo/checkout-demo.js';
import { SessionService } from '../../apps/api/dist/auth/session.service.js';
import { AuthorizationService } from '../../apps/api/dist/authorization/authorization.service.js';
import { ProgramsService } from '../../apps/api/dist/loyalty/programs.service.js';
import { addLocalDays, localDateOf } from '../../packages/domain/dist/index.js';
import { SystemClock } from '../../packages/platform/dist/index.js';

const ZONE = 'Asia/Beirut';
const pool = createPool({ connectionString: process.env.DATABASE_URL, max: 3, applicationName: 'p89-setup' });
const db = createDb(pool);
const clock = new SystemClock();

try {
  const { offerId } = await prepareCheckoutDemo(db);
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
  for (const [name, emblem, earning, reward, days] of [
    [
      'Breakfast, pastries and fresh juice card for regulars',
      'star',
      { mechanic: 'stamps', threshold: 8, stampsPerItem: 1, qualifyingItem: 'Breakfast' },
      'Free breakfast',
      30,
    ],
    [
      'بطاقة القهوة العربية',
      'cup',
      { mechanic: 'stamps', threshold: 6, stampsPerItem: 1, qualifyingItem: 'فنجان قهوة عربية' },
      'قهوة مجانية',
      45,
    ],
    [
      'Book club نادي القراءة',
      'book',
      { mechanic: 'visits', threshold: 4, currency: 'USD', minSpendMinor: 2000 },
      'Free notebook',
      20,
    ],
  ]) {
    const draft = await programs.createDraft(owner.principal, shop.retailer_id, {
      brandId: shop.brand_id,
      shopIds: [DEMO_SHOP],
      name,
      description: 'Synthetic program for the decision 89 evidence.',
      emblem,
      earning,
      reward: { kind: 'item', description: reward },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: { timeZone: ZONE, startDate: today, endDate: addLocalDays(today, days), endCutoff: '22:00' },
    });
    await programs.publish(owner.principal, shop.retailer_id, draft.program.id);
  }

  const plain = (
    await pool.query(
      `INSERT INTO offers (retailer_id, brand_id, title, kind, value_minor, currency, earns_loyalty, once_per_number,
         starts_at, ends_at, global_cap, global_remaining, is_synthetic, created_at)
       SELECT retailer_id, brand_id, 'Synthetic tea offer', kind, 200, currency, false, once_per_number,
         starts_at, ends_at, global_cap, global_cap, true, created_at FROM offers WHERE id = $1 RETURNING id`,
      [offerId],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO offer_branch_allocations (offer_id, retailer_id, shop_id, allocated, remaining)
     SELECT $2, retailer_id, shop_id, allocated, allocated FROM offer_branch_allocations WHERE offer_id = $1`,
    [offerId, plain],
  );

  const second = (
    await pool.query(
      `INSERT INTO shops (retailer_id, brand_id, name, time_zone, lifecycle_status)
       SELECT retailer_id, brand_id, 'Harbor Pages · Shop 2', time_zone, lifecycle_status FROM shops WHERE id = $1
       RETURNING id`,
      [DEMO_SHOP],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO role_assignments (user_id, role, retailer_id, shop_id, granted_at)
     VALUES ($1, 'manager', $2, $3, now())`,
    [SYNTHETIC_PERSONAS['synthetic-manager-b'].userId, shop.retailer_id, second],
  );
  console.log(JSON.stringify({ event: 'p89_ready', shops: [DEMO_SHOP, second] }));
} finally {
  await pool.end().catch(() => undefined);
}
