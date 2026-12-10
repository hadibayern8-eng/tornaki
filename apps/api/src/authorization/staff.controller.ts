import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import {
  revokeAssignmentRequest,
  type AssignmentListResponse,
  type StaffContextResponse,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { requireUuid } from '../errors.js';
import { parseBody } from '../http.js';
import { STAFF_SERVICE } from '../tokens.js';
import type { StaffService } from './staff.service.js';

@Controller('v1')
export class StaffController {
  constructor(@Inject(STAFF_SERVICE) private readonly staff: StaffService) {}

  /** Start (or switch) the shift's shop. Needs an active manager or cashier assignment there. */
  @Post('shops/:shopId/shift')
  @HttpCode(HttpStatus.OK)
  startShift(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
  ): Promise<StaffContextResponse> {
    return this.staff.startShift(principal, requireUuid(shopId));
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
