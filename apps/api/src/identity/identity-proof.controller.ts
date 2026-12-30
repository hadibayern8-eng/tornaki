import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Req } from '@nestjs/common';
import {
  identityProofCodeAnswer,
  identityProofPhoneRequest,
  identityProofRequest,
  type IdentityProofResponse,
  type IdentityProofStatusResponse,
  type PhoneChallengeResponse,
} from '@tornaki/contracts';
import { phoneConfirmError, phoneStartBody, phoneStartError } from '../auth/auth.controller.js';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import { clientIp, parseBody, type HttpRequest } from '../http.js';
import { IDENTITY_PROOF_SERVICE } from '../tokens.js';
import { changeError, isChangeRefusal } from './change-errors.js';
import type { IdentityProofService } from './identity-proof.service.js';

/** One answer, whether the method belongs to nobody or to somebody else. */
const notLinked = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'identity_not_linked', 'That sign-in does not belong to this account');
const stale = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'stale_credential', 'Confirm with that sign-in method again');

/**
 * Proving who you are for one change of the sign-in methods (owner decision 77; docs/architecture/data-api.md). None
 * of these changes a method: that stays `POST /v1/me/identities` and `DELETE /v1/me/identities/{id}`.
 */
@Controller('v1/me/identities/proof')
export class IdentityProofController {
  constructor(@Inject(IDENTITY_PROOF_SERVICE) private readonly proofs: IdentityProofService) {}

  @Get()
  status(@CurrentPrincipal() principal: Principal): Promise<IdentityProofStatusResponse> {
    return this.proofs.describe(principal);
  }

  /** Confirm with Google, Apple or Facebook. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async provider(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<IdentityProofResponse> {
    const outcome = await this.proofs.prove(principal, parseBody(identityProofRequest, body));
    if (outcome.ok) return outcome.proof;
    switch (outcome.code) {
      case 'rate_limited':
        throw rateLimited(outcome.retryAfterSeconds);
      case 'identity_provider_unavailable':
        throw new ApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'identity_provider_unavailable',
          'Try again later',
        );
      case 'invalid_credential':
        throw unauthenticated('invalid_credential', 'The sign-in could not be verified');
      case 'identity_not_linked':
        throw notLinked();
      case 'stale_credential':
        throw stale();
      default:
        throw changeError(outcome.code);
    }
  }

  /** Send a code to the number the account signs in with. The request carries no number. */
  @Post('phone')
  async start(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<PhoneChallengeResponse> {
    const { change, locale } = parseBody(identityProofPhoneRequest, body);
    const outcome = await this.proofs.startPhone(principal, { change, locale, ip: clientIp(request) });
    if (outcome.ok) return phoneStartBody(outcome);
    if (outcome.code === 'identity_not_linked') throw notLinked();
    throw isChangeRefusal(outcome) ? changeError(outcome.code) : phoneStartError(outcome);
  }

  @Post('phone/verify')
  @HttpCode(HttpStatus.OK)
  async verify(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<IdentityProofResponse> {
    const { challengeId, code } = parseBody(identityProofCodeAnswer, body);
    const outcome = await this.proofs.confirmPhone(principal, { challengeId, code, ip: clientIp(request) });
    if (outcome.ok) return outcome.proof;
    if (outcome.code === 'identity_not_linked') throw notLinked();
    if (outcome.code === 'stale_credential') throw stale();
    throw isChangeRefusal(outcome) ? changeError(outcome.code) : phoneConfirmError(outcome);
  }
}
