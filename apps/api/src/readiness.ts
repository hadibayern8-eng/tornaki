import type { ReadinessResponse } from '@tornaki/contracts';
import { REQUIRED_SCHEMA_VERSION, appliedVersions, type DbPool } from '@tornaki/db';

/**
 * Ready means the database answers and its schema includes the version this release
 * needs. A later compatible schema is accepted so that a rollback can serve again.
 */
export async function checkReadiness(pool: DbPool): Promise<ReadinessResponse> {
  const started = performance.now();
  let database: ReadinessResponse['checks']['database'];
  let schema: ReadinessResponse['checks']['schema'] = {
    ok: false,
    required: REQUIRED_SCHEMA_VERSION,
    applied: null,
  };

  try {
    await pool.query('SELECT 1');
    database = { ok: true, latencyMs: Math.round(performance.now() - started) };
    const versions = await appliedVersions(pool);
    schema = {
      ok: versions.includes(REQUIRED_SCHEMA_VERSION),
      required: REQUIRED_SCHEMA_VERSION,
      applied: versions.at(-1) ?? null,
    };
  } catch (error) {
    // Report the failure class only; connection strings and hosts stay out of responses.
    const code = (error as { code?: string }).code;
    database = { ok: false, error: code ? `database_error_${code}` : 'database_unreachable' };
  }

  return {
    status: database.ok && schema.ok ? 'ready' : 'not_ready',
    checks: { database, schema },
  };
}
