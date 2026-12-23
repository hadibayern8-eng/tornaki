import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import {
  createBrandRequest,
  createShopRequest,
  openingHoursRequest,
  registerRetailerRequest,
  renameShopRequest,
  shopPosParkingRequest,
  updateRetailerRequest,
  uploadEvidenceRequest,
} from '@tornaki/contracts';
import { CURRENT_CATALOG, TERM_MONTHS, fullTermQuote } from '@tornaki/domain';
import { CurrentPrincipal, Public } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import { OPENING_HOURS_SERVICE, RETAIL_SERVICE, VERIFICATION_SERVICE } from '../tokens.js';
import type { OpeningHoursService } from './opening-hours.service.js';
import type { RetailService } from './retail.service.js';
import type { VerificationService } from './verification.service.js';

/** Public catalog and market eligibility, shown before signup and before any document request. */
@Controller('v1')
@Public()
export class CatalogController {
  constructor(@Inject(RETAIL_SERVICE) private readonly retail: RetailService) {}

  /** The versioned plan catalog. Version 1 is provisional: every surface labels it so. */
  @Get('catalog')
  catalog() {
    return {
      version: CURRENT_CATALOG.version,
      status: CURRENT_CATALOG.status,
      currency: CURRENT_CATALOG.currency,
      terms: TERM_MONTHS,
      annualMonthsCharged: CURRENT_CATALOG.annualMonthsCharged,
      plans: Object.values(CURRENT_CATALOG.plans).map((plan) => ({
        code: plan.code,
        baseMonthlyMinor: plan.baseMonthlyMinor,
        addonMonthlyMinor: plan.addonMonthlyMinor,
        examples: TERM_MONTHS.map((term) => fullTermQuote(plan.code, term, 1)),
      })),
    };
  }

  @Get('markets/:countryCode')
  market(@Param('countryCode') countryCode: string) {
    if (!/^[A-Z]{2}$/.test(countryCode)) throw invalidRequest('Use an ISO 3166-1 alpha-2 country code');
    return this.retail.eligibility(countryCode);
  }
}

@Controller('v1')
export class RetailController {
  constructor(
    @Inject(RETAIL_SERVICE) private readonly retail: RetailService,
    @Inject(VERIFICATION_SERVICE) private readonly verification: VerificationService,
    @Inject(OPENING_HOURS_SERVICE) private readonly hours: OpeningHoursService,
  ) {}

  @Post('retailers')
  register(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.retail.register(principal, parseBody(registerRetailerRequest, body));
  }

  @Get('me/retailers')
  mine(@CurrentPrincipal() principal: Principal) {
    return this.retail.myRetailers(principal);
  }

  @Get('retailers/:retailerId/overview')
  overview(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    return this.retail.overview(principal, requireUuid(retailerId));
  }

  @Post('retailers/:retailerId/profile')
  @HttpCode(HttpStatus.NO_CONTENT)
  async update(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    await this.retail.updateProfile(
      principal,
      requireUuid(retailerId),
      parseBody(updateRetailerRequest, body),
    );
  }

  @Post('retailers/:retailerId/brands')
  brand(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    return this.retail.createBrand(principal, requireUuid(retailerId), parseBody(createBrandRequest, body));
  }

  @Post('retailers/:retailerId/shops')
  shop(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    return this.retail.createShop(principal, requireUuid(retailerId), parseBody(createShopRequest, body));
  }

  @Post('retailers/:retailerId/shops/:shopId/name')
  @HttpCode(HttpStatus.NO_CONTENT)
  async rename(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('shopId') shopId: string,
    @Body() body: unknown,
  ) {
    await this.retail.renameShop(
      principal,
      requireUuid(retailerId),
      requireUuid(shopId),
      parseBody(renameShopRequest, body).name,
    );
  }

  @Post('retailers/:retailerId/shops/:shopId/pos-parking')
  @HttpCode(HttpStatus.OK)
  posParking(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('shopId') shopId: string,
    @Body() body: unknown,
  ) {
    return this.retail.setPosParking(
      principal,
      requireUuid(retailerId),
      requireUuid(shopId),
      parseBody(shopPosParkingRequest, body).posParking,
    );
  }

  /** Weekly opening hours in the shop's zone (owner decision 59, D15): the owner reads them. */
  @Get('retailers/:retailerId/shops/:shopId/opening-hours')
  openingHours(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('shopId') shopId: string,
  ) {
    return this.hours.read(principal, requireUuid(retailerId), requireUuid(shopId));
  }

  /** The owner with MFA replaces the whole week (Idempotency-Key; `expectedRevision` guards staleness). */
  @Put('retailers/:retailerId/shops/:shopId/opening-hours')
  @HttpCode(HttpStatus.OK)
  replaceOpeningHours(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('shopId') shopId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    const key = header(request, 'idempotency-key');
    if (!validIdempotencyKey(key))
      throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
    return this.hours.replace(
      principal,
      requireUuid(retailerId),
      requireUuid(shopId),
      key,
      parseBody(openingHoursRequest, body),
    );
  }

  @Post('retailers/:retailerId/cases/:caseId/evidence')
  evidence(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('caseId') caseId: string,
    @Body() body: unknown,
  ) {
    return this.verification.uploadEvidence(
      principal,
      requireUuid(retailerId),
      requireUuid(caseId),
      parseBody(uploadEvidenceRequest, body),
    );
  }

  @Post('retailers/:retailerId/cases/:caseId/submit')
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('caseId') caseId: string,
  ) {
    return this.verification.submit(principal, requireUuid(retailerId), requireUuid(caseId));
  }

  @Post('retailers/:retailerId/cases/:caseId/reopen')
  reopen(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('caseId') caseId: string,
  ) {
    return this.verification.reopen(principal, requireUuid(retailerId), requireUuid(caseId));
  }
}
