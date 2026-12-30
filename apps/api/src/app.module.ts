import {
  Inject,
  Injectable,
  Module,
  type DynamicModule,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  DisabledPaymentGateway,
  FakePaymentGateway,
  type BillingDeps,
  type PaymentGateway,
} from '@tornaki/billing';
import { createDb, createListenerClient, createPool, type Database, type DbPool } from '@tornaki/db';
import {
  DisabledEvidenceStore,
  DisabledMalwareScanner,
  DisabledVerificationSender,
  FakeMalwareScanner,
  FakeVerificationSender,
  LocalEvidenceStore,
  LocalFileMailbox,
  SystemClock,
  type Clock,
  type EvidenceStore,
  type MalwareScanner,
  type VerificationCodeSender,
} from '@tornaki/platform';
import { BillingErrorFilter } from './billing/billing-error.filter.js';
import { CheckoutController } from './checkout/checkout.controller.js';
import { ClaimsService } from './checkout/claims.service.js';
import { OutageProofs } from './checkout/outage-proofs.js';
import { OutageReviewService } from './checkout/outage-review.service.js';
import { OutageService } from './checkout/outage.service.js';
import { SalesService } from './checkout/sales.service.js';
import { SettlementService } from './checkout/settlement.service.js';
import { SaleStatusListener } from './checkout/status-listener.js';
import { SaleStatusService } from './checkout/status.service.js';
import {
  FakeCheckoutController,
  SubscriptionController,
  WebhookController,
} from './billing/billing.controller.js';
import { InvitationController } from './authorization/invitation.controller.js';
import { InvitationService } from './authorization/invitation.service.js';
import { PlatformAuthorizationService } from './platform/platform-authorization.service.js';
import { FlagsController } from './platform/flags.controller.js';
import { FlagsService } from './platform/flags.service.js';
import { PlatformController } from './platform/platform.controller.js';
import { PlatformStaffService } from './platform/platform-staff.service.js';
import { ReviewService } from './platform/review.service.js';
import { CatalogController, RetailController } from './retail/retail.controller.js';
import { OpeningHoursService } from './retail/opening-hours.service.js';
import { RetailService } from './retail/retail.service.js';
import { VerificationService } from './retail/verification.service.js';
import { AuthController, SessionController } from './auth/auth.controller.js';
import { SessionGuard } from './auth/guard.js';
import { canSignInWith, createIdentityProvider, type IdentityProvider } from './auth/identity-provider.js';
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
import { CashierProgramsService } from './loyalty/cashier.service.js';
import { ContactEmailService } from './loyalty/contact-email.service.js';
import { ProgramsController } from './loyalty/programs.controller.js';
import { ProgramsService } from './loyalty/programs.service.js';
import { DeletionProofController } from './identity/deletion-proof.controller.js';
import { DeletionProofService } from './identity/deletion-proof.service.js';
import { IdentityProofController } from './identity/identity-proof.controller.js';
import { IdentityProofService } from './identity/identity-proof.service.js';
import { IdentityService } from './identity/identity.service.js';
import { MeController } from './identity/me.controller.js';
import { PhoneVerificationService } from './identity/phone.service.js';
import { PostgresRateLimiter } from './rate-limit.js';
import { ComplaintsService } from './complaints/complaints.service.js';
import { DeletionService } from './privacy/deletion.service.js';
import { ReturnsService } from './returns/returns.service.js';
import { RewardCasesService } from './rewards/cases.service.js';
import { CollectionService } from './rewards/collection.service.js';
import { RewardsController } from './rewards/rewards.controller.js';
import { WalletService } from './wallet/wallet.service.js';
import { DevicesService } from './preferences/devices.js';
import { PreferencesController } from './preferences/preferences.controller.js';
import { PreferencesService } from './preferences/preferences.service.js';
import {
  API_CONFIG,
  AUTHORIZATION_SERVICE,
  BILLING,
  CASHIER_PROGRAMS_SERVICE,
  CLAIMS_SERVICE,
  CLOCK,
  CONTACT_EMAIL_SERVICE,
  DB,
  EVIDENCE_STORE,
  IDENTITY_PROVIDER,
  IDENTITY_SERVICE,
  IDENTITY_PROOF_SERVICE,
  INVITATION_SERVICE,
  MALWARE_SCANNER,
  MFA_ADAPTER,
  OUTAGE_REVIEW_SERVICE,
  OUTAGE_PROOFS,
  OUTAGE_SERVICE,
  PG_POOL,
  PHONE_SERVICE,
  PLATFORM_AUTHZ,
  PLATFORM_STAFF_SERVICE,
  FLAGS_SERVICE,
  OPENING_HOURS_SERVICE,
  PROGRAMS_SERVICE,
  RATE_LIMITER,
  RECOVERY_ADAPTER,
  RETAIL_SERVICE,
  VERIFICATION_SERVICE,
  REVIEW_SERVICE,
  SALE_STATUS_LISTENER,
  SALE_STATUS_SERVICE,
  SALES_SERVICE,
  SESSION_SERVICE,
  SETTLEMENT_SERVICE,
  STAFF_SERVICE,
  RETURNS_SERVICE,
  COLLECTION_SERVICE,
  REWARD_CASES_SERVICE,
  COMPLAINTS_SERVICE,
  WALLET_SERVICE,
  DELETION_PROOF_SERVICE,
  DELETION_SERVICE,
  PREFERENCES_SERVICE,
  DEVICES_SERVICE,
} from './tokens.js';

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: DbPool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/** The long-poll listener's one dedicated connection opens with the API and closes with it. */
@Injectable()
class SaleStatusListenerLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(@Inject(SALE_STATUS_LISTENER) private readonly listener: SaleStatusListener) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.listener.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.listener.stop();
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
      controllers: [
        HealthController,
        AuthController,
        SessionController,
        MeController,
        DeletionProofController,
        IdentityProofController,
        StaffController,
        InvitationController,
        CatalogController,
        RetailController,
        SubscriptionController,
        WebhookController,
        FakeCheckoutController,
        PlatformController,
        FlagsController,
        ProgramsController,
        CheckoutController,
        RewardsController,
        PreferencesController,
      ],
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
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService, provider: IdentityProvider) =>
            new IdentityService(db, clock, sessions, canSignInWith(provider, config.WHATSAPP_MODE)),
          inject: [DB, CLOCK, SESSION_SERVICE, IDENTITY_PROVIDER],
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
          provide: DELETION_PROOF_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            sessions: SessionService,
            provider: IdentityProvider,
            phones: PhoneVerificationService,
            limiter: PostgresRateLimiter,
          ) => new DeletionProofService(db, clock, sessions, provider, phones, limiter),
          inject: [DB, CLOCK, SESSION_SERVICE, IDENTITY_PROVIDER, PHONE_SERVICE, RATE_LIMITER],
        },
        {
          provide: IDENTITY_PROOF_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            sessions: SessionService,
            provider: IdentityProvider,
            phones: PhoneVerificationService,
            limiter: PostgresRateLimiter,
          ) =>
            new IdentityProofService(
              db,
              clock,
              sessions,
              provider,
              phones,
              limiter,
              canSignInWith(provider, config.WHATSAPP_MODE),
            ),
          inject: [DB, CLOCK, SESSION_SERVICE, IDENTITY_PROVIDER, PHONE_SERVICE, RATE_LIMITER],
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
        // Phase 02: billing, evidence and platform staff.
        {
          provide: BILLING,
          useFactory: (db: AnyDb, clock: Clock): BillingDeps => {
            const gateway: PaymentGateway =
              config.PAYMENT_GATEWAY_MODE === 'fake'
                ? new FakePaymentGateway(
                    config.LOCAL_GATEWAY_DIR,
                    clock,
                    config.APP_ENV,
                    config.PAYMENT_WEBHOOK_SECRET,
                    `${config.API_PUBLIC_BASE_URL}/v1/fake-gateway/checkout`,
                  )
                : new DisabledPaymentGateway();
            return {
              db,
              clock,
              gateway,
              settings: {
                ...DEFAULT_SETTINGS,
                autoRenewalEnabled: config.AUTO_RENEWAL === 'enabled',
                returnUrl: (retailerId, invoiceId) =>
                  `${config.PUBLIC_WEB_BASE_URL}/en/dashboard/subscription/?retailer=${retailerId}&invoice=${invoiceId}&returned=1`,
              },
            };
          },
          inject: [DB, CLOCK],
        },
        {
          provide: EVIDENCE_STORE,
          useFactory: (): EvidenceStore =>
            config.EVIDENCE_STORE_MODE === 'local'
              ? new LocalEvidenceStore(config.LOCAL_EVIDENCE_DIR, config.APP_ENV)
              : new DisabledEvidenceStore(),
        },
        {
          provide: MALWARE_SCANNER,
          useFactory: (): MalwareScanner =>
            config.MALWARE_SCAN_MODE === 'fake'
              ? new FakeMalwareScanner(config.APP_ENV)
              : new DisabledMalwareScanner(),
        },
        {
          provide: PLATFORM_AUTHZ,
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService) =>
            new PlatformAuthorizationService(db, clock, sessions),
          inject: [DB, CLOCK, SESSION_SERVICE],
        },
        {
          provide: RETAIL_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            authz: AuthorizationService,
            sessions: SessionService,
            limiter: PostgresRateLimiter,
          ) => new RetailService(db, clock, authz, sessions, limiter),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE, RATE_LIMITER],
        },
        {
          provide: VERIFICATION_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            retail: RetailService,
            limiter: PostgresRateLimiter,
            store: EvidenceStore,
            scanner: MalwareScanner,
          ) => new VerificationService(db, clock, retail, limiter, store, scanner),
          inject: [DB, CLOCK, RETAIL_SERVICE, RATE_LIMITER, EVIDENCE_STORE, MALWARE_SCANNER],
        },
        {
          provide: REVIEW_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            platform: PlatformAuthorizationService,
            store: EvidenceStore,
            billing: BillingDeps,
          ) => new ReviewService(db, clock, platform, store, billing),
          inject: [DB, CLOCK, PLATFORM_AUTHZ, EVIDENCE_STORE, BILLING],
        },
        {
          provide: INVITATION_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new InvitationService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: PLATFORM_STAFF_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, platform: PlatformAuthorizationService) =>
            new PlatformStaffService(db, clock, platform),
          inject: [DB, CLOCK, PLATFORM_AUTHZ],
        },
        {
          provide: FLAGS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, platform: PlatformAuthorizationService) =>
            new FlagsService(db, clock, platform, config.APP_ENV),
          inject: [DB, CLOCK, PLATFORM_AUTHZ],
        },
        {
          provide: OPENING_HOURS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new OpeningHoursService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: PROGRAMS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new ProgramsService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: CASHIER_PROGRAMS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService) =>
            new CashierProgramsService(db, clock, authz),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE],
        },
        {
          provide: CONTACT_EMAIL_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            config.EMAIL_MODE === 'local' && config.VERIFICATION_CODE_KEYS
              ? new ContactEmailService(
                  db,
                  clock,
                  authz,
                  sessions,
                  new LocalFileMailbox(config.LOCAL_MAILBOX_DIR, clock, config.APP_ENV),
                  config.VERIFICATION_CODE_KEYS,
                )
              : new ContactEmailService(db, clock, authz, sessions, null, null),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        // Phase 04: checkout, claims, settlement, outage receipts and long-poll wake-ups.
        {
          provide: SALE_STATUS_LISTENER,
          useFactory: () =>
            new SaleStatusListener(() => createListenerClient(config.DATABASE_URL, 'tornaki-api-listen')),
        },
        {
          provide: SALES_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new SalesService(db, clock, authz, sessions, config.PUBLIC_WEB_BASE_URL),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: SETTLEMENT_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new SettlementService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: CLAIMS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService, limiter: PostgresRateLimiter) =>
            new ClaimsService(db, clock, sessions, limiter),
          inject: [DB, CLOCK, SESSION_SERVICE, RATE_LIMITER],
        },
        {
          // One per process: its limit on work in progress covers submissions and reviews together.
          provide: OUTAGE_PROOFS,
          useFactory: (db: AnyDb, clock: Clock, store: EvidenceStore, scanner: MalwareScanner) =>
            new OutageProofs(db, clock, store, scanner),
          inject: [DB, CLOCK, EVIDENCE_STORE, MALWARE_SCANNER],
        },
        {
          provide: OUTAGE_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            sessions: SessionService,
            limiter: PostgresRateLimiter,
            proofs: OutageProofs,
          ) => new OutageService(db, clock, sessions, limiter, proofs),
          inject: [DB, CLOCK, SESSION_SERVICE, RATE_LIMITER, OUTAGE_PROOFS],
        },
        {
          provide: OUTAGE_REVIEW_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            authz: AuthorizationService,
            sessions: SessionService,
            proofs: OutageProofs,
          ) => new OutageReviewService(db, clock, authz, sessions, proofs),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE, OUTAGE_PROOFS],
        },
        {
          provide: SALE_STATUS_SERVICE,
          useFactory: (sales: SalesService, listener: SaleStatusListener, sessions: SessionService) =>
            new SaleStatusService(sales, listener, sessions),
          inject: [SALES_SERVICE, SALE_STATUS_LISTENER, SESSION_SERVICE],
        },
        // Phase 05: returns, collection, review cases, complaints, wallet and deletion intake.
        {
          provide: RETURNS_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new ReturnsService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: COLLECTION_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            authz: AuthorizationService,
            sessions: SessionService,
            limiter: PostgresRateLimiter,
          ) =>
            new CollectionService(
              db,
              clock,
              authz,
              sessions,
              limiter,
              config.VERIFICATION_CODE_KEYS ?? null,
              config.PUBLIC_WEB_BASE_URL,
            ),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE, RATE_LIMITER],
        },
        {
          provide: REWARD_CASES_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService, sessions: SessionService) =>
            new RewardCasesService(db, clock, authz, sessions),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, SESSION_SERVICE],
        },
        {
          provide: COMPLAINTS_SERVICE,
          useFactory: (
            db: AnyDb,
            clock: Clock,
            authz: AuthorizationService,
            platform: PlatformAuthorizationService,
            sessions: SessionService,
            limiter: PostgresRateLimiter,
          ) => new ComplaintsService(db, clock, authz, platform, sessions, limiter),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE, PLATFORM_AUTHZ, SESSION_SERVICE, RATE_LIMITER],
        },
        {
          provide: WALLET_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, authz: AuthorizationService) =>
            new WalletService(db, clock, authz),
          inject: [DB, CLOCK, AUTHORIZATION_SERVICE],
        },
        {
          provide: DELETION_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, limiter: PostgresRateLimiter, proofs: DeletionProofService) =>
            new DeletionService(db, clock, limiter, proofs),
          inject: [DB, CLOCK, RATE_LIMITER, DELETION_PROOF_SERVICE],
        },
        // Phase 06 checkpoint 3: consent, preferences and device registration.
        {
          provide: PREFERENCES_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService, limiter: PostgresRateLimiter) =>
            new PreferencesService(db, clock, sessions, limiter, config.APP_ENV),
          inject: [DB, CLOCK, SESSION_SERVICE, RATE_LIMITER],
        },
        {
          provide: DEVICES_SERVICE,
          useFactory: (db: AnyDb, clock: Clock, sessions: SessionService, limiter: PostgresRateLimiter) =>
            new DevicesService(db, clock, sessions, limiter),
          inject: [DB, CLOCK, SESSION_SERVICE, RATE_LIMITER],
        },
        SaleStatusListenerLifecycle,
        { provide: APP_FILTER, useClass: BillingErrorFilter },
        // Deny by default: every route needs a session unless marked @Public().
        { provide: APP_GUARD, useClass: SessionGuard },
        PoolCloser,
      ],
    };
  }
}
