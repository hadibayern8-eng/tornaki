# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 10, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 00 · Local foundation and CI: implemented and verified, locally and in CI.** Stopped at the phase 00 boundary. Phase 01 waits for the owner's explicit authorization. |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI. Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 00 builds on `22a3653` (Phase 0 closure). The phase 00 commit SHA is in `git log`. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4). Unchanged. No business rule was added or changed in phase 00. |
| Scope completed | Everything in the [phase 00 brief](phases/00-foundation.md):<br>• pnpm TypeScript workspace with shared lint, format and type configuration<br>• Next.js static web shell and Expo mobile shell<br>• NestJS API with database-aware readiness<br>• separate NestJS worker with a heartbeat<br>• Docker Compose with PostgreSQL 17<br>• repeatable SQL migrations and synthetic tenant fixtures<br>• fake clock, local email and guarded fake auth<br>• provisional color tokens<br>• `.env.example`<br>• GitHub Actions CI<br>• documented commands<br>Decisions: [0002](../decisions/0002-workspace-and-toolchain.md), [0003](../decisions/0003-database-access-and-migrations.md), [0004](../decisions/0004-testing-and-quality-tooling.md). |
| Review corrections | Four findings from the owner's independent review are fixed and tested: fake-auth persona lookup, the guard on destructive database operations, the migration CI check, and the secret-scan allowlist. Evidence: [status: review corrections](status.md#independent-review-corrections--december-10-2026). CI [run 48625858935](https://github.com/hadibayern8-eng/tornaki/actions/runs/48625858935) on `29caa5e` was green in all five jobs. The default local PostgreSQL host port is now 15432. |
| Last verified milestone | Phase 00 acceptance criteria observed locally and in GitHub Actions [run 48619606374](https://github.com/hadibayern8-eng/tornaki/actions/runs/48619606374), with all five jobs green. Details are in [status: phase 00 evidence](status.md#phase-00-evidence). |
| Demonstration | `pnpm install`, then `pnpm local:up`, then `curl http://127.0.0.1:3000/v1/health/ready`. To see the fake session: `curl -H "Authorization: Bearer fake-synthetic-owner-a" http://127.0.0.1:3000/v1/session`. All commands: [local development](../operations/local-development.md). |
| Migrations | `0001_foundation` is applied in local and test databases only. It creates the tenancy skeleton, `jobs`, `outbox` and `worker_heartbeats` ([data and API](../architecture/data-api.md)). Forward-only: a rollback deploys compatible code over the newer schema ([0003](../decisions/0003-database-access-and-migrations.md)). Nothing is deployed anywhere. |
| Fixtures and reset | Synthetic Retailers A and B: 3 brands, 4 shops. Reset with `pnpm local:reset`, or `pnpm db:reset` against a permitted local database: a loopback or Compose host, named `tornaki` or `tornaki_test`, with `APP_ENV` local or test ([safeguards](../operations/local-development.md#database)). |
| Environment variables | `APP_ENV`, `DATABASE_URL`, `PORT`, `DB_POOL_MAX`, `AUTH_MODE`, `WORKER_ID`, `HEARTBEAT_INTERVAL_MS`, `EMAIL_MODE`, `LOCAL_MAILBOX_DIR`, `MIGRATIONS_DIR`, `SEEDS_DIR`, `TEST_DATABASE_URL`, `POSTGRES_HOST_PORT`, `API_HOST_PORT`. Each is defined in [local development](../operations/local-development.md#environment-variables). |
| Provider modes | Authentication: fake (local and test) or disabled. Email: local mailbox (local and test) or disabled. There are no real provider adapters, accounts or credentials, and no messages or charges are possible. |
| Running services, credentials | Only the local Compose stack. Its password `tornaki_local_only` is a synthetic local value. No cloud resources exist. |
| Next concrete task | 1. The owner answers decisions 2 and 3 below and authorizes phase 01.<br>2. Run `/tornaki-phase 01`. First file to open: [phases/01-identity.md](phases/01-identity.md). |

### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| `pnpm audit` reports 2 moderate advisories in `minimatch` through `expo > @expo/fingerprint` | Build-time tooling only; not in the API or worker images. CI fails only on high or critical. | Technical lead; recheck on the next Expo patch update |
| Native iOS and Android builds and physical devices are not exercised | The mobile build check covers the JavaScript bundles only. The release toolchain is unresolved ([0001](../decisions/0001-technology-baseline.md#unresolved)). | Phase 07/08 |
| Local PostgreSQL 17 may differ from the managed Launch engine | Possible version mismatch | Align the image in phase 07 when the database is provisioned ([0003](../decisions/0003-database-access-and-migrations.md)) |
| The web and mobile shells are placeholders | None. The landing page is not implemented; its design note stays exploratory and its concept image is still pending. | Phase 02, after owner approval |
| Color tokens are provisional | Tokens follow [colors.md](../ux/colors.md); a unit test fails if they drift from it | Changes with owner decision 1 |

### Outstanding decisions for the owner

Business rules default to the business flow until these are answered. Each recommendation below **awaits owner confirmation**. Starting phase 00 did not approve any of them. Sources are in the [import report](import-report.md#conflicts-and-resolutions).

1. **Colors.** Recommendation: keep the documented palette in [colors.md](../ux/colors.md). It still calls itself a proposed baseline. Phase 00 uses it provisionally in `packages/tokens`. Needed before the first product screens.
2. **Languages.** Recommendation: English and Arabic at launch, French deferred. This matches the business flow; [colors.md](../ux/colors.md) mentions French. Needed before phase 01, which builds the English and Arabic login screens.
3. **Cashier permissions.** Recommendation: follow the detailed checkout workflow. Cashiers may select Confirm paid, void their own sale before settlement and verify reward short codes. The permissions section of the business flow is narrower. See [roles and permissions](../product/roles-permissions.md). Needed before [phase 01](phases/01-identity.md), which builds role guards. Checkout in [phase 04](phases/04-checkout.md) exercises it.
4. **Business-verification papers.** Recommendation: decide the accepted official papers before [phase 02](phases/02-retail.md). The business flow leaves this open.
5. **Uncertain automatic renewal (P1).** No decision has been made. A [proposal](../product/proposals/uncertain-renewal-payment.md) covers entitlements while pending, the maximum period, late confirmation, duplicate-charge prevention, notifications, and finance escalation and audit. It separates approved rules from proposed ones. Needed before phase 02 ships automatic renewal.
6. **Landing page.** The [visual direction](../landing/design.md) is exploratory. Upload `docs/landing/landing-concept.png`, and approve the direction and copy before the landing page is built in phase 02.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Each is decided in its own record when its phase starts. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 ([0002](../decisions/0002-workspace-and-toolchain.md), [0003](../decisions/0003-database-access-and-migrations.md), [0004](../decisions/0004-testing-and-quality-tooling.md)) |
| Production connection budget (bounded local pools are already in place) | 07 |
| PostgreSQL row-level security; runtime provider circuit breaker; sign-in and send rate-limit thresholds | 01 |
| Geospatial extension (for example PostGIS) | 02 or 06 |
| Idempotency replay retention; claim rate-limit thresholds | 04 |
| Edge caching of public discovery | 06 |
| IaC tool; help-desk and status-page vendors; mobile release toolchain | 07 (the toolchain must be chosen before the first store release) |

The Launch, Growth and Scale architecture is unchanged. No Kubernetes, Redis, sharding, external connection pooler or additional services were introduced.

### Blockers

None for the phase 00 boundary. Phase 01 needs decisions 2 and 3. Phase 02 needs decisions 4, 5 and 6. Later phases depend on the external gates in [status](status.md#external-qualification).

## Session-end checklist

At each session end, update **Current state** and record the following, linking to evidence rather than pasting it:

- Phase, commit/branch, product baseline revision and scope completed
- Normal user journey demonstrated and exact local commands to reproduce
- Schema migrations, backfill, compatibility, rollout and rollback procedure
- Tests executed with observed pass/fail counts, evidence path and skipped tests with reasons
- Environment variables by name, synthetic fixtures and how to reset them
- Provider mode for each integration (fake, sandbox, live) and evidence of any real test
- Known defects, impact, workaround, owner and retest condition
- Next phase, first file to open and first command to run

For a deployment handover, add the artifact digest, environment, deploy timestamp, configuration version, dashboard and alert destinations, incident owner and last successful restore. Never paste real customer data, credentials or payment payloads.
