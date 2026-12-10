import { Inject, Injectable, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { createPool, type DbPool } from '@tornaki/db';
import { SystemClock } from '@tornaki/platform';
import { createAuthAdapter } from './auth.js';
import type { ApiConfig } from './config.js';
import { HealthController, SessionController } from './controllers.js';
import { API_CONFIG, AUTH_ADAPTER, CLOCK, PG_POOL } from './tokens.js';

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: DbPool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Module({})
export class AppModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, SessionController],
      providers: [
        { provide: API_CONFIG, useValue: config },
        {
          provide: PG_POOL,
          useFactory: () =>
            createPool({
              connectionString: config.DATABASE_URL,
              max: config.DB_POOL_MAX,
              applicationName: 'tornaki-api',
              connectionTimeoutMs: 3_000,
            }),
        },
        { provide: CLOCK, useValue: new SystemClock() },
        { provide: AUTH_ADAPTER, useFactory: () => createAuthAdapter(config) },
        PoolCloser,
      ],
    };
  }
}
