import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import {
  claimLookupRequest,
  claimRequest,
  confirmPaidRequest,
  createSaleRequest,
  issueQrRequest,
  outageClaimRequest,
  outageDecisionRequest,
  outagePreviewRequest,
  outageReviewView,
  outageShopQuery,
  pageQuery,
  pendingClaimReadRequest,
  saleVersionRequest,
  scanRequest,
  voidSaleRequest,
} from '@tornaki/contracts';
import { CurrentPrincipal, Public } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { clientIp, header, parseBody, type HttpRequest } from '../http.js';
import {
  CLAIMS_SERVICE,
  OUTAGE_REVIEW_SERVICE,
  OUTAGE_SERVICE,
  SALE_STATUS_SERVICE,
  SALES_SERVICE,
  SETTLEMENT_SERVICE,
} from '../tokens.js';
import type { ClaimsService } from './claims.service.js';
import type { OutageReviewService } from './outage-review.service.js';
import type { OutageService } from './outage.service.js';
import type { SalesService } from './sales.service.js';
import type { SettlementService } from './settlement.service.js';
import type { SaleStatusService } from './status.service.js';

interface BinaryResponse {
  setHeader(name: string, value: string): void;
  status(code: number): BinaryResponse;
  send(body: Buffer): void;
}

function operationKey(request: HttpRequest): string {
  const key = header(request, 'idempotency-key');
  if (!validIdempotencyKey(key))
    throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
  return key;
}

const REFERENCE = /^[A-HJ-NP-Z2-9]{8}$/;

/**
 * Checkout API (docs/architecture/data-api.md, Checkout API; docs/decisions/0017). Every route but
 * the first scan and the pending-claim read needs a session; every mutating route needs an
 * Idempotency-Key naming one logical action. Bearer tokens travel only in request bodies, never in
 * a path or query, so no URL the API sees carries a secret.
 */
@Controller('v1')
export class CheckoutController {
  constructor(
    @Inject(SALES_SERVICE) private readonly sales: SalesService,
    @Inject(SETTLEMENT_SERVICE) private readonly settlement: SettlementService,
    @Inject(CLAIMS_SERVICE) private readonly claims: ClaimsService,
    @Inject(OUTAGE_SERVICE) private readonly outage: OutageService,
    @Inject(OUTAGE_REVIEW_SERVICE) private readonly review: OutageReviewService,
    @Inject(SALE_STATUS_SERVICE) private readonly status: SaleStatusService,
  ) {}

  // ---- Cashier: purchases and QR codes ----------------------------------------------------------

  @Post('shops/:shopId/sales')
  @HttpCode(HttpStatus.CREATED)
  createSale(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.create(
      principal,
      requireUuid(shopId),
      operationKey(request),
      parseBody(createSaleRequest, body),
    );
  }

  @Get('shops/:shopId/sales')
  openSales(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { scope } = query;
    if (scope !== undefined && scope !== 'open' && scope !== 'reconciliation') throw invalidRequest();
    return this.sales.open(principal, requireUuid(shopId), scope ?? 'open', parseBody(pageQuery, query));
  }

  @Get('shops/:shopId/offers')
  offers(@CurrentPrincipal() principal: Principal, @Param('shopId') shopId: string) {
    return this.sales.offers(principal, requireUuid(shopId));
  }

  @Get('shops/:shopId/sales/by-reference/:reference')
  saleByReference(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('reference') reference: string,
  ) {
    const normalized = String(reference ?? '').toUpperCase();
    if (!REFERENCE.test(normalized)) throw invalidRequest('Malformed sale reference');
    return this.sales.byReference(principal, requireUuid(shopId), normalized);
  }

  @Get('sales/:saleId')
  async readSale(@CurrentPrincipal() principal: Principal, @Param('saleId') saleId: string) {
    return { sale: await this.sales.read(principal, requireUuid(saleId)) };
  }

  /** The long poll: answers at once when the version passed `since`, else within 25 seconds. */
  @Get('sales/:saleId/status')
  async saleStatus(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Query('since') since: string | undefined,
    @Req() request: HttpRequest,
  ) {
    const version = since === undefined ? 0 : Number(since);
    if (!Number.isSafeInteger(version) || version < 0) throw invalidRequest('since must be a version number');
    const controller = new AbortController();
    (request as unknown as { on?: (event: string, listener: () => void) => void }).on?.('close', () =>
      controller.abort(),
    );
    return { sale: await this.status.poll(principal, requireUuid(saleId), version, controller.signal) };
  }

  @Post('sales/:saleId/edit')
  @HttpCode(HttpStatus.OK)
  edit(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.edit(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(saleVersionRequest, body),
    );
  }

  @Post('sales/:saleId/qr')
  @HttpCode(HttpStatus.OK)
  issueQr(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.issueQr(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(issueQrRequest, body),
    );
  }

  @Post('sales/:saleId/park')
  @HttpCode(HttpStatus.OK)
  park(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.park(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(saleVersionRequest, body),
    );
  }

  @Post('sales/:saleId/resume')
  @HttpCode(HttpStatus.OK)
  resume(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.resume(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(saleVersionRequest, body),
    );
  }

  @Post('sales/:saleId/finish-without-offer')
  @HttpCode(HttpStatus.OK)
  finishWithoutOffer(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.sales.finishWithoutOffer(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(saleVersionRequest, body),
    );
  }

  @Post('sales/:saleId/confirm-paid')
  @HttpCode(HttpStatus.OK)
  confirmPaid(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.settlement.confirmPaid(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(confirmPaidRequest, body),
    );
  }

  @Post('sales/:saleId/void')
  @HttpCode(HttpStatus.OK)
  voidSale(
    @CurrentPrincipal() principal: Principal,
    @Param('saleId') saleId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.settlement.void(
      principal,
      requireUuid(saleId),
      operationKey(request),
      parseBody(voidSaleRequest, body),
    );
  }

  // ---- Shopper: scan, pending claim, claim, receipt -------------------------------------------

  /** First scan, anonymous. Rate-limited per address and token; the token is in the body only. */
  @Post('claims/scan')
  @Public()
  @HttpCode(HttpStatus.OK)
  scan(@Req() request: HttpRequest, @Body() body: unknown) {
    const input = parseBody(scanRequest, body);
    return this.claims.scan({ ...input, ip: clientIp(request) });
  }

  @Post('claims/pending')
  @Public()
  @HttpCode(HttpStatus.OK)
  pending(@Req() request: HttpRequest, @Body() body: unknown) {
    const input = parseBody(pendingClaimReadRequest, body);
    return this.claims.readPending({ ...input, ip: clientIp(request) });
  }

  @Post('claims')
  @HttpCode(HttpStatus.OK)
  claim(@CurrentPrincipal() principal: Principal, @Req() request: HttpRequest, @Body() body: unknown) {
    return this.claims.claim(principal, operationKey(request), parseBody(claimRequest, body));
  }

  @Post('claims/lookup')
  @HttpCode(HttpStatus.OK)
  lookup(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.claims.lookup(principal, parseBody(claimLookupRequest, body).qrToken);
  }

  @Get('me/purchases/:saleId')
  purchase(@CurrentPrincipal() principal: Principal, @Param('saleId') saleId: string) {
    return this.claims.purchase(principal, requireUuid(saleId));
  }

  // ---- Outage receipt claims --------------------------------------------------------------------

  @Post('outage-claims')
  @HttpCode(HttpStatus.CREATED)
  submitOutage(@CurrentPrincipal() principal: Principal, @Req() request: HttpRequest, @Body() body: unknown) {
    return this.outage.submit(principal, operationKey(request), parseBody(outageClaimRequest, body));
  }

  @Get('outage-claims/shops')
  outageShops(@Query() query: Record<string, unknown>) {
    return this.outage.shops(parseBody(outageShopQuery, query));
  }

  @Get('me/outage-claims')
  myOutageClaims(@CurrentPrincipal() principal: Principal) {
    return this.outage.mine(principal);
  }

  @Get('shops/:shopId/outage-claims')
  outageQueue(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.review.queue(
      principal,
      requireUuid(shopId),
      parseBody(outageReviewView, query.view ?? 'pending'),
      parseBody(pageQuery, query),
    );
  }

  /** What the purchase could earn at its original time. Writes nothing, so it needs no operation key. */
  @Post('shops/:shopId/outage-claims/:claimId/preview')
  @HttpCode(HttpStatus.OK)
  previewOutage(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('claimId') claimId: string,
    @Body() body: unknown,
  ) {
    return this.review.preview(
      principal,
      requireUuid(shopId),
      requireUuid(claimId),
      parseBody(outagePreviewRequest, body),
    );
  }

  /** Unscanned online purchases near the claimed time: information for the manager, never a decision. */
  @Get('shops/:shopId/outage-claims/:claimId/related-purchases')
  relatedPurchases(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('claimId') claimId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.review.relatedPurchases(
      principal,
      requireUuid(shopId),
      requireUuid(claimId),
      parseBody(pageQuery, query),
    );
  }

  /** Proof of purchase for the reviewing manager: downloaded, never rendered inline, never cached. */
  @Get('shops/:shopId/outage-claims/:claimId/evidence')
  async outageEvidence(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('claimId') claimId: string,
    @Res() response: BinaryResponse,
  ): Promise<void> {
    const file = await this.review.evidence(principal, requireUuid(shopId), requireUuid(claimId));
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', 'attachment; filename="proof-of-purchase"');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.status(200).send(file.bytes);
  }

  @Post('shops/:shopId/outage-claims/:claimId/decision')
  @HttpCode(HttpStatus.OK)
  decideOutage(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('claimId') claimId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.review.decide(
      principal,
      requireUuid(shopId),
      requireUuid(claimId),
      operationKey(request),
      parseBody(outageDecisionRequest, body),
    );
  }
}
