import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Put, Query, Req } from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import { flagChangeRequest, flagHistoryQuery } from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import { invalidRequest } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import { FLAGS_SERVICE } from '../tokens.js';
import type { FlagsService } from './flags.service.js';

const CORRELATION = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Feature-flag administration (owner decisions 58, D6, and 59, D14; revision R26; docs/decisions/0022,
 * section 3.4; docs/architecture/data-api.md, Phase 06 API). Platform administrators with MFA only; no
 * retailer or customer route reveals a flag.
 */
@Controller('v1/platform/flags')
export class FlagsController {
  constructor(@Inject(FLAGS_SERVICE) private readonly flags: FlagsService) {}

  @Get()
  list(@CurrentPrincipal() principal: Principal) {
    return this.flags.list(principal);
  }

  @Get(':key/changes')
  history(@CurrentPrincipal() principal: Principal, @Param('key') key: string, @Query() query: unknown) {
    return this.flags.history(principal, key, parseBody(flagHistoryQuery, query));
  }

  @Put(':key/scopes/:scopeKind/:scopeRef')
  @HttpCode(HttpStatus.OK)
  change(
    @CurrentPrincipal() principal: Principal,
    @Param('key') key: string,
    @Param('scopeKind') scopeKind: string,
    @Param('scopeRef') scopeRef: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    const operationKey = header(request, 'idempotency-key');
    if (!validIdempotencyKey(operationKey))
      throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
    const given = header(request, 'x-correlation-id');
    const correlationId = given && CORRELATION.test(given) ? given : randomUUID();
    return this.flags.change(
      principal,
      { key, scopeKind, scopeRef },
      operationKey,
      correlationId,
      parseBody(flagChangeRequest, body),
    );
  }
}
