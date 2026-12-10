# 0003 · Database access, migrations and connection pools

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 00), within the owner's phase 00 authorization
- **Context:** The business flow requires managed PostgreSQL with SQL migrations. Checkout records must commit in one transaction, and connection pools must be bounded so that background work cannot starve checkout (*Languages, frameworks, and deployment*; *Data and operations*). [0001](0001-technology-baseline.md#unresolved) left the query library to phase 00 and the connection budget to phase 00 or 07. The [coding contract](../architecture/coding.md) requires parameterized queries, explicit transactions, and row locks or version checks.

## Decision

1. **Query library: Kysely over node-postgres (`pg`).** Kysely is a typed SQL query builder. It has no schema language of its own and no hidden lazy loading, and transactions are explicit. Row types are declared in `packages/db/src/schema.ts` and must match the SQL migrations, which remain the source of truth. Raw parameterized SQL through `pg` stays available for statements the builder cannot express.
2. **Migrations: plain SQL files** in `db/migrations`, named `NNNN_lower_snake.sql`, applied by a small runner in `@tornaki/db`:
   - A PostgreSQL session advisory lock serializes concurrent runners.
   - Each file commits in its own transaction together with its `schema_migrations` row, so a failing file leaves nothing behind.
   - Each applied file's SHA-256 is recorded, with line endings normalized. Editing an applied file stops the run.
   - Versions recorded in the database but unknown to the release are reported, not rejected, so a rolled-back release can still start.
   - Migrations are forward-only. A rollback deploys compatible code over the newer schema, following the migration sequence in the [coding contract](../architecture/coding.md).
3. **Readiness checks the schema.** The API declares the lowest schema version it needs (`REQUIRED_SCHEMA_VERSION`). Readiness fails until that version is applied.
4. **Fixtures:** idempotent SQL seeds in `db/seeds`. They are refused unless `APP_ENV` is `local` or `test`, as is a full reset.
5. **Bounded pools per process.** Every process sets an explicit ceiling, with these local and test defaults:

| Process | Default `DB_POOL_MAX` | Hard ceiling in config | Reason |
|---|---|---|---|
| API | 10 | 50 | Serves checkout; gets the larger share |
| Worker | 4 | 20 | Background work must not take checkout's connections |
| Migration and seed CLI, worker healthcheck | 1 | — | One-off administrative processes |

Every pool also sets a connection timeout (3 to 5 s), a statement timeout (15 s by default) and an `application_name`, so connection use can be attributed in `pg_stat_activity`. No external pooler (PgBouncer or RDS Proxy) is introduced.

6. **Local PostgreSQL: version 17** (`postgres:17-alpine`). PostgreSQL 17 is broadly available on managed services. When the Launch database is provisioned in phase 07, the local image is set to the same major version as the managed engine.

## What stays open

The **production connection budget** is still unresolved: the split between API and worker against the managed database's real `max_connections`, per stage. It is decided in phase 07 against the provisioned Lightsail database ([0001](0001-technology-baseline.md#unresolved)). The defaults above are bounded starting points, not a production budget.

## Alternatives considered

- **Prisma.** Its own schema language conflicts with SQL-first migrations. It also has a separate query engine.
- **Drizzle.** A capable query builder, but its migration tooling expects its TypeScript schema to be authoritative.
- **TypeORM.** Active-record patterns and implicit loading work against explicit transaction boundaries.
- **Raw `pg` only.** Simplest, but queries would be untyped. `pg` stays available underneath Kysely.
- **node-pg-migrate, dbmate or graphile-migrate.** These are viable. The in-repo runner is about 100 lines, needs no extra binary in the image, and gives the exact properties above, each covered by a test.

## Evidence

Integration tests in `packages/db/test/migrate.int.test.ts` run against real PostgreSQL. They cover:

- applying once and then as a no-op
- two concurrent runners applying once
- refusing an edited migration
- rolling back a failing migration
- the phase 00 partial indexes
- idempotent seeds
- the cross-retailer brand constraint
- refusal outside local and test

Observed results are in [status](../delivery/status.md#implementation-phases).

## Consequences

- Each phase adds numbered SQL files and updates `schema.ts` in the same change.
- Generating `schema.ts` from the database (for example with kysely-codegen) can be adopted later without changing this decision.
- The connection budget row in [0001](0001-technology-baseline.md#unresolved) stays open for phase 07.
