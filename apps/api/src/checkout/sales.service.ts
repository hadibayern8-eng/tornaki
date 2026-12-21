import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { z } from 'zod';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import type { createSaleRequest, issueQrRequest, PageQuery } from '@tornaki/contracts';
import { localDateText, type Database } from '@tornaki/db';
import {
  firstScanDeadline,
  localDateOf,
  parkDeadline,
  type PurchaseInputs,
  type ShopCapability,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService, ShopAccess } from '../authorization/authorization.service.js';
import { ApiError, forbidden, invalidRequest, unauthenticated } from '../errors.js';
import { pageOf } from '../pagination.js';
import { claimOperation, completeOperation } from './operations.js';
import { requireReceiptNotOutageCredited } from './outage-reconciliation.js';
import { beginSaleCommand, requireOutcome } from './sale-command.js';
import { parseReceipt } from './receipts.js';
import {
  cashierView,
  cashierViews,
  saleScope,
  stateConflict,
  updateSale,
  type CashierSaleView,
  type SaleRow,
} from './sale-model.js';
import { claimUrl, newQrToken, newSaleReference, tokenDigest } from './secrets.js';
import { purchaseSelection, selectionView } from './selection.js';

type Trx = Transaction<Database>;

export interface IssuedQr {
  token: string;
  claimUrl: string;
  deadline: string;
}

export interface SaleResult {
  sale: CashierSaleView;
  /** The new QR, only in the response that issued it; a replay never repeats a token. */
  qr: IssuedQr | null;
  replayed: boolean;
}

/**
 * Cashier purchase commands at the selected shop (business flow: Cashier checkout; checkout rules
 * 1 and 4; docs/decisions/0017). Each command is one transaction in the documented lock order:
 * the actor's assignment (FOR SHARE, inside `requireShop`), the claim-first operation record, the
 * session (FOR SHARE), the sale (FOR UPDATE), then the sale's tokens. Replays recheck the
 * assignment and the session first, then answer with the live committed sale.
 */
export class SalesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    readonly authz: AuthorizationService,
    readonly sessions: SessionService,
    private readonly webBase: string,
  ) {}

  /** Validate purchase inputs against the shop's programs at `at`; refuse what credits nothing. */
  async #selection(
    trx: Trx,
    retailerId: string,
    shopId: string,
    at: Date,
    purchase: PurchaseInputs,
    hasOffer: boolean,
  ) {
    const selection = await purchaseSelection(trx, { retailerId, shopId, at, purchase });
    if (selection.inputProblems.length > 0) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'selection_inputs_invalid',
        'Each input must belong to one program offered at this shop and match its template',
        { details: { problems: selection.inputProblems } },
      );
    }
    if (selection.options.length === 0 && !hasOffer) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'nothing_to_credit',
        'This purchase earns nothing here',
        {
          details: { excluded: selection.excluded },
        },
      );
    }
    return selection;
  }

  async #requireQrEntitlement(trx: Trx, retailerId: string, shopId: string, now: Date) {
    const effective = await loadEffectiveEntitlement(trx, retailerId, now, shopId);
    if (!effective.entitlements.newPurchaseQr || effective.shopCovered !== true) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'purchase_qr_unavailable',
        "This shop's plan benefits do not allow new purchase QR codes now",
      );
    }
  }

  async #issueToken(trx: Trx, sale: SaleRow, now: Date): Promise<IssuedQr> {
    const token = newQrToken();
    const deadline = firstScanDeadline(now);
    await trx
      .insertInto('qr_tokens')
      .values({
        retailer_id: sale.retailer_id,
        sale_id: sale.id,
        token_digest: tokenDigest(token),
        issued_at: now,
        first_scan_deadline: deadline,
      })
      .execute();
    return { token, claimUrl: claimUrl(this.webBase, token), deadline: deadline.toISOString() };
  }

  async #invalidateLiveTokens(
    trx: Trx,
    saleId: string,
    reason: 'edited' | 'regenerated' | 'voided',
    now: Date,
  ) {
    await trx
      .updateTable('qr_tokens')
      .set({ invalidated_at: now, invalidated_reason: reason })
      .where('sale_id', '=', saleId)
      .where('scanned_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .execute();
  }

  /** Validate an offer for a new sale: this retailer, the shop's brand, live, allocated to this shop. */
  async #checkOffer(trx: Trx, access: ShopAccess, offerId: string, now: Date) {
    const shop = await trx
      .selectFrom('shops')
      .select(['brand_id'])
      .where('id', '=', access.shop.id)
      .executeTakeFirstOrThrow();
    const offer = await trx
      .selectFrom('offers')
      .select(['id', 'brand_id', 'starts_at', 'ends_at'])
      .where('id', '=', offerId)
      .where('retailer_id', '=', access.retailer.id)
      .executeTakeFirst();
    const allocation = offer
      ? await trx
          .selectFrom('offer_branch_allocations')
          .select('remaining')
          .where('offer_id', '=', offer.id)
          .where('shop_id', '=', access.shop.id)
          .executeTakeFirst()
      : undefined;
    const effective = await loadEffectiveEntitlement(trx, access.retailer.id, now, access.shop.id);
    const live = offer && offer.starts_at <= now && now < offer.ends_at;
    if (
      !offer ||
      offer.brand_id !== shop.brand_id ||
      !live ||
      !allocation ||
      !effective.entitlements.campaigns
    ) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'offer_unavailable',
        'This offer cannot be used at this shop now',
      );
    }
  }

  /**
   * Create a purchase and issue its first QR (data and API: create sale and issue QR). The shop must
   * be the session's selected shift shop: every QR belongs to it.
   */
  async create(
    principal: Principal,
    shopId: string,
    key: string,
    body: z.infer<typeof createSaleRequest>,
  ): Promise<SaleResult> {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'qr.purchase.issue', trx);
      const claim = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'checkout.sale_create',
        key,
        request: { shopId, body },
        record: {},
        now,
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      // The permanent guard: the key is also kept on the sale itself, so a retry finds its purchase
      // even after the replay record is gone.
      const existing = await trx
        .selectFrom('sales')
        .selectAll()
        .where('issued_by', '=', principal.userId)
        .where('create_key', '=', key)
        .executeTakeFirst();
      if (claim.kind === 'replay' || existing) {
        if (!existing || existing.shop_id !== access.shop.id) throw forbidden();
        return { sale: await cashierView(trx, existing, now), qr: null, replayed: true };
      }
      const session = await trx
        .selectFrom('sessions')
        .select(['active_shop_id'])
        .where('id', '=', principal.sessionId)
        .executeTakeFirstOrThrow();
      if (session.active_shop_id !== access.shop.id) {
        throw new ApiError(HttpStatus.CONFLICT, 'shift_shop_required', 'Start the shift at this shop first');
      }
      await this.#requireQrEntitlement(trx, access.retailer.id, access.shop.id, now);
      const receipt = parseReceipt(body);
      if (body.offerId) await this.#checkOffer(trx, access, body.offerId, now);
      const purchase: PurchaseInputs = {
        ...(body.currency ? { currency: body.currency } : {}),
        ...(body.transactionSpendMinor !== undefined
          ? { transactionSpendMinor: body.transactionSpendMinor }
          : {}),
        programs: body.programs,
      };
      const selection = await this.#selection(
        trx,
        access.retailer.id,
        access.shop.id,
        now,
        purchase,
        body.offerId !== undefined,
      );
      const shop = await trx
        .selectFrom('shops')
        .select(['time_zone', 'pos_parking'])
        .where('id', '=', access.shop.id)
        .executeTakeFirstOrThrow();
      const businessDate = localDateOf(now, shop.time_zone);
      await requireReceiptNotOutageCredited(trx, {
        retailerId: access.retailer.id,
        shopId: access.shop.id,
        businessDate,
        ...receipt,
      });
      const sale = await trx
        .insertInto('sales')
        .values({
          retailer_id: access.retailer.id,
          shop_id: access.shop.id,
          reference: newSaleReference(),
          issued_by: principal.userId,
          create_key: key,
          status: 'issued',
          purchased_at: now,
          business_date: businessDate,
          inputs: JSON.stringify(purchase),
          selection: JSON.stringify(selectionView(selection)),
          // The shop's setting now; the sale keeps it whatever the shop changes later (decision 42).
          pos_can_park: shop.pos_parking === 'supported',
          offer_id: body.offerId ?? null,
          offer_status: body.offerId ? 'open' : 'none',
          receipt_reference: receipt.receiptReference,
          till_id: receipt.tillId,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const qr = await this.#issueToken(trx, sale, now);
      await writeAudit(trx, this.clock, {
        action: 'sale.created',
        actorUserId: principal.userId,
        retailerId: access.retailer.id,
        shopId: access.shop.id,
        details: { saleId: sale.id, reference: sale.reference, offerId: sale.offer_id },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'checkout.sale_create',
        key,
        record: { saleId: sale.id },
      });
      return { sale: await cashierView(trx, sale, now), qr, replayed: false };
    });
  }

  /** Edit: invalidate the live QR immediately, keep the entered values for correction. */
  async edit(principal: Principal, saleId: string, key: string, body: { expectedVersion: number }) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'qr.purchase.issue',
        command: 'checkout.edit',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), qr: null, replayed: true };
      const next = await requireOutcome(trx, begun.sale, 'edit', now);
      await this.#invalidateLiveTokens(trx, saleId, 'edited', now);
      const sale = await updateSale(trx, begun.sale, { status: next }, now);
      await writeAudit(trx, this.clock, {
        action: 'sale.edited',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId },
      });
      return { sale: await cashierView(trx, sale, now), qr: null, replayed: false };
    });
  }

  /**
   * Issue a fresh QR with a new five-minute window: after Edit (with the corrected values), after an
   * unscanned expiry (the existing values), or to replace a live QR whose issuing response was lost.
   * The previous token is invalidated in the same transaction; the sale keeps its identity and its
   * original purchase instant.
   */
  async issueQr(principal: Principal, saleId: string, key: string, body: z.infer<typeof issueQrRequest>) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx): Promise<SaleResult> => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'qr.purchase.issue',
        command: 'checkout.qr_issue',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), qr: null, replayed: true };
      let sale = begun.sale;
      await requireOutcome(trx, sale, 'issue_qr', now);
      await this.#requireQrEntitlement(trx, sale.retailer_id, sale.shop_id, now);
      let receipt = { receiptReference: sale.receipt_reference, tillId: sale.till_id };
      const changes: Record<string, unknown> = { status: 'issued' };
      if (body.inputs) {
        if (sale.status !== 'editing') {
          throw stateConflict('inputs_locked', 'Tap Edit before changing the purchase details');
        }
        receipt = parseReceipt(body.inputs);
        const purchase: PurchaseInputs = {
          ...(body.inputs.currency ? { currency: body.inputs.currency } : {}),
          ...(body.inputs.transactionSpendMinor !== undefined
            ? { transactionSpendMinor: body.inputs.transactionSpendMinor }
            : {}),
          programs: body.inputs.programs,
        };
        const selection = await this.#selection(
          trx,
          sale.retailer_id,
          sale.shop_id,
          sale.purchased_at,
          purchase,
          sale.offer_id !== null,
        );
        changes.inputs = JSON.stringify(purchase);
        changes.selection = JSON.stringify(selectionView(selection));
        changes.receipt_reference = receipt.receiptReference;
        changes.till_id = receipt.tillId;
      }
      await requireReceiptNotOutageCredited(trx, {
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        businessDate: localDateText(sale.business_date),
        ...receipt,
      });
      await this.#invalidateLiveTokens(trx, saleId, 'regenerated', now);
      sale = await updateSale(trx, sale, changes, now);
      const qr = await this.#issueToken(trx, sale, now);
      await writeAudit(trx, this.clock, {
        action: 'sale.qr_issued',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId, corrected: body.inputs !== undefined },
      });
      return { sale: await cashierView(trx, sale, now), qr, replayed: false };
    });
  }

  /** Park an unapproved promotional sale for ten minutes or until the offer ends, if earlier. */
  async park(principal: Principal, saleId: string, key: string, body: { expectedVersion: number }) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'qr.purchase.issue',
        command: 'checkout.park',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), replayed: true };
      await requireOutcome(trx, begun.sale, 'park', now);
      const offer = await trx
        .selectFrom('offers')
        .select('ends_at')
        .where('id', '=', begun.sale.offer_id as string)
        .executeTakeFirstOrThrow();
      if (offer.ends_at <= now) {
        throw stateConflict('offer_not_open', 'This offer has ended: finish without it');
      }
      const sale = await updateSale(
        trx,
        begun.sale,
        {
          status: 'parked',
          parked_at: now,
          park_expires_at: parkDeadline(now, offer.ends_at),
          parked_by: principal.userId,
        },
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'sale.parked',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId },
      });
      return { sale: await cashierView(trx, sale, now), replayed: false };
    });
  }

  /** Resume a parked sale by reference, at the same shop, with the cashier's permission there. */
  async resume(principal: Principal, saleId: string, key: string, body: { expectedVersion: number }) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'qr.purchase.issue',
        command: 'checkout.resume',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), replayed: true };
      await requireOutcome(trx, begun.sale, 'resume', now);
      const sale = await updateSale(
        trx,
        begun.sale,
        { status: 'scanned', parked_at: null, park_expires_at: null, parked_by: null },
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'sale.resumed',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId },
      });
      return { sale: await cashierView(trx, sale, now), replayed: false };
    });
  }

  /**
   * Finish without the offer: close discount eligibility atomically; the purchase continues on the
   * ordinary path (the shopper's claim credits ordinary loyalty). Serialized with approval on the
   * sale row, so only one of the two can commit.
   */
  async finishWithoutOffer(
    principal: Principal,
    saleId: string,
    key: string,
    body: { expectedVersion: number },
  ) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'qr.purchase.issue',
        command: 'checkout.finish_without_offer',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), replayed: true };
      const next = await requireOutcome(trx, begun.sale, 'finish_without_offer', now);
      const sale = await updateSale(
        trx,
        begun.sale,
        {
          status: next,
          offer_status: 'closed_without_offer',
          offer_closed_at: now,
          offer_closed_by: principal.userId,
          ...(begun.sale.status === 'parked'
            ? { parked_at: null, park_expires_at: null, parked_by: null }
            : {}),
        },
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'sale.offer_closed',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId },
      });
      return { sale: await cashierView(trx, sale, now), replayed: false };
    });
  }

  /** The committed state of a sale, for same-shop staff who may issue purchases there. */
  async read(principal: Principal, saleId: string): Promise<CashierSaleView> {
    const scope = await saleScope(this.db, saleId);
    const access = await this.authz.requireShop(principal, scope.shopId, 'qr.purchase.issue');
    if (access.retailer.id !== scope.retailerId) throw forbidden();
    const sale = await this.db
      .selectFrom('sales')
      .selectAll()
      .where('id', '=', saleId)
      .executeTakeFirstOrThrow();
    return cashierView(this.db, sale, this.clock.now());
  }

  /** Version only, for the long poll's committed-state check (no other data). */
  async version(saleId: string): Promise<number | null> {
    const row = await this.db
      .selectFrom('sales')
      .select('version')
      .where('id', '=', saleId)
      .executeTakeFirst();
    return row?.version ?? null;
  }

  /**
   * One page of the shop's open sales (parked ones to resume by reference) or, for a manager, of the
   * shift-close reconciliation list: sales still awaiting payment or a claim. Oldest first, by a key
   * that never changes, so every unresolved sale is reachable.
   */
  async open(principal: Principal, shopId: string, scope: 'open' | 'reconciliation', query: PageQuery) {
    const capability: ShopCapability =
      scope === 'reconciliation' ? 'sale.void_any_unsettled' : 'qr.purchase.issue';
    const access = await this.authz.requireShop(principal, shopId, capability);
    const now = this.clock.now();
    const scoped = this.db
      .selectFrom('sales as s')
      .where('s.retailer_id', '=', access.retailer.id)
      .where('s.shop_id', '=', access.shop.id);
    if (query.cursor && !(await scoped.select('s.id').where('s.id', '=', query.cursor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = await scoped
      .selectAll('s')
      .where(
        's.status',
        'in',
        scope === 'reconciliation' ? ['approved', 'scanned', 'parked'] : ['parked', 'approved'],
      )
      .$if(query.cursor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(s.created_at, s.id) >
            (select c.created_at, c.id from sales c where c.id = ${query.cursor})`,
        ),
      )
      .orderBy('s.created_at')
      .orderBy('s.id')
      .limit(query.limit + 1)
      .execute();
    const page = pageOf(rows, query);
    return { sales: await cashierViews(this.db, page.rows, now), nextCursor: page.nextCursor };
  }

  /**
   * Offers the cashier can attach at this shop now: synthetic fixtures in phase 04 (decision D1),
   * live, allocated to this shop, with campaign benefits active. Stock left is shown, not reserved:
   * a pending offer holds nothing until approval.
   */
  async offers(principal: Principal, shopId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'qr.purchase.issue');
    const now = this.clock.now();
    const effective = await loadEffectiveEntitlement(this.db, access.retailer.id, now, access.shop.id);
    if (!effective.entitlements.campaigns || effective.shopCovered !== true) return { offers: [] };
    const rows = await this.db
      .selectFrom('offers as o')
      .innerJoin('offer_branch_allocations as a', 'a.offer_id', 'o.id')
      .innerJoin('shops as s', (join) =>
        join.onRef('s.id', '=', 'a.shop_id').onRef('s.brand_id', '=', 'o.brand_id'),
      )
      .select([
        'o.id',
        'o.title',
        'o.kind',
        'o.value_minor',
        'o.currency',
        'o.earns_loyalty',
        'o.ends_at',
        'a.remaining',
      ])
      .where('o.retailer_id', '=', access.retailer.id)
      .where('a.shop_id', '=', access.shop.id)
      .where('o.starts_at', '<=', now)
      .where('o.ends_at', '>', now)
      .orderBy('o.ends_at')
      .execute();
    return {
      offers: rows.map((row) => ({
        id: row.id,
        title: row.title,
        kind: row.kind,
        valueMinor: Number(row.value_minor),
        currency: row.currency,
        earnsLoyalty: row.earns_loyalty,
        endsAt: row.ends_at.toISOString(),
        remainingAtShop: row.remaining,
      })),
    };
  }

  async byReference(principal: Principal, shopId: string, reference: string) {
    const access = await this.authz.requireShop(principal, shopId, 'qr.purchase.issue');
    const row = await this.db
      .selectFrom('sales')
      .selectAll()
      .where('retailer_id', '=', access.retailer.id)
      .where('shop_id', '=', access.shop.id)
      .where('reference', '=', reference)
      .executeTakeFirst();
    if (!row)
      throw new ApiError(HttpStatus.NOT_FOUND, 'sale_not_found', 'No sale with this reference at this shop');
    return cashierView(this.db, row, this.clock.now());
  }
}
