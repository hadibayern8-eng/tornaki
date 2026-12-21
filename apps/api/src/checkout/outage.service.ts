import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { z } from 'zod';
import type { outageClaimRequest, OutageShopQuery } from '@tornaki/contracts';
import type { Database } from '@tornaki/db';
import { isOpen, localDateOf, outageSubmissionDeadline } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import {
  ApiError,
  forbidden,
  invalidRequest,
  isUniqueViolation,
  rateLimited,
  unauthenticated,
} from '../errors.js';
import { pageOf } from '../pagination.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { decodeEvidence } from '../retail/evidence.js';
import { claimOperation, completeOperation, operationKeyReused } from './operations.js';
import { outageClaimView, proofStatuses, type OutageClaimRow } from './outage-model.js';
import type { OutageProofs } from './outage-proofs.js';
import { lockReceiptGroup, parseReceipt } from './receipts.js';

/** What a submission's operation key is bound to (the proof by its digest). */
interface SubmissionFacts {
  shopId: string;
  purchasedAt: Date;
  receiptReference: string;
  tillId: string | null;
  sha256: string;
}

const unprocessable = (code: string, message: string) =>
  new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);

/**
 * The customer side of outage receipt claims (business flow: Platform outage at the till; checkout
 * rule 9; owner decision 41, D3 and D4; docs/decisions/0017 and 0018). A signed-in customer submits
 * the shop, purchase time, receipt reference, optional till and proof of purchase, for a purchase
 * inside a recorded outage and within 48 hours after its restoration. The proof goes to the private
 * evidence store. The manager's side is `OutageReviewService`.
 */
export class OutageService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
    private readonly proofs: OutageProofs,
  ) {}

  async #limit(rules: Parameters<PostgresRateLimiter['consume']>[0]) {
    const decision = await this.limiter.consume(rules);
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
  }

  /** The claim this customer already created with this operation key, with its proof's digest. */
  async #submitted(db: Kysely<Database> | Transaction<Database>, customerId: string, key: string) {
    const row = await db
      .selectFrom('outage_claims as o')
      .innerJoin('outage_evidence as e', 'e.outage_claim_id', 'o.id')
      .selectAll('o')
      .select('e.sha256')
      .where('o.customer_id', '=', customerId)
      .where('o.submit_key', '=', key)
      .executeTakeFirst();
    return row ?? null;
  }

  /** The same key must carry the same request: compared with the facts kept on the claim itself. */
  #requireSame(row: OutageClaimRow & { sha256: string }, facts: SubmissionFacts) {
    if (
      row.shop_id !== facts.shopId ||
      row.purchased_at.getTime() !== facts.purchasedAt.getTime() ||
      row.receipt_reference !== facts.receiptReference ||
      row.till_id !== facts.tillId ||
      row.sha256 !== facts.sha256
    )
      throw operationKeyReused();
  }

  /**
   * Submit a claim, or recover the one this operation already created. The operation key is kept on
   * the claim permanently, so it is looked up first: an identical retry is answered with the existing
   * claim whatever time it is, without using the submission limit, storing the proof again or
   * scanning it. Only a submission that does not exist yet meets the 48-hour window.
   */
  async submit(principal: Principal, key: string, body: z.infer<typeof outageClaimRequest>) {
    const receipt = parseReceipt(body);
    if (!receipt.receiptReference)
      throw unprocessable('receipt_reference_required', 'Enter the receipt reference');
    const purchase = {
      shopId: body.shopId,
      purchasedAt: new Date(body.purchasedAt),
      receiptReference: receipt.receiptReference,
      tillId: receipt.tillId,
    };
    if (await this.#submitted(this.db, principal.userId, key)) {
      await this.#limit(LIMITS.outageRecovery(principal.userId));
      const { sha256 } = decodeEvidence(body.evidence.dataBase64, body.evidence.contentType);
      const row = await this.db.transaction().execute(async (trx) => {
        if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
        const existing = await this.#submitted(trx, principal.userId, key);
        if (!existing) throw forbidden();
        this.#requireSame(existing, { ...purchase, sha256 });
        return existing;
      });
      return { claim: await this.#view(row), replayed: true };
    }

    await this.#limit(LIMITS.outageSubmission(principal.userId));
    const now = this.clock.now();
    const { shop, outageId } = await this.#eligible(purchase, now);
    const { bytes, sha256 } = decodeEvidence(body.evidence.dataBase64, body.evidence.contentType);
    const objectKey = await this.proofs.put(shop.retailer_id, bytes, body.evidence.contentType);
    let result: { row: OutageClaimRow; replayed: boolean };
    try {
      result = await this.db.transaction().execute(async (trx) => {
        const claim = await claimOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.outage_submit',
          key,
          request: {
            shopId: shop.id,
            purchasedAt: purchase.purchasedAt.toISOString(),
            receipt: purchase.receiptReference,
            till: purchase.tillId,
            sha256,
          },
          record: {},
          now,
        });
        if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
        const existing = await this.#submitted(trx, principal.userId, key);
        if (claim.kind === 'replay' || existing) {
          if (!existing) throw forbidden();
          this.#requireSame(existing, { ...purchase, sha256 });
          return { row: existing, replayed: true };
        }
        const businessDate = localDateOf(purchase.purchasedAt, shop.time_zone);
        await lockReceiptGroup(trx, {
          retailerId: shop.retailer_id,
          shopId: shop.id,
          businessDate,
          receiptReference: purchase.receiptReference,
        });
        let row: OutageClaimRow;
        try {
          row = await trx
            .insertInto('outage_claims')
            .values({
              retailer_id: shop.retailer_id,
              shop_id: shop.id,
              customer_id: principal.userId,
              outage_id: outageId,
              submit_key: key,
              purchased_at: purchase.purchasedAt,
              business_date: businessDate,
              receipt_reference: purchase.receiptReference,
              till_id: purchase.tillId,
              status: 'pending',
              submitted_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
        } catch (error) {
          if (isUniqueViolation(error, 'outage_claims_customer_receipt_idx')) {
            throw new ApiError(
              HttpStatus.CONFLICT,
              'outage_claim_duplicate',
              'You already submitted this receipt',
            );
          }
          throw error;
        }
        await trx
          .insertInto('outage_evidence')
          .values({
            retailer_id: shop.retailer_id,
            outage_claim_id: row.id,
            object_key: objectKey,
            content_type: body.evidence.contentType,
            byte_size: bytes.length,
            sha256,
            scan_status: 'quarantined',
            uploaded_by: principal.userId,
            uploaded_at: now,
          })
          .execute();
        await writeAudit(trx, this.clock, {
          action: 'outage_claim.submitted',
          actorUserId: principal.userId,
          subjectUserId: principal.userId,
          retailerId: shop.retailer_id,
          shopId: shop.id,
          details: { outageClaimId: row.id, byteSize: bytes.length },
        });
        await completeOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.outage_submit',
          key,
          record: { outageClaimId: row.id },
        });
        return { row, replayed: false };
      });
    } catch (error) {
      await this.proofs.discard(objectKey);
      throw error;
    }
    // Two identical requests at once each stored a copy: only the first one's belongs to the claim.
    if (result.replayed) await this.proofs.discard(objectKey);
    else await this.proofs.process([result.row.id], bytes);
    return { claim: await this.#view(result.row), replayed: result.replayed };
  }

  /** A new submission: inside a recorded outage, after its restoration and within 48 hours of it. */
  async #eligible(purchase: { shopId: string; purchasedAt: Date }, now: Date) {
    if (purchase.purchasedAt.getTime() > now.getTime())
      throw unprocessable('purchase_in_future', 'The purchase time is in the future');
    const shop = await this.db
      .selectFrom('shops')
      .select(['id', 'retailer_id', 'time_zone'])
      .where('id', '=', purchase.shopId)
      .executeTakeFirst();
    if (!shop) throw new ApiError(HttpStatus.NOT_FOUND, 'shop_not_found', 'No such shop');
    const outages = await this.db
      .selectFrom('service_outages')
      .selectAll()
      .where('started_at', '<=', purchase.purchasedAt)
      .where('restored_at', '>', purchase.purchasedAt)
      .orderBy('restored_at', 'desc')
      .execute();
    if (outages.length === 0)
      throw unprocessable('outage_not_recorded', 'No platform outage was recorded at this purchase time');
    // Measured from the restoration, never from the purchase.
    const outage = outages.find(
      (row) =>
        row.restored_at.getTime() <= now.getTime() && isOpen(outageSubmissionDeadline(row.restored_at), now),
    );
    if (!outage)
      throw unprocessable(
        'outage_window_closed',
        'Outage claims are accepted within 48 hours after service restoration',
      );
    return { shop, outageId: outage.id };
  }

  async #view(row: OutageClaimRow) {
    return outageClaimView(row, (await proofStatuses(this.db, [row.id])).get(row.id) ?? null);
  }

  /**
   * One page of the active shops a customer can name in an outage claim (name and brand only: public
   * business facts), by name and then ID, so shops sharing a name are never skipped or repeated. The
   * text only narrows this list; discovery and search arrive in phase 06.
   */
  async shops(query: OutageShopQuery) {
    const active = this.db.selectFrom('shops as s').where('s.lifecycle_status', '=', 'active');
    if (query.cursor && !(await active.select('s.id').where('s.id', '=', query.cursor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = await active
      .innerJoin('brands as b', 'b.id', 's.brand_id')
      .select(['s.id', 's.name', 'b.name as brand'])
      .$if(query.q !== '', (qb) =>
        qb.where(
          sql<boolean>`(strpos(lower(s.name), lower(${query.q})) > 0
            or strpos(lower(b.name), lower(${query.q})) > 0)`,
        ),
      )
      .$if(query.cursor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(s.name, s.id) > (select c.name, c.id from shops c where c.id = ${query.cursor})`,
        ),
      )
      .orderBy('s.name')
      .orderBy('s.id')
      .limit(query.limit + 1)
      .execute();
    const page = pageOf(rows, query);
    return { shops: page.rows, nextCursor: page.nextCursor };
  }

  /** The customer's own outage claims. */
  async mine(principal: Principal) {
    const rows = await this.db
      .selectFrom('outage_claims')
      .selectAll()
      .where('customer_id', '=', principal.userId)
      .orderBy('submitted_at', 'desc')
      .limit(50)
      .execute();
    const statuses = await proofStatuses(
      this.db,
      rows.map((row) => row.id),
    );
    return { claims: rows.map((row) => outageClaimView(row, statuses.get(row.id) ?? null)) };
  }
}
