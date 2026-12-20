import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { SYNTHETIC_PERSONAS, SYNTHETIC_PHONES, type DbPool } from '@tornaki/db';
import { FakeMalwareScanner, FakeVerificationSender, LocalEvidenceStore } from '@tornaki/platform';
import type { Principal } from '../../src/auth/session.service.js';
import { AuthorizationService } from '../../src/authorization/authorization.service.js';
import { StaffService } from '../../src/authorization/staff.service.js';
import { ClaimsService } from '../../src/checkout/claims.service.js';
import { OutageProofs } from '../../src/checkout/outage-proofs.js';
import { OutageReviewService } from '../../src/checkout/outage-review.service.js';
import { OutageService } from '../../src/checkout/outage.service.js';
import { SalesService } from '../../src/checkout/sales.service.js';
import { SettlementService } from '../../src/checkout/settlement.service.js';
import { VerificationCodeKeyring } from '../../src/identity/code-keys.js';
import { IdentityService } from '../../src/identity/identity.service.js';
import { PhoneVerificationService } from '../../src/identity/phone.service.js';
import { LedgerRefusal } from '../../src/loyalty/ledger.js';
import { PostgresRateLimiter } from '../../src/rate-limit.js';
import { TEST_CODE_KEYS, waitFor } from '../../../../tests/support/integration.js';
import { A, CEDAR, CEDAR1, createHarness } from './programs-harness.js';

export * from './programs-harness.js';

export const WEB_BASE = 'http://localhost:3001';
export const MANAGER_A = SYNTHETIC_PERSONAS['synthetic-manager-a'].userId;
export const CASHIER_A = SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId;
export const PHONE_CUSTOMER = SYNTHETIC_PHONES.phoneCustomer.userId;
/** A 1x1 PNG: synthetic proof of purchase, never a real receipt. */
export const SYNTHETIC_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
).toString('base64');

let keyCounter = 0;
/** A new operation key (one logical action). */
export const key = () => `chk-${process.pid}-${Date.now().toString(36)}-${(keyCounter += 1)}`;

/**
 * Phase 04 harness: the phase 03 harness (real PostgreSQL, fake clock, seeded synthetic tenants,
 * Retailer A paid through the fake gateway) plus the checkout services on the same clock, a local
 * evidence folder, the fake malware scanner and the fake WhatsApp sender. Synthetic data only.
 */
export function createCheckoutHarness(poolSize = 16) {
  const base = createHarness(poolSize);
  const { h, db } = base;
  const c = {} as {
    authz: AuthorizationService;
    staff: StaffService;
    sales: SalesService;
    settlement: SettlementService;
    claims: ClaimsService;
    outage: OutageService;
    review: OutageReviewService;
    store: LocalEvidenceStore;
    scanner: FakeMalwareScanner;
    phones: PhoneVerificationService;
    sender: FakeVerificationSender;
    limiter: PostgresRateLimiter;
  };

  async function reset(start?: string) {
    await base.reset(start);
    c.authz = new AuthorizationService(db);
    c.staff = new StaffService(db, h.clock, c.authz, h.sessions);
    c.limiter = new PostgresRateLimiter(db, h.clock);
    c.sales = new SalesService(db, h.clock, c.authz, h.sessions, WEB_BASE);
    c.settlement = new SettlementService(db, h.clock, c.authz, h.sessions);
    c.claims = new ClaimsService(db, h.clock, h.sessions, c.limiter);
    c.store = new LocalEvidenceStore(await mkdtemp(join(tmpdir(), 'tornaki-p04-evidence-')), 'test');
    c.scanner = new FakeMalwareScanner('test');
    const proofs = new OutageProofs(db, h.clock, c.store, c.scanner);
    c.outage = new OutageService(db, h.clock, h.sessions, c.limiter, proofs);
    c.review = new OutageReviewService(db, h.clock, c.authz, h.sessions, proofs);
    c.sender = new FakeVerificationSender(h.clock, 'test');
    c.phones = new PhoneVerificationService(
      db,
      h.clock,
      c.sender,
      c.limiter,
      new IdentityService(db, h.clock, h.sessions),
      VerificationCodeKeyring.parse(TEST_CODE_KEYS, 'test'),
    );
  }

  /** A signed-in session for any seeded user (no provider round trip), at the current fake time. */
  async function sessionFor(userId: string, mfa = false): Promise<Principal> {
    const issued = await h.sessions.issue({
      userId,
      identityId: null,
      clientKind: 'mobile',
      authenticatedAt: h.clock.now(),
    });
    if (mfa) await h.sessions.markMfaVerified(issued.sessionId);
    const result = await h.sessions.authenticate(issued.accessToken);
    if (!result.ok) throw new Error(result.code);
    return result.principal;
  }

  /** A cashier (or manager) with the shift started at a shop. */
  async function onShift(userId: string = CASHIER_A, shopId: string = CEDAR1): Promise<Principal> {
    const principal = await sessionFor(userId);
    await c.staff.startShift(principal, shopId, key());
    return principal;
  }

  /** A synthetic capped offer at Cedar Cup with branch allocations (decision D1: fixtures only). */
  async function cappedOffer(
    options: {
      cap?: number | null;
      allocations?: Record<string, number>;
      earnsLoyalty?: boolean;
      kind?: 'capped' | 'customer_specific';
      valueMinor?: number;
      currency?: 'USD' | 'LBP';
      endsAt?: Date;
      cashierLimit?: number | null;
      oncePerNumber?: boolean;
    } = {},
  ) {
    const now = h.clock.now();
    const cap = options.cap === undefined ? 1 : options.cap;
    const offer = await db
      .insertInto('offers')
      .values({
        retailer_id: A.id,
        brand_id: CEDAR,
        title: 'Synthetic first-coffee offer',
        kind: options.kind ?? 'capped',
        value_minor: options.valueMinor ?? 500,
        currency: options.currency ?? 'USD',
        earns_loyalty: options.earnsLoyalty ?? true,
        once_per_number: options.oncePerNumber ?? true,
        starts_at: new Date(now.getTime() - 60_000),
        ends_at: options.endsAt ?? new Date(now.getTime() + 30 * 24 * 3600_000),
        global_cap: cap,
        global_remaining: cap,
        cashier_limit: options.cashierLimit ?? null,
        is_synthetic: true,
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const [shopId, allocated] of Object.entries(options.allocations ?? { [CEDAR1]: cap ?? 10 })) {
      await db
        .insertInto('offer_branch_allocations')
        .values({ offer_id: offer.id, retailer_id: A.id, shop_id: shopId, allocated, remaining: allocated })
        .execute();
    }
    return offer.id;
  }

  /** A shop's POS parking setting, as its owner would set it (owner decision 42). */
  async function posParking(setting: 'supported' | 'unsupported' | 'unknown', shopId: string = CEDAR1) {
    await db.updateTable('shops').set({ pos_parking: setting }).where('id', '=', shopId).execute();
  }

  /** Hold a row lock in another connection until released (staging a race deterministically). */
  async function hold(sqlText: string, params: unknown[]) {
    const client = await base.pool.connect();
    await client.query('BEGIN');
    await client.query(sqlText, params);
    return async () => {
      await client.query('COMMIT');
      client.release();
    };
  }

  /** Wait until `count` sessions of this database are blocked on a lock. */
  async function blocked(count: number) {
    await waitFor(
      async () => {
        const { rows } = await base.pool.query<{ n: string }>(
          `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        return Number(rows[0]?.n) >= count ? true : undefined;
      },
      { what: `${count} blocked sessions`, intervalMs: 25 },
    );
  }

  return {
    ...base,
    hold,
    blocked,
    c,
    reset,
    sessionFor,
    onShift,
    cappedOffer,
    posParking,
    pool: base.pool as DbPool,
  };
}

/** The stable error code of a refusal, as the programs harness does, plus checkout API errors. */
export async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LedgerRefusal) return error.code;
    const body = (error as HttpException).getResponse?.() as { code?: string } | undefined;
    if (body?.code) return body.code;
    throw error;
  }
  throw new Error('expected a refusal');
}

export async function errorBody(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error) {
    return (error as HttpException).getResponse() as Record<string, unknown>;
  }
  throw new Error('expected a refusal');
}
