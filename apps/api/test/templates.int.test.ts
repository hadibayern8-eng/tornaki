import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { commitQuote, createQuote, scheduleSlotRemoval } from '@tornaki/billing';
import { zonedToUtc } from '@tornaki/domain';
import { AuthorizationService } from '../src/authorization/authorization.service.js';
import { PostgresRateLimiter } from '../src/rate-limit.js';
import { RetailService } from '../src/retail/retail.service.js';
import {
  A,
  BEIRUT,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  OLIVE,
  OLIVE1,
  OWNER_A,
  createHarness,
  details,
  refusal,
} from './support/programs-harness.js';

/**
 * The three Basic templates (business flow: Program template catalog), the cashier input
 * metadata for phase 04, extension coverage across every participating shop, and contact-email
 * verification concurrency. Real PostgreSQL, controlled clock, synthetic tenants.
 */
const { h, db, reset, as, paidRetailerA, published, earn, payByCard } = createHarness();

beforeEach(async () => {
  await reset();
});

afterAll(async () => {
  await db.destroy();
});

const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);
const visitCard = {
  name: 'Five visits',
  earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
  reward: { kind: 'item', description: 'A gift' },
};
const spendTarget = {
  name: 'Spend target',
  earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
};

describe('Basic templates', () => {
  it('the builder offers exactly the three Basic templates; programs report their template', async () => {
    await paidRetailerA();
    const builder = await h.programs.builder(await as('synthetic-owner-a'), A.id);
    expect(builder.templates).toEqual([
      { id: 'item_stamp_card', mechanic: 'stamps', input: 'item_quantity' },
      { id: 'visit_card', mechanic: 'visits', input: 'transaction_spend' },
      { id: 'spend_target', mechanic: 'points', input: 'eligible_spend' },
    ]);
    expect((await published()).template).toBe('item_stamp_card');
    expect((await published(visitCard)).template).toBe('visit_card');
    expect((await published(spendTarget)).template).toBe('spend_target');
  });

  it('item stamp card: each qualifying item earns its stamps; the qualifying item is required', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    });
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'three-cups', { itemCount: 3 })).quantity).toBe(3);
    const double = await published({
      name: 'Double stamps',
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 2, qualifyingItem: 'Coffee cup' },
    });
    expect((await earn(double.id, CUSTOMER_1, CEDAR1, 'three-cups', { itemCount: 3 })).quantity).toBe(6);
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'no-items', { itemCount: 0 }))).toBe(
      'nothing_earned',
    );
    const owner = await as('synthetic-owner-a');
    expect(
      await details(
        h.programs.createDraft(owner, A.id, {
          brandId: (await db.selectFrom('programs').select('brand_id').executeTakeFirstOrThrow()).brand_id,
          shopIds: [CEDAR1],
          name: 'No item',
          description: '',
          emblem: 'cup',
          earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
          reward: { kind: 'item', description: 'Free coffee' },
          sharing: 'sharing',
          returnPolicy: 'honor_until_deadline',
          schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '22:00' },
        } as never),
      ),
    ).toEqual({ problems: ['qualifying_item_required'] });
  });

  it('visit card: one visit per qualifying transaction at or above the published minimum, however many items', async () => {
    await paidRetailerA();
    const program = await published(visitCard);
    const visit = (ref: string, transactionSpendMinor: number, extra: Record<string, unknown> = {}) =>
      earn(program.id, CUSTOMER_1, CEDAR1, ref, { transactionSpendMinor, currency: 'USD', ...extra });
    expect(await refusal(visit('below', 499))).toBe('below_minimum_spend');
    expect((await visit('exactly', 500)).quantity).toBe(1); // the minimum is inclusive
    expect((await visit('above-many-items', 4_200)).quantity).toBe(1); // one visit, whatever the items
    // An item count is not a visit card's input: it is refused as misrouted, never ignored.
    expect(await refusal(visit('with-items', 4_200, { itemCount: 9 }))).toBe('input_not_applicable');
    expect(
      await refusal(
        earn(program.id, CUSTOMER_1, CEDAR1, 'lbp', { transactionSpendMinor: 900_000, currency: 'LBP' }),
      ),
    ).toBe('currency_mismatch');
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'no-total', { currency: 'USD' }))).toBe(
      'missing_transaction_spend',
    );
    // Several legitimate transactions the same day count; the same transaction never twice.
    await visit('same-day-1', 600);
    expect((await visit('same-day-1', 600)).duplicate).toBe(true);
    await visit('same-day-2', 700);
    const fifth = await visit('same-day-3', 800);
    expect(fifth).toMatchObject({ balance: 5, completedNow: true });
    expect(
      await refusal(
        earn(program.id, CUSTOMER_2, CEDAR1, 'same-day-3', { transactionSpendMinor: 800, currency: 'USD' }),
      ),
    ).toBe('source_already_credited');
  });

  it('spend target: whole earning units only, in the program currency', async () => {
    await paidRetailerA();
    const program = await published(spendTarget);
    expect(
      (await earn(program.id, CUSTOMER_1, CEDAR1, 's1', { spendMinor: 1_299, currency: 'USD' })).quantity,
    ).toBe(12);
    expect(
      await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 's2', { spendMinor: 99, currency: 'USD' })),
    ).toBe('nothing_earned');
    expect(
      await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 's3', { spendMinor: 1_000, currency: 'LBP' })),
    ).toBe('currency_mismatch');
  });

  it('a manager drafts any template at their own shop; only the owner publishes it', async () => {
    await paidRetailerA();
    const manager = await as('synthetic-manager-a', false);
    const brandId = (
      await db.selectFrom('shops').select('brand_id').where('id', '=', CEDAR1).executeTakeFirstOrThrow()
    ).brand_id;
    const base = {
      brandId,
      shopIds: [CEDAR1],
      description: '',
      emblem: 'gift',
      reward: { kind: 'item', description: 'A gift' },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: { timeZone: BEIRUT, startDate: '2027-06-02', endDate: '2027-07-15', endCutoff: '22:00' },
    };
    const draft = await h.programs.createDraft(manager, A.id, { ...base, ...visitCard } as never);
    expect(draft.program).toMatchObject({ template: 'visit_card', status: 'draft' });
    expect(await refusal(h.programs.publish(manager, A.id, draft.program.id))).toBe('forbidden');
    expect(
      await refusal(
        h.programs.createDraft(manager, A.id, { ...base, ...spendTarget, shopIds: [CEDAR2] } as never),
      ),
    ).toBe('forbidden');
    expect(
      await refusal(
        h.programs.createDraft(await as('synthetic-cashier-a', false), A.id, {
          ...base,
          ...visitCard,
        } as never),
      ),
    ).toBe('forbidden');
    const owner = await as('synthetic-owner-a');
    expect((await h.programs.publish(owner, A.id, draft.program.id)).program.status).toBe('published');
  });
});

describe('cashier tiles and selection across the three templates', () => {
  it('tiles carry each template and the input the cashier must enter', async () => {
    await paidRetailerA();
    await published({ name: 'A stamps', shopIds: [CEDAR1] });
    await published({ ...visitCard, name: 'B visits', shopIds: [CEDAR1] });
    await published({ ...spendTarget, name: 'C spend', shopIds: [CEDAR1] });
    const tiles = await h.cashier.tiles(await as('synthetic-cashier-a', false), CEDAR1);
    expect(tiles.tiles.map((tile) => [tile.name, tile.template, tile.input])).toEqual([
      [
        'A stamps',
        'item_stamp_card',
        {
          kind: 'item_quantity',
          scope: 'program',
          fields: ['itemCount'],
          qualifyingItem: 'Coffee cup',
          reuseKey: 'item:Coffee cup',
        },
      ],
      [
        'B visits',
        'visit_card',
        {
          kind: 'transaction_spend',
          scope: 'transaction',
          fields: ['transactionSpendMinor', 'currency'],
          currency: 'USD',
          minSpendMinor: 500,
          minimumInclusive: true,
          reuseKey: 'transaction_spend:USD',
        },
      ],
      [
        'C spend',
        'spend_target',
        {
          kind: 'eligible_spend',
          scope: 'program',
          fields: ['eligibleSpendMinor', 'currency'],
          currency: 'USD',
          unitMinor: 100,
          reuseKey: null,
        },
      ],
    ]);
  });

  it('sharing stamps and visits credit together; an exclusive spend target is a separate choice', async () => {
    await paidRetailerA();
    const a = await published({ name: 'A stamps' });
    const b = await published({ ...visitCard, name: 'B visits' });
    const c = await published({ ...spendTarget, name: 'C spend', sharing: 'exclusive' });
    const manager = await as('synthetic-manager-a', false);
    const preview = await h.cashier.selectionPreview(manager, CEDAR1, {
      currency: 'USD',
      transactionSpendMinor: 2_500,
      programs: [
        { programId: a.id, itemCount: 2 },
        { programId: c.id, eligibleSpendMinor: 2_000 },
      ],
    });
    expect(preview.automatic).toBe(false);
    expect(
      preview.options.map((option) =>
        option.programs.map((program) => [program.programId, program.template, program.quantity]),
      ),
    ).toEqual([
      [
        [a.id, 'item_stamp_card', 2],
        [b.id, 'visit_card', 1],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      [[c.id, 'spend_target', 20]],
    ]);
    // A visit program needs the transaction total: without it only the others are offered.
    const partial = await h.cashier.selectionPreview(manager, CEDAR1, {
      programs: [{ programId: a.id, itemCount: 2 }],
    });
    expect(partial.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ programId: b.id, reason: 'missing_transaction_spend' }),
        expect.objectContaining({ programId: c.id, reason: 'missing_spend' }),
      ]),
    );
    expect(partial.automatic).toBe(true);
  });

  it('all-exclusive and all-sharing combinations across templates', async () => {
    await paidRetailerA();
    const b = await published({ ...visitCard, name: 'B visits', sharing: 'exclusive' });
    const c = await published({ ...spendTarget, name: 'C spend', sharing: 'exclusive' });
    const manager = await as('synthetic-manager-a', false);
    const preview = await h.cashier.selectionPreview(manager, CEDAR1, {
      transactionSpendMinor: 900,
      currency: 'USD',
      programs: [{ programId: c.id, eligibleSpendMinor: 900 }],
    });
    expect(preview.options.map((option) => option.kind)).toEqual(['exclusive', 'exclusive']);
    expect(
      preview.options.flatMap((option) => option.programs.map((program) => program.programId)).sort(),
    ).toEqual([b.id, c.id].sort());
  });
});

describe('program-specific purchase inputs (finding 2)', () => {
  it('three coffees credit the coffee card only; inputs for other programs are refused; versions are bound', async () => {
    await paidRetailerA();
    const coffee = await published({ name: 'Coffee card', shopIds: [CEDAR1] });
    const sandwich = await published({
      name: 'Sandwich card',
      shopIds: [CEDAR1],
      earning: { mechanic: 'stamps', threshold: 8, stampsPerItem: 1, qualifyingItem: 'Sandwich' },
    });
    // Another brand's program (Olive Crumb) is not a candidate at Cedar Cup shop 1.
    const foreign = await published({
      name: 'Olive card',
      brandId: OLIVE,
      shopIds: [OLIVE1],
    });
    const manager = await as('synthetic-manager-a', false);
    const preview = await h.cashier.selectionPreview(manager, CEDAR1, {
      programs: [{ programId: coffee.id, itemCount: 3 }],
    });
    expect(preview.automatic).toBe(true);
    expect(preview.options[0]?.programs.map((program) => [program.programId, program.quantity])).toEqual([
      [coffee.id, 3],
    ]);
    expect(preview.excluded).toEqual([
      expect.objectContaining({ programId: sandwich.id, reason: 'missing_item_count' }),
    ]);
    for (const body of [
      { programs: [{ programId: foreign.id, itemCount: 1 }] },
      { programs: [{ programId: coffee.id, eligibleSpendMinor: 100 }] },
      {
        programs: [
          { programId: coffee.id, itemCount: 1 },
          { programId: coffee.id, itemCount: 2 },
        ],
      },
    ]) {
      expect(await refusal(h.cashier.selectionPreview(manager, CEDAR1, body))).toBe(
        'selection_inputs_invalid',
      );
    }
    // A corrected program is offered under the version in force now.
    const owner = await as('synthetic-owner-a');
    await h.programs.correct(owner, A.id, coffee.id, { name: 'Coffee card+', reason: 'Rename' });
    const again = await h.cashier.selectionPreview(manager, CEDAR1, {
      programs: [{ programId: coffee.id, itemCount: 1 }],
    });
    expect(again.options[0]?.programs[0]).toMatchObject({ programId: coffee.id, version: 2, quantity: 1 });
    // The ledger records each program's own facts for the same sale.
    expect((await earn(coffee.id, CUSTOMER_1, CEDAR1, 'sale-77', { itemCount: 3 })).quantity).toBe(3);
    expect(await refusal(earn(sandwich.id, CUSTOMER_1, CEDAR1, 'sale-77', { itemCount: 0 }))).toBe(
      'nothing_earned',
    );
    // A retry with changed qualifying inputs is a conflict, never a second credit.
    expect(await refusal(earn(coffee.id, CUSTOMER_1, CEDAR1, 'sale-77', { itemCount: 4 }))).toBe(
      'operation_conflict',
    );
  });
});

describe('extension coverage across every participating shop', () => {
  /** Quarterly retailer: shop 2's removal is confirmed while the term is extended for the others. */
  async function removalConfirmed() {
    await paidRetailerA(3); // paid through September 1, 10:00 Beirut
    const slot = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('shop_id', '=', CEDAR2)
      .executeTakeFirstOrThrow();
    await scheduleSlotRemoval(h.deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      slotId: slot.id,
      keep: false,
    });
    const quote = await createQuote(h.deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      kind: 'extension',
      term: 3,
      keepScheduledRemovals: false,
    });
    const { invoiceId } = await commitQuote(h.deps, {
      actorUserId: OWNER_A,
      retailerId: A.id,
      quoteId: quote.quoteId,
    });
    await payByCard(A.id, invoiceId);
    return slot.id;
  }

  it('limits an extension to the earliest removal date of any participating shop; the preview agrees with the server', async () => {
    await removalConfirmed();
    const both = await published({ shopIds: [CEDAR1, CEDAR2] });
    const one = await published({ name: 'Shop 1 only', shopIds: [CEDAR1] });
    const owner = await as('synthetic-owner-a');
    const preview = await h.programs.previewExtension(owner, A.id, both.id, '2027-10-15');
    expect(preview).toMatchObject({ outcome: 'beyond_paid_coverage', maxEndDate: '2027-08-31' });
    expect(await refusal(h.programs.extend(owner, A.id, both.id, '2027-10-15'))).toBe('beyond_paid_coverage');
    expect((await h.programs.extend(owner, A.id, both.id, '2027-08-31')).extended).toBe(true);
    // A program at the covered shop alone may use the whole extended term.
    expect((await h.programs.previewExtension(owner, A.id, one.id, '2027-11-30')).outcome).toBe('extend');
    expect((await h.programs.extend(owner, A.id, one.id, '2027-11-30')).extended).toBe(true);
    // Duplicate requests change nothing.
    expect((await h.programs.extend(owner, A.id, one.id, '2027-11-30')).extended).toBe(false);
  });

  it('refuses an extension once a participating shop is no longer covered, without the worker', async () => {
    await paidRetailerA(12);
    const both = await published({ shopIds: [CEDAR1, CEDAR2] });
    // Shop 2's removal took effect June 5; the worker has not processed it.
    await db
      .updateTable('subscription_slots')
      .set({ status: 'removal_scheduled', removal_effective_at: local('2027-06-05', '00:00') })
      .where('retailer_id', '=', A.id)
      .where('shop_id', '=', CEDAR2)
      .execute();
    h.clock.set(local('2027-06-10', '12:00'));
    const owner = await as('synthetic-owner-a');
    const preview = await h.programs.previewExtension(owner, A.id, both.id, '2027-08-15');
    expect(preview).toMatchObject({ outcome: 'shop_not_covered', uncoveredShopIds: [CEDAR2] });
    expect(await refusal(h.programs.extend(owner, A.id, both.id, '2027-08-15'))).toBe('shop_not_covered');
    expect(await details(h.programs.extend(owner, A.id, both.id, '2027-08-15'))).toEqual({
      shopIds: [CEDAR2],
    });
  });

  it('waits for a billing change in flight and decides on its result', async () => {
    await paidRetailerA(3);
    const both = await published({ shopIds: [CEDAR1, CEDAR2] });
    const owner = await as('synthetic-owner-a');
    let settled = false;
    let extension: Promise<unknown> | null = null;
    await db.transaction().execute(async (trx) => {
      // A billing transaction holds the subscription and is about to remove shop 2's coverage.
      await trx
        .selectFrom('subscriptions')
        .select('id')
        .where('retailer_id', '=', A.id)
        .forUpdate()
        .execute();
      extension = h.programs.extend(owner, A.id, both.id, '2027-08-20').finally(() => {
        settled = true;
      });
      extension.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(settled).toBe(false); // blocked behind the billing lock
      await trx
        .updateTable('subscription_slots')
        .set({ status: 'removal_scheduled', removal_effective_at: local('2027-08-01', '00:00') })
        .where('retailer_id', '=', A.id)
        .where('shop_id', '=', CEDAR2)
        .execute();
    });
    expect(await refusal(extension as unknown as Promise<unknown>)).toBe('beyond_paid_coverage');
  });
});

describe('contact-email verification concurrency', () => {
  it('concurrent confirmations and resends never deadlock and verify at most once', async () => {
    await paidRetailerA();
    await db
      .updateTable('retailers')
      .set({ contact_email_verified_at: null, contact_email_verified_address: null })
      .where('id', '=', A.id)
      .execute();
    const owner = await as('synthetic-owner-a');
    await h.contact.start(owner, A.id);
    const code = /\b(\d{6})\b/.exec(h.mailbox.sent.at(-1)?.text ?? '')?.[1] as string;
    const results = await Promise.allSettled([
      h.contact.confirm(owner, A.id, code),
      h.contact.start(owner, A.id),
      h.contact.confirm(owner, A.id, code),
      h.contact.start(owner, A.id),
      h.contact.confirm(owner, A.id, code),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        // Refusals are explicit API outcomes, never a database deadlock (40P01).
        expect((result.reason as { code?: string }).code).not.toBe('40P01');
        expect(typeof (result.reason as { getResponse?: unknown }).getResponse).toBe('function');
      }
    }
    const consumed = await db
      .selectFrom('contact_email_challenges')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('consumed_at', 'is not', null)
      .execute();
    expect(consumed.length).toBeLessThanOrEqual(1);
  });

  it('a contact email changed during verification is never marked verified; changing it requires verifying again', async () => {
    await paidRetailerA();
    const retail = new RetailService(
      db,
      h.clock,
      new AuthorizationService(db),
      h.sessions,
      new PostgresRateLimiter(db, h.clock),
    );
    const owner = await as('synthetic-owner-a');
    // Changing a verified address clears the verification.
    await retail.updateProfile(owner, A.id, { billingEmail: 'new-owner@example.invalid' });
    expect(
      await db
        .selectFrom('retailers')
        .select(['contact_email_verified_at'])
        .where('id', '=', A.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ contact_email_verified_at: null });
    await h.contact.start(owner, A.id);
    const code = /\b(\d{6})\b/.exec(h.mailbox.sent.at(-1)?.text ?? '')?.[1] as string;
    // The address changes again before the code is entered: the code is withdrawn.
    await retail.updateProfile(owner, A.id, { billingEmail: 'owner-a@example.invalid' });
    expect(await refusal(h.contact.confirm(owner, A.id, code))).toBe('challenge_expired');
    const row = await db
      .selectFrom('retailers')
      .select(['contact_email_verified_at', 'contact_email_verified_address'])
      .where('id', '=', A.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ contact_email_verified_at: null, contact_email_verified_address: null });
    // No code or digest appears in the audit trail.
    const audits = await db
      .selectFrom('audit_events')
      .select('details')
      .where('retailer_id', '=', A.id)
      .execute();
    expect(JSON.stringify(audits)).not.toContain(code);
  });
});
