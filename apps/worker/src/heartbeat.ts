import { sql, type Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

export interface HeartbeatRecord {
  workerId: string;
  startedAt: Date;
  lastBeatAt: Date;
  beats: number;
}

/**
 * Records that this worker process is alive. Each beat upserts one row keyed by the
 * worker ID, stamped with the injected clock so tests can control time.
 */
export class Heartbeat {
  readonly #startedAt: Date;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    readonly workerId: string,
  ) {
    this.#startedAt = clock.now();
  }

  async beat(): Promise<HeartbeatRecord> {
    const now = this.clock.now();
    const row = await this.db
      .insertInto('worker_heartbeats')
      .values({ worker_id: this.workerId, started_at: this.#startedAt, last_beat_at: now, beats: 1 })
      .onConflict((oc) =>
        oc.column('worker_id').doUpdateSet({
          started_at: this.#startedAt,
          last_beat_at: now,
          beats: sql<string>`CASE WHEN worker_heartbeats.started_at = excluded.started_at
                              THEN worker_heartbeats.beats + 1 ELSE 1 END`,
        }),
      )
      .returning(['worker_id', 'started_at', 'last_beat_at', 'beats'])
      .executeTakeFirstOrThrow();
    return {
      workerId: row.worker_id,
      startedAt: new Date(row.started_at),
      lastBeatAt: new Date(row.last_beat_at),
      beats: Number(row.beats),
    };
  }
}

/** Age of a worker's last beat in milliseconds, or null if it never beat. */
export async function heartbeatAgeMs(
  db: Kysely<Database>,
  workerId: string,
  now: Date,
): Promise<number | null> {
  const row = await db
    .selectFrom('worker_heartbeats')
    .select('last_beat_at')
    .where('worker_id', '=', workerId)
    .executeTakeFirst();
  return row ? now.getTime() - new Date(row.last_beat_at).getTime() : null;
}
