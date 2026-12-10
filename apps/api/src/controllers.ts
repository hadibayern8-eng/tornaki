import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Inject,
  UnauthorizedException,
} from '@nestjs/common';
import type { LivenessResponse, ReadinessResponse, SessionResponse } from '@tornaki/contracts';
import type { DbPool } from '@tornaki/db';
import type { AuthAdapter } from './auth.js';
import { checkReadiness } from './readiness.js';
import { AUTH_ADAPTER, PG_POOL } from './tokens.js';

@Controller('v1/health')
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: DbPool) {}

  /** The process is running. Does not touch the database. */
  @Get('live')
  live(): LivenessResponse {
    return { status: 'ok' };
  }

  /** 200 when the database answers and the schema is current enough; 503 otherwise. */
  @Get('ready')
  async ready(): Promise<ReadinessResponse> {
    const result = await checkReadiness(this.pool);
    if (result.status !== 'ready') {
      throw new HttpException(result, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}

@Controller('v1/session')
export class SessionController {
  constructor(@Inject(AUTH_ADAPTER) private readonly auth: AuthAdapter) {}

  @Get()
  current(@Headers('authorization') authorization: string | undefined): SessionResponse {
    const principal = this.auth.authenticate(authorization);
    if (!principal) {
      throw new UnauthorizedException({ code: 'unauthenticated', message: 'Authentication required' });
    }
    return principal;
  }
}
