import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import type { z } from 'zod';
import type {
  outageDecisionRequest,
  outagePreviewRequest,
  outagePurchaseInputs,
  OutageReviewView,
  PageQuery,
} from '@tornaki/contracts';
import { localDateText, type Database } from '@tornaki/db';
import { isOfferedChoice, type PurchaseInputs, type SelectionOption } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit, type AuditEvent } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, forbidden, invalidRequest, unauthenticated } from '../errors.js';
import { LedgerRefusal, recordEarning } from '../loyalty/ledger.js';
import { pageOf } from '../pagination.js';
import { claimOperation, completeOperation } from './operations.js';
import { approvalBlocker, receiptMatches, type ReceiptMatches } from './outage-matching.js';
import { outageClaimView, proofStatuses } from './outage-model.js';
import { OUTAGE_EVIDENCE_RETENTION_MS, type OutageProofs } from './outage-proofs.js';
import { lockOpenSales, reconcileSales } from './outage-reconciliation.js';
import { creditReceipt, lockReceiptGroup } from './receipts.js';
import { relatedPurchases } from './related-purchases.js';
import { purchaseSelection, selectionView } from './selection.js';

const TILL_AMBIGUOUS = 'receipt matches a credit with different till information';

const alreadyCredited = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'receipt_already_credited',
    'This receipt was already credited; reject this claim',
  );

/** Each view's statuses and order. The order key never changes, so a page stays stable. */
const VIEWS = {
  pending: { statuses: ['pending'], newestFirst: false },
  support: { statuses: ['needs_support'], newestFirst: false },
  history: { statuses: ['approved', 'rejected'], newestFirst: true },
} as const;

const purchaseOf = (inputs: z.infer<typeof outagePurchaseInputs>): PurchaseInputs => ({
  ...(inputs.currency ? { currency: inputs.currency } : {}),
  ...(inputs.transactionSpendMinor !== undefined
    ? { transactionSpendMinor: inputs.transactionSpendMinor }
    : {}),
  programs: inputs.programs,
});

const inputsInvalid = (problems: unknown) =>
  new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'selection_inputs_invalid', 'Check the confirmed inputs', {
    details: { problems },
  });

/**
 * The same-shop manager's review of outage receipt claims (business flow: Platform outage at the
 * till; docs/decisions/0017 and 0018; capability `outage_claim.review`). The manager confirms the
 * purchase against the POS record. An approval records ordinary loyalty once, judged at the original
 * purchase time. What a manager may not settle goes to support with nothing credited: competing
 * claims for one receipt, an ambiguous till, an unresolved historical entitlement.
 */
export class OutageReviewService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
    private readonly proofs: OutageProofs,
  ) {}

  /** One claim at a shop the actor reviews; anything else answers like another shop's. */
  async #claimAt(principal: Principal, shopId: string, claimId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'outage_claim.review');
    const claim = await this.db
      .selectFrom('outage_claims')
      .selectAll()
      .where('id', '=', claimId)
      .where('retailer_id', '=', access.retailer.id)
      .where('shop_id', '=', access.shop.id)
      .executeTakeFirst();
    if (!claim) throw forbidden();
    return { access, claim };
  }

  /**
   * One page of a review view, with what the decision needs: other customers' unresolved claims for
   * the same receipt, its credits, and the online purchases to reconcile. Claimants are shown by
   * display name only. The reads are a fixed number of queries whatever the page size. Proofs still in
   * quarantine on a pending page are scanned, and rejected files still in storage deleted, within the
   * limits of `OutageProofs`: a slow or absent scanner delays a page by a fixed time at most, and never
   * hides a claim.
   */
  async queue(principal: Principal, shopId: string, view: OutageReviewView, query: PageQuery) {
    const access = await this.authz.requireShop(principal, shopId, 'outage_claim.review');
    const now = this.clock.now();
    const { statuses, newestFirst } = VIEWS[view];
    const scoped = this.db
      .selectFrom('outage_claims as o')
      .where('o.retailer_id', '=', access.retailer.id)
      .where('o.shop_id', '=', access.shop.id);
    if (query.cursor && !(await scoped.select('o.id').where('o.id', '=', query.cursor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const direction = newestFirst ? 'desc' : 'asc';
    const rows = await scoped
      .innerJoin('users as u', 'u.id', 'o.customer_id')
      .selectAll('o')
      .select('u.display_name')
      .where('o.status', 'in', [...statuses])
      .$if(query.cursor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(o.submitted_at, o.id) ${sql.raw(newestFirst ? '<' : '>')}
            (select c.submitted_at, c.id from outage_claims c where c.id = ${query.cursor})`,
        ),
      )
      .orderBy('o.submitted_at', direction)
      .orderBy('o.id', direction)
      .limit(query.limit + 1)
      .execute();
    const page = pageOf(rows, query);
    const proof = await proofStatuses(
      this.db,
      page.rows.map((row) => row.id),
    );
    const unfinished = [...proof].flatMap(([id, status]) =>
      status === 'rejected' || (status === 'quarantined' && view === 'pending') ? [id] : [],
    );
    if (unfinished.length > 0) {
      await this.proofs.process(unfinished);
      for (const [id, status] of await proofStatuses(this.db, unfinished)) proof.set(id, status);
    }
    const matches = await receiptMatches(
      this.db,
      { retailerId: access.retailer.id, shopId: access.shop.id },
      page.rows,
      now,
    );
    return {
      shop: access.shop,
      view,
      claims: page.rows.map((row) => {
        const found = matches.get(row.id) as ReceiptMatches;
        return {
          ...outageClaimView(row, proof.get(row.id) ?? null),
          customer: { displayName: row.display_name },
          competingClaims: found.rivals.length,
          receiptCredits: found.credits,
          onlineSales: found.online,
          /** Why Approve cannot credit this claim now; null when nothing stands in the way. */
          blocker: row.status === 'pending' ? approvalBlocker(found) : null,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * The proof of purchase, for the reviewing manager only: clean files, never a public URL, each
   * access audited (identifiers, never content).
   */
  async evidence(principal: Principal, shopId: string, claimId: string) {
    const { access } = await this.#claimAt(principal, shopId, claimId);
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
    const bytes = await this.proofs.read(row.object_key);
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
   * Unscanned online purchases near the claimed time that the receipt does not match (owner decision
   * 44, D3): shown for the manager's own comparison with the POS. Read only, one claim at a time; it
   * takes no part in the queue, the blocker or the decision.
   */
  async relatedPurchases(principal: Principal, shopId: string, claimId: string, query: PageQuery) {
    const { claim } = await this.#claimAt(principal, shopId, claimId);
    return relatedPurchases(this.db, claim, query, this.clock.now());
  }

  /**
   * What the purchase could earn at its original time, before deciding. Writes nothing. The programs
   * are the ones open then, including those that ended since; the options are the sharing set and
   * each exclusive program, as the customer would have seen them.
   */
  async preview(
    principal: Principal,
    shopId: string,
    claimId: string,
    body: z.infer<typeof outagePreviewRequest>,
  ) {
    const { claim } = await this.#claimAt(principal, shopId, claimId);
    const selection = await purchaseSelection(this.db, {
      retailerId: claim.retailer_id,
      shopId: claim.shop_id,
      at: claim.purchased_at,
      purchase: body.inputs ? purchaseOf(body.inputs) : {},
    });
    if (selection.inputProblems.length > 0) throw inputsInvalid(selection.inputProblems);
    const view = selectionView(selection);
    return {
      entitlement: selection.entitlement,
      programs: [...selection.programs].flatMap(([programId, facts]) =>
        facts.input
          ? [
              {
                programId,
                name: facts.name,
                input: facts.input,
                sharing: facts.sharing,
                endsAt: facts.endsAt.toISOString(),
              },
            ]
          : [],
      ),
      selection: body.inputs ? { options: view.options, excluded: view.excluded } : null,
    };
  }

  /**
   * The manager's decision, in one transaction (docs/decisions/0017, lock order, and 0018):
   * assignment FOR SHARE, operation, session, claim FOR UPDATE, receipt group FOR UPDATE, the
   * receipt's open online purchases (without waiting), ledger. With the group locked, the receipt's
   * other claims, credits and online purchases are read again: no claim can be submitted, no credit
   * recorded and no purchase given this receipt until this commits. An approval holds the open
   * purchases it finds; one another request is changing right now counts as unresolved. Those nobody
   * claimed are closed with the credit (0019), so none can be credited later.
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
      const proof = (await proofStatuses(trx, [claim.id])).get(claim.id) ?? null;
      if (claimed.kind === 'replay') return { claim: outageClaimView(claim, proof), replayed: true };
      if (claim.version !== body.expectedVersion) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'outage_claim_version_conflict',
          'This claim changed meanwhile',
          { details: { claim: outageClaimView(claim, proof) } },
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
        extra: { inputs?: unknown; credited?: unknown; audit?: AuditEvent['details'] } = {},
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
          details: { outageClaimId: claim.id, status, ...extra.audit },
        });
        await completeOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.outage_decide',
          key,
          record: { outageClaimId: claim.id, status },
        });
        return { claim: outageClaimView(updated, proof), replayed: false };
      };
      /** To support, uncredited, with the cause beside the manager's reason and in the audit. */
      const support = (cause: string, note: string) =>
        close('needs_support', `${body.reason.slice(0, 497 - note.length)} [${note}]`, { audit: { cause } });

      if (body.decision === 'refer_to_support') return close('needs_support', body.reason);

      const receipt = {
        retailerId: claim.retailer_id,
        shopId: claim.shop_id,
        businessDate: localDateText(claim.business_date),
        receiptReference: claim.receipt_reference,
      };
      await lockReceiptGroup(trx, receipt);
      const open =
        body.decision === 'approve'
          ? await lockOpenSales(trx, receipt, claim.till_id)
          : { held: [], busy: new Set<string>() };
      const matches = (await receiptMatches(trx, receipt, [claim], now)).get(claim.id) as ReceiptMatches;
      for (const sale of matches.online) if (open.busy.has(sale.id)) sale.resolution = 'unresolved';
      const blocker = approvalBlocker(matches);

      if (body.decision === 'reject') {
        // Rejecting one of two claimants would settle who owns the receipt: that is support's.
        if (blocker === 'receipt_ownership_contested') {
          throw new ApiError(
            HttpStatus.CONFLICT,
            blocker,
            'Another customer claims this receipt: send the claim to support',
          );
        }
        return close('rejected', body.reason);
      }

      if (proof !== 'clean') {
        throw new ApiError(HttpStatus.CONFLICT, 'evidence_not_clean', 'The proof has not passed scanning');
      }
      switch (blocker) {
        case 'receipt_already_credited':
          throw alreadyCredited();
        case 'receipt_ownership_contested':
          return support(blocker, 'another customer claims this receipt');
        case 'receipt_till_ambiguous':
          return support(blocker, TILL_AMBIGUOUS);
        case 'online_transaction_unresolved':
          throw new ApiError(
            HttpStatus.CONFLICT,
            blocker,
            'An online purchase for this receipt is still open: reconcile it first',
            { details: { onlineSales: matches.online.filter((sale) => sale.resolution === 'unresolved') } },
          );
      }
      if (!body.inputs) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'inputs_required',
          'Confirm the eligible items or spend',
        );
      }
      const purchase = purchaseOf(body.inputs);
      const selection = await purchaseSelection(trx, {
        retailerId: claim.retailer_id,
        shopId: claim.shop_id,
        at: claim.purchased_at,
        purchase,
      });
      if (selection.inputProblems.length > 0) throw inputsInvalid(selection.inputProblems);
      if (selection.entitlement === 'unresolved')
        return support('historical_entitlement_unresolved', 'historical entitlement unresolved');

      // A stated choice must be one the purchase still has; without one, only a purchase with a
      // single option is credited. Nothing is chosen for the customer.
      const chosen = body.programIds
        ? isOfferedChoice(selection, body.programIds)
        : selection.options.length === 1
          ? (selection.options[0] as SelectionOption)
          : null;
      if (!chosen) {
        const [refusal, message] =
          selection.options.length === 0
            ? (['nothing_to_credit', 'This purchase earned nothing then'] as const)
            : body.programIds
              ? (['choice_invalid', 'This choice is not one of the options of this purchase'] as const)
              : (['choice_required', "Record the customer's choice of programs"] as const);
        const view = selectionView(selection);
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, refusal, message, {
          details: { options: view.options, excluded: view.excluded },
        });
      }
      const outcome = await creditReceipt(trx, {
        ...receipt,
        tillId: claim.till_id,
        source: { kind: 'outage_claim', outageClaimId: claim.id },
        now,
      });
      // The matches above already answered both; the database has the last word.
      if (outcome === 'duplicate') throw alreadyCredited();
      if (outcome === 'till_ambiguous') return support('receipt_till_ambiguous', TILL_AMBIGUOUS);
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
      const reconciled = await reconcileSales(trx, this.clock, open.held, {
        outageClaimId: claim.id,
        actorUserId: principal.userId,
        now,
      });
      return close('approved', body.reason, {
        inputs: purchase,
        credited,
        audit: {
          selection: chosen.kind,
          programIds: chosen.programs.map((program) => program.programId).join(','),
          optionsOffered: selection.options.length,
          choiceRecorded: body.programIds !== undefined,
          // Matching online purchases nobody claimed: closed by this credit.
          reconciledSales: reconciled.join(','),
        },
      });
    });
  }
}
