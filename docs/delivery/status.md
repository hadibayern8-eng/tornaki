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
| 01 | [Identity, tenants and permissions](phases/01-identity.md) | Yes, on `main` | Yes, December 10, 2026, with fake providers: locally and in CI (all five jobs green). Real Cognito, WhatsApp, MFA factor and devices: pending. | [Phase 01 evidence](#phase-01-evidence) |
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

## Owner decisions · December 10, 2026

| Decision | Approved | Recorded in |
|---|---|---|
| 1. Colors: palette and semantic tokens approved without value changes; provisional status removed | Yes | [colors.md](../ux/colors.md); `packages/tokens` (`TOKENS_STATUS = 'approved'`) |
| 2. Languages: English and Arabic at launch with full RTL; French deferred | Yes | [colors.md](../ux/colors.md); [import report C2](import-report.md#conflicts-and-resolutions); `packages/i18n` |
| 3. Cashier permissions: QR issue, payment confirmation, voiding own unsettled sales, reward code verification, within active assignments; nothing managerial, financial or campaign | Yes | [Business flow revision R1](../product/baseline.md#approved-revisions); [roles and permissions](../product/roles-permissions.md) |

Decisions 4 to 6 remain pending ([handover](handover.md#outstanding-decisions-for-the-owner)).

## Phase 01 evidence

Observed on December 10, 2026, on Windows 10 with Docker Desktop, Node 24.16, pnpm 10.34.9 and PostgreSQL 17 (Compose). All providers were the local fakes; no real message, charge or cloud call was possible. Commands are in [local development](../operations/local-development.md).

| Acceptance criterion ([brief](phases/01-identity.md)) or requirement | How | Observed result |
|---|---|---|
| **AUTH-01**: remove a cashier's shop during a shift; next write denied; other assignment works | `apps/api/test/identity.int.test.ts` through the API; and by hand against the Compose stack with the calls in [local development](../operations/local-development.md#identity-demonstration-auth-01) | Integration: shift at Shop 1 → 200. Owner (MFA) revokes → 200. The same session's next shift at Shop 1 → 403 `forbidden`; a second device of the cashier → 403; staff context → 403; the session's selected shop is cleared. Shift at Shop 2 → 200. Second revoke is idempotent, audited once. Compose: 200, `mfa_required`, 200, 200 `revoked`, **403 `forbidden`**, 200. |
| Denial across tenants and shops | Same suite | Owner A on Retailer B: list 403, shop list 403, revoke via B 403, via A 404, and the row stayed active. Manager confined to Shop 1 (Shop 2, Olive Crumb, Retailer B and a missing shop: 403). Cashier B: foreign and missing shops give identical 403 bodies; malformed ID 400. Customer: no staff access. |
| Role escalation | Same suite | Spoofed `x-tornaki-role`, `x-retailer-id`, `x-shop-id`, `x-mfa-verified` headers and body fields ignored (403). Manager denied owner actions. Owner without MFA → `mfa_required`; wrong code 400; owner role cannot be revoked (`owner_transfer_required`); owner gets no cashier duty. Backup code works once. |
| Revoked sessions | Same suite; `services.int.test.ts` | Sign-out ends one session; sign-out-all ends every session and its refresh; a replayed refresh token revokes the session (audited); disabled user denied at once. Access expires after 15 minutes, idle sessions after 7 days, all after 30 days (fake clock). |
| Duplicate verified phone numbers | Same suite; `services.int.test.ts`; `identity-schema.int.test.ts` | Verifying another account's number → 409 `phone_in_use`, holder unchanged, `phone.reassignment_refused` audited. Two accounts confirming one number concurrently → exactly one succeeds. Two concurrent raw inserts → one fails on `verified_phones_active_number_key`. A phone sign-in with a number another account verified → 409 and no account created. |
| Account-linking conflicts and concurrent attempts | Same suite; `services.int.test.ts` | Link with proof → 201, repeat is idempotent, the linked identity signs into the same account. Linking another account's identity → 409, audited. Two accounts linking one identity concurrently → one 201, one 409, one active row. Five concurrent first sign-ins → one account. Linking after 10 minutes → `reauthentication_required`; a stale credential → `stale_credential`. Last identity cannot be unlinked. |
| Invalid or missing provider configuration; no fake fallback | `api.int.test.ts`; `auth.test.ts` | Startup exits 1 for: `AUTH_MODE=fake` in staging/production; `WHATSAPP_MODE=fake` in production; `MFA_MODE=fake` in staging; Cognito missing, without app clients, or with a pool from another region. With a valid Cognito configuration a fake credential gets 401 and the fake and phone endpoints are 404. Disabled mode: 401 and no methods. |
| Sign-in and verification rate limits | `identity.int.test.ts`; `services.int.test.ts` | The 31st sign-in from one address in 10 minutes → 429; another address unaffected. A second send to one number within a minute → 429 with `retryAfterSeconds`. Code attempts count down 4, 3 and lock after 5. |
| Provider failure behavior | `identity.int.test.ts`; `services.int.test.ts`; `jwt.test.ts` | WhatsApp quota → 503 `verification_unavailable` (retry 60 s); rejection → 422; timeout → `uncertain`; timeout after sending → `uncertain` and the code still works. Breaker opens after 5 timeouts, fails fast without calling the fake, recovers after 30 s. Cognito keys unreachable → `identity_provider_unavailable`; cached keys keep working. |
| Cognito ID-token verification | `jwt.test.ts` (locally generated RSA keys, no network) | Valid Google, Apple, Facebook and phone tokens accepted; wrong issuer, audience, token use, expiry, future dates, `none`, HS256, unknown key, wrong key, tampering and malformed tokens rejected; native users and multiple identities refused. |
| English and Arabic sign-in journeys and RTL layout | `pnpm test:e2e` (Playwright, Chromium 1.65; desktop and Pixel 7 viewports) | 8 of 8 passed, twice in a row: English social sign-in through the fake with HttpOnly, Secure, SameSite=Strict cookies (not readable by script); Arabic `dir=rtl` with mirrored header and a left-to-right phone field; WhatsApp code typed in Arabic-Indic digits signs in; Arabic error messages for an invalid number and a wrong code (4 attempts left) and recovery; language switch. The masked number measured in left-to-right order inside the Arabic text. |
| Colors and contrast | Computed from the approved palette | Every pairing used meets its target: text from 5.56:1 (Muted on Disabled) to 16.15:1; control outline 4.92:1, focus ring 13.12:1. |
| New constraints and migration behavior | `identity-schema.int.test.ts`; `api.int.test.ts`; Compose | Constraints enforced: one active role per user and shop, one owner per retailer, owner and shop scope, revocation needs a reason, cross-retailer shop assignment and shift shop rejected, E.164 format and four sign-in methods only. On a populated phase 00 database 0002 applied forward with shops and jobs unchanged, and seeds ran twice. The API is not ready on a 0001-only schema and ready after migrating. Compose from clean volumes: migrate applied 0001 and 0002, the second run applied none (check script passed); readiness `required 0002_identity`. |
| Old-reader compatibility | Phase 00 API built from `f22133d` in a temporary worktree, run against `tornaki_test` migrated to 0002 | Readiness 200 with `required 0001_foundation, applied 0002_identity`; its session route still answered. |
| Builds and static checks | `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` | All passed. Web export includes `/en/sign-in/` and `/ar/sign-in/`; Android and iOS bundles built (about 1.5 MB each). |
| Test totals | `pnpm test`; `pnpm test:integration` | Unit 130 passed (10 files). Integration 83 passed (7 files). |
| Secret scan | gitleaks 8.30.1 on the staged changes | No leaks. |
| CI | GitHub Actions `CI` [run 48651611399](https://github.com/hadibayern8-eng/tornaki/actions/runs/48651611399) on `28eeae8` | All five jobs succeeded. Unit 130 passed; integration 83 passed; Playwright 8 passed; migration check passed in the integration and Compose jobs (2 migrations once, then none); audit 2 moderate, 0 high; gitleaks found no leaks in the full history. The first run, [48651181753](https://github.com/hadibayern8-eng/tornaki/actions/runs/48651181753) on `43b1b65`, passed three jobs and failed two, both on runner setup rather than tests: `playwright install --with-deps` could not find font packages on the Ubuntu 26.04 image, and setup-node's pnpm cache had no store to save in the scan job. Fixed in `28eeae8`. |

**Reviews run in phase 01 scope.**

- **Security** (`/tornaki-security-review`). Finding: an MFA verification stayed valid for the whole 30-day session, including across refreshes. Fixed: owner actions now need an MFA verification less than 12 hours old ([0005](../decisions/0005-identity-sessions-and-phone-verification.md)); a fake-clock test covers it. Accepted residual risks:
  - Code digests are unpeppered SHA-256. Codes live 10 minutes and five attempts, and reading the digests needs database access.
  - Two simultaneous refreshes from one client are treated as a replay and end the session, so clients must refresh one at a time.
  - After a page reload the web screen does not restore the CSRF token until it refreshes.
- **Data** (`/tornaki-data-review`). The migration is additive, with no backfill, money or outbox in this phase. Empty, populated and old-reader paths were exercised as above. Not tested: query plans at seeded volume (DB-01, owned by phase 04). `audit_events.shop_id` has no composite foreign key, by design for an append-only record.
- **UX** (`/tornaki-ux-review`). The web screens were checked in Chromium at desktop and Pixel 7 sizes in English and Arabic. One finding was fixed: the resend countdown could show 61 s when the device clock lags; it is capped at 60. Pending: the mobile screen has not been run on a simulator or a device (type check and bundle build only), and Safari and Firefox were not tested.

Not verified and still pending: a real Cognito pool, hosted or browser and mobile handoff, the WhatsApp custom challenge, real WhatsApp delivery, the real owner MFA factor, physical devices, and any cloud behavior.

## External qualification

These checks depend on providers, accounts or devices and stay pending until observed. The full list and their owners are in [release readiness](release-readiness.md).

| Gate | State |
|---|---|
| NetCommerce written terms and sandbox tests | Pending: no merchant-specific confirmation on file |
| WhatsApp business verification, templates and live tier | Pending: unverified |
| Cognito Lite proof of concept (four sign-in methods, WhatsApp challenge, MFA recovery) | Pending. The API side (token verification, mapping, platform sessions) is built and tested with local keys only. |
| EU readiness (Article 3 assessment, Article 27 representative) | Pending: no representative appointed |
| Physical-device QR, deep link, push and geofence tests | Pending |
