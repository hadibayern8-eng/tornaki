import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put } from '@nestjs/common';
import {
  contactEmailCodeRequest,
  programCorrectionRequest,
  programDraftRequest,
  programExtensionRequest,
  programSelectionRequest,
  updateProgramDraftRequest,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { requireUuid } from '../errors.js';
import { parseBody } from '../http.js';
import { CASHIER_PROGRAMS_SERVICE, CONTACT_EMAIL_SERVICE, PROGRAMS_SERVICE } from '../tokens.js';
import type { CashierProgramsService } from './cashier.service.js';
import type { ContactEmailService } from './contact-email.service.js';
import type { ProgramsService } from './programs.service.js';

/**
 * Phase 03 routes (docs/architecture/data-api.md, "Programs, ledger and cashier tiles API").
 * Retailer routes: owner (reads without MFA; writes and publication with MFA) or a manager for
 * drafts within their shops. Shop routes: an active cashier or manager assignment at the shop.
 * There is no route that records loyalty credit: purchases arrive in phase 04.
 */
@Controller('v1')
export class ProgramsController {
  constructor(
    @Inject(PROGRAMS_SERVICE) private readonly programs: ProgramsService,
    @Inject(CASHIER_PROGRAMS_SERVICE) private readonly cashier: CashierProgramsService,
    @Inject(CONTACT_EMAIL_SERVICE) private readonly contact: ContactEmailService,
  ) {}

  @Get('retailers/:retailerId/program-builder')
  builder(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    return this.programs.builder(principal, requireUuid(retailerId));
  }

  @Get('retailers/:retailerId/programs')
  list(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    return this.programs.list(principal, requireUuid(retailerId));
  }

  @Post('retailers/:retailerId/programs')
  create(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    return this.programs.createDraft(
      principal,
      requireUuid(retailerId),
      parseBody(programDraftRequest, body),
    );
  }

  @Get('retailers/:retailerId/programs/:programId')
  get(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
  ) {
    return this.programs.get(principal, requireUuid(retailerId), requireUuid(programId));
  }

  @Put('retailers/:retailerId/programs/:programId')
  update(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
    @Body() body: unknown,
  ) {
    return this.programs.updateDraft(
      principal,
      requireUuid(retailerId),
      requireUuid(programId),
      parseBody(updateProgramDraftRequest, body),
    );
  }

  /** Owner only, with MFA. A repeated publish returns the published program. */
  @Post('retailers/:retailerId/programs/:programId/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
  ) {
    return this.programs.publish(principal, requireUuid(retailerId), requireUuid(programId));
  }

  @Post('retailers/:retailerId/programs/:programId/corrections')
  @HttpCode(HttpStatus.OK)
  correct(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
    @Body() body: unknown,
  ) {
    return this.programs.correct(
      principal,
      requireUuid(retailerId),
      requireUuid(programId),
      parseBody(programCorrectionRequest, body),
    );
  }

  @Post('retailers/:retailerId/programs/:programId/extension-preview')
  @HttpCode(HttpStatus.OK)
  previewExtension(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
    @Body() body: unknown,
  ) {
    const { endDate } = parseBody(programExtensionRequest, body);
    return this.programs.previewExtension(
      principal,
      requireUuid(retailerId),
      requireUuid(programId),
      endDate,
    );
  }

  @Post('retailers/:retailerId/programs/:programId/extend')
  @HttpCode(HttpStatus.OK)
  extend(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('programId') programId: string,
    @Body() body: unknown,
  ) {
    const { endDate } = parseBody(programExtensionRequest, body);
    return this.programs.extend(principal, requireUuid(retailerId), requireUuid(programId), endDate);
  }

  @Post('retailers/:retailerId/contact-email/challenges')
  startContactEmail(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    return this.contact.start(principal, requireUuid(retailerId));
  }

  @Post('retailers/:retailerId/contact-email/verify')
  @HttpCode(HttpStatus.OK)
  verifyContactEmail(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    return this.contact.confirm(
      principal,
      requireUuid(retailerId),
      parseBody(contactEmailCodeRequest, body).code,
    );
  }

  @Get('shops/:shopId/program-tiles')
  tiles(@CurrentPrincipal() principal: Principal, @Param('shopId') shopId: string) {
    return this.cashier.tiles(principal, requireUuid(shopId));
  }

  @Post('shops/:shopId/program-selection')
  @HttpCode(HttpStatus.OK)
  selection(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Body() body: unknown,
  ) {
    return this.cashier.selectionPreview(
      principal,
      requireUuid(shopId),
      parseBody(programSelectionRequest, body),
    );
  }
}
