# Local development

This is the authoritative list of local commands, environment variables and fakes. It covers implementation phase 00 (local foundation and CI). Toolchain choices are in [0002](../decisions/0002-workspace-and-toolchain.md), database access in [0003](../decisions/0003-database-access-and-migrations.md) and test tooling in [0004](../decisions/0004-testing-and-quality-tooling.md).

Everything here is local and synthetic. No command contacts a cloud account, payment gateway or messaging provider.

## Prerequisites

- Node.js 24 (see `.nvmrc`)
- pnpm, through Corepack: `corepack enable`. It picks the version pinned in `package.json`.
- Docker with Compose v2 (Docker Desktop on Windows and macOS)

## Repository layout

| Path | Contents |
|---|---|
| `apps/api` | NestJS REST API. Phase 00: `/v1/health/live`, `/v1/health/ready` and `/v1/session` (fake auth only). |
| `apps/worker` | Separate NestJS process with no HTTP server. Phase 00: heartbeat; email adapter wired but unused. |
| `apps/web` | Next.js static-export shell. It is not the landing page. |
| `apps/mobile` | Expo / React Native shell for the customer and cashier app |
| `packages/platform` | Clock (system and fake), environment guards, email adapters (local and disabled) |
| `packages/contracts` | Wire schemas (zod) shared by the API and its clients |
| `packages/db` | Bounded pools, Kysely types, the migration runner, seeds and reset, the `cli.js` command |
| `packages/tokens` | Provisional color tokens from [colors.md](../ux/colors.md) |
| `db/migrations`, `db/seeds` | Versioned SQL schema and synthetic fixtures |
| `tests/support` | Shared helpers for integration tests |

## Everyday commands

Run from the repository root.

| Task | Command |
|---|---|
| Install dependencies | `pnpm install` |
| **Boot the local stack** (PostgreSQL, migrate and seed, API, worker) | `pnpm local:up` |
| Stop it, keeping data | `pnpm local:down` |
| **Reset**: delete the local database and mailbox, then boot clean | `pnpm local:reset` |
| Follow logs | `pnpm local:logs` |
| Format, or check formatting | `pnpm format`, `pnpm format:check` |
| Lint | `pnpm lint` |
| Type check everything | `pnpm typecheck` |
| Unit tests | `pnpm test` |
| Integration tests (needs PostgreSQL and a build) | `pnpm build:server`, then `pnpm test:integration` with `TEST_DATABASE_URL` set |
| Build every entry point | `pnpm build` |

`pnpm local:up` runs `docker compose up --build --wait`. It returns when PostgreSQL is healthy, migrations and seeds have completed, the API reports ready and the worker has recorded a heartbeat. The API listens on `http://127.0.0.1:3000`.

## Running one part on its own

| Part | Command | Notes |
|---|---|---|
| API | `pnpm --filter @tornaki/api build`, then `pnpm --filter @tornaki/api start` | Needs the variables below in the environment |
| Worker | `pnpm --filter @tornaki/worker build`, then `pnpm --filter @tornaki/worker start` | As above |
| Web | `pnpm --filter @tornaki/web dev` (development server) or `... build` (static export to `apps/web/out`) | |
| Mobile | `pnpm --filter @tornaki/mobile start` (Expo development server) or `... build` (Android and iOS JavaScript bundles in `apps/mobile/dist`) | Native builds and physical devices are outside phase 00 |

## Database

| Task | Command |
|---|---|
| Apply pending migrations | `pnpm db:migrate`. Safe to repeat; a second run applies nothing. |
| Load synthetic fixtures | `pnpm db:seed` (local and test only) |
| Drop everything, migrate and seed | `pnpm db:reset` (local and test only) |
| Run migrations again inside Compose | `docker compose run --rm migrate` |
| Open psql | `docker compose exec postgres psql -U tornaki -d tornaki` |

These commands read `APP_ENV` and `DATABASE_URL` from the environment. The local server has two databases: `tornaki` for the running stack and `tornaki_test`, which integration tests empty freely.

**Safeguards on destructive and fixture commands.** `seed`, `reset` and the integration-test helper that empties the schema check their target first, using `assertDisposableDatabase` in `packages/db/src/maintenance.ts`. All three checks must pass before any SQL that writes runs:

1. `APP_ENV` is `local` or `test`.
2. The connection string explicitly names a local host: `localhost`, `127.0.0.1`, `::1`, or `postgres` (the Compose service). `host`, `hostaddr` and `service` overrides in the query string are refused. This check happens before connecting.
3. The server reports `current_database()` as `tornaki` or `tornaki_test`. The test helper accepts only `tornaki_test`, so tests can never empty the database the running stack uses.

A managed, remote or differently named database is refused even when `APP_ENV` is wrong. Migrations are not destructive and are not limited this way.

**Synthetic fixtures** (`db/seeds/0001_synthetic_tenants.sql`, mirrored in `packages/db/src/fixtures.ts`):

- Synthetic Retailer A, with brands Cedar Cup (two shops) and Olive Crumb (one shop)
- Synthetic Retailer B, with brand Harbor Pages (one shop)

All names are invented, and every retailer is marked `is_synthetic`.

## Environment variables

`.env.example` lists synthetic values. The Compose file sets its own values. The API and worker refuse to start with an invalid configuration and report every problem at once.

| Variable | Used by | Values | Default |
|---|---|---|---|
| `APP_ENV` | all | `local`, `test`, `staging`, `production` | **Required; no default** |
| `DATABASE_URL` | all | PostgreSQL URL | Required |
| `PORT` | API | port | `3000` |
| `DB_POOL_MAX` | API and worker | positive integer | API 10 (max 50); worker 4 (max 20) |
| `AUTH_MODE` | API | `fake` (local and test only), `disabled` | `disabled` |
| `WORKER_ID` | worker | letters, digits, `.`, `_`, `-` | `worker-<hostname>` |
| `HEARTBEAT_INTERVAL_MS` | worker | 1000 to 300000 | `10000` |
| `EMAIL_MODE` | worker | `local` (local and test only), `disabled` | `disabled` |
| `LOCAL_MAILBOX_DIR` | worker | folder | `.local/mailbox` |
| `MIGRATIONS_DIR`, `SEEDS_DIR` | db CLI | folder | `db/migrations`, `db/seeds` (set to `/app/db/...` in the image) |
| `TEST_DATABASE_URL` | integration tests | PostgreSQL URL that may be emptied | Required by `pnpm test:integration` |
| `POSTGRES_HOST_PORT`, `API_HOST_PORT` | Compose | host ports | `15432`, `3000` |

The PostgreSQL host port defaults to 15432, not 5432, to avoid clashing with a PostgreSQL already installed on the machine. It sits below 49152 because Windows (Hyper-V/WinNAT) reserves blocks of the dynamic port range 49152–65535, and those blocks shift between restarts. Inside Compose, services reach the database at `postgres:5432`.

## Fakes and their guards

| Fake | How to use | Guard |
|---|---|---|
| Fake authentication | `AUTH_MODE=fake`. Send exactly `Authorization: Bearer fake-<persona>`, where the persona is `synthetic-owner-a`, `synthetic-cashier-a` or `synthetic-customer-1`. Any other value, including object property names such as `constructor` or a header with extra text, is rejected. Personas carry no roles; roles arrive in phase 01. | Startup fails when `AUTH_MODE=fake` and `APP_ENV` is `staging` or `production`, or when `APP_ENV` is missing. The adapter also refuses to construct outside local and test. `disabled` never falls back to the fake. |
| Local email | `EMAIL_MODE=local` writes each message as JSON in `LOCAL_MAILBOX_DIR` (in Compose, the `mailbox` volume). Tests use the in-memory mailbox. | Same rule: local and test only. `disabled` sends nothing. |
| Fake clock | `FakeClock` from `@tornaki/platform`, injected wherever code reads time (for example the worker heartbeat) | Used by tests only; processes use `SystemClock` |

## Health endpoints

- `GET /v1/health/live` returns `{"status":"ok"}` while the process runs. It never touches the database.
- `GET /v1/health/ready` returns 200 only when the database answers and the applied schema includes the version the API needs. Otherwise it returns 503 with `checks.database` and `checks.schema`. Errors are reported by class only; no connection details are included.

The worker has no HTTP port. `node dist/healthcheck.js` exits 0 when its last heartbeat is younger than three intervals. Compose uses it as the worker's healthcheck.

## Troubleshooting

- **"ports are not available" on 15432 or 3000.** Something else holds the port. Set `POSTGRES_HOST_PORT` or `API_HOST_PORT` in your shell or in a `.env` file, and update `TEST_DATABASE_URL` to match.
- **`TEST_DATABASE_URL is not set`.** Integration tests never skip silently. Run `pnpm local:up` and export `TEST_DATABASE_URL` from `.env.example`.
- **Integration tests start a stale API.** They run the built `dist/` entry points, so run `pnpm build:server` first.
