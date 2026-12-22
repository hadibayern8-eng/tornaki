import {
  Inject,
  Injectable,
  Logger,
  Module,
  type DynamicModule,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Kysely } from 'kysely';
import { createDb, createPool, type Database } from '@tornaki/db';
import { DisabledEmailSender, LocalFileMailbox, SystemClock, type Clock } from '@tornaki/platform';
import type { BillingDeps, OutboxSinks } from '@tornaki/billing';
import { billingDeps, billingPass, outboxSinks } from './billing.js';
import { runCheckoutSweeps } from './checkout.js';
import { runRewardSweeps } from './rewards.js';
import type { WorkerConfig } from './config.js';
import { Heartbeat } from './heartbeat.js';
import { runHousekeeping } from './housekeeping.js';

export const WORKER_CONFIG = Symbol('WORKER_CONFIG');
export const DB = Symbol('DB');
export const CLOCK = Symbol('CLOCK');
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

/** Beats once at startup and then on a fixed interval until shutdown. */
@Injectable()
export class HeartbeatService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #logger = new Logger('Heartbeat');
  readonly #heartbeat: Heartbeat;
  #timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DB) private readonly db: Kysely<Database>,
    @Inject(CLOCK) clock: Clock,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {
    this.#heartbeat = new Heartbeat(db, clock, config.WORKER_ID);
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.#beat();
    this.#timer = setInterval(() => void this.#beat(), this.config.HEARTBEAT_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.#timer);
    await this.db.destroy();
  }

  async #beat(): Promise<void> {
    try {
      const record = await this.#heartbeat.beat();
      this.#logger.log(
        JSON.stringify({ event: 'worker_heartbeat', workerId: record.workerId, beats: record.beats }),
      );
    } catch (error) {
      // A missed beat is visible to the healthcheck; the worker keeps running and retries.
      this.#logger.error(
        JSON.stringify({ event: 'worker_heartbeat_failed', error: (error as Error).message }),
      );
    }
  }
}

/** Deletes expired identity working records on a fixed interval (see housekeeping.ts). */
@Injectable()
export class HousekeepingService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #logger = new Logger('Housekeeping');
  #timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DB) private readonly db: Kysely<Database>,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.#timer = setInterval(() => void this.#run(), this.config.HOUSEKEEPING_INTERVAL_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.#timer);
  }

  async #run(): Promise<void> {
    try {
      const deleted = await runHousekeeping(this.db, this.clock);
      this.#logger.log(JSON.stringify({ event: 'housekeeping_done', deleted }));
    } catch (error) {
      this.#logger.error(JSON.stringify({ event: 'housekeeping_failed', error: (error as Error).message }));
    }
  }
}

/**
 * Billing loop (phase 02): stored payment callbacks, renewals, retries, provider lookups, grace
 * limits, overdue reconciliation, reminders and outbox delivery, on a fixed interval. One pass
 * at a time per process; every effect is guarded in PostgreSQL, so several workers are safe.
 */
@Injectable()
export class BillingService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #logger = new Logger('Billing');
  #timer: NodeJS.Timeout | undefined;
  #running = false;
  readonly #deps: BillingDeps;
  readonly #sinks: OutboxSinks;

  constructor(
    @Inject(DB) db: Kysely<Database>,
    @Inject(CLOCK) clock: Clock,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {
    this.#deps = billingDeps(db, clock, config);
    this.#sinks = outboxSinks(clock, config);
  }

  onApplicationBootstrap(): void {
    this.#timer = setInterval(() => void this.#run(), this.config.BILLING_INTERVAL_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.#timer);
  }

  async #run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const report = await billingPass(this.#deps, this.#sinks);
      const busy = Object.values(report).some((count) => count > 0);
      if (busy) this.#logger.log(JSON.stringify({ event: 'billing_pass', ...report }));
    } catch (error) {
      this.#logger.error(JSON.stringify({ event: 'billing_pass_failed', error: (error as Error).message }));
    } finally {
      this.#running = false;
    }
  }
}

/**
 * Checkout loop (phase 04): QR first-scan expiry, pending-claim expiry, parking expiry and
 * reward-ready notices, on a short fixed interval. One pass at a time per process; every write
 * rechecks committed state under a SKIP LOCKED sale lock, so several workers are safe.
 */
@Injectable()
export class CheckoutSweepService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #logger = new Logger('Checkout');
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(
    @Inject(DB) private readonly db: Kysely<Database>,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.#timer = setInterval(() => void this.#run(), this.config.CHECKOUT_INTERVAL_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.#timer);
  }

  async #run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const report = await runCheckoutSweeps(this.db, this.clock);
      if (Object.values(report).some((count) => count > 0)) {
        this.#logger.log(JSON.stringify({ event: 'checkout_sweep', ...report }));
      }
      // Phase 05: complaint escalation and takeover, collection holds, transactional notices.
      const rewards = await runRewardSweeps(this.db, this.clock);
      if (Object.values(rewards).some((count) => count > 0)) {
        this.#logger.log(JSON.stringify({ event: 'reward_sweep', ...rewards }));
      }
    } catch (error) {
      this.#logger.error(JSON.stringify({ event: 'checkout_sweep_failed', error: (error as Error).message }));
    } finally {
      this.#running = false;
    }
  }
}

@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    const clock = new SystemClock();
    return {
      module: WorkerModule,
      providers: [
        { provide: WORKER_CONFIG, useValue: config },
        { provide: CLOCK, useValue: clock },
        {
          provide: DB,
          useFactory: () =>
            createDb(
              createPool({
                connectionString: config.DATABASE_URL,
                max: config.DB_POOL_MAX,
                applicationName: 'tornaki-worker',
              }),
            ),
        },
        {
          // Billing notices are delivered by BillingService's own sinks; this stays for later topics.
          provide: EMAIL_SENDER,
          useFactory: () =>
            config.EMAIL_MODE === 'local'
              ? new LocalFileMailbox(config.LOCAL_MAILBOX_DIR, clock, config.APP_ENV)
              : new DisabledEmailSender(),
        },
        HeartbeatService,
        HousekeepingService,
        BillingService,
        CheckoutSweepService,
      ],
    };
  }
}
