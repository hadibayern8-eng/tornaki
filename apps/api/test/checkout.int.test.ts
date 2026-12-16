import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { zonedToUtc } from '@tornaki/domain';
import { FakeIdentityProvider } from '../src/auth/identity-provider.js';
import { IdentityService } from '../src/identity/identity.service.js';
import {
  A,
  BEIRUT,
  CASHIER_A,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  HARBOR1,
  MANAGER_A,
  code,
  createCheckoutHarness,
  errorBody,
  key,
} from './support/checkout-harness.js';

/**
 * Phase 04 checkout on real PostgreSQL with a controlled clock (docs/decisions/0017): purchase
 * creation and QR issue, edit and expiry (QR-03), first scan and pending claim, ordinary claims and
 * their immutable receipts (QR-04), sharing and exclusive selection, self-claims, receipt identity
 * (decision D3), authorization, and the permanent guards behind the operation keys.
 */
const t = createCheckoutHarness();
const { h, db, c, reset, paidRetailerA, published, sessionFor, onShift } = t;
const ip = '198.51.100.40';
const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

async function stampCard(overrides: Record<string, unknown> = {}) {
  return published({
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
    ...overrides,
  });
}

async function ordinarySale(programId: string, itemCount = 3, extra: Record<string, unknown> = {}) {
  const cashier = await onShift();
  const created = await c.sales.create(cashier, CEDAR1, key(), {
    programs: [{ programId, itemCount }],
    posCanPark: false,
    ...extra,
  } as never);
  return { cashier, created };
}

describe('ordinary purchase: create, scan, claim', () => {
  it('records exact credit once at the original purchase instant and releases the cashier at the first scan', async () => {
    const program = await stampCard();
    const { cashier, created } = await ordinarySale(program.id, 3);
    expect(created.qr?.claimUrl).toMatch(/^http:\/\/localhost:3001\/c\/#t=tq_[A-Za-z0-9_-]{43}$/);
    expect(created.sale).toMatchObject({ status: 'issued', version: 1, releasesCashier: false, offer: null });
    const purchasedAt = h.clock.now();
    // Nothing stores the plaintext token: only its digest.
    const stored = await db.selectFrom('qr_tokens').select('token_digest').executeTakeFirstOrThrow();
    expect(stored.token_digest).toMatch(/^[0-9a-f]{64}$/);
    const audit = await db.selectFrom('audit_events').select('details').execute();
    expect(JSON.stringify(audit)).not.toContain(created.qr?.token as string);
    const records = await db.selectFrom('idempotency_records').select('response_body').execute();
    expect(JSON.stringify(records)).not.toContain(created.qr?.token as string);

    h.clock.advance(60_000);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
    expect(scanned.pendingToken).toMatch(/^tp_/);
    expect(scanned.claim.selection.options[0]?.programs[0]).toMatchObject({
      programId: program.id,
      quantity: 3,
    });
    const status = await c.sales.read(cashier, created.sale.id);
    expect(status).toMatchObject({ status: 'scanned', version: 2, releasesCashier: true });

    // The shopper signs in later and claims without rescanning.
    h.clock.advance(30 * 60_000);
    const customer = await sessionFor(CUSTOMER_1);
    const claimed = await c.claims.claim(customer, key(), { pendingToken: scanned.pendingToken });
    expect(claimed.receipt).toMatchObject({
      transactionId: created.sale.id,
      kind: 'ordinary',
      selectionKind: 'automatic',
      credits: [{ programId: program.id, quantity: 3, status: 'credited', balance: 3, threshold: 10 }],
    });
    const entries = await db.selectFrom('ledger_entries').selectAll().execute();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source_kind: 'sale',
      source_ref: created.sale.id,
      customer_id: CUSTOMER_1,
    });
    expect(entries[0]?.occurred_at.toISOString()).toBe(purchasedAt.toISOString());
    const sale = await db.selectFrom('sales').selectAll().executeTakeFirstOrThrow();
    expect(sale).toMatchObject({ status: 'claimed', customer_id: CUSTOMER_1, version: 3 });
    expect(await db.selectFrom('sale_credits').select(['status', 'quantity']).execute()).toEqual([
      { status: 'credited', quantity: '3' },
    ]);
  });

  it('refuses nothing-to-credit purchases and inputs for another shop or brand', async () => {
    const program = await stampCard();
    const cashier = await onShift();
    expect(
      await code(
        c.sales.create(cashier, CEDAR1, key(), {
          programs: [{ programId: program.id, itemCount: 0 }],
          posCanPark: false,
        } as never),
      ),
    ).toBe('nothing_to_credit');
    expect(
      await code(
        c.sales.create(cashier, CEDAR1, key(), {
          programs: [{ programId: '00000000-0000-4000-8000-0000000000ff', itemCount: 1 }],
          posCanPark: false,
        } as never),
      ),
    ).toBe('selection_inputs_invalid');
    expect(await db.selectFrom('sales').select('id').execute()).toHaveLength(0);
  });

  it('issues purchases only at the selected shift shop, with the assignment checked in the transaction', async () => {
    const program = await stampCard();
    const cashier = await onShift(CASHIER_A, CEDAR2);
    expect(
      await code(
        c.sales.create(cashier, CEDAR1, key(), {
          programs: [{ programId: program.id, itemCount: 1 }],
          posCanPark: false,
        } as never),
      ),
    ).toBe('shift_shop_required');
    const foreign = await sessionFor(SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId);
    expect(
      await code(
        c.sales.create(foreign, CEDAR1, key(), {
          programs: [{ programId: program.id, itemCount: 1 }],
          posCanPark: false,
        } as never),
      ),
    ).toBe('forbidden');
    expect(
      await code(c.sales.create(foreign, HARBOR1, key(), { programs: [], posCanPark: false } as never)),
    ).toBe('shift_shop_required');
  });
});

describe('QR-03: edit, expiry and late signup', () => {
  it('Edit invalidates the QR immediately; the corrected QR starts a new five-minute window', async () => {
    const program = await stampCard();
    const { cashier, created } = await ordinarySale(program.id, 2);
    const edited = await c.sales.edit(cashier, created.sale.id, key(), { expectedVersion: 1 });
    expect(edited.sale.status).toBe('editing');
    expect(await code(c.claims.scan({ qrToken: created.qr?.token as string, ip }))).toBe('qr_invalidated');
    h.clock.advance(4 * 60_000);
    const fresh = await c.sales.issueQr(cashier, created.sale.id, key(), {
      expectedVersion: edited.sale.version,
      inputs: { programs: [{ programId: program.id, itemCount: 4 }] },
    });
    expect(fresh.qr?.deadline).toBe(new Date(h.clock.now().getTime() + 5 * 60_000).toISOString());
    expect(fresh.sale.inputs).toEqual({ programs: [{ programId: program.id, itemCount: 4 }] });
    h.clock.advance(5 * 60_000 - 1);
    const scanned = await c.claims.scan({ qrToken: fresh.qr?.token as string, ip });
    const claimed = await c.claims.claim(await sessionFor(CUSTOMER_1), key(), {
      pendingToken: scanned.pendingToken,
    });
    expect(claimed.receipt.credits[0]?.quantity).toBe(4);
    // The original purchase instant is unchanged by the correction.
    const sale = await db
      .selectFrom('sales')
      .select(['purchased_at', 'created_at'])
      .executeTakeFirstOrThrow();
    expect(sale.purchased_at.toISOString()).toBe(sale.created_at.toISOString());
  });

  it('a QR expires unscanned at exactly five minutes and can be regenerated from the stored details', async () => {
    const program = await stampCard();
    const { cashier, created } = await ordinarySale(program.id, 1);
    h.clock.advance(5 * 60_000);
    expect(await code(c.claims.scan({ qrToken: created.qr?.token as string, ip }))).toBe('qr_expired');
    const read = await c.sales.read(cashier, created.sale.id);
    expect(read.status).toBe('qr_expired');
    const fresh = await c.sales.issueQr(cashier, created.sale.id, key(), { expectedVersion: read.version });
    expect(fresh.sale.status).toBe('issued');
    expect(await code(c.claims.scan({ qrToken: created.qr?.token as string, ip }))).toBe('qr_expired');
    await c.claims.scan({ qrToken: fresh.qr?.token as string, ip });
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(0);
  });

  it('the pending claim ends after 24 hours (or the program end, if earlier); a late signup inside it credits once', async () => {
    const program = await stampCard();
    const { created } = await ordinarySale(program.id, 2);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
    expect(scanned.claim.expiresAt).toBe(new Date(h.clock.now().getTime() + 24 * 3600_000).toISOString());
    h.clock.advance(24 * 3600_000 - 1);
    // A newcomer signs up through the fake provider and claims without rescanning.
    const provider = new FakeIdentityProvider('test', h.clock);
    const verified = await provider.verify('fake-synthetic-newcomer-1');
    if (!verified.ok) throw new Error('fake provider');
    const signed = await new IdentityService(db, h.clock, h.sessions).signIn(verified.identity, 'web');
    if (!signed.ok) throw new Error(signed.code);
    const auth = await h.sessions.authenticate(signed.session.accessToken as string);
    if (!auth.ok) throw new Error(auth.code);
    const claimed = await c.claims.claim(auth.principal, key(), { pendingToken: scanned.pendingToken });
    expect(claimed.receipt.credits).toHaveLength(1);
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(1);

    const second = await ordinarySale(program.id, 1);
    const late = await c.claims.scan({ qrToken: second.created.qr?.token as string, ip });
    h.clock.advance(24 * 3600_000);
    expect(
      await code(c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: late.pendingToken })),
    ).toBe('claim_expired');
  });

  it('a pending claim never outlives the program: it ends at the program end when that is earlier', async () => {
    const program = await stampCard();
    h.clock.set(local('2027-07-15', '12:00'));
    const { created } = await ordinarySale(program.id, 1);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
    expect(scanned.claim.expiresAt).toBe(local('2027-07-15', '22:00').toISOString());
  });
});

describe('QR-04: claim replay and a second shopper', () => {
  it('returns the original receipt to its claimant and nothing about them to anyone else', async () => {
    const program = await stampCard();
    const { created } = await ordinarySale(program.id, 2);
    const token = created.qr?.token as string;
    const scanned = await c.claims.scan({ qrToken: token, ip });
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    const first = await c.claims.claim(customer, operation, { pendingToken: scanned.pendingToken });
    // The response was lost: the same operation returns the same receipt and changes nothing.
    h.clock.advance(90_000);
    const again = await c.claims.claim(customer, operation, { pendingToken: scanned.pendingToken });
    expect(again.receipt).toEqual(first.receipt);
    expect(again.replayed).toBe(true);
    // A fresh app session with a new key: still the same receipt.
    const other = await c.claims.claim(await sessionFor(CUSTOMER_1), key(), {
      pendingToken: scanned.pendingToken,
    });
    expect(other.receipt).toEqual(first.receipt);
    // The camera re-reads the consumed QR: no new purchase; the claimant recovers the receipt.
    expect(await code(c.claims.scan({ qrToken: token, ip }))).toBe('already_processed');
    expect((await c.claims.lookup(customer, token)).receipt).toEqual(first.receipt);
    // A second shopper: the same answer as a stranger, with no claimant detail.
    const stranger = await sessionFor(CUSTOMER_2);
    const refused = await errorBody(c.claims.lookup(stranger, token));
    expect(refused).toEqual({
      code: 'already_processed',
      message: 'This purchase was already scanned or claimed',
    });
    expect(await code(c.claims.claim(stranger, key(), { pendingToken: scanned.pendingToken }))).toBe(
      'already_processed',
    );
    expect(await code(c.claims.purchase(stranger, created.sale.id))).toBe('purchase_not_found');
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(1);
    expect(await db.selectFrom('claims').select('id').execute()).toHaveLength(1);
    // The receipt is immutable in the database.
    expect(
      await code(
        db
          .updateTable('claims')
          .set({ selection_kind: 'none' })
          .execute()
          .then(() => undefined)
          .catch((error) => {
            throw Object.assign(new Error('db'), {
              getResponse: () => ({ code: (error as { constraint?: string }).constraint }),
            });
          }),
      ),
    ).toBe('claims_immutable');
  });

  it('the same key for a different pending claim is refused and changes nothing', async () => {
    const program = await stampCard();
    const one = await ordinarySale(program.id, 1);
    const two = await ordinarySale(program.id, 1);
    const p1 = await c.claims.scan({ qrToken: one.created.qr?.token as string, ip });
    const p2 = await c.claims.scan({ qrToken: two.created.qr?.token as string, ip });
    const customer = await sessionFor(CUSTOMER_1);
    const operation = key();
    await c.claims.claim(customer, operation, { pendingToken: p1.pendingToken });
    expect(await code(c.claims.claim(customer, operation, { pendingToken: p2.pendingToken }))).toBe(
      'idempotency_key_reused',
    );
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toHaveLength(1);
  });

  it('an unknown pending token reveals nothing, and the issuing cashier cannot claim their own purchase', async () => {
    const program = await stampCard();
    const { created } = await ordinarySale(program.id, 1);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
    expect(
      await code(
        c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: `tp_${'A'.repeat(43)}` }),
      ),
    ).toBe('claim_not_found');
    expect(
      await code(c.claims.claim(await sessionFor(CASHIER_A), key(), { pendingToken: scanned.pendingToken })),
    ).toBe('self_claim_forbidden');
  });
});

describe('sharing and exclusive selection at the claim', () => {
  it('credits the sharing set automatically, asks for a choice when an exclusive program qualifies, and accepts only offered options', async () => {
    const coffee = await stampCard({ name: 'Coffee card' });
    const visits = await published({
      name: 'Visit card',
      earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
      reward: { kind: 'item', description: 'Pastry' },
    });
    const exclusive = await published({
      name: 'Royal points',
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
      reward: { kind: 'item', description: 'Mug' },
      sharing: 'exclusive',
    });
    const cashier = await onShift();
    const created = await c.sales.create(cashier, CEDAR1, key(), {
      currency: 'USD',
      transactionSpendMinor: 500,
      programs: [
        { programId: coffee.id, itemCount: 2 },
        { programId: exclusive.id, eligibleSpendMinor: 450 },
      ],
      posCanPark: false,
    } as never);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
    const customer = await sessionFor(CUSTOMER_1);
    const required = await errorBody(c.claims.claim(customer, key(), { pendingToken: scanned.pendingToken }));
    expect(required.code).toBe('choice_required');
    expect(
      await code(
        c.claims.claim(customer, key(), {
          pendingToken: scanned.pendingToken,
          programIds: [coffee.id, exclusive.id],
        }),
      ),
    ).toBe('choice_invalid');
    const claimed = await c.claims.claim(customer, key(), {
      pendingToken: scanned.pendingToken,
      programIds: [exclusive.id],
    });
    expect(claimed.receipt).toMatchObject({
      selectionKind: 'exclusive',
      credits: [{ programId: exclusive.id, quantity: 4 }],
    });
    // Spend Target inputs stayed program-specific; the visit card and stamp card got nothing.
    const entries = await db.selectFrom('ledger_entries').select(['program_id', 'quantity']).execute();
    expect(entries).toEqual([{ program_id: exclusive.id, quantity: '4' }]);
    expect(visits.id).toBeTruthy();
  });
});

describe('authorization and revocation', () => {
  it('another retailer cannot read or change a sale; a revoked or signed-out cashier is refused inside the transaction', async () => {
    const program = await stampCard();
    const { cashier, created } = await ordinarySale(program.id, 1);
    const foreign = await sessionFor(SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId);
    expect(await code(c.sales.read(foreign, created.sale.id))).toBe('forbidden');
    expect(await code(c.sales.read(foreign, '00000000-0000-4000-8000-0000000000aa'))).toBe('forbidden');
    expect(await code(c.sales.edit(foreign, created.sale.id, key(), { expectedVersion: 1 }))).toBe(
      'forbidden',
    );

    await h.sessions.revoke(cashier.sessionId, CASHIER_A, 'sign_out');
    expect(await code(c.sales.edit(cashier, created.sale.id, key(), { expectedVersion: 1 }))).toBe(
      'unauthenticated',
    );

    const manager = await sessionFor(MANAGER_A);
    const fresh = await onShift();
    const assignment = await db
      .selectFrom('role_assignments')
      .select('id')
      .where('user_id', '=', CASHIER_A)
      .where('shop_id', '=', CEDAR1)
      .executeTakeFirstOrThrow();
    await c.staff.revokeAtShop(manager, CEDAR1, assignment.id, 'Left the shop');
    expect(await code(c.sales.edit(fresh, created.sale.id, key(), { expectedVersion: 1 }))).toBe('forbidden');
    // The manager voids it (same shop); the operation is audited without any token.
    const voided = await c.settlement.void(manager, created.sale.id, key(), {
      expectedVersion: 1,
      reason: 'bill_cancelled',
    });
    expect(voided.sale.status).toBe('voided');
    expect(await code(c.claims.scan({ qrToken: created.qr?.token as string, ip }))).toBe('qr_invalidated');
  });

  it('a cashier may void only their own unsettled sale; a manager may void any at the shop', async () => {
    const program = await stampCard();
    const manager = await onShift(MANAGER_A, CEDAR1);
    const managers = await c.sales.create(manager, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
      posCanPark: false,
    } as never);
    const cashier = await onShift();
    expect(
      await code(
        c.settlement.void(cashier, managers.sale.id, key(), { expectedVersion: 1, reason: 'payment_failed' }),
      ),
    ).toBe('forbidden');
    const own = await c.sales.create(cashier, CEDAR1, key(), {
      programs: [{ programId: program.id, itemCount: 1 }],
      posCanPark: false,
    } as never);
    const voided = await c.settlement.void(cashier, own.sale.id, key(), {
      expectedVersion: 1,
      reason: 'payment_failed',
    });
    expect(voided.sale).toMatchObject({ status: 'voided', voidReason: 'payment_failed' });
  });
});

describe('operation keys and permanent guards', () => {
  it('a lost creation response is replayed without the token; a fresh QR replaces the unseen one', async () => {
    const program = await stampCard();
    const cashier = await onShift();
    const operation = key();
    const body = { programs: [{ programId: program.id, itemCount: 1 }], posCanPark: false } as never;
    const first = await c.sales.create(cashier, CEDAR1, operation, body);
    const replay = await c.sales.create(cashier, CEDAR1, operation, body);
    expect(replay).toMatchObject({ qr: null, replayed: true, sale: { id: first.sale.id } });
    expect(
      await code(
        c.sales.create(cashier, CEDAR1, operation, {
          programs: [{ programId: program.id, itemCount: 2 }],
          posCanPark: false,
        } as never),
      ),
    ).toBe('idempotency_key_reused');
    const fresh = await c.sales.issueQr(cashier, first.sale.id, key(), {
      expectedVersion: replay.sale.version,
    });
    expect(await code(c.claims.scan({ qrToken: first.qr?.token as string, ip }))).toBe('qr_invalidated');
    await c.claims.scan({ qrToken: fresh.qr?.token as string, ip });
    // After the replay record is gone, the key kept on the sale still prevents a second purchase.
    await db.deleteFrom('idempotency_records').where('command', 'like', 'checkout.%').execute();
    const late = await c.sales.create(cashier, CEDAR1, operation, body);
    expect(late).toMatchObject({ replayed: true, sale: { id: first.sale.id } });
    expect(await db.selectFrom('sales').select('id').execute()).toHaveLength(1);
  });

  it('a stale version is refused with the current committed state', async () => {
    const program = await stampCard();
    const { cashier, created } = await ordinarySale(program.id, 1);
    await c.sales.edit(cashier, created.sale.id, key(), { expectedVersion: 1 });
    const refused = await errorBody(c.sales.edit(cashier, created.sale.id, key(), { expectedVersion: 1 }));
    expect(refused.code).toBe('sale_version_conflict');
    expect((refused.details as { sale: { status: string; version: number } }).sale).toMatchObject({
      status: 'editing',
      version: 2,
    });
  });
});

describe('receipt identity (decision D3)', () => {
  it('keeps identifiers exact: leading zeros, letters and Arabic-Indic digits', async () => {
    const program = await stampCard();
    const one = await ordinarySale(program.id, 1, { receiptReference: ' ٠٠١٢٣-a ', tillId: '02' });
    expect(one.created.sale).toMatchObject({ receiptReference: '00123-A', tillId: '02' });
    expect(
      await code(
        c.sales.create(one.cashier, CEDAR1, key(), {
          programs: [{ programId: program.id, itemCount: 1 }],
          posCanPark: false,
          receiptReference: '12 3',
        } as never),
      ),
    ).toBe('receipt_reference_invalid');
    expect(
      await code(
        c.sales.create(one.cashier, CEDAR1, key(), {
          programs: [{ programId: program.id, itemCount: 1 }],
          posCanPark: false,
          tillId: '7',
        } as never),
      ),
    ).toBe('receipt_reference_required');
  });

  it('credits one purchase per receipt identity; another till may reuse a reference; a missing till is ambiguous', async () => {
    const program = await stampCard();
    const claimWith = async (receiptReference: string, tillId?: string) => {
      const { created } = await ordinarySale(program.id, 1, {
        receiptReference,
        ...(tillId ? { tillId } : {}),
      });
      const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip });
      return c.claims.claim(await sessionFor(CUSTOMER_1), key(), { pendingToken: scanned.pendingToken });
    };
    await claimWith('0042', '1');
    expect(await code(claimWith('0042', '1'))).toBe('receipt_conflict');
    await claimWith('0042', '2');
    expect(await code(claimWith('0042'))).toBe('receipt_conflict');
    await claimWith('42', '1');
    const credits = await db
      .selectFrom('receipt_credits')
      .select(['receipt_reference', 'till_id'])
      .orderBy('created_at')
      .execute();
    expect(credits).toEqual([
      { receipt_reference: '0042', till_id: '1' },
      { receipt_reference: '0042', till_id: '2' },
      { receipt_reference: '42', till_id: '1' },
    ]);
    // The database refuses the ambiguous and the duplicate directly too.
    const sale = await db.selectFrom('sales').select(['id', 'business_date']).executeTakeFirstOrThrow();
    const insert = (till: string | null) =>
      db
        .insertInto('receipt_credits')
        .values({
          retailer_id: A.id,
          shop_id: CEDAR1,
          business_date: '2027-06-01',
          receipt_reference: '0042',
          till_id: till,
          source_kind: 'sale',
          sale_id: sale.id,
          created_at: h.clock.now(),
        })
        .execute()
        .then(
          () => 'inserted',
          (error: { constraint?: string }) => error.constraint,
        );
    expect(await insert(null)).toBe('receipt_credits_till_ambiguous');
    expect(await insert('2')).toBe('receipt_credits_identity_key');
  });
});
