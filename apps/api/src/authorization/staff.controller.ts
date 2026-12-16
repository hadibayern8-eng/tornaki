import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req } from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import {
  revokeAssignmentRequest,
  type AssignmentListResponse,
  type StaffContextResponse,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import { STAFF_SERVICE } from '../tokens.js';
import type { StaffService } from './staff.service.js';

@Controller('v1')
export class StaffController {
  constructor(@Inject(STAFF_SERVICE) private readonly staff: StaffService) {}

  /**
   * Start (or switch) the shift's shop. Needs an active manager or cashier assignment there, and
   * an Idempotency-Key naming this one selection: a repeat with the same key has no new effect
   * (ST-04, owner decision 37).
   */
  @Post('shops/:shopId/shift')
  @HttpCode(HttpStatus.OK)
  startShift(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Req() request: HttpRequest,
  ): Promise<StaffContextResponse> {
    const id = requireUuid(shopId);
    const key = header(request, 'idempotency-key');
    if (!validIdempotencyKey(key))
      throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
    return this.staff.startShift(principal, id, key);
  }

  @Get('shops/:shopId/staff-context')
  staffContext(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
  ): Promise<StaffContextResponse> {
    return this.staff.staffContext(principal, requireUuid(shopId));
  }

  @Get('shops/:shopId/assignments')
  shopAssignments(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
  ): Promise<AssignmentListResponse> {
    return this.staff.listForShop(principal, requireUuid(shopId));
  }

  @Get('retailers/:retailerId/assignments')
  retailerAssignments(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
  ): Promise<AssignmentListResponse> {
    return this.staff.listForRetailer(principal, requireUuid(retailerId));
  }

  /** Same-shop cashier revocation by a manager of that shop, or by the owner with MFA (revision R4). */
  @Post('shops/:shopId/assignments/:assignmentId/revoke')
  @HttpCode(HttpStatus.OK)
  revokeAtShop(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('assignmentId') assignmentId: string,
    @Body() body: unknown,
  ): Promise<{ id: string; status: 'revoked'; revokedAt: string }> {
    const input = parseBody(revokeAssignmentRequest, body);
    return this.staff.revokeAtShop(principal, requireUuid(shopId), requireUuid(assignmentId), input.reason);
  }

  @Post('retailers/:retailerId/assignments/:assignmentId/revoke')
  @HttpCode(HttpStatus.OK)
  revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('assignmentId') assignmentId: string,
    @Body() body: unknown,
  ): Promise<{ id: string; status: 'revoked'; revokedAt: string }> {
    const input = parseBody(revokeAssignmentRequest, body);
    return this.staff.revoke(principal, requireUuid(retailerId), requireUuid(assignmentId), input.reason);
  }
}
