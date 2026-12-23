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
  Query,
  Req,
} from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import {
  deviceRegistrationRequest,
  installationIdParam,
  marketingConsentRequest,
  marketingQuery,
  muteRequest,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import { DEVICES_SERVICE, PREFERENCES_SERVICE } from '../tokens.js';
import type { DevicesService } from './devices.js';
import type { PreferencesService } from './preferences.service.js';

function operationKey(request: HttpRequest): string {
  const key = header(request, 'idempotency-key');
  if (!validIdempotencyKey(key))
    throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
  return key;
}

/**
 * Phase 06 checkpoint 3 (owner decision 61; docs/architecture/data-api.md, Phase 06 API families). Customer
 * routes only: the customer is the signed-in user, never an identifier in the request. Consent and mute
 * commands need an Idempotency-Key; a device registration is idempotent by its installation and sequence.
 */
@Controller('v1/me')
export class PreferencesController {
  constructor(
    @Inject(PREFERENCES_SERVICE) private readonly preferences: PreferencesService,
    @Inject(DEVICES_SERVICE) private readonly devices: DevicesService,
  ) {}

  @Get('marketing')
  marketing(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.preferences.marketing(principal, parseBody(marketingQuery, query));
  }

  @Post('brands/:brandId/marketing-consent')
  @HttpCode(HttpStatus.OK)
  consent(
    @CurrentPrincipal() principal: Principal,
    @Param('brandId') brandId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    const id = requireUuid(brandId);
    const input = parseBody(marketingConsentRequest, body);
    return this.preferences.consent(principal, id, operationKey(request), input);
  }

  @Post('brands/:brandId/mute')
  @HttpCode(HttpStatus.OK)
  brandMute(
    @CurrentPrincipal() principal: Principal,
    @Param('brandId') brandId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    const id = requireUuid(brandId);
    const input = parseBody(muteRequest, body);
    return this.preferences.brandMute(principal, id, operationKey(request), input);
  }

  @Post('programs/:programId/mute')
  @HttpCode(HttpStatus.OK)
  programMute(
    @CurrentPrincipal() principal: Principal,
    @Param('programId') programId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    const id = requireUuid(programId);
    const input = parseBody(muteRequest, body);
    return this.preferences.programMute(principal, id, operationKey(request), input);
  }

  @Post('devices')
  @HttpCode(HttpStatus.OK)
  register(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.devices.register(principal, parseBody(deviceRegistrationRequest, body));
  }

  @Delete('devices/:installationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentPrincipal() principal: Principal, @Param('installationId') installationId: string) {
    await this.devices.remove(principal, parseBody(installationIdParam, installationId));
  }
}
