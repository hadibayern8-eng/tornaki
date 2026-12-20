import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { z } from 'zod';
import type { outageClaimRequest, outageDecisionRequest } from '@tornaki/contracts';
import { localDateText, type Database } from '@tornaki/db';
import {
  isOfferedChoice,
  isOpen,
  localDateOf,
  outageSubmissionDeadline,
  type PurchaseInputs,
  type SelectionOption,
} from '@tornaki/domain';
import type { Clock, EvidenceStore, MalwareScanner } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, forbidden, isUniqueViolation, rateLimited, unauthenticated } from '../errors.js';
import { LedgerRefusal, recordEarning } from '../loyalty/ledger.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { decodeEvidence } from '../retail/evidence.js';
import { claimOperation, completeOperation } from './operations.js';
import { creditReceipt, parseReceipt } from './receipts.js';
import { purchaseSelection } from './selection.js';

type Trx = Transaction<Database>;
type OutageRow = Awaited<ReturnType<typeof loadClaim>>;

/** Provisional evidence retention (owner decision 41, D4): 90 days after the case closes. */
export const OUTAGE_EVIDENCE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

async function loadClaim(db: Kysely<Database> | Trx, id: string) {
  return db.selectFrom('outage_claims').selectAll().where('id', '=', id).executeTakeFirst();
}

/**
 * Outage receipt claims (business flow: Platform outage at the till; checkout rule 9; owner
 * decision 41, D3 and D4; docs/decisions/0017). A signed-in customer submits the shop, purchase
 * time, receipt reference, optional till and proof of purchase, for a purchase inside a recorded
 * outage and within 48 hours after its restoration. The proof goes to the private evidence store
 * under an opaque key, quarantined, then scanned; only the same-shop manager reviewing outage
 * claims (`outage_claim.review`) can read it, and each read is audited without content. The
 * manager confirms the purchase inputs against the POS record; an approval records ordinary
 * loyalty once (receipt identity across online purchases and earlier outage claims), judged at
 * the original purchase time. Anything the manager cannot settle goes to support uncredited.
 */
export class OutageService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    readonly authz: AuthorizationService,
    readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
    private readonly store: EvidenceStore,
    private readonly scanner: MalwareScanner,
  ) {}

  #view(row: NonNullable<OutageRow>, evidenceStatus: string | null) {
    return {
      id: row.id,
      shopId: row.shop_id,
      status: row.status,
      version: row.version,
      purchasedAt: row.purchased_at.toISOString(),
      businessDate: localDateText(row.business_date),
      receiptReference: row.receipt_reference,
      tillId: row.till_id,
      submittedAt: row.submitted_at.toISOString(),
      decidedAt: row.decided_at?.toISOString() ?? null,
      decisionReason: row.decision_reason,
      credited: row.credited ?? null,
      evidenceStatus,
    };
  }

  async #evidenceStatus(db: Kysely<Database> | Trx, claimId: string) {
    const row = await db
      .selectFrom('outage_evidence')
      .select('scan_status')
      .where('outage_claim_id', '=', claimId)
      .executeTakeFirst();
    return row?.scan_status ?? null;
  }

  async submit(principal: Principal, key: string, body: z.infer<typeof outageClaimRequest>) {
    const decision = await this.limiter.consume(LIMITS.outageSubmission(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const now = this.clock.now();
    const receipt = parseReceipt(body);
    const purchasedAt = new Date(body.purchasedAt);
    if (purchasedAt.getTime() > now.getTime()) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'purchase_in_future',
        'The purchase time is in the future',
      );
    }
    const shop = await this.db
      .selectFrom('shops')
      .select(['id', 'retailer_id', 'time_zone'])
      .where('id', '=', body.shopId)
      .executeTakeFirst();
    if (!shop) throw new ApiError(HttpStatus.NOT_FOUND, 'shop_not_found', 'No such shop');
    // The purchase must fall inside a recorded outage, and the claim within 48 hours of its
    // restoration (measured from the restoration, never from the purchase).
    const outages = await this.db
      .selectFrom('service_outages')
      .selectAll()
      .where('started_at', '<=', purchasedAt)
      .where('restored_at', '>', purchasedAt)
      .orderBy('restored_at', 'desc')
      .execute();
    if (outages.length === 0) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'outage_not_recorded',
        'No platform outage was recorded at this purchase time',
      );
    }
    // After restoration, and before restoration + 48 hours.
    const outage = outages.find(
      (row) =>
        row.restored_at.getTime() <= now.getTime() && isOpen(outageSubmissionDeadline(row.restored_at), now),
    );
    if (!outage) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'outage_window_closed',
        'Outage claims are accepted within 48 hours after service restoration',
      );
    }
    if (!receipt.receiptReference)
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'receipt_reference_required',
        'Enter the receipt reference',
      );
    const { bytes, sha256 } = decodeEvidence(body.evidence.dataBase64, body.evidence.contentType);
    if (this.store.mode === 'disabled') {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'evidence_storage_unavailable',
        'Evidence storage is not configured',
      );
    }
    const objectKey = `outage/${shop.retailer_id}/${randomUUID()}`;
    await this.store.put(objectKey, bytes, body.evidence.contentType);
    let result: { row: NonNullable<OutageRow>; replayed: boolean };
    try {
      result = await this.db.transaction().execute(async (trx) => {
        const claim = await claimOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.outage_submit',
          key,
          request: {
            shopId: shop.id,
            purchasedAt: purchasedAt.toISOString(),
            receipt: receipt.receiptReference,
            till: receipt.tillId,
            sha256,
          },
          record: {},
          now,
        });
        if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
        const existing = await trx
          .selectFrom('outage_claims')
          .selectAll()
          .where('customer_id', '=', principal.userId)
          .where('submit_key', '=', key)
          .executeTakeFirst();
        if (claim.kind === 'replay' || existing) {
          if (!existing) throw forbidden();
          return { row: existing, replayed: true };
        }
        let row: NonNullable<OutageRow>;
        try {
          row = await trx
            .insertInto('outage_claims')
            .values({
              retailer_id: shop.retailer_id,
              shop_id: shop.id,
              customer_id: principal.userId,
              outage_id: outage.id,
              submit_key: key,
              purchased_at: purchasedAt,
              business_date: localDateOf(purchasedAt, shop.time_zone),
              receipt_reference: receipt.receiptReference as string,
              till_id: receipt.tillId,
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
      await this.store.delete(objectKey).catch(() => undefined);
      throw error;
    }
    if (result.replayed) {
      // The stored bytes of a replayed submission belong to the first one; this copy is dropped.
      await this.store.delete(objectKey).catch(() => undefined);
    } else {
      await this.scan(result.row.id, bytes);
    }
    return {
      claim: this.#view(result.row, await this.#evidenceStatus(this.db, result.row.id)),
      replayed: result.replayed,
    };
  }

  /** Scan quarantined proof with the configured scanner; a rejected file is deleted from storage. */
  async scan(claimId: string, bytes?: Buffer): Promise<'quarantined' | 'clean' | 'rejected'> {
    const row = await this.db
      .selectFrom('outage_evidence')
      .selectAll()
      .where('outage_claim_id', '=', claimId)
      .executeTakeFirst();
    if (!row) return 'rejected';
    if (row.scan_status !== 'quarantined') return row.scan_status;
    const content = bytes ?? (await this.store.get(row.object_key));
    const verdict = await this.scanner.scan(content);
    if (verdict === 'unavailable') return 'quarantined';
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('outage_evidence')
        .set({
          scan_status: verdict === 'clean' ? 'clean' : 'rejected',
          scanned_at: now,
          deleted_at: verdict === 'clean' ? null : now,
        })
        .where('id', '=', row.id)
        .where('scan_status', '=', 'quarantined')
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'outage_evidence.scanned',
        retailerId: row.retailer_id,
        details: { outageClaimId: claimId, verdict },
      });
    });
    if (verdict !== 'clean') await this.store.delete(row.object_key);
    return verdict === 'clean' ? 'clean' : 'rejected';
  }

  /**
   * Active shops a customer can name in an outage claim (name and brand only: public business
   * facts). Discovery and search arrive in phase 06; this list is bounded.
   */
  async shops() {
    const rows = await this.db
      .selectFrom('shops as s')
      .innerJoin('brands as b', 'b.id', 's.brand_id')
      .select(['s.id', 's.name', 'b.name as brand'])
      .where('s.lifecycle_status', '=', 'active')
      .orderBy('s.name')
      .limit(200)
      .execute();
    return { shops: rows };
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
    return {
      claims: await Promise.all(
        rows.map(async (row) => this.#view(row, await this.#evidenceStatus(this.db, row.id))),
      ),
    };
  }

  /**
   * The manager's review queue at one shop, with what the decision needs: competing claims for the
   * same receipt, online purchases recorded with it, and existing credits of that receipt identity.
   * The customer is shown by display name only.
   */
  async queue(principal: Principal, shopId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'outage_claim.review');
    const rows = await this.db
      .selectFrom('outage_claims as o')
      .innerJoin('users as u', 'u.id', 'o.customer_id')
      .selectAll('o')
      .select('u.display_name')
      .where('o.retailer_id', '=', access.retailer.id)
      .where('o.shop_id', '=', access.shop.id)
      .orderBy('o.submitted_at')
      .limit(100)
      .execute();
    const claims = [];
    for (const row of rows) {
      // A proof left in quarantine (the scan did not finish at submission) is scanned now.
      if (row.status === 'pending' && (await this.#evidenceStatus(this.db, row.id)) === 'quarantined')
        await this.scan(row.id);
      const date = localDateText(row.business_date);
      const competing = await this.db
        .selectFrom('outage_claims')
        .select(['id', 'status'])
        .where('retailer_id', '=', row.retailer_id)
        .where('shop_id', '=', row.shop_id)
        .where('business_date', '=', sql<Date>`${date}::date`)
        .where('receipt_reference', '=', row.receipt_reference)
        .where('id', '<>', row.id)
        .execute();
      const credits = await this.db
        .selectFrom('receipt_credits')
        .select(['source_kind', 'till_id'])
        .where('retailer_id', '=', row.retailer_id)
        .where('shop_id', '=', row.shop_id)
        .where('business_date', '=', sql<Date>`${date}::date`)
        .where('receipt_reference', '=', row.receipt_reference)
        .execute();
      const sales = await this.db
        .selectFrom('sales')
        .select(['id', 'reference', 'status'])
        .where('retailer_id', '=', row.retailer_id)
        .where('shop_id', '=', row.shop_id)
        .where('business_date', '=', sql<Date>`${date}::date`)
        .where('receipt_reference', '=', row.receipt_reference)
        .execute();
      claims.push({
        ...this.#view(row, await this.#evidenceStatus(this.db, row.id)),
        customer: { displayName: row.display_name },
        competingClaims: competing.length,
        receiptCredits: credits.map((credit) => ({ source: credit.source_kind, tillId: credit.till_id })),
        onlineSales: sales,
      });
    }
    return { shop: access.shop, claims };
  }

  /**
   * The proof of purchase, for the reviewing manager only: clean files, never a public URL, each
   * access audited (identifiers, never content).
   */
  async evidence(principal: Principal, shopId: string, claimId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'outage_claim.review');
    const claim = await loadClaim(this.db, claimId);
    if (!claim || claim.retailer_id !== access.retailer.id || claim.shop_id !== access.shop.id)
      throw forbidden();
    const row = await this.db
      .selectFrom('outage_evidence')
      .selectAll()
      .where('outage_claim_id', '=', claimId)
      .executeTakeFirst();
    if (!row || row.scan_status !== 'clean' || row.deleted_at) {
      throw new ApiError(
        HttpStatus.NOT_FOUND,
        'evidence_unavailable',
        'The proof is not available for review',
      );
    }
    const bytes = await this.store.get(row.object_key);
    await writeAudit(this.db, this.clock, {
      action: 'outage_evidence.accessed',
      actorUserId: principal.userId,
      retailerId: access.retailer.id,
      shopId: access.shop.id,
      details: { outageClaimId: claimId },
    });
    return { contentType: row.content_type, bytes };
  }

  /**
   * The manager's decision, in one transaction (assignment FOR SHARE, operation, session, claim FOR
   * UPDATE, receipt group, ledger). Approve: the confirmed inputs are judged at the original
   * purchase time; the receipt identity is credited once; ordinary loyalty only. A duplicate
   * receipt is refused (reject it); an ambiguous till, an unresolved historical entitlement, or a
   * referral sends the case to support with nothing credited.
   */
  async decide(
    principal: Principal,
    shopId: string,
    claimId: string,
    key: string,
    body: z.infer<typeof outageDecisionRequest>,
  ) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'outage_claim.review', trx);
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'checkout.outage_decide',
        key,
        request: { claimId, body },
        record: { outageClaimId: claimId },
        now,
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const claim = await trx
        .selectFrom('outage_claims')
        .selectAll()
        .where('id', '=', claimId)
        .where('retailer_id', '=', access.retailer.id)
        .where('shop_id', '=', access.shop.id)
        .forUpdate()
        .executeTakeFirst();
      if (!claim) throw forbidden();
      if (claimed.kind === 'replay')
        return { claim: this.#view(claim, await this.#evidenceStatus(trx, claim.id)), replayed: true };
      if (claim.version !== body.expectedVersion) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'outage_claim_version_conflict',
          'This claim changed meanwhile',
          {
            details: { claim: this.#view(claim, await this.#evidenceStatus(trx, claim.id)) },
          },
        );
      }
      if (claim.status !== 'pending') {
        throw new ApiError(HttpStatus.CONFLICT, 'outage_claim_decided', 'This claim was already decided');
      }
      if (claim.customer_id === principal.userId) {
        throw new ApiError(HttpStatus.FORBIDDEN, 'self_review_forbidden', 'You cannot review your own claim');
      }
      const close = async (
        status: 'approved' | 'rejected' | 'needs_support',
        reason: string,
        extra: { inputs?: unknown; credited?: unknown } = {},
      ) => {
        const updated = await trx
          .updateTable('outage_claims')
          .set({
            status,
            version: claim.version + 1,
            decided_at: now,
            decided_by: principal.userId,
            decision_reason: reason,
            closed_at: status === 'needs_support' ? null : now,
            ...(extra.inputs !== undefined ? { inputs: JSON.stringify(extra.inputs) } : {}),
            ...(extra.credited !== undefined ? { credited: JSON.stringify(extra.credited) } : {}),
          })
          .where('id', '=', claim.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        if (status !== 'needs_support') {
          // Provisional retention (D4): kept 90 days after closure; nothing deletes it until the
          // legal schedule is confirmed.
          await trx
            .updateTable('outage_evidence')
            .set({ retain_until: new Date(now.getTime() + OUTAGE_EVIDENCE_RETENTION_MS) })
            .where('outage_claim_id', '=', claim.id)
            .execute();
        }
        await writeAudit(trx, this.clock, {
          action: 'outage_claim.decided',
          actorUserId: principal.userId,
          subjectUserId: claim.customer_id,
          retailerId: claim.retailer_id,
          shopId: claim.shop_id,
          details: { outageClaimId: claim.id, status },
        });
        await completeOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.outage_decide',
          key,
          record: { outageClaimId: claim.id, status },
        });
        return { claim: this.#view(updated, await this.#evidenceStatus(trx, claim.id)), replayed: false };
      };

      if (body.decision === 'reject') return close('rejected', body.reason);
      if (body.decision === 'refer_to_support') return close('needs_support', body.reason);

      const evidence = await this.#evidenceStatus(trx, claim.id);
      if (evidence !== 'clean') {
        throw new ApiError(HttpStatus.CONFLICT, 'evidence_not_clean', 'The proof has not passed scanning');
      }
      if (!body.inputs) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'inputs_required',
          'Confirm the eligible items or spend',
        );
      }
      const purchase: PurchaseInputs = {
        ...(body.inputs.currency ? { currency: body.inputs.currency } : {}),
        ...(body.inputs.transactionSpendMinor !== undefined
          ? { transactionSpendMinor: body.inputs.transactionSpendMinor }
          : {}),
        programs: body.inputs.programs,
      };
      const selection = await purchaseSelection(trx, {
        retailerId: claim.retailer_id,
        shopId: claim.shop_id,
        at: claim.purchased_at,
        purchase,
      });
      if (selection.inputProblems.length > 0) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'selection_inputs_invalid',
          'Check the confirmed inputs',
          {
            details: { problems: selection.inputProblems },
          },
        );
      }
      if (selection.entitlement === 'unresolved') {
        return close('needs_support', `${body.reason} [historical entitlement unresolved]`.slice(0, 500));
      }
      let chosen: SelectionOption | null = null;
      if (body.programIds) chosen = isOfferedChoice(selection, body.programIds);
      else if (selection.options.length === 1) chosen = selection.options[0] as SelectionOption;
      if (!chosen) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          selection.options.length === 0 ? 'nothing_to_credit' : 'choice_required',
          selection.options.length === 0
            ? 'This purchase earned nothing then'
            : "Record the customer's choice of programs",
          { details: { options: selection.options, excluded: selection.excluded } },
        );
      }
      const outcome = await creditReceipt(trx, {
        retailerId: claim.retailer_id,
        shopId: claim.shop_id,
        businessDate: localDateText(claim.business_date),
        receiptReference: claim.receipt_reference,
        tillId: claim.till_id,
        source: { kind: 'outage_claim', outageClaimId: claim.id },
        now,
      });
      if (outcome === 'duplicate') {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'receipt_already_credited',
          'This receipt was already credited; reject this claim',
        );
      }
      if (outcome === 'till_ambiguous') {
        return close(
          'needs_support',
          `${body.reason} [receipt matches a credit with different till information]`.slice(0, 500),
        );
      }
      const credited = [];
      for (const program of chosen.programs) {
        try {
          const result = await recordEarning(trx, now, {
            programId: program.programId,
            customerId: claim.customer_id,
            shopId: claim.shop_id,
            sourceKind: 'outage_claim',
            sourceRef: claim.id,
            inputs: program.inputs,
            occurredAt: claim.purchased_at,
            actorUserId: principal.userId,
          });
          credited.push({
            programId: program.programId,
            version: result.programVersion,
            quantity: result.quantity,
            balance: result.balance,
            rewardId: result.rewardId,
          });
        } catch (error) {
          if (error instanceof LedgerRefusal) {
            throw new ApiError(HttpStatus.CONFLICT, 'credit_refused', 'This purchase cannot be credited', {
              details: { reason: error.code, programId: program.programId },
            });
          }
          throw error;
        }
      }
      return close('approved', body.reason, { inputs: purchase, credited });
    });
  }
}
