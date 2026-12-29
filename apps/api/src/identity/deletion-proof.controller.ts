import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req } from '@nestjs/common';
import {
  deletionProofCodeAnswer,
  deletionProofPhoneRequest,
  deletionProofRequest,
  type DeletionProofResponse,
  type PhoneChallengeResponse,
} from '@tornaki/contracts';
import { phoneConfirmError, phoneStartBody, phoneStartError } from '../auth/auth.controller.js';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import { clientIp, parseBody, type HttpRequest } from '../http.js';
import { DELETION_PROOF_SERVICE } from '../tokens.js';
import type { DeletionProofService } from './deletion-proof.service.js';

/** One answer, whether the method belongs to nobody or to somebody else. */
const notLinked = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'identity_not_linked', 'That sign-in does not belong to this account');

/**
 * Proving who you are for a deletion request (owner decision 75; docs/architecture/data-api.md). None of these
 * records a request: that stays `POST /v1/me/deletion-request`, which uses the proof.
 */
@Controller('v1/me/deletion-request/proof')
export class DeletionProofController {
  constructor(@Inject(DELETION_PROOF_SERVICE) private readonly proofs: DeletionProofService) {}

  /** Confirm with Google, Apple or Facebook. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async provider(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<DeletionProofResponse> {
    const outcome = await this.proofs.prove(principal, parseBody(deletionProofRequest, body).credential);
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
        throw new ApiError(
          HttpStatus.FORBIDDEN,
          'stale_credential',
          'Confirm with that sign-in method again',
        );
    }
  }

  /** Send a code to the number the account signs in with. The request carries no number. */
  @Post('phone')
  async start(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<PhoneChallengeResponse> {
    const { locale } = parseBody(deletionProofPhoneRequest, body);
    const outcome = await this.proofs.startPhone(principal, { locale, ip: clientIp(request) });
    if (outcome.ok) return phoneStartBody(outcome);
    throw outcome.code === 'identity_not_linked' ? notLinked() : phoneStartError(outcome);
  }

  @Post('phone/verify')
  @HttpCode(HttpStatus.OK)
  async verify(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<DeletionProofResponse> {
    const { challengeId, code } = parseBody(deletionProofCodeAnswer, body);
    const outcome = await this.proofs.confirmPhone(principal, { challengeId, code, ip: clientIp(request) });
    if (outcome.ok) return outcome.proof;
    throw outcome.code === 'identity_not_linked' ? notLinked() : phoneConfirmError(outcome);
  }
}
