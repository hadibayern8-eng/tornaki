import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  linkIdentityRequest,
  phoneChallengeAnswer,
  phoneChallengeRequest,
  type LinkIdentityResponse,
  type MeResponse,
  type PhoneChallengeResponse,
  type StaffAssignment,
  type VerifiedPhoneResponse,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import { clearSessionCookies } from '../auth/guard.js';
import { phoneConfirmError, phoneStartBody, phoneStartError } from '../auth/auth.controller.js';
import type { IdentityProvider } from '../auth/identity-provider.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, requireUuid, unauthenticated } from '../errors.js';
import { clientIp, parseBody, type HttpRequest, type HttpResponse } from '../http.js';
import { IDENTITY_PROVIDER, IDENTITY_SERVICE, PHONE_SERVICE, SESSION_SERVICE } from '../tokens.js';
import type { IdentityService } from './identity.service.js';
import type { PhoneVerificationService } from './phone.service.js';

const reauthenticate = () =>
  new ApiError(HttpStatus.UNAUTHORIZED, 'reauthentication_required', 'Sign in again to make this change');

@Controller('v1/me')
export class MeController {
  constructor(
    @Inject(IDENTITY_PROVIDER) private readonly provider: IdentityProvider,
    @Inject(IDENTITY_SERVICE) private readonly identities: IdentityService,
    @Inject(PHONE_SERVICE) private readonly phones: PhoneVerificationService,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
  ) {}

  @Get()
  me(@CurrentPrincipal() principal: Principal): Promise<MeResponse> {
    return this.identities.me(principal.userId);
  }

  @Get('assignments')
  async assignments(@CurrentPrincipal() principal: Principal): Promise<{ assignments: StaffAssignment[] }> {
    return { assignments: await this.identities.activeAssignments(principal.userId) };
  }

  /** Sign out everywhere: every session of this user, on every device. */
  @Post('sessions/revoke-all')
  @HttpCode(HttpStatus.OK)
  async revokeAll(
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<{ revoked: number }> {
    const revoked = await this.sessions.revokeAllForUser(principal.userId, principal.userId, 'sign_out_all');
    if (principal.clientKind === 'web') clearSessionCookies(response);
    return { revoked };
  }

  /** Link another identity, proved by a fresh credential for it, to this recently authenticated account. */
  @Post('identities')
  async link(@CurrentPrincipal() principal: Principal, @Body() body: unknown): Promise<LinkIdentityResponse> {
    const input = parseBody(linkIdentityRequest, body);
    const verified = await this.provider.verify(input.credential);
    if (!verified.ok) {
      if (verified.reason === 'provider_unavailable') {
        throw new ApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'identity_provider_unavailable',
          'Try again later',
        );
      }
      throw unauthenticated('invalid_credential', 'The identity to link could not be verified');
    }
    const outcome = await this.identities.link(principal, verified.identity);
    if (!outcome.ok) {
      switch (outcome.code) {
        case 'reauthentication_required':
          throw reauthenticate();
        case 'stale_credential':
          throw new ApiError(
            HttpStatus.UNAUTHORIZED,
            'stale_credential',
            'Sign in to the other account again',
          );
        case 'identity_linked_to_another_account':
          throw new ApiError(
            HttpStatus.CONFLICT,
            'identity_linked_to_another_account',
            'That sign-in belongs to another account. Accounts are not merged automatically.',
          );
        case 'phone_in_use':
          throw new ApiError(
            HttpStatus.CONFLICT,
            'phone_in_use',
            'That number is verified on another account',
          );
        case 'phone_mismatch':
          throw new ApiError(HttpStatus.CONFLICT, 'phone_mismatch', 'Change your verified number first');
      }
    }
    return {
      identity: {
        id: outcome.identity.id,
        method: outcome.identity.method,
        linkedAt: outcome.identity.linkedAt.toISOString(),
      },
      alreadyLinked: outcome.alreadyLinked,
    };
  }

  @Delete('identities/:identityId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unlink(
    @CurrentPrincipal() principal: Principal,
    @Param('identityId') identityId: string,
  ): Promise<void> {
    const outcome = await this.identities.unlink(principal, requireUuid(identityId));
    if (outcome.ok) return;
    if (outcome.code === 'reauthentication_required') throw reauthenticate();
    if (outcome.code === 'not_found')
      throw new ApiError(HttpStatus.NOT_FOUND, 'identity_not_found', 'No such sign-in method');
    throw new ApiError(HttpStatus.CONFLICT, 'last_identity', 'Keep at least one way to sign in');
  }

  /** Send a WhatsApp code to verify a number on this account. */
  @Post('phone/challenges')
  async startVerification(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<PhoneChallengeResponse> {
    const input = parseBody(phoneChallengeRequest, body);
    const outcome = await this.phones.start({
      purpose: 'verify',
      phone: input.phone,
      country: input.country,
      locale: input.locale,
      userId: principal.userId,
      ip: clientIp(request),
    });
    if (!outcome.ok) throw phoneStartError(outcome);
    return phoneStartBody(outcome);
  }

  @Post('phone/challenges/:challengeId/verify')
  @HttpCode(HttpStatus.OK)
  async confirmVerification(
    @CurrentPrincipal() principal: Principal,
    @Param('challengeId') challengeId: string,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<VerifiedPhoneResponse> {
    const input = parseBody(phoneChallengeAnswer, body);
    const outcome = await this.phones.confirm({
      purpose: 'verify',
      challengeId: requireUuid(challengeId),
      code: input.code,
      userId: principal.userId,
      sessionId: principal.sessionId,
      ip: clientIp(request),
    });
    if (!outcome.ok) throw phoneConfirmError(outcome);
    return { phone: { masked: outcome.maskedPhone, verifiedAt: outcome.verifiedAt.toISOString() } };
  }

  @Delete('phone')
  @HttpCode(HttpStatus.NO_CONTENT)
  async releasePhone(@CurrentPrincipal() principal: Principal): Promise<void> {
    const outcome = await this.identities.releasePhone(principal);
    if (outcome.ok) return;
    if (outcome.code === 'reauthentication_required') throw reauthenticate();
    throw new ApiError(
      HttpStatus.CONFLICT,
      'phone_is_sign_in_identity',
      'You sign in with this number. Link another sign-in method first.',
    );
  }
}
