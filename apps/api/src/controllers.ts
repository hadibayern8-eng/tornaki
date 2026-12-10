import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import type { LivenessResponse, ReadinessResponse } from '@tornaki/contracts';
import type { DbPool } from '@tornaki/db';
import { Public } from './auth/guard.js';
import { checkReadiness } from './readiness.js';
import { PG_POOL } from './tokens.js';

@Controller('v1/health')
@Public()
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
