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

### Independent review corrections · December 10, 2026

The owner's independent review of `c4e673c` raised four findings. Each was fixed and re-verified before phase 00 closed.

| Finding | Fix | Observed evidence |
|---|---|---|
| Fake-auth persona lookup on a plain object accepted inherited names. With the old code, `constructor`, `toString` and `__proto__` resolved to truthy values. | Personas are a `Map`. The header must match exactly `Bearer fake-<lower-case-id>` and name a registered persona. Environment guards and disabled mode are unchanged. | New tests cover 7 inherited names (including `constructor`, `toString` and `__proto__`), 13 malformed or unknown headers, and every registered persona. Run against the previous `auth.ts`, all 7 inherited-name tests **failed**. With the fix, `auth.test.ts` passed 32 of 32. |
| Destructive reset and fixture loading relied only on `APP_ENV` | `assertDisposableDatabase` runs before any write. It requires `APP_ENV` local or test, an explicit loopback or Compose host with no `host`, `hostaddr` or `service` override (checked before connecting), and `current_database()` on an allowlist. `seed`, `reset` and the test helper use it; the test helper accepts only `tornaki_test`. | `guard.test.ts`: 9 tests (a managed RDS host, a private IP, a look-alike host, a socket with no host, host and service overrides, staging and production, no connection string), each rejected with **no query issued**. An integration test targeting the server's `postgres` database: reset, seed and the test helper were all rejected; the only SQL sent was `SELECT current_database()`, and a sentinel table survived. |
| Migration CI assumed only `0001_foundation` | `scripts/ci/check-migration-runs.mjs` derives the expected list from `db/migrations`. It requires the first run on a clean database to apply all of them in order, and the second to apply none and report all as already applied. Used by the integration and Compose CI jobs. Checksums, transactions and the advisory lock are unchanged. | A new integration test with an extra temporary migration: a clean database applied both in order, a second run applied none, an incremental run applied only the new one, and the older release reported it as unknown. Local Compose: the check passed on real logs, and failed (exit 1) when given a second-run log as the first. |
| Secret-scan exception broader than needed | The allowlist matches only `Bearer fake-synthetic-(owner-a\|cashier-a\|customer-1)` followed by a delimiter | Fixture scan: the documented personas passed; the persona plus a secret suffix, an unregistered `fake-synthetic-*` value and a JWT were all still flagged. Full history (6 commits): no leaks. |

Local re-run after the fixes: `pnpm local:reset` booted clean; integration 22 passed of 22; lint and type checks passed.

CI on the corrections commit `29caa5e`: [run 48625858935](https://github.com/hadibayern8-eng/tornaki/actions/runs/48625858935) succeeded in all five jobs. Unit tests: 57 passed. Integration tests: 22 passed. The migration check passed in both the integration and Compose jobs. gitleaks found no leaks.

The default local PostgreSQL host port moved from 55432 to 15432. Windows had reserved the range 55356–55455 for Hyper-V/WinNAT, so the Compose stack could not bind 55432.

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
