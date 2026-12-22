import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import { insertAuditEvent, localDateText, safeInteger, type Database } from '@tornaki/db';
import {
  applyCorrection,
  applyFullReturn,
  applyReturn,
  applyReturnCorrection,
  creditField,
  initialCreditState,
  localDateOf,
  normalizeReceiptReference,
  normalizeTillId,
  originalInputsComplete,
  requestedAmount,
  type ChangeResult,
  type CreditState,
  type EarningInputs,
} from '@tornaki/domain';
import type { ChangeInputs } from '@tornaki/contracts';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { ApiError, isUniqueViolation, unauthenticated } from '../errors.js';
import { LedgerRefusal, applyPurchaseDelta } from '../loyalty/ledger.js';
import { applyReturnPolicy, lockReward, type RewardEffect } from '../loyalty/reward-state.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import {
  creditedPrograms,
  findPurchase,
  lockPurchase,
  type CreditedProgram,
  type Purchase,
  type PurchaseKind,
} from './purchases.js';

type Trx = Transaction<Database>;
type ChangeKind = 'return' | 'correction' | 'return_correction';

const COMMAND: Record<ChangeKind, 'returns.return' | 'returns.correction' | 'returns.return_correction'> = {
  return: 'returns.return',
  correction: 'returns.correction',
  return_correction: 'returns.return_correction',
};

const unprocessable = (code: string, message: string, details?: Record<string, unknown>) =>
  new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details ? { details } : {});

const REFUSAL_TEXT: Record<string, string> = {
  return_exceeds_purchase: 'More than what remains of this purchase',
  return_correction_invalid: 'This return cannot be restated that way',
  correction_below_returned: 'A correction cannot go below what was already returned',
  amount_invalid: 'Enter a whole quantity or amount',
  input_not_applicable: 'That input does not belong to this program',
  currency_mismatch: "Enter the amount in the program's currency",
};

function digestOf(parts: unknown): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** A stored purchase credit as arithmetic state, or the initial one from the earn entry. */
interface LockedCredit {
  program: CreditedProgram;
  creditId: string;
  state: CreditState;
}

/**
 * Returns, corrections and compensating corrections of a return (owner decision 51, D1 to D6;
 * review finding P05-01; docs/decisions/0021). A same-shop manager records them against the final
 * purchase; Tornaki never moves money (the refund happens in the POS). One transaction each, in the
 * lock order of ADR 0021, section 4: assignments, operation claim, session, purchase, its credits by
 * program, then per program the ledger (program, progress) and the reward.
 */
export class ReturnsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  /** Find this shop's final purchases by platform reference or POS receipt (audited read). */
  async lookup(
    principal: Principal,
    shopId: string,
    query: { reference: string } | { receipt: string; date: string; till?: string },
  ) {
    const access = await this.authz.requireShop(principal, shopId, 'sale.return');
    const matches: { kind: PurchaseKind; id: string }[] = [];
    if ('reference' in query) {
      const reference = query.reference.toUpperCase();
      const sale = await this.db
        .selectFrom('sales')
        .select('id')
        .where('shop_id', '=', shopId)
        .where('reference', '=', reference)
        .where('status', 'in', ['claimed', 'settled'])
        .executeTakeFirst();
      if (sale) matches.push({ kind: 'sale', id: sale.id });
    } else {
      const receipt = normalizeReceiptReference(query.receipt);
      if (!receipt.ok) throw unprocessable('receipt_reference_invalid', 'Check the receipt reference');
      let till: string | null = null;
      if (query.till !== undefined) {
        const parsed = normalizeTillId(query.till);
        if (!parsed.ok) throw unprocessable('till_id_invalid', 'Check the till');
        till = parsed.value;
      }
      const sales = await this.db
        .selectFrom('sales')
        .select('id')
        .where('shop_id', '=', shopId)
        .where('business_date', '=', sql<Date>`${query.date}::date`)
        .where('receipt_reference', '=', receipt.value)
        .where('status', 'in', ['claimed', 'settled'])
        .$if(till !== null, (q) => q.where('till_id', '=', till))
        .execute();
      const claims = await this.db
        .selectFrom('outage_claims')
        .select('id')
        .where('shop_id', '=', shopId)
        .where('business_date', '=', sql<Date>`${query.date}::date`)
        .where('receipt_reference', '=', receipt.value)
        .where('status', '=', 'approved')
        .$if(till !== null, (q) => q.where('till_id', '=', till))
        .execute();
      for (const row of sales) matches.push({ kind: 'sale', id: row.id });
      for (const row of claims) matches.push({ kind: 'outage_claim', id: row.id });
    }
    const purchases = [];
    for (const match of matches)
      purchases.push(await this.#summary(await findPurchase(this.db, shopId, match.kind, match.id)));
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'purchase_lookup',
      retailerId: access.retailer.id,
      shopId,
      count: purchases.length,
    });
    return { purchases };
  }

  async #summary(purchase: Purchase) {
    return {
      kind: purchase.kind,
      id: purchase.id,
      reference: purchase.reference,
      receiptReference: purchase.receiptReference,
      tillId: purchase.tillId,
      businessDate: purchase.businessDate,
      purchasedAt: purchase.purchasedAt.toISOString(),
    };
  }

  /**
   * One purchase for its returns screen: what each credited program earned, what was corrected and
   * returned, what remains, and every change with its reason (audited read; no customer identity).
   */
  async detail(principal: Principal, shopId: string, kind: PurchaseKind, purchaseId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'sale.return');
    const purchase = await findPurchase(this.db, shopId, kind, purchaseId);
    const view = await this.#detailView(this.db, purchase);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'purchase_detail',
      retailerId: access.retailer.id,
      shopId,
      subjectUserId: purchase.customerId,
      recordId: purchase.id,
    });
    return view;
  }

  async #detailView(db: Kysely<Database> | Trx, purchase: Purchase) {
    const now = this.clock.now();
    const programs = await creditedPrograms(db, purchase);
    const stored = await db
      .selectFrom('purchase_credits')
      .selectAll()
      .where(purchase.kind === 'sale' ? 'sale_id' : 'outage_claim_id', '=', purchase.id)
      .execute();
    const byProgram = new Map(stored.map((row) => [row.program_id, row]));
    const changes = await db
      .selectFrom('purchase_changes')
      .selectAll()
      .where(purchase.kind === 'sale' ? 'sale_id' : 'outage_claim_id', '=', purchase.id)
      .orderBy('recorded_at')
      .orderBy('id')
      .execute();
    const lines = changes.length
      ? await db
          .selectFrom('purchase_change_lines')
          .selectAll()
          .where(
            'change_id',
            'in',
            changes.map((change) => change.id),
          )
          .execute()
      : [];
    const cases = changes.length
      ? await db
          .selectFrom('reward_cases')
          .select(['id', 'change_id', 'status', 'outcome'])
          .where(
            'change_id',
            'in',
            changes.map((change) => change.id),
          )
          .execute()
      : [];
    const names = new Map(programs.map((program) => [program.programId, program.name]));
    const shop = await db
      .selectFrom('shops')
      .select('time_zone')
      .where('id', '=', purchase.shopId)
      .executeTakeFirstOrThrow();
    return {
      purchase: {
        ...(await this.#summary(purchase)),
        // D3: a POS return reference is required when the purchase has a receipt reference.
        posReferenceRequired: purchase.receiptReference !== null,
        promotional: purchase.redemptionId !== null,
        // Decision 52, D5: the refund date defaults to the shop's business date now, and may be any
        // date from the purchase's business date to it.
        shopBusinessDate: localDateOf(now, shop.time_zone),
        shopTimeZone: shop.time_zone,
      },
      programs: programs.map((program) => {
        const row = byProgram.get(program.programId);
        const field = creditField(program.rule);
        const corrected = (row?.corrected_inputs ?? program.originalInputs) as EarningInputs;
        const returned = (row?.returned_inputs ?? {}) as EarningInputs;
        const correctedValue = (corrected[field] as number | undefined) ?? null;
        const returnedValue = (returned[field] as number | undefined) ?? 0;
        return {
          programId: program.programId,
          name: program.name,
          mechanic: program.rule.mechanic,
          currency: program.rule.mechanic === 'stamps' ? null : program.rule.currency,
          version: program.version,
          open: now.getTime() < program.endsAt.getTime(),
          endsAt: program.endsAt.toISOString(),
          returnPolicy: program.returnPolicy,
          field,
          original: (program.originalInputs[field] as number | undefined) ?? null,
          corrected: correctedValue,
          returned: returnedValue,
          remaining: correctedValue === null ? null : correctedValue - returnedValue,
          originalQuantity: program.originalQuantity,
          creditedQuantity: row ? safeInteger(row.credited_quantity) : program.originalQuantity,
          inputsComplete: originalInputsComplete(program.originalInputs, program.rule),
        };
      }),
      changes: changes.map((change) => ({
        id: change.id,
        kind: change.kind,
        fullReturn: change.full_return,
        correctsChangeId: change.corrects_change_id,
        reason: change.reason,
        posReference: change.pos_reference,
        posTillId: change.pos_till_id,
        posBusinessDate: change.pos_business_date ? localDateText(change.pos_business_date) : null,
        // Rows recorded before decision 52 hold the recording date, not the refund's own date.
        posDateBasis: change.pos_reference
          ? change.pos_date_basis === 'pos_refund'
            ? 'pos_refund'
            : 'recording_date'
          : null,
        recordedAt: change.recorded_at.toISOString(),
        redemptionLinked: change.redemption_id !== null,
        lines: lines
          .filter((line) => line.change_id === change.id)
          .sort((a, b) => a.program_id.localeCompare(b.program_id))
          .map((line) => ({
            programId: line.program_id,
            name: names.get(line.program_id) ?? '',
            inputsDelta: line.inputs_delta,
            quantityBefore: safeInteger(line.quantity_before),
            quantityAfter: safeInteger(line.quantity_after),
            outcome: line.outcome,
            rewardEffect: line.reward_effect,
          })),
        cases: cases
          .filter((row) => row.change_id === change.id)
          .map((row) => ({ id: row.id, status: row.status, outcome: row.outcome })),
      })),
    };
  }

  /** Lock (and create on first use) the purchase's credit rows, in program order. */
  async #lockCredits(trx: Trx, purchase: Purchase, now: Date): Promise<LockedCredit[]> {
    const programs = await creditedPrograms(trx, purchase);
    const locked: LockedCredit[] = [];
    for (const program of programs) {
      if (!originalInputsComplete(program.originalInputs, program.rule)) {
        // Only entries recorded before original inputs were kept (pre-0007 local data): never guessed.
        throw new ApiError(
          HttpStatus.CONFLICT,
          'original_inputs_unavailable',
          'This purchase was recorded without the inputs a return needs; review it manually',
          { details: { programId: program.programId } },
        );
      }
      const initial = initialCreditState(program.rule, program.originalInputs, program.originalQuantity);
      await trx
        .insertInto('purchase_credits')
        .values({
          retailer_id: purchase.retailerId,
          shop_id: purchase.shopId,
          customer_id: purchase.customerId,
          program_id: program.programId,
          purchase_kind: purchase.kind,
          sale_id: purchase.kind === 'sale' ? purchase.id : null,
          outage_claim_id: purchase.kind === 'outage_claim' ? purchase.id : null,
          earn_entry_id: program.earnEntryId,
          program_version: program.version,
          original_inputs: JSON.stringify(program.originalInputs),
          corrected_inputs: JSON.stringify(initial.corrected),
          returned_inputs: JSON.stringify(initial.returned),
          original_quantity: program.originalQuantity,
          credited_quantity: program.originalQuantity,
          created_at: now,
          updated_at: now,
        })
        .onConflict((conflict) => conflict.column('earn_entry_id').doNothing())
        .execute();
      const row = await trx
        .selectFrom('purchase_credits')
        .selectAll()
        .where('earn_entry_id', '=', program.earnEntryId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      locked.push({
        program,
        creditId: row.id,
        state: {
          rule: program.rule,
          corrected: row.corrected_inputs as EarningInputs,
          returned: row.returned_inputs as EarningInputs,
          credited: safeInteger(row.credited_quantity),
        },
      });
    }
    return locked;
  }

  /** Record a return (D1 to D4, D6). */
  async recordReturn(
    principal: Principal,
    shopId: string,
    kind: PurchaseKind,
    purchaseId: string,
    key: string,
    body: {
      reason: string;
      posReference?: string;
      posTillId?: string;
      posBusinessDate?: string;
      full: boolean;
      returned?: ChangeInputs;
    },
  ) {
    return this.#change(principal, shopId, kind, purchaseId, key, 'return', body, (purchase, credits) => {
      const plans = credits.map((credit) => {
        if (body.full) return { credit, result: applyFullReturn(credit.state) };
        const stated = requestedAmount(
          credit.program.rule,
          credit.program.programId,
          body.returned as ChangeInputs,
        );
        if (!stated.ok) return { credit, result: { ok: false as const, reason: stated.reason } };
        if (stated.amount === null || stated.amount === 0) return null;
        return { credit, result: applyReturn(credit.state, stated.amount) };
      });
      const kept = plans.filter((plan) => plan !== null);
      if (!body.full && kept.length === 0 && credits.length > 0)
        throw unprocessable('return_empty', 'State what was returned for at least one program');
      return kept;
    });
  }

  /** Record a manager correction: the purchase's actual inputs (D5). Open programs only. */
  async recordCorrection(
    principal: Principal,
    shopId: string,
    kind: PurchaseKind,
    purchaseId: string,
    key: string,
    body: { reason: string; actual: ChangeInputs },
  ) {
    return this.#change(
      principal,
      shopId,
      kind,
      purchaseId,
      key,
      'correction',
      body,
      (_purchase, credits, now) => {
        const plans = [];
        for (const credit of credits) {
          const stated = requestedAmount(credit.program.rule, credit.program.programId, body.actual);
          if (!stated.ok) {
            plans.push({ credit, result: { ok: false as const, reason: stated.reason } });
            continue;
          }
          const field = creditField(credit.program.rule);
          if (stated.amount === null || stated.amount === (credit.state.corrected[field] as number)) continue;
          if (now.getTime() >= credit.program.endsAt.getTime()) {
            throw unprocessable('program_ended', 'Corrections are possible only while the program is open', {
              programId: credit.program.programId,
            });
          }
          plans.push({ credit, result: applyCorrection(credit.state, stated.amount) });
        }
        if (plans.length === 0) throw unprocessable('correction_empty', 'The stated inputs change nothing');
        return plans;
      },
    );
  }

  /** Correct a mistaken return by restating what it actually took back; zero undoes it. */
  async correctReturn(
    principal: Principal,
    shopId: string,
    kind: PurchaseKind,
    purchaseId: string,
    returnId: string,
    key: string,
    body: { reason: string; returned: ChangeInputs },
  ) {
    return this.#change(
      principal,
      shopId,
      kind,
      purchaseId,
      key,
      'return_correction',
      { ...body, correctsChangeId: returnId },
      async (purchase, credits, _now, trx) => {
        const target = await trx
          .selectFrom('purchase_changes')
          .select(['id', 'kind', 'sale_id', 'outage_claim_id'])
          .where('id', '=', returnId)
          .executeTakeFirst();
        if (
          !target ||
          target.kind !== 'return' ||
          (purchase.kind === 'sale' ? target.sale_id : target.outage_claim_id) !== purchase.id
        ) {
          throw new ApiError(HttpStatus.NOT_FOUND, 'return_not_found', 'No such return of this purchase');
        }
        // What that return currently counts for, per program: its own line and every earlier correction of it.
        const { rows } = await sql<{ program_id: string; inputs_delta: EarningInputs }>`
          SELECT l.program_id, l.inputs_delta FROM purchase_change_lines l
            JOIN purchase_changes c ON c.id = l.change_id
           WHERE c.id = ${returnId} OR c.corrects_change_id = ${returnId}`.execute(trx);
        const plans = [];
        for (const credit of credits) {
          const field = creditField(credit.program.rule);
          const recorded = rows
            .filter((row) => row.program_id === credit.program.programId)
            .reduce((sum, row) => sum + ((row.inputs_delta[field] as number | undefined) ?? 0), 0);
          const stated = requestedAmount(credit.program.rule, credit.program.programId, body.returned);
          if (!stated.ok) {
            plans.push({ credit, result: { ok: false as const, reason: stated.reason } });
            continue;
          }
          if (stated.amount === null || stated.amount === recorded) continue;
          plans.push({ credit, result: applyReturnCorrection(credit.state, recorded, stated.amount) });
        }
        if (plans.length === 0) throw unprocessable('correction_empty', 'The stated inputs change nothing');
        return plans;
      },
    );
  }

  async #change(
    principal: Principal,
    shopId: string,
    kind: PurchaseKind,
    purchaseId: string,
    key: string,
    changeKind: ChangeKind,
    body: {
      reason: string;
      posReference?: string;
      posTillId?: string;
      posBusinessDate?: string;
      full?: boolean;
      returned?: ChangeInputs;
      actual?: ChangeInputs;
      correctsChangeId?: string;
    },
    plan: (
      purchase: Purchase,
      credits: LockedCredit[],
      now: Date,
      trx: Trx,
    ) =>
      | { credit: LockedCredit; result: ChangeResult | { ok: false; reason: string } }[]
      | Promise<{ credit: LockedCredit; result: ChangeResult | { ok: false; reason: string } }[]>,
  ) {
    const request = { kind, purchaseId, changeKind, body };
    const requestDigest = digestOf(request);
    const capability = changeKind === 'correction' ? 'sale.correct' : 'sale.return';
    try {
      return await this.db.transaction().execute(async (trx) => {
        const access = await this.authz.requireShop(principal, shopId, capability, trx);
        const claimed = await claimOperation(trx, {
          actorUserId: principal.userId,
          command: COMMAND[changeKind],
          key,
          request,
          record: {},
          now: this.clock.now(),
        });
        if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
        const purchase = await lockPurchase(trx, shopId, kind, purchaseId);
        // Every program and progress row this change can move is locked before the clock is read, so a
        // wait for a lock never moves the decision (an ended program, a deadline) to an earlier instant
        // than the change itself (owner decision 52, P05-06). Order: purchase, credits, then per program
        // in program_id order the program (share) and the progress row, as the ledger takes them.
        let now = this.clock.now();
        // A committed change is recognized by its permanent key, whatever happened to the replay record.
        const existing = await trx
          .selectFrom('purchase_changes')
          .select(['id', 'request_digest'])
          .where('recorded_by', '=', principal.userId)
          .where('operation_key', '=', key)
          .executeTakeFirst();
        if (existing) {
          if (existing.request_digest !== requestDigest) throw keyReused();
          return { changeId: existing.id, replayed: true, purchase: await this.#detailView(trx, purchase) };
        }
        if (claimed.kind === 'replay') throw keyReused();

        const credits = await this.#lockCredits(trx, purchase, now);
        // `creditedPrograms` returns the programs in program_id order (the database's uuid order).
        for (const credit of credits) {
          await trx
            .selectFrom('programs')
            .select('id')
            .where('id', '=', credit.program.programId)
            .forShare()
            .execute();
          await trx
            .selectFrom('program_progress')
            .select('balance')
            .where('program_id', '=', credit.program.programId)
            .where('customer_id', '=', purchase.customerId)
            .forUpdate()
            .execute();
        }
        now = this.clock.now();
        const shop = await trx
          .selectFrom('shops')
          .select('time_zone')
          .where('id', '=', shopId)
          .executeTakeFirstOrThrow();

        // Evidence (D3): a POS return reference whenever the purchase carries a receipt reference, with
        // the refund's own POS business date (owner decision 52, D5), so one refund entered on two days
        // or under two keys is still one refund.
        let posReference: string | null = null;
        let posTillId: string | null = null;
        let posBusinessDate: string | null = null;
        if (changeKind === 'return') {
          if (body.posReference !== undefined) {
            const parsed = normalizeReceiptReference(body.posReference);
            if (!parsed.ok) throw unprocessable('pos_reference_invalid', 'Check the POS return reference');
            posReference = parsed.value;
          }
          if (body.posTillId !== undefined) {
            const parsed = normalizeTillId(body.posTillId);
            if (!parsed.ok) throw unprocessable('till_id_invalid', 'Check the till');
            posTillId = parsed.value;
          }
          if (posTillId !== null && posReference === null)
            throw unprocessable('pos_reference_required', 'A till needs its POS return reference');
          if (body.posBusinessDate !== undefined && posReference === null)
            throw unprocessable('pos_reference_required', 'A refund date needs its POS return reference');
          if (purchase.receiptReference !== null && posReference === null)
            throw unprocessable('pos_reference_required', 'Enter the POS return or refund reference');
          if (posReference !== null) {
            posBusinessDate = refundBusinessDate(body.posBusinessDate, {
              purchaseDate: purchase.businessDate,
              today: localDateOf(now, shop.time_zone),
            });
          }
        }

        const plans = await plan(purchase, credits, now, trx);
        const refused = plans.find((entry) => !entry.result.ok);
        if (refused && !refused.result.ok) {
          throw unprocessable(
            refused.result.reason,
            REFUSAL_TEXT[refused.result.reason] ?? 'Check the inputs',
            {
              programId: refused.credit.program.programId,
            },
          );
        }
        const change = await trx
          .insertInto('purchase_changes')
          .values({
            retailer_id: purchase.retailerId,
            shop_id: purchase.shopId,
            purchase_kind: purchase.kind,
            sale_id: purchase.kind === 'sale' ? purchase.id : null,
            outage_claim_id: purchase.kind === 'outage_claim' ? purchase.id : null,
            customer_id: purchase.customerId,
            kind: changeKind,
            full_return: changeKind === 'return' && body.full === true,
            corrects_change_id: body.correctsChangeId ?? null,
            reason: body.reason,
            pos_reference: posReference,
            pos_till_id: posTillId,
            pos_business_date: posBusinessDate,
            pos_date_basis: posBusinessDate ? 'pos_refund' : null,
            // D4: a capped-offer purchase keeps its redemption; the return is linked to it for reporting.
            redemption_id: purchase.redemptionId,
            requested_inputs: JSON.stringify(
              body.full ? { full: true } : (body.returned ?? body.actual ?? {}),
            ),
            request_digest: requestDigest,
            operation_key: key,
            recorded_by: principal.userId,
            recorded_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();

        const effects: { programId: string; effect: RewardEffect; quantityAfter: number }[] = [];
        for (const { credit, result } of plans) {
          if (!result.ok) continue;
          const effect = await this.#applyLine(trx, now, {
            purchase,
            changeId: change.id,
            changeKind,
            credit,
            result,
            actorUserId: principal.userId,
            reason: body.reason,
            shopId,
          });
          effects.push({ programId: credit.program.programId, effect, quantityAfter: result.quantityAfter });
        }
        await trx
          .insertInto('outbox')
          .values({
            topic: 'loyalty.return_recorded',
            payload: JSON.stringify({ changeId: change.id, customerId: purchase.customerId }),
          })
          .execute();
        await insertAuditEvent(trx, now, {
          action:
            changeKind === 'return'
              ? 'purchase.returned'
              : changeKind === 'correction'
                ? 'purchase.corrected'
                : 'purchase.return_corrected',
          actorUserId: principal.userId,
          subjectUserId: purchase.customerId,
          retailerId: access.retailer.id,
          shopId,
          details: {
            changeId: change.id,
            purchaseKind: purchase.kind,
            purchaseId: purchase.id,
            lines: effects.length,
            reviews: effects.filter((entry) => entry.effect === 'review_opened').length,
            redemptionLinked: purchase.redemptionId !== null,
          },
        });
        await completeOperation(trx, {
          actorUserId: principal.userId,
          command: COMMAND[changeKind],
          key,
          record: { changeId: change.id },
        });
        return { changeId: change.id, replayed: false, purchase: await this.#detailView(trx, purchase) };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'purchase_changes_pos_reference_idx')) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'pos_return_already_recorded',
          'This POS refund was already recorded at this shop for that business date and till',
        );
      }
      if (error instanceof LedgerRefusal) {
        throw new ApiError(HttpStatus.CONFLICT, 'ledger_refused', 'The loyalty record refused this change', {
          details: { reason: error.code },
        });
      }
      throw error;
    }
  }

  /** One program's line: the inputs, the ledger (open programs only), the reward's policy. */
  async #applyLine(
    trx: Trx,
    now: Date,
    input: {
      purchase: Purchase;
      changeId: string;
      changeKind: ChangeKind;
      credit: LockedCredit;
      result: Extract<ChangeResult, { ok: true }>;
      actorUserId: string;
      reason: string;
      shopId: string;
    },
  ): Promise<RewardEffect> {
    const { credit, result, purchase } = input;
    const program = credit.program;
    const field = creditField(program.rule);
    const ended = now.getTime() >= program.endsAt.getTime();
    // D1: an ended program is never recalculated; the purchase's inputs still record the return.
    const quantityAfter = ended ? credit.state.credited : result.quantityAfter;
    let entryId: string | null = null;
    let effect: RewardEffect = 'none';
    if (!ended && result.ledgerDelta !== 0) {
      // An increase may resume a paused reward (the ledger does it in the entry's transaction).
      const pausedBefore =
        result.ledgerDelta > 0 &&
        (
          await trx
            .selectFrom('program_rewards')
            .select('status')
            .where('program_id', '=', program.programId)
            .where('customer_id', '=', purchase.customerId)
            .executeTakeFirst()
        )?.status === 'paused';
      const ledger = await applyPurchaseDelta(trx, now, {
        earnEntryId: program.earnEntryId,
        delta: result.ledgerDelta,
        sourceKind: input.changeKind === 'correction' ? 'manager_correction' : 'return',
        sourceRef: input.changeId,
        reason: input.reason,
        actorUserId: input.actorUserId,
      });
      entryId = ledger.entryId;
      if (result.ledgerDelta < 0 && ledger.balance < ledger.threshold) {
        const reward = await lockReward(trx, program.programId, purchase.customerId);
        if (reward?.status === 'collected') {
          // D6: link the return to the collected reward and open one manager review case.
          await trx
            .insertInto('reward_cases')
            .values({
              retailer_id: purchase.retailerId,
              shop_id: purchase.shopId,
              reward_id: reward.id,
              customer_id: purchase.customerId,
              kind: 'post_collection_return',
              change_id: input.changeId,
              status: 'open',
              opened_at: now,
              opened_by: input.actorUserId,
            })
            .execute();
          effect = 'review_opened';
        } else if (reward) {
          effect = await applyReturnPolicy(trx, now, {
            reward,
            policy: program.returnPolicy,
            actorUserId: input.actorUserId,
          });
        }
      } else if (pausedBefore && ledger.balance >= ledger.threshold) {
        effect = 'resumed';
      }
    }
    await trx
      .updateTable('purchase_credits')
      .set({
        corrected_inputs: JSON.stringify(result.corrected),
        returned_inputs: JSON.stringify(result.returned),
        credited_quantity: quantityAfter,
        updated_at: now,
      })
      .where('id', '=', credit.creditId)
      .execute();
    await trx
      .insertInto('purchase_change_lines')
      .values({
        change_id: input.changeId,
        retailer_id: purchase.retailerId,
        purchase_credit_id: credit.creditId,
        program_id: program.programId,
        inputs_delta: JSON.stringify({ [field]: result.fieldDelta }),
        quantity_before: credit.state.credited,
        quantity_after: quantityAfter,
        ledger_entry_id: entryId,
        outcome: ended ? 'program_ended' : entryId ? 'recalculated' : 'unchanged',
        reward_effect: effect,
      })
      .execute();
    return effect;
  }
}

/**
 * The POS refund's business date (owner decision 52, D5): required with a POS reference; never before
 * the original purchase's business date and never after the shop's business date now. No maximum return
 * period is imposed. ISO dates compare as text.
 */
function refundBusinessDate(entered: string | undefined, bounds: { purchaseDate: string; today: string }) {
  if (entered === undefined)
    throw unprocessable('pos_business_date_required', 'Enter the business date of the refund in the POS');
  if (entered > bounds.today)
    throw unprocessable('pos_business_date_invalid', 'The refund date cannot be after today', {
      reason: 'future',
      today: bounds.today,
    });
  if (entered < bounds.purchaseDate)
    throw unprocessable('pos_business_date_invalid', 'The refund date cannot be before the purchase', {
      reason: 'before_purchase',
      purchaseDate: bounds.purchaseDate,
    });
  return entered;
}

const keyReused = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'idempotency_key_reused',
    'This Idempotency-Key was used for a different request',
  );
