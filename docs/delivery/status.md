# Delivery status

Last updated: December 10, 2026. Product baseline: [business flow, revision (4)](../product/business-flow.md).

This file tracks three things separately:

- **Approved** means the rule or design is in an authoritative document.
- **Implemented** means code exists on a branch.
- **Verified** means there is recorded evidence, such as a command and its result, a CI run or a device test.

An approved requirement can still be unimplemented. Never mark anything verified from code review alone. Record evidence paths or commands in the Evidence column.

## Phase 0 · Documentation and planning

| Step | State | Evidence |
|---|---|---|
| Import supplied materials into `docs/` | Done; committed | [Import report](import-report.md); commit `562ab9b` |
| Technical pattern review (14 patterns) | Done; documentation only. Scenarios QR-04, BILL-04, PRV-01, OPS-02 and DB-01 are approved but not implemented or verified. | [Import report: pattern review](import-report.md#technical-pattern-review--december-10-2026) |
| Landing page visual direction | Recorded as exploratory. Not approved for implementation. Concept image `docs/landing/landing-concept.png` not uploaded yet. | [landing/design.md](../landing/design.md); commit `1774c97` |
| Uncertain renewal payment proposal | Drafted. Awaiting the owner; not approved. | [Proposal](../product/proposals/uncertain-renewal-payment.md) |
| Phase 0 closure: Git sync and documentation checks | Done | Commit `22a3653`; the check results are in that commit's `docs/delivery/handover.md` |

## Implementation phases

*Phase 0* is documentation and planning. *Implementation phase 00* is local foundation and CI. The owner set this naming on December 10, 2026. The phase numbers and brief filenames below are unchanged.

| Phase | Brief | Implemented | Verified | Evidence |
|---|---|---|---|---|
| 00 | [Local foundation and CI](phases/00-foundation.md) | Yes, on `main` | Yes, December 10, 2026: locally and in CI (all five jobs green) | [Phase 00 evidence](#phase-00-evidence) |
| 01 | [Identity, tenants and permissions](phases/01-identity.md) | Not started | — | — |
| 02 | [Retailer signup, verification and subscription](phases/02-retail.md) | Not started | — | — |
| 03 | [Programs, entitlements and loyalty ledger](phases/03-programs.md) | Not started | — | — |
| 04 | [Checkout, web claim and settlement](phases/04-checkout.md) | Not started | — | — |
| 05 | [Returns, rewards, complaints and wallet](phases/05-rewards.md) | Not started | — | — |
| 06 | [Discovery, campaigns and reporting](phases/06-campaigns.md) | Not started | — | — |
| 07 | [Deployment, monitoring and recovery](phases/07-operations.md) | Not started | — | — |
| 08 | [End-to-end qualification and handover](phases/08-pilot.md) | Not started | — | — |

## Phase 00 evidence

These checks were observed on December 10, 2026, on Windows 10 with Docker Desktop 29.8, Node 24.16 and pnpm 10.34.9. Commands are in [local development](../operations/local-development.md).

| Acceptance criterion ([brief](phases/00-foundation.md)) | Command | Observed result |
|---|---|---|
| One command boots local services from a clean checkout | `docker compose down --volumes`, then `pnpm local:up` | Exit 0 in 21 s with images cached (about 77 s including the first image build). postgres healthy, migrate exited 0, api healthy, worker healthy. |
| Readiness checks the database | `GET /v1/health/ready` | 200 with `database.ok=true` and `schema` at `0001_foundation`. Integration tests also observed 503 with the schema dropped, 200 after migrating again, and 503 with the database unreachable, without connection details in the body. |
| Migrations run twice safely | `docker compose run --rm migrate` after boot | First run `"applied":["0001_foundation"]`; second run `"applied":[]`, `"alreadyApplied":["0001_foundation"]`. Integration tests also cover two concurrent runners, an edited migration (refused) and a failing migration (rolled back). |
| Worker heartbeat | `worker_heartbeats` in the local database | `worker-local-1` had 5 beats when checked at a 5 s interval, with the last beat 4.7 s old; the Compose healthcheck passed. An integration test observed at least 3 beats at a 1 s interval through the built entry point. |
| All entry points build | `pnpm build` | Packages, API and worker (`tsc`); web static export (`apps/web/out/index.html`); Android and iOS JavaScript bundles (Hermes, about 1.5 MB each) |
| Lint, format and type checks | `pnpm lint`, `pnpm format:check`, `pnpm typecheck` | All pass |
| Unit tests | `pnpm test` | 27 passed across 4 files |
| Real PostgreSQL integration tests | `pnpm test:integration` against PostgreSQL 17 | 20 passed across 3 files |
| Integration test in CI | GitHub Actions `CI` [run 48619606374](https://github.com/hadibayern8-eng/tornaki/actions/runs/48619606374) on commit `f59d3f3` | All five jobs succeeded. **PostgreSQL integration:** 20 passed against a `postgres:17-alpine` service; migrate run 1 `"applied":["0001_foundation"]`, run 2 `"applied":[]`. **Checks:** format, lint and typecheck passed; 27 unit tests passed. **Build:** web export and mobile bundles. **Compose boot:** api and worker healthy, readiness 200, worker healthcheck passed, second migrate applied nothing. **Security:** audit 0 high, gitleaks found no leaks. The earlier [run 48619277144](https://github.com/hadibayern8-eng/tornaki/actions/runs/48619277144) on `49c6d2c` passed four jobs and failed the secret scan: it flagged the documented synthetic fake-auth example. That exact pattern is now allowlisted in `.gitleaks.toml`. |
| Fake authentication refused outside local and test | Unit and integration tests | Startup exits 1 with `AUTH_MODE=fake` under `APP_ENV=production` and `staging`, and with `APP_ENV` missing. A production API with auth disabled returns 401 for a fake token. |
| Secret and dependency scanning | gitleaks 8.30.1 over Git-visible files; `pnpm audit --prod --audit-level high` | No leaks after two reviewed false positives were allowlisted: one prose line, and the synthetic fake-auth example. Audit: 2 moderate advisories, 0 high (see the handover's known issues). |

Not verified in phase 00 and still pending: native iOS and Android builds, physical devices, and any cloud or provider behavior.

## External qualification

These checks depend on providers, accounts or devices and stay pending until observed. The full list and their owners are in [release readiness](release-readiness.md).

| Gate | State |
|---|---|
| NetCommerce written terms and sandbox tests | Pending: no merchant-specific confirmation on file |
| WhatsApp business verification, templates and live tier | Pending: unverified |
| Cognito Lite proof of concept (four sign-in methods, WhatsApp challenge, MFA recovery) | Pending |
| EU readiness (Article 3 assessment, Article 27 representative) | Pending: no representative appointed |
| Physical-device QR, deep link, push and geofence tests | Pending |
