import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

/**
 * Retention for phase 01 working records (docs/decisions/0005 and 0008). Keeps only what is
 * still useful: no unbounded growth of abuse counters, and no phone numbers or code digests
 * kept longer than needed. Audit events and assignments are not touched.
 */
export const RETENTION = {
  /** Fixed-window counters, deleted once their window has been over for a day. */
  rateLimitCountersMs: 24 * 60 * 60 * 1000,
  /** Phone challenges hold a number and a code digest; kept a day for abuse investigation. */
  phoneChallengesMs: 24 * 60 * 60 * 1000,
  /** Ended sessions (expired or revoked) are deleted 30 days after they ended. */
  endedSessionsMs: 30 * 24 * 60 * 60 * 1000,
} as const;

export interface HousekeepingResult {
  rateLimitCounters: number;
  phoneChallenges: number;
  sessions: number;
  retiredRefreshTokens: number;
}

export async function runHousekeeping(db: Kysely<Database>, clock: Clock): Promise<HousekeepingResult> {
  const now = clock.now().getTime();
  const counters = await db
    .deleteFrom('rate_limit_counters')
    .where('window_end', '<', new Date(now - RETENTION.rateLimitCountersMs))
    .executeTakeFirst();
  const challenges = await db
    .deleteFrom('phone_challenges')
    .where('created_at', '<', new Date(now - RETENTION.phoneChallengesMs))
    .executeTakeFirst();
  // A retired refresh-token digest matters only while its session could still be refreshed:
  // past the session's absolute expiry (or once the session is revoked) a replay can do
  // nothing. Deleting a session also deletes its rows (foreign key cascade).
  const retired = await db
    .deleteFrom('retired_refresh_tokens')
    .where((eb) =>
      eb.or([
        eb('expires_at', '<', new Date(now)),
        eb('session_id', 'in', eb.selectFrom('sessions').select('id').where('revoked_at', 'is not', null)),
      ]),
    )
    .executeTakeFirst();
  const sessionCutoff = new Date(now - RETENTION.endedSessionsMs);
  const sessions = await db
    .deleteFrom('sessions')
    .where((eb) => eb.or([eb('expires_at', '<', sessionCutoff), eb('revoked_at', '<', sessionCutoff)]))
    .executeTakeFirst();
  return {
    rateLimitCounters: Number(counters.numDeletedRows),
    phoneChallenges: Number(challenges.numDeletedRows),
    sessions: Number(sessions.numDeletedRows),
    retiredRefreshTokens: Number(retired.numDeletedRows),
  };
}
