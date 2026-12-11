import { Inject, Injectable, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Kysely } from 'kysely';
import { createDb, createPool, type Database, type DbPool } from '@tornaki/db';
import {
  DisabledVerificationSender,
  FakeVerificationSender,
  SystemClock,
  type Clock,
  type VerificationCodeSender,
} from '@tornaki/platform';
import { AuthController, SessionController } from './auth/auth.controller.js';
import { SessionGuard } from './auth/guard.js';
import { createIdentityProvider, type IdentityProvider } from './auth/identity-provider.js';
import {
  DisabledAccountRecoveryAdapter,
  DisabledMfaAdapter,
  FakeAccountRecoveryAdapter,
  FakeMfaAdapter,
} from './auth/mfa.js';
import { SessionService } from './auth/session.service.js';
import { AuthorizationService } from './authorization/authorization.service.js';
import { StaffController } from './authorization/staff.controller.js';
import { StaffService } from './authorization/staff.service.js';
import type { ApiConfig } from './config.js';
import { HealthController } from './controllers.js';
import { IdentityService } from './identity/identity.service.js';
import { MeController } from './identity/me.controller.js';
import { PhoneVerificationService } from './identity/phone.service.js';
import { PostgresRateLimiter } from './rate-limit.js';
import {
  API_CONFIG,
  AUTHORIZATION_SERVICE,
  CLOCK,
  DB,
  IDENTITY_PROVIDER,
  IDENTITY_SERVICE,
  MFA_ADAPTER,
  PG_POOL,
  PHONE_SERVICE,
  RATE_LIMITER,
  RECOVERY_ADAPTER,
  SESSION_SERVICE,
  STAFF_SERVICE,
} from './tokens.js';

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: DbPool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

type AnyDb = Kysely<Database>;

/**
 * Composition root. Services are plain classes built here, so business rules stay free of
 * framework decorators and can be tested directly against PostgreSQL. Modules by folder:
 * auth (providers, sessions, guard), identity (users, identities, phones),
 * authorization (tenant and shop scope, staff assignments).
 */
@Module({})
export class AppModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, SessionController, MeController, StaffController],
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
        { provide: DB, useFactory: (pool: DbPool) => createDb(pool), inject: [PG_POOL] },
        { provide: CLOCK, useValue: new SystemClock() },
        {
          provide: IDENTITY_PROVIDER,
          useFactory: (clock: Clock) => createIdentityProvider(config, clock),
          inject: [CLOCK],
        },
        {
          provide: MFA_ADAPTER,
          useFactory: (db: AnyDb, clock: Clock) =>
            config.MFA_MODE === 'fake'
              ? new FakeMfaAdapter(config.APP_ENV, db, clock)
              : new DisabledMfaAdapter(),
          inject: [DB, CLOCK],
        },
        {
          provide: RECOVERY_ADAPTER,
          useFactory: () =>
            config.MFA_MODE === 'fake'
              ? new FakeAccountRecoveryAdapter(config.APP_ENV)
              : new DisabledAccountRecoveryAdapter(),
        },
        {
          provide: RATE_LIMITER,
          useFactory: (db: AnyDb, clock: Clock) => new PostgresRateLimiter(db, clock),
          inject: [DB, CLOCK],
        },
        {
          provide: SESSION_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, provider: IdentityProvider) =>
            new SessionService(db, clock, provider.mode),
          inject: [DB, CLOCK, IDENTITY_PROVIDER],
        },
        {
          provide: IDENTITY_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService) =>
            new IdentityService(db, clock, sessions),
          inject: [DB, CLOCK, SESSION_SERVICE],
        },
        {
          provide: PHONE_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            limiter: PostgresRateLimiter,
            identities: IdentityService,
          ) => {
            const sender: VerificationCodeSender =
              config.WHATSAPP_MODE === 'fake'
                ? new FakeVerificationSender(clock, config.APP_ENV, config.LOCAL_CODE_SINK_DIR)
                : new DisabledVerificationSender();
            return new PhoneVerificationService(
              db,
              clock,
              sender,
              limiter,
              identities,
              config.VERIFICATION_CODE_KEYS,
            );
          },
          inject: [DB, CLOCK, RATE_LIMITER, IDENTITY_SERVICE],
        },
        {
          provide: AUTHORIZATION_SERVICE,
          useFactory: (db: AnyDb) => new AuthorizationService(db),
          inject: [DB],
        },
        {
          provide: STAFF_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new StaffService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        // Deny by default: every route needs a session unless marked @Public().
        { provide: APP_GUARD, useClass: SessionGuard },
        PoolCloser,
      ],
    };
  }
}
