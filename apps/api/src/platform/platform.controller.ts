import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Res } from '@nestjs/common';
import {
  approveBankTransfer,
  approveCompensation,
  approveRefund,
  approveResolution,
  financeQueue,
  proposeAdjustment,
  proposeBankTransfer,
  proposeCompensation,
  proposeRefund,
  proposeResolution,
  type BillingDeps,
} from '@tornaki/billing';
import {
  approvalRequest,
  grantPlatformRoleRequest,
  moderationDecisionRequest,
  proposeAdjustmentRequest,
  proposeBankTransferRequest,
  proposeCompensationRequest,
  proposeRefundRequest,
  proposeResolutionRequest,
  revokeAssignmentRequest,
  reviewDecisionRequest,
} from '@tornaki/contracts';
import type { PlatformCapability } from '@tornaki/domain';
import type { Trx } from '@tornaki/billing';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { requireUuid } from '../errors.js';
import { parseBody } from '../http.js';
import { BILLING, PLATFORM_AUTHZ, PLATFORM_STAFF_SERVICE, REVIEW_SERVICE } from '../tokens.js';
import type { PlatformAuthorizationService } from './platform-authorization.service.js';
import type { PlatformStaffService } from './platform-staff.service.js';
import type { ReviewService } from './review.service.js';

interface BinaryResponse {
  setHeader(name: string, value: string): void;
  status(code: number): BinaryResponse;
  send(body: Buffer): void;
}

/**
 * Restricted platform console API (docs/decisions/0009). Every route requires a platform role
 * with the named capability and an MFA-verified session; no retailer role reaches it.
 */
@Controller('v1/platform')
export class PlatformController {
  constructor(
    @Inject(PLATFORM_AUTHZ) private readonly platform: PlatformAuthorizationService,
    @Inject(REVIEW_SERVICE) private readonly review: ReviewService,
    @Inject(PLATFORM_STAFF_SERVICE) private readonly staff: PlatformStaffService,
    @Inject(BILLING) private readonly billing: BillingDeps,
  ) {}

  /** The signed-in user's platform roles (empty for everyone else). */
  @Get('me')
  me(@CurrentPrincipal() principal: Principal) {
    return this.platform.describe(principal);
  }

  #guard(principal: Principal, capability: PlatformCapability) {
    return (trx: Trx) => this.platform.require(principal, capability, trx).then(() => undefined);
  }

  // ---- Verification review --------------------------------------------------------------

  @Get('verification/cases')
  queue(@CurrentPrincipal() principal: Principal) {
    return this.review.queue(principal);
  }

  @Get('verification/cases/:caseId')
  detail(@CurrentPrincipal() principal: Principal, @Param('caseId') caseId: string) {
    return this.review.detail(principal, requireUuid(caseId));
  }

  @Post('verification/cases/:caseId/claim')
  @HttpCode(HttpStatus.NO_CONTENT)
  async claim(@CurrentPrincipal() principal: Principal, @Param('caseId') caseId: string) {
    await this.review.claim(principal, requireUuid(caseId));
  }

  @Post('verification/cases/:caseId/release')
  @HttpCode(HttpStatus.NO_CONTENT)
  async release(@CurrentPrincipal() principal: Principal, @Param('caseId') caseId: string) {
    await this.review.claim(principal, requireUuid(caseId), true);
  }

  @Post('verification/cases/:caseId/decision')
  @HttpCode(HttpStatus.OK)
  decide(@CurrentPrincipal() principal: Principal, @Param('caseId') caseId: string, @Body() body: unknown) {
    return this.review.decide(principal, requireUuid(caseId), parseBody(reviewDecisionRequest, body));
  }

  /** Evidence bytes for the assigned reviewer only; downloaded, never rendered inline, never cached. */
  @Get('verification/cases/:caseId/evidence/:evidenceId')
  async evidence(
    @CurrentPrincipal() principal: Principal,
    @Param('caseId') caseId: string,
    @Param('evidenceId') evidenceId: string,
    @Res() response: BinaryResponse,
  ): Promise<void> {
    const file = await this.review.evidenceContent(principal, requireUuid(caseId), requireUuid(evidenceId));
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', 'attachment; filename="evidence"');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.status(200).send(file.bytes);
  }

  // ---- Moderation -------------------------------------------------------------------------

  @Get('moderation/shops')
  moderationQueue(@CurrentPrincipal() principal: Principal) {
    return this.review.moderationQueue(principal);
  }

  @Post('moderation/shops/:shopId/decision')
  @HttpCode(HttpStatus.NO_CONTENT)
  async moderate(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Body() body: unknown,
  ) {
    await this.review.moderate(principal, requireUuid(shopId), parseBody(moderationDecisionRequest, body));
  }

  // ---- Finance (dual control) ---------------------------------------------------------------

  @Get('finance')
  async finance(@CurrentPrincipal() principal: Principal) {
    await this.platform.require(principal, 'finance.read');
    return financeQueue(this.billing.db);
  }

  @Post('finance/cases/:caseId/propose')
  @HttpCode(HttpStatus.NO_CONTENT)
  async proposeCase(
    @CurrentPrincipal() principal: Principal,
    @Param('caseId') caseId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(proposeResolutionRequest, body);
    await proposeResolution(this.billing, {
      guard: this.#guard(principal, 'finance.resolution.propose'),
      proposerUserId: principal.userId,
      caseId: requireUuid(caseId),
      resolution: input.resolution,
      capturedAt: input.capturedAt ? new Date(input.capturedAt) : undefined,
      evidenceReference: input.evidenceReference,
      note: input.note,
    });
  }

  @Post('finance/cases/:caseId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  async approveCase(
    @CurrentPrincipal() principal: Principal,
    @Param('caseId') caseId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(approvalRequest, body);
    await approveResolution(this.billing, {
      guard: this.#guard(principal, 'finance.resolution.approve'),
      approverUserId: principal.userId,
      caseId: requireUuid(caseId),
      approve: input.approve,
    });
  }

  /** A system-suggested refund needs a named finance proposer before anyone may approve it. */
  @Post('finance/refunds/:refundId/propose')
  @HttpCode(HttpStatus.NO_CONTENT)
  async proposeRefund(
    @CurrentPrincipal() principal: Principal,
    @Param('refundId') refundId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(proposeRefundRequest, body);
    await proposeRefund(this.billing, {
      guard: this.#guard(principal, 'finance.refund.propose'),
      proposerUserId: principal.userId,
      refundId: requireUuid(refundId),
      note: input.note,
    });
  }

  @Post('finance/refunds/:refundId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  async approveRefund(
    @CurrentPrincipal() principal: Principal,
    @Param('refundId') refundId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(approvalRequest, body);
    await approveRefund(this.billing, {
      guard: this.#guard(principal, 'finance.refund.approve'),
      approverUserId: principal.userId,
      refundId: requireUuid(refundId),
      approve: input.approve,
    });
  }

  @Post('finance/adjustments')
  async adjustment(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    const input = parseBody(proposeAdjustmentRequest, body);
    return {
      refundId: await proposeAdjustment(this.billing, {
        guard: this.#guard(principal, 'finance.refund.propose'),
        proposerUserId: principal.userId,
        ...input,
      }),
    };
  }

  @Post('finance/bank-transfers')
  async proposeTransfer(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    const input = parseBody(proposeBankTransferRequest, body);
    return {
      transferId: await proposeBankTransfer(this.billing, {
        guard: this.#guard(principal, 'finance.bank_transfer.propose'),
        proposerUserId: principal.userId,
        ...input,
      }),
    };
  }

  @Post('finance/bank-transfers/:transferId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  async approveTransfer(
    @CurrentPrincipal() principal: Principal,
    @Param('transferId') transferId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(approvalRequest, body);
    await approveBankTransfer(this.billing, {
      guard: this.#guard(principal, 'finance.bank_transfer.approve'),
      approverUserId: principal.userId,
      transferId: requireUuid(transferId),
      approve: input.approve,
    });
  }

  @Post('finance/compensations/:compensationId/propose')
  @HttpCode(HttpStatus.NO_CONTENT)
  async proposeComp(
    @CurrentPrincipal() principal: Principal,
    @Param('compensationId') id: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(proposeCompensationRequest, body);
    await proposeCompensation(this.billing, {
      guard: this.#guard(principal, 'finance.compensation.propose'),
      proposerUserId: principal.userId,
      compensationId: requireUuid(id),
      ...input,
    });
  }

  @Post('finance/compensations/:compensationId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  async approveComp(
    @CurrentPrincipal() principal: Principal,
    @Param('compensationId') id: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(approvalRequest, body);
    await approveCompensation(this.billing, {
      guard: this.#guard(principal, 'finance.compensation.approve'),
      approverUserId: principal.userId,
      compensationId: requireUuid(id),
      approve: input.approve,
    });
  }

  // ---- Platform staff -----------------------------------------------------------------------

  @Get('staff')
  listStaff(@CurrentPrincipal() principal: Principal) {
    return this.staff.list(principal);
  }

  @Post('staff')
  grant(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.staff.grant(principal, parseBody(grantPlatformRoleRequest, body));
  }

  @Post('staff/:assignmentId/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('assignmentId') assignmentId: string,
    @Body() body: unknown,
  ) {
    await this.staff.revoke(
      principal,
      requireUuid(assignmentId),
      parseBody(revokeAssignmentRequest, body).reason,
    );
  }
}
