import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { acceptInvitationRequest, createInvitationRequest } from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { requireUuid } from '../errors.js';
import { parseBody } from '../http.js';
import { INVITATION_SERVICE } from '../tokens.js';
import type { InvitationService } from './invitation.service.js';

@Controller('v1')
export class InvitationController {
  constructor(@Inject(INVITATION_SERVICE) private readonly invitations: InvitationService) {}

  @Post('shops/:shopId/invitations')
  create(@CurrentPrincipal() principal: Principal, @Param('shopId') shopId: string, @Body() body: unknown) {
    return this.invitations.create(principal, requireUuid(shopId), parseBody(createInvitationRequest, body));
  }

  @Get('shops/:shopId/invitations')
  list(@CurrentPrincipal() principal: Principal, @Param('shopId') shopId: string) {
    return this.invitations.list(principal, requireUuid(shopId));
  }

  @Post('shops/:shopId/invitations/:invitationId/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('invitationId') invitationId: string,
  ) {
    await this.invitations.revoke(principal, requireUuid(shopId), requireUuid(invitationId));
  }

  /** The signed-in invitee accepts; they gain exactly that shop assignment. */
  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  accept(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.invitations.accept(principal, parseBody(acceptInvitationRequest, body).token);
  }
}
