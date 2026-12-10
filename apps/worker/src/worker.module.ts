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
          // Wired for the outbox delivery that later phases add; nothing sends email in phase 00.
          provide: EMAIL_SENDER,
          useFactory: () =>
            config.EMAIL_MODE === 'local'
              ? new LocalFileMailbox(config.LOCAL_MAILBOX_DIR, clock, config.APP_ENV)
              : new DisabledEmailSender(),
        },
        HeartbeatService,
        HousekeepingService,
      ],
    };
  }
}
