import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { localDateOf } from '@tornaki/domain';
import { FakeIdentityProvider } from '../../src/auth/identity-provider.js';
import type { Principal } from '../../src/auth/session.service.js';
import { ComplaintsService } from '../../src/complaints/complaints.service.js';
import { VerificationCodeKeyring } from '../../src/identity/code-keys.js';
import { DeletionProofService } from '../../src/identity/deletion-proof.service.js';
import { PlatformAuthorizationService } from '../../src/platform/platform-authorization.service.js';
import { DeletionService } from '../../src/privacy/deletion.service.js';
import { ReturnsService } from '../../src/returns/returns.service.js';
import { RewardCasesService } from '../../src/rewards/cases.service.js';
import { CollectionService } from '../../src/rewards/collection.service.js';
import { WalletService } from '../../src/wallet/wallet.service.js';
import { TEST_CODE_KEYS } from '../../../../tests/support/integration.js';
import { A, CASHIER_A, CEDAR1, WEB_BASE, createCheckoutHarness, key } from './checkout-harness.js';

export * from './checkout-harness.js';

export const CASHIER_A2 = SYNTHETIC_PERSONAS['synthetic-cashier-a2'].userId;
export const MANAGER_A2 = SYNTHETIC_PERSONAS['synthetic-manager-a2'].userId;
export const SUPPORT = SYNTHETIC_PERSONAS['synthetic-support'].userId;
export const MANAGER_B = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;

/**
 * Phase 05 harness: the phase 04 harness (real PostgreSQL, fake clock, synthetic tenants, Retailer A
 * paid) plus the returns, collection, review-case, complaint, wallet and deletion services on the same
 * clock. Purchases are made through the real checkout services (sale, scan, claim). Synthetic data only.
 */
export function createRewardsHarness(poolSize = 16) {
  const base = createCheckoutHarness(poolSize);
  const { h, db, c } = base;
  const r = {} as {
    returns: ReturnsService;
    collection: CollectionService;
    cases: RewardCasesService;
    complaints: ComplaintsService;
    wallet: WalletService;
    proofs: DeletionProofService;
    deletion: DeletionService;
    platform: PlatformAuthorizationService;
  };

  async function reset(start?: string) {
    await base.reset(start);
    r.platform = new PlatformAuthorizationService(db, h.clock, h.sessions);
    r.returns = new ReturnsService(db, h.clock, c.authz, h.sessions);
    r.collection = new CollectionService(
      db,
      h.clock,
      c.authz,
      h.sessions,
      c.limiter,
      VerificationCodeKeyring.parse(TEST_CODE_KEYS, 'test'),
      WEB_BASE,
    );
    r.cases = new RewardCasesService(db, h.clock, c.authz, h.sessions);
    r.complaints = new ComplaintsService(db, h.clock, c.authz, r.platform, h.sessions, c.limiter);
    r.wallet = new WalletService(db, h.clock, c.authz);
    r.proofs = new DeletionProofService(
      db,
      h.clock,
      h.sessions,
      new FakeIdentityProvider('test', h.clock),
      c.phones,
      c.limiter,
    );
    r.deletion = new DeletionService(db, h.clock, c.limiter, r.proofs);
  }

  /**
   * A claimed ordinary purchase through the real checkout: the cashier creates it, the customer's
   * phone scans its QR, the customer claims it. Returns the sale and the claim's receipt.
   */
  async function buy(input: {
    customer: Principal;
    programs?: { programId: string; itemCount?: number; eligibleSpendMinor?: number }[];
    currency?: 'USD' | 'LBP';
    transactionSpendMinor?: number;
    cashierId?: string;
    shopId?: string;
    receiptReference?: string;
    tillId?: string;
    programIds?: string[];
  }) {
    const cashier = await base.onShift(input.cashierId ?? CASHIER_A, input.shopId ?? CEDAR1);
    const created = await c.sales.create(cashier, input.shopId ?? CEDAR1, key(), {
      programs: input.programs ?? [],
      ...(input.currency ? { currency: input.currency } : {}),
      ...(input.transactionSpendMinor !== undefined
        ? { transactionSpendMinor: input.transactionSpendMinor }
        : {}),
      ...(input.receiptReference ? { receiptReference: input.receiptReference } : {}),
      ...(input.tillId ? { tillId: input.tillId } : {}),
    } as never);
    const scanned = await c.claims.scan({ qrToken: created.qr?.token as string, ip: '198.51.100.77' });
    const claimed = await c.claims.claim(input.customer, key(), {
      pendingToken: scanned.pendingToken,
      ...(input.programIds ? { programIds: input.programIds } : {}),
    });
    return {
      saleId: created.sale.id as string,
      reference: created.sale.reference as string,
      receipt: claimed.receipt,
    };
  }

  /** The customer's reward in a program. */
  async function rewardOf(programId: string, customerId: string) {
    return db
      .selectFrom('program_rewards')
      .selectAll()
      .where('program_id', '=', programId)
      .where('customer_id', '=', customerId)
      .executeTakeFirst();
  }

  async function balanceOf(programId: string, customerId: string) {
    const row = await db
      .selectFrom('program_progress')
      .select('balance')
      .where('program_id', '=', programId)
      .where('customer_id', '=', customerId)
      .executeTakeFirst();
    return row ? Number(row.balance) : null;
  }

  /** The full collection: code, verification, QR and the customer's confirmation. */
  async function collect(input: {
    customer: Principal;
    rewardId: string;
    cashier: Principal;
    shopId?: string;
  }) {
    const shown = await r.collection.issueCode(input.customer, input.rewardId, key());
    const attempt = await r.collection.verify(input.cashier, input.shopId ?? CEDAR1, key(), {
      code: shown.code as string,
    });
    const issued = await r.collection.issueQr(input.cashier, attempt.attemptId, key());
    const token = tokenOf(issued.qr?.url as string);
    const confirmed = await r.collection.confirm(input.customer, key(), token);
    return { attempt, issued, token, confirmed };
  }

  /** A shop's business date now (the synthetic shops keep Beirut time): the default POS refund date. */
  async function businessDate(shopId: string = CEDAR1): Promise<string> {
    const shop = await db
      .selectFrom('shops')
      .select('time_zone')
      .where('id', '=', shopId)
      .executeTakeFirstOrThrow();
    return localDateOf(h.clock.now(), shop.time_zone);
  }

  /** The handover review the customer is shown on the reward record (owner decision 52, P05-07). */
  async function reviewOf(customer: Principal, rewardId: string): Promise<string> {
    const shown = await r.wallet.reward(customer, rewardId);
    if (!shown.handover) throw new Error('no handover review is shown');
    return shown.handover.reviewId;
  }

  /**
   * Put Retailer A's subscription in a billing state directly, as a worker would have left it (or not
   * yet): frozen for an unpaid renewal, or a cancellation ending at `paidThrough` with the stored status
   * still `active` (a delayed worker).
   */
  async function subscription(
    state: { kind: 'frozen' } | { kind: 'cancelling'; paidThrough: Date } | { kind: 'ended'; endedAt: Date },
  ) {
    const now = h.clock.now();
    const set =
      state.kind === 'frozen'
        ? { status: 'frozen' as const, frozen_at: now, freeze_reason: 'manual_unpaid' as const }
        : state.kind === 'cancelling'
          ? { cancel_at_period_end: true, paid_through: state.paidThrough }
          : {
              status: 'ended' as const,
              ended_at: state.endedAt,
              paid_through: state.endedAt,
              cancel_at_period_end: true,
            };
    await db
      .updateTable('subscriptions')
      .set({ ...set, updated_at: now })
      .where('retailer_id', '=', A.id)
      .execute();
  }

  return { ...base, r, reset, buy, rewardOf, balanceOf, collect, subscription, reviewOf, businessDate };
}

/** The bearer token in a collection link's fragment (`/r/#t=…`). */
export function tokenOf(url: string): string {
  return url.slice(url.indexOf('#t=') + 3);
}
