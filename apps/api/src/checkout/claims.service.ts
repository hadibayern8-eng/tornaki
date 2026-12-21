import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { z } from 'zod';
import type { claimRequest } from '@tornaki/contracts';
import { localDateText, safeInteger, type Database } from '@tornaki/db';
import {
  isOfferedChoice,
  isOpen,
  pendingClaimDeadline,
  type CreditedProgram,
  type PurchaseInputs,
  type SelectionOption,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import { LedgerRefusal, recordEarning, type LedgerResult } from '../loyalty/ledger.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { OfferRefused, approveOffer } from './offers.js';
import { claimOperation, completeOperation } from './operations.js';
import { creditReceipt } from './receipts.js';
import { lockSale, parkingLapsed, updateSale, type SaleRow } from './sale-model.js';
import { newPendingToken, tokenDigest } from './secrets.js';
import { purchaseSelection, type SelectionView } from './selection.js';

type Trx = Transaction<Database>;

const gone = (code: string, message: string) => new ApiError(HttpStatus.GONE, code, message);
/** The one answer for a purchase someone else already holds: no claimant detail, no existence hint. */
const alreadyProcessed = () =>
  new ApiError(HttpStatus.CONFLICT, 'already_processed', 'This purchase was already scanned or claimed');

export interface ClaimReceipt {
  transactionId: string;
  reference: string;
  shop: { id: string; name: string };
  purchasedAt: string;
  claimedAt: string;
  kind: 'ordinary' | 'promotional';
  offer: { title: string; valueMinor: number; currency: string; earnsLoyalty: boolean } | null;
  selectionKind: 'automatic' | 'sharing_set' | 'exclusive' | 'none';
  credits: {
    programId: string;
    name: string;
    version: number;
    quantity: number;
    /** credited: recorded in the ledger now; provisional: recorded when payment is confirmed. */
    status: 'credited' | 'provisional';
    balance: number | null;
    threshold: number | null;
    completedNow: boolean;
    rewardId: string | null;
  }[];
}

/**
 * The shopper side of checkout (business flow: Customer signup and checkout; checkout rules 2 and 3;
 * docs/decisions/0017). A first scan needs no account: it registers the scan once and opens a
 * private pending claim held by the scanning browser or app. The signed-in customer then completes
 * it, without rescanning, until the claim's deadline. A claim's receipt is immutable: a retry of
 * the same operation, or a camera re-read by the same customer, returns it; anyone else gets the
 * same "already processed" answer with nothing about the claimant.
 */
export class ClaimsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  async #limit(rules: Parameters<PostgresRateLimiter['consume']>[0]) {
    const decision = await this.limiter.consume(rules);
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
  }

  /** What the shopper sees before claiming: the shop, the purchase and what it can earn. */
  async #pendingView(
    db: Kysely<Database> | Trx,
    sale: SaleRow,
    pending: { expires_at: Date; status: string },
  ) {
    const shop = await db
      .selectFrom('shops as s')
      .innerJoin('brands as b', 'b.id', 's.brand_id')
      .select(['s.id', 's.name', 'b.name as brand'])
      .where('s.id', '=', sale.shop_id)
      .executeTakeFirstOrThrow();
    const offer = sale.offer_id
      ? await db
          .selectFrom('offers')
          .select(['title', 'value_minor', 'currency', 'earns_loyalty', 'kind'])
          .where('id', '=', sale.offer_id)
          .executeTakeFirst()
      : undefined;
    const now = this.clock.now();
    return {
      transactionId: sale.id,
      reference: sale.reference,
      shop: { id: shop.id, name: shop.name, brand: shop.brand },
      purchasedAt: sale.purchased_at.toISOString(),
      expiresAt: pending.expires_at.toISOString(),
      status: pending.status === 'open' && !isOpen(pending.expires_at, now) ? 'expired' : pending.status,
      saleStatus: sale.status,
      selection: sale.selection as SelectionView,
      offer:
        offer && sale.offer_status === 'open'
          ? {
              title: offer.title,
              kind: offer.kind,
              valueMinor: safeInteger(offer.value_minor),
              currency: offer.currency,
              earnsLoyalty: offer.earns_loyalty,
            }
          : null,
      offerRefusal: sale.offer_refusal,
      serverTime: now.toISOString(),
    };
  }

  /**
   * Register the first scan (anonymous). Rate-limited per client address and per token. The sale and
   * token are locked, so two scans of one QR serialize: the first opens the pending claim and
   * returns its private token; any later scan is "already processed" unless it presents that same
   * pending token (the same browser reopening its link).
   */
  async scan(input: { qrToken: string; pendingToken?: string; ip: string }) {
    const digest = tokenDigest(input.qrToken);
    await this.#limit(LIMITS.claimScan({ ip: input.ip, tokenDigest: digest }));
    const token = await this.db
      .selectFrom('qr_tokens')
      .select(['id', 'sale_id', 'retailer_id'])
      .where('token_digest', '=', digest)
      .executeTakeFirst();
    if (!token) throw gone('qr_invalid', 'This purchase code is not valid');
    const now = this.clock.now();
    const outcome = await this.db.transaction().execute(async (trx) => {
      let sale = await lockSale(trx, token.sale_id, token.retailer_id);
      const row = await trx
        .selectFrom('qr_tokens')
        .selectAll()
        .where('id', '=', token.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (row.scanned_at) {
        const pending = await trx
          .selectFrom('pending_claims')
          .selectAll()
          .where('qr_token_id', '=', row.id)
          .executeTakeFirst();
        if (pending && input.pendingToken && tokenDigest(input.pendingToken) === pending.token_digest) {
          return { kind: 'reopened' as const, view: await this.#pendingView(trx, sale, pending) };
        }
        return { kind: 'already' as const };
      }
      // Credited through an outage claim: the same answer as for any purchase someone else holds.
      if (sale.outage_claim_id) return { kind: 'already' as const };
      if (row.invalidated_at) {
        return {
          kind: row.invalidated_reason === 'expired' ? ('expired' as const) : ('invalidated' as const),
        };
      }
      if (!isOpen(row.first_scan_deadline, now)) {
        await trx
          .updateTable('qr_tokens')
          .set({ invalidated_at: now, invalidated_reason: 'expired' })
          .where('id', '=', row.id)
          .execute();
        if (sale.status === 'issued') await updateSale(trx, sale, { status: 'qr_expired' }, now);
        return { kind: 'expired' as const };
      }
      if (sale.status !== 'issued') return { kind: 'already' as const };
      const selection = sale.selection as SelectionView;
      const programIds = [
        ...new Set(
          selection.options.flatMap((option) => option.programs.map((program) => program.programId)),
        ),
      ];
      const ends =
        programIds.length === 0
          ? []
          : (await trx.selectFrom('programs').select('ends_at').where('id', 'in', programIds).execute()).map(
              (program) => program.ends_at,
            );
      const pendingToken = newPendingToken();
      const pending = await trx
        .insertInto('pending_claims')
        .values({
          retailer_id: sale.retailer_id,
          sale_id: sale.id,
          qr_token_id: row.id,
          token_digest: tokenDigest(pendingToken),
          status: 'open',
          created_at: now,
          expires_at: pendingClaimDeadline(now, ends),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx.updateTable('qr_tokens').set({ scanned_at: now }).where('id', '=', row.id).execute();
      sale = await updateSale(trx, sale, { status: 'scanned' }, now);
      await writeAudit(trx, this.clock, {
        action: 'sale.scanned',
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId: sale.id },
      });
      return { kind: 'scanned' as const, pendingToken, view: await this.#pendingView(trx, sale, pending) };
    });
    switch (outcome.kind) {
      case 'already':
        throw alreadyProcessed();
      case 'expired':
        throw gone(
          'qr_expired',
          'This purchase code expired before it was scanned. Ask the cashier for a new one.',
        );
      case 'invalidated':
        throw gone('qr_invalidated', 'This purchase code was replaced. Scan the code the cashier shows now.');
      case 'reopened':
        return { pendingToken: input.pendingToken as string, claim: outcome.view };
      case 'scanned':
        return { pendingToken: outcome.pendingToken, claim: outcome.view };
    }
  }

  /** Read one's own pending claim by its private token (the browser that scanned). */
  async readPending(input: { pendingToken: string; ip: string }) {
    const digest = tokenDigest(input.pendingToken);
    await this.#limit(LIMITS.claimScan({ ip: input.ip, tokenDigest: digest }));
    const pending = await this.db
      .selectFrom('pending_claims')
      .selectAll()
      .where('token_digest', '=', digest)
      .executeTakeFirst();
    if (!pending) throw new ApiError(HttpStatus.NOT_FOUND, 'claim_not_found', 'No such claim');
    const sale = await this.db
      .selectFrom('sales')
      .selectAll()
      .where('id', '=', pending.sale_id)
      .executeTakeFirstOrThrow();
    return { claim: await this.#pendingView(this.db, sale, pending) };
  }

  /** Record why an approval was refused, for the cashier, in its own short transaction. */
  async #recordRefusal(saleId: string, retailerId: string, code: string) {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const sale = await lockSale(trx, saleId, retailerId);
      if (!['scanned', 'parked'].includes(sale.status) || sale.offer_status !== 'open') return;
      if (sale.outage_claim_id || sale.offer_refusal === code) return;
      await updateSale(trx, sale, { offer_refusal: code }, now);
      await writeAudit(trx, this.clock, {
        action: 'sale.offer_refused',
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId, refusal: code },
      });
    });
  }

  /**
   * Complete a pending claim as the signed-in customer (one transaction; data and API: ordinary
   * claim, capped or customer-specific offer approval). Order: the claim-first operation record,
   * the session (FOR SHARE), the sale (FOR UPDATE), the pending claim, then for a promotional sale
   * the offer and its allocation, then the ledger (program FOR SHARE, progress).
   *
   * - Programs are judged at the original purchase instant; a program whose end has passed since is
   *   not credited (its claim deadline). An exclusive choice must be one offered option exactly.
   * - Ordinary: each credited program's earning is recorded now (enrollment, progress, reward once).
   * - Promotional: the offer is approved atomically; credit is provisional (no ledger entry) until
   *   Confirm paid. Anonymous or unverified customers never reach stock.
   */
  async claim(principal: Principal, key: string, body: z.infer<typeof claimRequest>) {
    await this.#limit(LIMITS.claimAttempt(principal.userId));
    const digest = tokenDigest(body.pendingToken);
    const head = await this.db
      .selectFrom('pending_claims')
      .select(['sale_id', 'retailer_id'])
      .where('token_digest', '=', digest)
      .executeTakeFirst();
    if (!head) throw new ApiError(HttpStatus.NOT_FOUND, 'claim_not_found', 'No such claim');
    const now = this.clock.now();
    try {
      return await this.db.transaction().execute(async (trx) => {
        const claimed = await claimOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.claim',
          key,
          request: { pending: digest, programIds: [...(body.programIds ?? [])].sort() },
          record: { saleId: head.sale_id },
          now,
        });
        if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
        let sale = await lockSale(trx, head.sale_id, head.retailer_id);
        // A committed claim is final: its own customer gets the original receipt back, whatever the
        // key (a retry, or a retry after the replay record is gone); anyone else, nothing.
        const existing = await trx
          .selectFrom('claims')
          .selectAll()
          .where('sale_id', '=', sale.id)
          .executeTakeFirst();
        if (existing) {
          if (existing.customer_id !== principal.userId) throw alreadyProcessed();
          return { receipt: existing.receipt as ClaimReceipt, saleStatus: sale.status, replayed: true };
        }
        if (claimed.kind === 'replay') throw alreadyProcessed();
        const pending = await trx
          .selectFrom('pending_claims')
          .selectAll()
          .where('token_digest', '=', digest)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (sale.status === 'voided') throw gone('sale_voided', 'The cashier cancelled this purchase');
        if (
          pending.status !== 'open' ||
          !isOpen(pending.expires_at, now) ||
          sale.status === 'expired' ||
          parkingLapsed(sale, now)
        ) {
          throw gone('claim_expired', 'The time to claim this purchase has ended');
        }
        // Credited through an outage claim while this request waited for the sale (owner decision 43).
        if (sale.outage_claim_id) throw alreadyProcessed();
        if (sale.status !== 'scanned' && sale.status !== 'parked') throw alreadyProcessed();
        if (sale.issued_by === principal.userId) {
          throw new ApiError(
            HttpStatus.FORBIDDEN,
            'self_claim_forbidden',
            'The cashier who issued this purchase cannot claim it',
          );
        }

        const selection = await purchaseSelection(trx, {
          retailerId: sale.retailer_id,
          shopId: sale.shop_id,
          at: sale.purchased_at,
          purchase: sale.inputs as PurchaseInputs,
        });
        const open = (program: CreditedProgram) => {
          const facts = selection.programs.get(program.programId);
          return facts ? isOpen(facts.endsAt, now) : false;
        };
        const options: SelectionOption[] = selection.options
          .map((option) => ({ ...option, programs: option.programs.filter(open) }))
          .filter((option) => option.programs.length > 0);
        let chosen: SelectionOption | null = null;
        let selectionKind: ClaimReceipt['selectionKind'] = 'none';
        if (options.length > 0) {
          if (body.programIds) {
            chosen = isOfferedChoice({ ...selection, options }, body.programIds);
            if (!chosen) {
              throw new ApiError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                'choice_invalid',
                'Choose one of the offered options',
              );
            }
            selectionKind = options.length === 1 ? 'automatic' : chosen.kind;
          } else if (options.length === 1) {
            chosen = options[0] as SelectionOption;
            selectionKind = 'automatic';
          } else {
            throw new ApiError(
              HttpStatus.CONFLICT,
              'choice_required',
              'Choose which programs this purchase credits',
              {
                details: {
                  options: options.map((option) => ({
                    kind: option.kind,
                    programIds: option.programs.map((p) => p.programId),
                  })),
                },
              },
            );
          }
        }
        if (chosen && selection.entitlement === 'unresolved') {
          throw new ApiError(
            HttpStatus.CONFLICT,
            'entitlement_unresolved',
            'This purchase needs a manual review by the shop',
          );
        }

        const promotional = sale.offer_status === 'open';
        const shop = await trx
          .selectFrom('shops')
          .select(['id', 'name'])
          .where('id', '=', sale.shop_id)
          .executeTakeFirstOrThrow();
        const name = (programId: string) => selection.programs.get(programId)?.name ?? '';
        const threshold = (programId: string) => selection.programs.get(programId)?.threshold ?? null;
        let receipt: ClaimReceipt;
        if (promotional) {
          const approved = await approveOffer(trx, { sale, customerId: principal.userId, now });
          const credited = approved.earnsLoyalty && chosen ? chosen.programs : [];
          for (const program of credited) {
            await trx
              .insertInto('sale_credits')
              .values({
                sale_id: sale.id,
                retailer_id: sale.retailer_id,
                program_id: program.programId,
                program_version: program.version,
                quantity: program.quantity,
                inputs: JSON.stringify(program.inputs),
                status: 'provisional',
                created_at: now,
              })
              .execute();
          }
          const offer = await trx
            .selectFrom('offers')
            .select(['title', 'value_minor', 'currency', 'earns_loyalty'])
            .where('id', '=', sale.offer_id as string)
            .executeTakeFirstOrThrow();
          sale = await updateSale(
            trx,
            sale,
            {
              status: 'approved',
              offer_status: 'approved',
              offer_refusal: null,
              approved_at: now,
              customer_id: principal.userId,
              parked_at: null,
              park_expires_at: null,
              parked_by: null,
            },
            now,
          );
          receipt = {
            transactionId: sale.id,
            reference: sale.reference,
            shop,
            purchasedAt: sale.purchased_at.toISOString(),
            claimedAt: now.toISOString(),
            kind: 'promotional',
            offer: {
              title: offer.title,
              valueMinor: safeInteger(offer.value_minor),
              currency: offer.currency,
              earnsLoyalty: offer.earns_loyalty,
            },
            selectionKind: credited.length > 0 ? selectionKind : 'none',
            credits: credited.map((program) => ({
              programId: program.programId,
              name: name(program.programId),
              version: program.version,
              quantity: program.quantity,
              status: 'provisional',
              balance: null,
              threshold: threshold(program.programId),
              completedNow: false,
              rewardId: null,
            })),
          };
          await writeAudit(trx, this.clock, {
            action: 'sale.offer_approved',
            actorUserId: principal.userId,
            subjectUserId: principal.userId,
            retailerId: sale.retailer_id,
            shopId: sale.shop_id,
            details: {
              saleId: sale.id,
              redemptionId: approved.redemptionId,
              provisionalCredits: credited.length,
            },
          });
        } else {
          if (sale.receipt_reference) {
            const outcome = await creditReceipt(trx, {
              retailerId: sale.retailer_id,
              shopId: sale.shop_id,
              businessDate: localDateText(sale.business_date),
              receiptReference: sale.receipt_reference,
              tillId: sale.till_id,
              source: { kind: 'sale', saleId: sale.id },
              now,
            });
            if (outcome !== 'credited') {
              throw new ApiError(
                HttpStatus.CONFLICT,
                'receipt_conflict',
                'This purchase needs a review by the shop manager',
              );
            }
          }
          const results: { program: CreditedProgram; result: LedgerResult }[] = [];
          for (const program of chosen?.programs ?? []) {
            try {
              const result = await recordEarning(trx, now, {
                programId: program.programId,
                customerId: principal.userId,
                shopId: sale.shop_id,
                sourceKind: 'sale',
                sourceRef: sale.id,
                inputs: program.inputs,
                occurredAt: sale.purchased_at,
                actorUserId: principal.userId,
              });
              results.push({ program, result });
            } catch (error) {
              if (error instanceof LedgerRefusal) {
                throw new ApiError(
                  HttpStatus.CONFLICT,
                  'credit_refused',
                  'This purchase cannot be credited',
                  {
                    details: { reason: error.code, programId: program.programId },
                  },
                );
              }
              throw error;
            }
          }
          for (const { program, result } of results) {
            await trx
              .insertInto('sale_credits')
              .values({
                sale_id: sale.id,
                retailer_id: sale.retailer_id,
                program_id: program.programId,
                program_version: result.programVersion,
                quantity: result.quantity,
                inputs: JSON.stringify(program.inputs),
                status: 'credited',
                ledger_entry_id: result.entryId,
                balance_after: result.balance,
                reward_id: result.rewardId,
                created_at: now,
                resolved_at: now,
              })
              .execute();
          }
          sale = await updateSale(
            trx,
            sale,
            { status: 'claimed', customer_id: principal.userId, claimed_at: now, closed_at: now },
            now,
          );
          receipt = {
            transactionId: sale.id,
            reference: sale.reference,
            shop,
            purchasedAt: sale.purchased_at.toISOString(),
            claimedAt: now.toISOString(),
            kind: 'ordinary',
            offer: null,
            selectionKind,
            credits: results.map(({ program, result }) => ({
              programId: program.programId,
              name: name(program.programId),
              version: result.programVersion,
              quantity: result.quantity,
              status: 'credited',
              balance: result.balance,
              threshold: threshold(program.programId),
              completedNow: result.completedNow,
              rewardId: result.rewardId,
            })),
          };
          await writeAudit(trx, this.clock, {
            action: 'sale.claimed',
            actorUserId: principal.userId,
            subjectUserId: principal.userId,
            retailerId: sale.retailer_id,
            shopId: sale.shop_id,
            details: { saleId: sale.id, credits: results.length },
          });
        }
        await trx
          .updateTable('pending_claims')
          .set({ status: 'completed', completed_at: now, customer_id: principal.userId })
          .where('id', '=', pending.id)
          .execute();
        await trx
          .insertInto('claims')
          .values({
            retailer_id: sale.retailer_id,
            sale_id: sale.id,
            pending_claim_id: pending.id,
            qr_token_id: pending.qr_token_id,
            customer_id: principal.userId,
            kind: promotional ? 'promotional' : 'ordinary',
            selection_kind: receipt.selectionKind,
            receipt: JSON.stringify(receipt),
            created_at: now,
          })
          .execute();
        await completeOperation(trx, {
          actorUserId: principal.userId,
          command: 'checkout.claim',
          key,
          record: { saleId: sale.id },
        });
        return { receipt, saleStatus: sale.status, replayed: false };
      });
    } catch (error) {
      if (error instanceof OfferRefused) {
        await this.#recordRefusal(head.sale_id, head.retailer_id, error.code);
        const status = error.code === 'out_of_stock' ? HttpStatus.CONFLICT : HttpStatus.UNPROCESSABLE_ENTITY;
        throw new ApiError(status, error.code, OFFER_MESSAGES[error.code] ?? 'The offer cannot be approved');
      }
      throw error;
    }
  }

  /**
   * A camera re-read by a signed-in customer: their own claim's receipt; for anyone else the same
   * "already processed" as for a stranger, revealing nothing about the claimant.
   */
  async lookup(principal: Principal, qrToken: string) {
    await this.#limit(LIMITS.claimAttempt(principal.userId));
    const token = await this.db
      .selectFrom('qr_tokens')
      .select(['id'])
      .where('token_digest', '=', tokenDigest(qrToken))
      .executeTakeFirst();
    if (!token) throw gone('qr_invalid', 'This purchase code is not valid');
    const claim = await this.db
      .selectFrom('claims')
      .selectAll()
      .where('qr_token_id', '=', token.id)
      .executeTakeFirst();
    if (!claim || claim.customer_id !== principal.userId) throw alreadyProcessed();
    return this.purchase(principal, claim.sale_id);
  }

  /** The customer's own purchase: the immutable receipt with the live settlement state. */
  async purchase(principal: Principal, saleId: string) {
    const claim = await this.db
      .selectFrom('claims')
      .selectAll()
      .where('sale_id', '=', saleId)
      .executeTakeFirst();
    if (!claim || claim.customer_id !== principal.userId) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'purchase_not_found', 'No such purchase');
    }
    const sale = await this.db
      .selectFrom('sales')
      .select(['status', 'settled_at', 'voided_at'])
      .where('id', '=', saleId)
      .executeTakeFirstOrThrow();
    const credits = await this.db
      .selectFrom('sale_credits')
      .select(['program_id', 'status', 'balance_after', 'reward_id'])
      .where('sale_id', '=', saleId)
      .execute();
    return {
      receipt: claim.receipt as ClaimReceipt,
      settlement:
        sale.status === 'approved'
          ? 'awaiting_payment'
          : sale.status === 'settled'
            ? 'settled'
            : sale.status === 'voided'
              ? 'voided'
              : 'complete',
      credits: credits.map((credit) => ({
        programId: credit.program_id,
        status: credit.status,
        balance: credit.balance_after === null ? null : safeInteger(credit.balance_after),
        rewardId: credit.reward_id,
      })),
    };
  }
}

const OFFER_MESSAGES: Record<string, string> = {
  out_of_stock: 'This offer has sold out. The purchase can still earn ordinary loyalty.',
  phone_verification_required: 'Verify your WhatsApp number to use this offer.',
  staff_excluded: "The retailer's staff cannot use its limited offers.",
  already_redeemed: 'This offer was already used with this verified number.',
  not_a_recipient: 'This offer is not available to this account.',
  offer_not_active: 'This offer is not active now.',
  offer_not_at_shop: 'This offer is not available at this shop.',
  campaign_benefits_inactive: "This shop's offers are paused.",
  cashier_limit_reached: 'This offer reached its limit at this till.',
};
