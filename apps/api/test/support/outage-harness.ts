import type { ProofLimits } from '../../src/checkout/outage-proofs.js';
import { OutageProofs } from '../../src/checkout/outage-proofs.js';
import { OutageReviewService } from '../../src/checkout/outage-review.service.js';
import { OutageService } from '../../src/checkout/outage.service.js';
import {
  CASHIER_A,
  CEDAR1,
  MANAGER_A,
  SYNTHETIC_PNG,
  code,
  createCheckoutHarness,
  key,
} from './checkout-harness.js';

export * from './checkout-harness.js';

/** The checkout harness plus a recorded outage, submitted claims and the manager's decisions. */
export function createOutageHarness(poolSize = 20) {
  const t = createCheckoutHarness(poolSize);
  const { h, db, c, sessionFor, onShift, published, cappedOffer } = t;
  let purchasedAt: Date;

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

  async function submit(
    customer: string,
    receipt: string,
    till?: string,
    shopId: string = CEDAR1,
    service: OutageService = c.outage,
  ) {
    const sent = await service.submit(await sessionFor(customer), key(), {
      shopId,
      purchasedAt: purchasedAt.toISOString(),
      receiptReference: receipt,
      ...(till === undefined ? {} : { tillId: till }),
      evidence: { contentType: 'image/png', dataBase64: SYNTHETIC_PNG },
    });
    return sent.claim.id;
  }

  /** The manager approves with one item of each program. */
  async function approve(claimId: string, programIds: string[], operation = key()) {
    return c.review.decide(await sessionFor(MANAGER_A), CEDAR1, claimId, operation, {
      expectedVersion: 1,
      decision: 'approve',
      reason: 'Matched POS',
      inputs: { programs: programIds.map((programId) => ({ programId, itemCount: 1 })) },
    });
  }

  /** An online purchase whose QR is live. */
  async function onlineSale(
    options: {
      receipt?: string;
      till?: string;
      offerId?: string;
      shopId?: string;
      programs?: string[];
    } = {},
  ) {
    const programs = options.programs ?? [(await published()).id];
    const shopId = options.shopId ?? CEDAR1;
    const cashier = await onShift(CASHIER_A, shopId);
    const created = await c.sales.create(cashier, shopId, key(), {
      programs: programs.map((programId) => ({ programId, itemCount: 1 })),
      ...(options.offerId ? { offerId: options.offerId } : {}),
      ...(options.receipt ? { receiptReference: options.receipt } : {}),
      ...(options.till ? { tillId: options.till } : {}),
    } as never);
    return { programs, cashier, sale: created.sale, qrToken: created.qr?.token as string };
  }

  /** Another API process over the same database, storage and scanner. */
  function otherProcess(limits: ProofLimits) {
    const proofs = new OutageProofs(db, h.clock, c.store, c.scanner, limits);
    return {
      proofs,
      review: new OutageReviewService(db, h.clock, c.authz, h.sessions, proofs),
      outage: new OutageService(db, h.clock, h.sessions, c.limiter, proofs),
    };
  }

  const entries = async () => (await db.selectFrom('ledger_entries').select('id').execute()).length;
  const row = (saleId: string) =>
    db.selectFrom('sales').selectAll().where('id', '=', saleId).executeTakeFirstOrThrow();

  return { ...t, cappedOffer, outage, submit, approve, onlineSale, otherProcess, entries, row };
}

/** 'ok', or the stable code of the refusal. */
export const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error) => code(Promise.reject(error)),
  );
