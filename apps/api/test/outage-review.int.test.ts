import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  A,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  PHONE_CUSTOMER,
  SYNTHETIC_PNG,
  code,
  createCheckoutHarness,
  errorBody,
  key,
} from './support/checkout-harness.js';

/**
 * The manager's outage review on real PostgreSQL (phase 04 corrective pass, owner decision 42;
 * docs/decisions/0018): competing claims for one receipt go to support whatever the timing (P04-01),
 * pages reach every claim and stay inside the shop (P04-02), matching online purchases are reconciled
 * before a credit (P04-03), and the customer's choice of programs is recorded, never made for them
 * (P04-05). Synthetic data only.
 */
const t = createCheckoutHarness(20);
const { h, db, pool, c, reset, paidRetailerA, published, sessionFor, onShift, cappedOffer, hold, blocked } =
  t;
const ip = '198.51.100.43';
const PAGE = { limit: 20 };
let purchasedAt: Date;

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

/** A recorded outage around now, over for an hour; call it after the programs are published. */
async function outage() {
  purchasedAt = h.clock.now();
  await db
    .insertInto('service_outages')
    .values({
      started_at: new Date(purchasedAt.getTime() - 60_000),
      restored_at: new Date(purchasedAt.getTime() + 60_000),
      created_at: purchasedAt,
    })
    .execute();
  h.clock.advance(2 * 60_000);
}

async function submit(customer: string, receipt: string, till?: string, shopId: string = CEDAR1) {
  const sent = await c.outage.submit(await sessionFor(customer), key(), {
    shopId,
    purchasedAt: purchasedAt.toISOString(),
    receiptReference: receipt,
    ...(till === undefined ? {} : { tillId: till }),
    evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
  });
  return sent.claim.id;
}

async function approve(claimId: string, programId: string, extra: Record<string, unknown> = {}) {
  return c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claimId, key(), {
    expectedVersion: 1,
    decision: 'approve',
    reason: 'Matched POS',
    inputs: { programs: [{ programId, itemCount: 1 }] },
    ...extra,
  });
}
const reject = async (claimId: string) =>
  c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claimId, key(), {
    expectedVersion: 1,
    decision: 'reject',
    reason: 'Not ours',
  });
const status = (promise: Promise<{ claim: { status: string } }>) =>
  promise.then(
    (result) => result.claim.status,
    (error) => code(Promise.reject(error)),
  );
const entries = async () => (await db.selectFrom('ledger_entries').select('id').execute()).length;
const credits = async () => (await db.selectFrom('receipt_credits').select('id').execute()).length;
const pending = async (id: string) => {
  const page = await c.review.queue(await sessionFor(MANAGER_A), CEDAR1, 'pending', PAGE);
  return page.claims.find((claim) => claim.id === id);
};

describe('P04-01: competing claims for one receipt', () => {
  it('a manager can neither approve nor reject a contested claim; both go to support and stay protected', async () => {
    const program = await published();
    await outage();
    const one = await submit(CUSTOMER_1, '00042', '3');
    const two = await submit(CUSTOMER_2, '00042', '3');
    expect(await pending(one)).toMatchObject({ competingClaims: 1, blocker: 'receipt_ownership_contested' });
    // Rejecting the rival first would be the manager deciding the owner.
    expect(await status(reject(two))).toBe('receipt_ownership_contested');
    const referred = await approve(one, program.id);
    expect(referred.claim).toMatchObject({
      status: 'needs_support',
      credited: null,
      decisionReason: 'Matched POS [another customer claims this receipt]',
    });
    // The first case is still unresolved, so the second is still contested.
    expect(await status(reject(two))).toBe('receipt_ownership_contested');
    expect(await status(approve(two, program.id))).toBe('needs_support');
    expect([await entries(), await credits()]).toEqual([0, 0]);
    // Unresolved cases are not closed: no retention date starts, nothing is deleted.
    const proofs = await db.selectFrom('outage_evidence').select(['retain_until', 'deleted_at']).execute();
    expect(proofs).toEqual([
      { retain_until: null, deleted_at: null },
      { retain_until: null, deleted_at: null },
    ]);
    const support = await c.review.queue(await sessionFor(MANAGER_A), CEDAR1, 'support', PAGE);
    expect(support.claims.map((claim) => claim.id).sort()).toEqual([one, two].sort());
    const audit = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'outage_claim.decided')
      .execute();
    expect(audit[0]?.details).toMatchObject({
      status: 'needs_support',
      cause: 'receipt_ownership_contested',
    });
  });

  it('different tills are different receipts; a missing till competes with every till; leading zeros count', async () => {
    const program = await published();
    await outage();
    const till1 = await submit(CUSTOMER_1, '0042', '1');
    const till2 = await submit(CUSTOMER_2, '0042', '2');
    const zeros = await submit(CUSTOMER_2, '042', '1');
    expect(await pending(till1)).toMatchObject({ competingClaims: 0, blocker: null });
    expect(await status(approve(till1, program.id))).toBe('approved');
    // A third customer omits the till: it could be till 2's receipt, so neither is approved.
    const none = await submit(PHONE_CUSTOMER, '0042');
    expect(await status(approve(till2, program.id))).toBe('needs_support');
    expect(await status(approve(none, program.id))).toBe('needs_support');
    expect(await status(approve(zeros, program.id))).toBe('approved');
    expect([await entries(), await credits()]).toEqual([2, 2]);
  });

  it('one customer claiming a receipt with and without its till is not an ownership conflict, and is credited once', async () => {
    const program = await published();
    await outage();
    const withTill = await submit(CUSTOMER_1, 'A-1', '1');
    const without = await submit(CUSTOMER_1, 'A-1');
    expect(await status(approve(withTill, program.id))).toBe('approved');
    expect(await status(approve(without, program.id))).toBe('needs_support');
    expect(await entries()).toBe(1);
  });

  it('a claim submitted while an approval is deciding waits for it; one submitted just before is seen', async () => {
    const program = await published();
    await outage();
    const one = await submit(CUSTOMER_1, 'R-1', '1');
    const group = `SELECT 1 FROM receipt_groups WHERE receipt_reference = $1 FOR UPDATE`;
    // The rival's submission queues first at the receipt, then the approval: the approval sees it.
    let release = await hold(group, ['R-1']);
    const rival = submit(CUSTOMER_2, 'R-1', '1');
    await blocked(1);
    const late = status(approve(one, program.id));
    await blocked(2);
    await release();
    const rivalId = await rival;
    expect(await late).toBe('needs_support');
    expect(await entries()).toBe(0);
    // The other way round: the approval commits first, and the later claim meets a credited receipt.
    const first = await submit(CUSTOMER_1, 'R-2', '1');
    release = await hold(group, ['R-2']);
    const early = status(approve(first, program.id));
    await blocked(1);
    const after = submit(CUSTOMER_2, 'R-2', '1');
    await blocked(2);
    await release();
    expect(await early).toBe('approved');
    const afterId = await after;
    expect(await status(approve(afterId, program.id))).toBe('receipt_already_credited');
    // A receipt already credited has an owner: the manager may reject the later claim.
    expect(await status(reject(afterId))).toBe('rejected');
    expect(await entries()).toBe(1);
    expect(await status(approve(rivalId, program.id))).toBe('needs_support');
  });

  it('a rejected claim no longer competes', async () => {
    const program = await published();
    await outage();
    const one = await submit(CUSTOMER_1, 'R-9', '1');
    expect(await status(reject(one))).toBe('rejected');
    const two = await submit(CUSTOMER_2, 'R-9', '1');
    expect(await status(approve(two, program.id))).toBe('approved');
  });
});

describe('P04-02: review pages', () => {
  /** Claims written directly: `count` per status, four sharing each submission instant. */
  async function seedClaims(count: number, claimStatus: string, shopId: string = CEDAR1) {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM service_outages LIMIT 1`);
    await pool.query(
      `INSERT INTO outage_claims (retailer_id, shop_id, customer_id, outage_id, submit_key, purchased_at, business_date,
                                  receipt_reference, status, submitted_at, decided_at, decided_by, decision_reason, closed_at)
       SELECT $1, $2, $3, $4, $5 || '-claim-' || i, $6, '2027-06-01', $5 || '-' || i, $7,
              $6::timestamptz + (i / 4 || ' seconds')::interval,
              CASE WHEN $7 = 'pending' THEN NULL ELSE now() END, CASE WHEN $7 = 'pending' THEN NULL ELSE $8::uuid END,
              CASE WHEN $7 = 'pending' THEN NULL ELSE 'seeded' END,
              CASE WHEN $7 = 'rejected' THEN now() END
       FROM generate_series(1, $9::int) AS i`,
      [
        A.id,
        shopId,
        CUSTOMER_1,
        rows[0]?.id,
        `${claimStatus === 'needs_support' ? 'SUP' : claimStatus.toUpperCase()}${shopId === CEDAR1 ? 1 : 2}`,
        purchasedAt,
        claimStatus,
        MANAGER_A,
        count,
      ],
    );
  }
  async function walk(view: 'pending' | 'support' | 'history', limit: number) {
    const manager = await sessionFor(MANAGER_A);
    const seen: { id: string; submittedAt: string; shopId: string; status: string }[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await c.review.queue(manager, CEDAR1, view, { limit, ...(cursor ? { cursor } : {}) });
      expect(page.claims.length).toBeLessThanOrEqual(limit);
      seen.push(...page.claims);
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);
    return { seen, pages };
  }

  it('a new claim is on the first pending page behind 130 decided ones; every page is stable, complete and of this shop', async () => {
    await published();
    await outage();
    await seedClaims(130, 'rejected');
    await seedClaims(45, 'needs_support');
    await seedClaims(30, 'pending', CEDAR2);
    const fresh = await submit(CUSTOMER_2, 'NEW-1', '1');
    const queue = await c.review.queue(await sessionFor(MANAGER_A), CEDAR1, 'pending', PAGE);
    expect(queue.claims.map((claim) => claim.id)).toEqual([fresh]);
    expect(queue.nextCursor).toBeNull();

    const history = await walk('history', 50);
    expect([history.pages, history.seen.length]).toEqual([3, 130]);
    expect(new Set(history.seen.map((claim) => claim.id)).size).toBe(130);
    // Newest first, ties broken by ID, the same order for any page size.
    const order = history.seen.map((claim) => `${claim.submittedAt}|${claim.id}`);
    expect(order).toEqual([...order].sort().reverse());
    expect((await walk('history', 7)).seen.map((claim) => claim.id)).toEqual(
      history.seen.map((claim) => claim.id),
    );
    const support = await walk('support', 20);
    expect([support.pages, support.seen.length]).toEqual([3, 45]);
    for (const claim of [...history.seen, ...support.seen]) expect(claim.shopId).toBe(CEDAR1);
  });

  it('deciding claims while paging skips and repeats nothing; a foreign cursor and a cashier are refused', async () => {
    await published();
    await outage();
    await seedClaims(30, 'pending');
    await seedClaims(1, 'pending', CEDAR2);
    const manager = await sessionFor(MANAGER_A);
    const first = await c.review.queue(manager, CEDAR1, 'pending', { limit: 10 });
    const last = first.claims.at(-1)?.id as string;
    expect(first.nextCursor).toBe(last);
    // The cursor's own claim is decided before the next page is read.
    await c.review.decide(manager, CEDAR1, last, key(), {
      expectedVersion: 1,
      decision: 'refer_to_support',
      reason: 'Ask support',
    });
    const second = await c.review.queue(manager, CEDAR1, 'pending', { limit: 50, cursor: last });
    expect(second.claims).toHaveLength(20);
    expect(second.claims.some((claim) => first.claims.some((other) => other.id === claim.id))).toBe(false);
    const foreign = await db
      .selectFrom('outage_claims')
      .select('id')
      .where('shop_id', '=', CEDAR2)
      .executeTakeFirstOrThrow();
    for (const cursor of [foreign.id, randomUUID()])
      expect(await code(c.review.queue(manager, CEDAR1, 'pending', { ...PAGE, cursor }))).toBe(
        'invalid_request',
      );
    const cashier = await sessionFor(CASHIER_A);
    for (const view of ['pending', 'support', 'history'] as const) {
      expect(await code(c.review.queue(cashier, CEDAR1, view, PAGE))).toBe('forbidden');
      expect(await code(c.review.queue(manager, CEDAR2, view, PAGE))).toBe('forbidden');
    }
  });

  it('a page costs the same number of queries whatever its size, and a stuck proof is scanned once per five minutes', async () => {
    await published();
    await outage();
    const scanner = vi.spyOn(c.scanner, 'scan').mockResolvedValue('unavailable' as never);
    const claim = await submit(CUSTOMER_1, 'Q-1', '1');
    expect(scanner).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 3; index += 1)
      expect(await pending(claim)).toMatchObject({ evidenceStatus: 'quarantined' });
    expect(scanner).toHaveBeenCalledTimes(1);
    h.clock.advance(5 * 60_000);
    scanner.mockRejectedValueOnce(new Error('scanner offline'));
    expect(await pending(claim)).toMatchObject({ evidenceStatus: 'quarantined' });
    h.clock.advance(5 * 60_000);
    scanner.mockRestore();
    expect(await pending(claim)).toMatchObject({ evidenceStatus: 'clean' });

    await seedClaims(40, 'pending');
    const manager = await sessionFor(MANAGER_A);
    const queries = async (limit: number) => {
      const spy = vi.spyOn(pool, 'connect');
      await c.review.queue(manager, CEDAR1, 'pending', { limit });
      const count = spy.mock.calls.length;
      spy.mockRestore();
      return count;
    };
    expect(await queries(40)).toBe(await queries(1));
  });
});

describe('P04-03: online purchases of the same receipt', () => {
  async function onlineSale(options: { receipt?: string; till?: string; offer?: boolean } = {}) {
    const program = await published();
    const cashier = await onShift();
    const offerId = options.offer ? await cappedOffer({ cap: 2 }) : undefined;
    const created = await c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
      ...(offerId ? { offerId } : {}),
      ...(options.receipt ? { receiptReference: options.receipt } : {}),
      ...(options.till ? { tillId: options.till } : {}),
    } as never);
    return { program, cashier, sale: created.sale, qrToken: created.qr?.token as string };
  }
  const scan = async (qrToken: string) => (await c.claims.scan({ qrToken, ip })).pendingToken;

  it('an open online purchase blocks the approval and is shown; once the customer claims it, the receipt is credited', async () => {
    const online = await onlineSale({ receipt: 'P-1', till: '1' });
    const pendingToken = await scan(online.qrToken);
    await outage();
    const claim = await submit(CUSTOMER_1, 'P-1', '1');
    expect(await pending(claim)).toMatchObject({
      blocker: 'online_transaction_unresolved',
      onlineSales: [
        {
          reference: online.sale.reference,
          status: 'scanned',
          resolution: 'unresolved',
          receiptReference: 'P-1',
          tillId: '1',
          match: 'receipt',
        },
      ],
    });
    const refused = await errorBody(approve(claim, online.program.id));
    expect(refused).toMatchObject({
      code: 'online_transaction_unresolved',
      details: { onlineSales: [{ reference: online.sale.reference }] },
    });
    expect(await entries()).toBe(0);
    await c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken });
    expect(await pending(claim)).toMatchObject({
      blocker: 'receipt_already_credited',
      onlineSales: [{ status: 'claimed', resolution: 'credited' }],
    });
    expect(await status(approve(claim, online.program.id))).toBe('receipt_already_credited');
    expect([await entries(), await credits()]).toEqual([1, 1]);
  });

  it('a voided or lapsed purchase leaves the receipt free; another till is another receipt; a missing till still blocks', async () => {
    const voided = await onlineSale({ receipt: 'V-1', till: '1' });
    await c.settlement.void(voided.cashier, voided.sale.id, key(), {
      expectedVersion: 1,
      reason: 'bill_cancelled',
    });
    const lapsed = await onlineSale({ receipt: 'V-2', till: '1' });
    await scan(lapsed.qrToken);
    const other = await onlineSale({ receipt: 'V-3', till: '9' });
    await scan(other.qrToken);
    const noTill = await onlineSale({ receipt: 'V-4' });
    await scan(noTill.qrToken);
    await outage();
    const claims = {
      voided: await submit(CUSTOMER_1, 'V-1', '1'),
      lapsed: await submit(CUSTOMER_1, 'V-2', '1'),
      other: await submit(CUSTOMER_1, 'V-3', '1'),
      noTill: await submit(CUSTOMER_1, 'V-4', '1'),
    };
    expect((await pending(claims.voided))?.onlineSales).toMatchObject([{ resolution: 'voided' }]);
    expect(await status(approve(claims.voided, voided.program.id))).toBe('approved');
    expect((await pending(claims.other))?.onlineSales).toEqual([]);
    expect(await status(approve(claims.other, other.program.id))).toBe('approved');
    expect((await pending(claims.noTill))?.onlineSales).toMatchObject([{ match: 'till_ambiguous' }]);
    expect(await status(approve(claims.noTill, noTill.program.id))).toBe('online_transaction_unresolved');
    expect(await status(approve(claims.lapsed, lapsed.program.id))).toBe('online_transaction_unresolved');
    // Its claim time ends, by server time and before any sweep: the purchase can no longer be credited.
    h.clock.advance(24 * 3600_000);
    expect((await pending(claims.lapsed))?.onlineSales).toMatchObject([{ status: 'expired' }]);
    expect(await status(approve(claims.lapsed, lapsed.program.id))).toBe('approved');
    expect(await entries()).toBe(3);
  });

  it('a QR nobody scanned does not block, is audited, and can never add a second credit', async () => {
    const online = await onlineSale({ receipt: 'U-1', till: '1' });
    await outage();
    const claim = await submit(CUSTOMER_1, 'U-1', '1');
    // Its first QR is still live: someone could scan it now.
    expect(await status(approve(claim, online.program.id))).toBe('online_transaction_unresolved');
    h.clock.advance(5 * 60_000);
    expect((await pending(claim))?.onlineSales).toMatchObject([
      { status: 'qr_expired', resolution: 'unscanned' },
    ]);
    expect(await status(approve(claim, online.program.id))).toBe('approved');
    const audit = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'outage_claim.decided')
      .executeTakeFirstOrThrow();
    expect(audit.details).toMatchObject({ unscannedSales: online.sale.reference });
    const again = await c.sales.issueQr(online.cashier, online.sale.id, key(), {
      expectedVersion: (await c.sales.read(online.cashier, online.sale.id)).version,
    });
    const pendingToken = await scan(again.qr?.token as string);
    expect(await code(c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken }))).toBe(
      'receipt_conflict',
    );
    expect(await entries()).toBe(1);
  });

  it("the claimant's own approved offer with no receipt yet is reconciled first; another customer's is not shown", async () => {
    const online = await onlineSale({ offer: true });
    await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: await scan(online.qrToken) });
    await outage();
    const own = await submit(CUSTOMER_2, 'N-1', '1');
    const stranger = await submit(CUSTOMER_1, 'N-2', '1');
    expect((await pending(own))?.onlineSales).toMatchObject([
      { reference: online.sale.reference, status: 'approved', match: 'claimant_no_receipt' },
    ]);
    expect((await pending(stranger))?.onlineSales).toEqual([]);
    expect(await status(approve(own, online.program.id))).toBe('online_transaction_unresolved');
    const version = (await c.sales.read(online.cashier, online.sale.id)).version;
    await c.settlement.confirmPaid(online.cashier, online.sale.id, key(), {
      expectedVersion: version,
      receiptReference: 'N-1',
      tillId: '1',
    });
    expect(await status(approve(own, online.program.id))).toBe('receipt_already_credited');
    expect(await entries()).toBe(1);
  });

  it.each(['settlement first', 'approval first'])(
    'Confirm paid racing the outage approval credits once (%s)',
    async (order) => {
      const online = await onlineSale({ offer: true });
      await c.claims.claim(await sessionFor(CUSTOMER_2), key(), { pendingToken: await scan(online.qrToken) });
      await outage();
      // Another customer's claim names the receipt the cashier is about to type: no stored match yet.
      const claim = await submit(CUSTOMER_1, 'C-1', '1');
      const version = (await c.sales.read(online.cashier, online.sale.id)).version;
      const confirm = () =>
        c.settlement
          .confirmPaid(online.cashier, online.sale.id, key(), {
            expectedVersion: version,
            receiptReference: 'C-1',
            tillId: '1',
          })
          .then(
            () => 'settled',
            (error) => code(Promise.reject(error)),
          );
      const decide = () => status(approve(claim, online.program.id));
      const release = await hold(`SELECT 1 FROM receipt_groups WHERE receipt_reference = $1 FOR UPDATE`, [
        'C-1',
      ]);
      const one = order === 'settlement first' ? confirm() : decide();
      await blocked(1);
      const two = order === 'settlement first' ? decide() : confirm();
      await blocked(2);
      await release();
      expect([await one, await two]).toEqual(
        order === 'settlement first'
          ? ['settled', 'receipt_already_credited']
          : ['approved', 'receipt_already_credited'],
      );
      expect([await entries(), await credits()]).toEqual([1, 1]);
      expect(await db.selectFrom('program_progress').select('balance').execute()).toEqual([{ balance: '1' }]);
    },
  );

  it('an online claim racing the outage approval credits once, without a deadlock', async () => {
    const online = await onlineSale({ receipt: 'D-1', till: '1' });
    const pendingToken = await scan(online.qrToken);
    await outage();
    const claim = await submit(CUSTOMER_2, 'D-1', '1');
    const release = await hold(`SELECT 1 FROM receipt_groups WHERE receipt_reference = $1 FOR UPDATE`, [
      'D-1',
    ]);
    const claiming = c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken });
    await blocked(1);
    const deciding = status(approve(claim, online.program.id));
    await blocked(2);
    await release();
    expect((await claiming).receipt.credits).toHaveLength(1);
    expect(await deciding).toBe('receipt_already_credited');
    expect([await entries(), await credits()]).toEqual([1, 1]);
  });
});

describe("P04-05: the customer's choice of programs", () => {
  const spend = (patch: Record<string, unknown> = {}) => ({
    name: 'Points',
    sharing: 'exclusive' as const,
    earning: {
      mechanic: 'points' as const,
      threshold: 100,
      currency: 'USD' as const,
      unitMinor: 100,
      pointsPerUnit: 1,
    },
    ...patch,
  });
  async function three() {
    const coffee = await published({ name: 'Coffee' });
    const tea = await published({ name: 'Tea' });
    const points = await published(spend());
    const gold = await published(spend({ name: 'Gold' }));
    const inputs = {
      currency: 'USD' as const,
      programs: [
        { programId: coffee.id, itemCount: 2 },
        { programId: tea.id, itemCount: 1 },
        { programId: points.id, eligibleSpendMinor: 700 },
        { programId: gold.id, eligibleSpendMinor: 700 },
      ],
    };
    return { coffee, tea, points, gold, inputs };
  }

  it('previews the sharing set and each exclusive program, refuses to choose, and credits and audits the stated choice', async () => {
    const { coffee, tea, points, gold, inputs } = await three();
    await outage();
    const claim = await submit(CUSTOMER_1, 'E-1', '1');
    const manager = await sessionFor(MANAGER_A);
    const blank = await c.review.preview(manager, CEDAR1, claim, {});
    expect(blank.selection).toBeNull();
    expect(
      blank.programs.map((program) => [program.name, program.input.kind, program.sharing]).sort(),
    ).toEqual([
      ['Coffee', 'item_quantity', 'sharing'],
      ['Gold', 'eligible_spend', 'exclusive'],
      ['Points', 'eligible_spend', 'exclusive'],
      ['Tea', 'item_quantity', 'sharing'],
    ]);
    const preview = await c.review.preview(manager, CEDAR1, claim, { inputs });
    const options = preview.selection?.options.map((option) => ({
      kind: option.kind,
      names: option.programs.map((program) => program.name).sort(),
    }));
    expect(options?.[0]).toEqual({ kind: 'sharing_set', names: ['Coffee', 'Tea'] });
    expect(
      options
        ?.slice(1)
        .map((option) => [option.kind, ...option.names])
        .sort(),
    ).toEqual([
      ['exclusive', 'Gold'],
      ['exclusive', 'Points'],
    ]);
    const unstated = await errorBody(approve(claim, coffee.id, { inputs }));
    expect(unstated).toMatchObject({ code: 'choice_required' });
    expect((unstated.details as { options: unknown[] }).options).toHaveLength(3);
    // Half the sharing set, a mix, an unknown program and an empty choice are not options.
    for (const programIds of [[coffee.id], [coffee.id, tea.id, points.id], [randomUUID()], []])
      expect(await status(approve(claim, coffee.id, { inputs, programIds }))).toBe('choice_invalid');
    expect(await entries()).toBe(0);
    const done = await approve(claim, points.id, { inputs, programIds: [points.id] });
    expect(done.claim.credited).toMatchObject([{ programId: points.id, quantity: 7 }]);
    expect(await entries()).toBe(1);
    const audit = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'outage_claim.decided')
      .executeTakeFirstOrThrow();
    expect(audit.details).toMatchObject({
      status: 'approved',
      selection: 'exclusive',
      programIds: points.id,
      optionsOffered: 3,
      choiceRecorded: true,
    });
    const shared = await submit(CUSTOMER_2, 'E-2', '1');
    const both = await approve(shared, coffee.id, { inputs, programIds: [tea.id, coffee.id] });
    expect(both.claim.credited).toHaveLength(2);
    expect(gold.id).toBeTruthy();
  });

  it('offers a program that ended since, not one published after the purchase; a choice gone stale is refused', async () => {
    const coffee = await published({ name: 'Coffee' });
    await outage();
    const claim = await submit(CUSTOMER_1, 'H-1', '1');
    const later = await published(spend({ name: 'Later' }));
    h.clock.set(new Date('2027-07-16T10:00:00.000Z'));
    const manager = await sessionFor(MANAGER_A);
    const preview = await c.review.preview(manager, CEDAR1, claim, {});
    expect(preview.programs.map((program) => program.name)).toEqual(['Coffee']);
    expect(Date.parse(preview.programs[0]?.endsAt as string)).toBeLessThan(h.clock.now().getTime());
    const inputs = { programs: [{ programId: coffee.id, itemCount: 1 }] };
    expect(await status(approve(claim, coffee.id, { inputs, programIds: [later.id] }))).toBe(
      'choice_invalid',
    );
    expect(await status(approve(claim, coffee.id, { inputs, programIds: [coffee.id] }))).toBe('approved');
  });

  it('an unresolved history is shown in the preview and goes to support; only this shop’s manager can preview', async () => {
    const coffee = await published();
    await outage();
    const claim = await submit(CUSTOMER_1, 'S-1', '1');
    await db.updateTable('shops').set({ activated_at: null }).where('id', '=', CEDAR1).execute();
    const preview = await c.review.preview(await sessionFor(MANAGER_A), CEDAR1, claim, {});
    expect(preview.entitlement).toBe('unresolved');
    expect(await status(approve(claim, coffee.id, { programIds: [coffee.id] }))).toBe('needs_support');
    expect(await code(c.review.preview(await sessionFor(CASHIER_A), CEDAR1, claim, {}))).toBe('forbidden');
    expect(await code(c.review.preview(await sessionFor(MANAGER_A), CEDAR2, claim, {}))).toBe('forbidden');
    const foreign = await submit(CUSTOMER_1, 'S-2', '1', CEDAR2);
    expect(await code(c.review.preview(await sessionFor(MANAGER_A), CEDAR1, foreign, {}))).toBe('forbidden');
  });
});
