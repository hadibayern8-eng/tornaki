import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import type { OpeningPeriod } from '@tornaki/domain';
import { OpeningHoursService, weekRevision } from '../src/retail/opening-hours.service.js';
import {
  A,
  B,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  HARBOR1,
  MANAGER_A,
  OWNER_A,
  code,
  createCheckoutHarness,
  errorBody,
} from './support/checkout-harness.js';

/**
 * Shop opening hours (owner decision 59, D15; docs/decisions/0022, section 3.1): owner reads, owner with
 * MFA replaces the whole week, tenant and shop isolation, validation, staleness, idempotency and audit,
 * against the real services and PostgreSQL. Synthetic data only.
 */
const t = createCheckoutHarness(10);
const { db, h, c } = t;
const OWNER_B = SYNTHETIC_PERSONAS['synthetic-owner-b'].userId;
const EMPTY = weekRevision([]);
let hours: OpeningHoursService;
let keyCounter = 0;
const opKey = () => `hours-op-${process.pid}-${(keyCounter += 1)}`;
const p = (weekday: number, opensAt: string, closesAt: string): OpeningPeriod => ({
  weekday,
  opensAt,
  closesAt,
});

/** Monday 09:00-18:00; Tuesday 09:00-13:00 and 15:00-20:00; Friday 18:00-02:00; Sunday 22:00-02:00. */
const WEEK = [
  p(1, '09:00', '18:00'),
  p(2, '09:00', '13:00'),
  p(2, '15:00', '20:00'),
  p(5, '18:00', '02:00'),
  p(7, '22:00', '02:00'),
];

beforeEach(async () => {
  await t.reset();
  hours = new OpeningHoursService(db, h.clock, c.authz, h.sessions);
});

afterAll(async () => {
  await t.pool.end();
});

const stored = async (shopId: string = CEDAR1) =>
  (
    await db
      .selectFrom('shop_opening_hours')
      .select(['weekday', 'opens_at', 'closes_at'])
      .where('shop_id', '=', shopId)
      .orderBy('weekday')
      .orderBy('opens_at')
      .execute()
  ).map((row) => `${row.weekday} ${row.opens_at}-${row.closes_at}`);
const audits = async () =>
  Number(
    (
      await db
        .selectFrom('audit_events')
        .select(db.fn.countAll().as('n'))
        .where('action', '=', 'shop.opening_hours_replaced')
        .executeTakeFirstOrThrow()
    ).n,
  );

describe('reading and replacing a week', () => {
  it('an existing shop has no hours; the owner saves the practical week and reads it back in order', async () => {
    const owner = await t.sessionFor(OWNER_A, true);
    expect(await hours.read(owner, A.id, CEDAR1)).toEqual({
      shopId: CEDAR1,
      timeZone: 'Asia/Beirut',
      configured: false,
      revision: EMPTY,
      periods: [],
    });
    const shuffled = [WEEK[3], WEEK[0], WEEK[4], WEEK[2], WEEK[1]] as OpeningPeriod[];
    const saved = await hours.replace(owner, A.id, CEDAR1, opKey(), {
      expectedRevision: EMPTY,
      periods: shuffled,
    });
    expect(saved).toEqual({
      shopId: CEDAR1,
      timeZone: 'Asia/Beirut',
      configured: true,
      revision: weekRevision(WEEK),
      periods: WEEK,
    });
    expect(await hours.read(owner, A.id, CEDAR1)).toEqual(saved);
    expect(await stored()).toEqual([
      '1 09:00:00-18:00:00',
      '2 09:00:00-13:00:00',
      '2 15:00:00-20:00:00',
      '5 18:00:00-02:00:00',
      '7 22:00:00-02:00:00',
    ]);
    expect(await audits()).toBe(1);
    const event = await db
      .selectFrom('audit_events')
      .select(['retailer_id', 'shop_id', 'actor_user_id', 'details'])
      .where('action', '=', 'shop.opening_hours_replaced')
      .executeTakeFirstOrThrow();
    expect(event).toEqual({
      retailer_id: A.id,
      shop_id: CEDAR1,
      actor_user_id: OWNER_A,
      details: { periods: 5, fromRevision: EMPTY, toRevision: weekRevision(WEEK) },
    });
    // Closing every day, then an all-day Wednesday (00:00 to 24:00), each a whole-week replacement.
    const closed = await hours.replace(owner, A.id, CEDAR1, opKey(), {
      expectedRevision: saved.revision,
      periods: [],
    });
    expect(closed).toMatchObject({ configured: false, periods: [] });
    const allDay = await hours.replace(owner, A.id, CEDAR1, opKey(), {
      expectedRevision: EMPTY,
      periods: [p(3, '00:00', '24:00')],
    });
    expect(allDay.periods).toEqual([p(3, '00:00', '24:00')]);
    expect(await stored()).toEqual(['3 00:00:00-24:00:00']);
    // The other shop is untouched.
    expect(await stored(CEDAR2)).toEqual([]);
  });

  it('a replay answers without a second change; the same key with another week is refused', async () => {
    const owner = await t.sessionFor(OWNER_A, true);
    const key = opKey();
    const first = await hours.replace(owner, A.id, CEDAR1, key, { expectedRevision: EMPTY, periods: WEEK });
    const replay = await hours.replace(owner, A.id, CEDAR1, key, { expectedRevision: EMPTY, periods: WEEK });
    expect(replay).toEqual(first);
    expect(
      await code(hours.replace(owner, A.id, CEDAR1, key, { expectedRevision: EMPTY, periods: [] })),
    ).toBe('idempotency_key_reused');
    expect(await audits()).toBe(1);
  });
});

describe('validation', () => {
  it('refuses overlaps, invalid times, equal times, overnight overlap and a fourth period, writing nothing', async () => {
    const owner = await t.sessionFor(OWNER_A, true);
    const cases: [OpeningPeriod[], unknown][] = [
      [[p(1, '09:00', '13:00'), p(1, '12:00', '18:00')], [{ index: 1, problem: 'overlap', with: 0 }]],
      [
        [p(1, '25:00', '26:00')],
        [
          { index: 0, problem: 'invalid_closes_at' },
          { index: 0, problem: 'invalid_opens_at' },
        ],
      ],
      [[p(1, '9:00', '18:00')], [{ index: 0, problem: 'invalid_opens_at' }]],
      [[p(9, '09:00', '18:00')], [{ index: 0, problem: 'invalid_weekday' }]],
      [[p(1, '09:00', '09:00')], [{ index: 0, problem: 'equal_times' }]],
      // Owner decision 60, D6 and D7: 00:00 to 00:00 is not a whole day (that is 00:00 to 24:00), and 24:00
      // is only a closing boundary.
      [[p(1, '00:00', '00:00')], [{ index: 0, problem: 'equal_times' }]],
      [[p(1, '24:00', '06:00')], [{ index: 0, problem: 'invalid_opens_at' }]],
      [[p(1, '24:00', '24:00')], [{ index: 0, problem: 'invalid_opens_at' }]],
      [[p(5, '18:00', '02:00'), p(6, '01:00', '05:00')], [{ index: 1, problem: 'overlap', with: 0 }]],
      [[p(7, '22:00', '02:00'), p(1, '01:00', '09:00')], [{ index: 1, problem: 'overlap', with: 0 }]],
      [
        [p(2, '06:00', '07:00'), p(2, '08:00', '09:00'), p(2, '10:00', '11:00'), p(2, '12:00', '13:00')],
        [{ index: 3, problem: 'too_many_periods' }],
      ],
    ];
    for (const [periods, problems] of cases)
      expect(
        await errorBody(hours.replace(owner, A.id, CEDAR1, opKey(), { expectedRevision: EMPTY, periods })),
      ).toMatchObject({
        code: 'opening_hours_invalid',
        details: { problems },
      });
    expect(await stored()).toEqual([]);
    expect(await audits()).toBe(0);
  });
});

describe('authorization and isolation', () => {
  it('only the owner, with MFA to change; another retailer is refused; a foreign shop is not found', async () => {
    const owner = await t.sessionFor(OWNER_A, true);
    const noMfa = await t.sessionFor(OWNER_A, false);
    expect(
      await code(hours.replace(noMfa, A.id, CEDAR1, opKey(), { expectedRevision: EMPTY, periods: WEEK })),
    ).toBe('mfa_required');
    // Reading needs no MFA (an owner summary), as the overview.
    expect((await hours.read(noMfa, A.id, CEDAR1)).configured).toBe(false);
    for (const userId of [
      MANAGER_A,
      CASHIER_A,
      SYNTHETIC_PERSONAS['synthetic-customer-1'].userId,
      SYNTHETIC_PERSONAS['synthetic-platform-admin'].userId,
    ]) {
      const actor = await t.sessionFor(userId, true);
      expect(
        await code(hours.replace(actor, A.id, CEDAR1, opKey(), { expectedRevision: EMPTY, periods: WEEK })),
      ).toBe('forbidden');
      expect(await code(hours.read(actor, A.id, CEDAR1))).toBe('forbidden');
    }
    const ownerB = await t.sessionFor(OWNER_B, true);
    expect(
      await code(hours.replace(ownerB, A.id, CEDAR1, opKey(), { expectedRevision: EMPTY, periods: WEEK })),
    ).toBe('forbidden');
    expect(await code(hours.read(ownerB, A.id, CEDAR1))).toBe('forbidden');
    // Owner A naming Retailer B's shop under its own retailer: not found, nothing revealed or written.
    expect(
      await code(hours.replace(owner, A.id, HARBOR1, opKey(), { expectedRevision: EMPTY, periods: WEEK })),
    ).toBe('shop_not_found');
    expect(await code(hours.read(owner, A.id, HARBOR1))).toBe('shop_not_found');
    expect(await code(hours.read(owner, B.id, HARBOR1))).toBe('forbidden');
    expect(await stored(HARBOR1)).toEqual([]);
    expect(await stored()).toEqual([]);
  });
});

describe('staleness and concurrency', () => {
  it('a stale revision is refused with the current one; nothing changes', async () => {
    const owner = await t.sessionFor(OWNER_A, true);
    await hours.replace(owner, A.id, CEDAR1, opKey(), { expectedRevision: EMPTY, periods: WEEK });
    expect(
      await errorBody(
        hours.replace(owner, A.id, CEDAR1, opKey(), {
          expectedRevision: EMPTY,
          periods: [p(1, '10:00', '11:00')],
        }),
      ),
    ).toMatchObject({
      code: 'opening_hours_stale',
      details: { currentRevision: weekRevision(WEEK) },
    });
    expect((await hours.read(owner, A.id, CEDAR1)).periods).toEqual(WEEK);
  });

  it('two concurrent saves from the same revision: one wins, the other is stale', async () => {
    const one = await t.sessionFor(OWNER_A, true);
    const two = await t.sessionFor(OWNER_A, true);
    const release = await t.hold(`SELECT id FROM shops WHERE id = $1 FOR NO KEY UPDATE`, [CEDAR1]);
    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error) => (error as { getResponse(): { code: string } }).getResponse().code,
      );
    const first = outcome(
      hours.replace(one, A.id, CEDAR1, opKey(), {
        expectedRevision: EMPTY,
        periods: [p(1, '09:00', '12:00')],
      }),
    );
    const second = outcome(
      hours.replace(two, A.id, CEDAR1, opKey(), {
        expectedRevision: EMPTY,
        periods: [p(1, '13:00', '17:00')],
      }),
    );
    await t.blocked(2);
    await release();
    expect([await first, await second].sort()).toEqual(['ok', 'opening_hours_stale']);
    expect((await stored()).length).toBe(1);
    expect(await audits()).toBe(1);
  });

  it('a held opening-hours change never blocks a purchase that references the shop', async () => {
    // The command locks the shop FOR NO KEY UPDATE; a sale insert only takes FOR KEY SHARE on it.
    await t.paidRetailerA();
    const program = await t.published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    const release = await t.hold(`SELECT id FROM shops WHERE id = $1 FOR NO KEY UPDATE`, [CEDAR1]);
    try {
      const cashier = await t.onShift(CASHIER_A, CEDAR1);
      const created = await c.sales.create(cashier, CEDAR1, opKey(), {
        programs: [{ programId: program.id, itemCount: 1 }],
      } as never);
      expect(created.sale.id).toBeTruthy();
    } finally {
      await release();
    }
  });
});
