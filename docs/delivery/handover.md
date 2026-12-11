# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 11, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 01 · Identity, tenants and permissions: implemented and verified with fake providers, locally and in CI** ([run 48651611399](https://github.com/hadibayern8-eng/tornaki/actions/runs/48651611399), all five jobs green), **plus the December 11 independent-review corrections**: keyed code digests, durable refresh-token replay detection, client refresh coordination with CSRF restore, persistent backup codes and MFA limits, and authorization that holds against concurrent revocation. Evidence: [status: review corrections](status.md#independent-technical-review-corrections--december-11-2026). CI on the corrections: pending at the time of writing. Stopped at the phase 01 boundary. Phase 02 waits for the owner's explicit authorization. |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 01 builds on `f22133d` (phase 00, accepted by the owner's independent review). The phase 01 commit SHA is in `git log`. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revision **R1** (cashier permissions), recorded separately from the imported original in [baseline.md](../product/baseline.md#approved-revisions). |
| Owner decisions recorded | 1 (colors approved), 2 (English and Arabic with full RTL; French deferred) and 3 (cashier permissions) are closed: [status: owner decisions](status.md#owner-decisions--december-10-2026). |
| Scope completed | Everything in the [phase 01 brief](phases/01-identity.md):<br>• canonical users and provider issuer/subject mappings<br>• verified, normalized phone numbers, unique among active identities in PostgreSQL<br>• account linking with proof of control of both identities<br>• owner, manager and cashier assignments<br>• server-side tenant and shop guards (deny by default)<br>• revocable sessions<br>• MFA and recovery adapter contracts<br>• synthetic personas<br>• Cognito ID-token adapter behind explicit configuration<br>• English and Arabic sign-in screens (web and mobile) with RTL<br>• sign-in and verification-send rate limits<br>• worker housekeeping<br>Decisions: [0005](../decisions/0005-identity-sessions-and-phone-verification.md) identity and sessions, [0006](../decisions/0006-tenant-isolation.md) tenant isolation (no RLS at Launch), [0007](../decisions/0007-provider-failure-handling.md) circuit breakers, [0008](../decisions/0008-abuse-rate-limits.md) rate-limit thresholds. [0004](../decisions/0004-testing-and-quality-tooling.md) updated: Playwright adopted; React Native Testing Library moved to phase 04. |
| Last verified milestone | Phase 01 acceptance observed locally and in CI on `28eeae8` (unit 130, integration 83, browser 8). The review corrections were then observed locally on December 11: unit 165, integration 112, browser 18, all passed; lint and type checks passed; a negative control (old behavior restored) failed 4 of the new tests; Compose and old-reader checks passed. Details: [status: phase 01 evidence](status.md#phase-01-evidence) and [review corrections](status.md#independent-technical-review-corrections--december-11-2026). |
| Demonstration | `pnpm local:up`, then the five calls in [local development: identity demonstration](../operations/local-development.md#identity-demonstration-auth-01). Sign-in screens: `pnpm --filter @tornaki/web dev -- --port 3001`, then open `http://localhost:3001/en/sign-in/` or `/ar/sign-in/`. Use a social persona, or the phone `+1 202 555 0101` with the code from the `codes` volume. |
| Module structure | API folders under `apps/api/src`:<br>• `auth`: providers, sessions, guard, MFA contracts<br>• `identity`: users, identities, phones<br>• `authorization`: scope, assignments, shifts<br>• shared rate limits and audit<br>New packages: `packages/domain` (phone normalization, capability policy) and `packages/i18n` (EN/AR catalogs). See [overview](../architecture/overview.md). |
| Migrations | `0002_identity` and `0003_auth_hardening`, applied in local and test databases only. Both forward-only and additive: a phase 00 release serves on 0002, and the pre-correction phase 01 release (`4293215`) serves on 0003 (both verified). `0002_identity.sql` was not edited. Readiness now requires `0003_auth_hardening`. Tables and constraints: [data and API](../architecture/data-api.md). No backfill: challenges written before 0003 cannot be confirmed (users request a new code), and sessions rotated before 0003 keep their previous-digest check. Rollback deploys compatible code over the newer schema ([0003](../decisions/0003-database-access-and-migrations.md)). Nothing is deployed. |
| Fixtures and reset | Retailers A and B as before, plus seven synthetic users with roles, one phone-only account and three personas without accounts ([local development](../operations/local-development.md#database)). Reset with `pnpm local:reset`, or `pnpm db:reset` against a permitted local database; the phase 00 safeguards are unchanged. |
| Environment variables | New for the API: `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_IDS`, `WHATSAPP_MODE`, `LOCAL_CODE_SINK_DIR`, `MFA_MODE`, `CORS_ORIGINS`, `TRUST_PROXY_HOPS`; `AUTH_MODE` gains `cognito`. Added December 11: `VERIFICATION_CODE_KEYS`, required unless `WHATSAPP_MODE=disabled`. Only synthetic values exist (Compose, `.env.example`, tests); a real value per stage belongs in the secrets manager. Worker: `HOUSEKEEPING_INTERVAL_MS`. Clients: `NEXT_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_API_BASE_URL`. All are defined in [local development](../operations/local-development.md#environment-variables). |
| Provider modes | Identity: fake (local and test), Cognito (configured and unit-tested with local keys; never contacted), or disabled. WhatsApp: fake code sink (fictional +1 202 555 01xx numbers only) or disabled. MFA and recovery: fake or disabled; disabled denies owner actions. Email: unchanged. No real provider accounts, credentials, messages or charges exist. |
| Running services, credentials | Only the local Compose stack, with the synthetic password `tornaki_local_only`. No cloud resources exist. |
| Next concrete task | 0. Confirm the CI run on the corrections commit is green and record it in [status](status.md#independent-technical-review-corrections--december-11-2026).<br>1. The owner answers decisions 4 to 6 below and authorizes phase 02.<br>2. Then run `/tornaki-phase 02`. First file to open: [phases/02-retail.md](phases/02-retail.md). Phase 02 grants assignments through manager invitations, reusing `AuthorizationService` and the `cashier.invite` capability. |

### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| Real Cognito pool, hosted and mobile handoff, WhatsApp custom-challenge functions, real WhatsApp delivery and the owner MFA factor are not built or observed | Social and phone sign-in work only with the local fakes. With `AUTH_MODE=cognito` the web and mobile buttons show "not configured". | Cognito proof of concept ([release readiness](release-readiness.md)); the challenge functions must call the platform's send limits ([0008](../decisions/0008-abuse-rate-limits.md)) |
| The mobile sign-in screen has not run on a simulator or device | Checked by type checking and the bundle build only | Phase 04 adds React Native component tests and Maestro; device checks in phase 07/08 |
| Deferred phase 01 requirements: platform staff roles (reviewer, support, finance), OpenAPI and generated clients, account merging with redemption reconciliation, Cognito client integration and real-provider qualification, real WhatsApp delivery, the owner MFA factor, native mobile and physical-device tests | None is implemented or verified. Merging two accounts is refused; platform staff have no console; clients use the zod contracts. | Tracked one by one in [status: deferred phase 01 requirements](status.md#deferred-phase-01-requirements). Platform staff roles are a prerequisite for their phase 02 operations. |
| A refresh response lost after the API rotated ends that session on that device or browser | The user signs in again. The client detects the case and makes the API revoke the orphaned session; it never loops. | Accepted: a grace period would weaken replay protection ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5) |
| Browsers without the Web Locks API coordinate refreshes only within a tab | Two such tabs refreshing at the same moment end the session (safe failure) | All current evergreen browsers support it; Safari and Firefox are not tested yet (phase 07) |
| If the mobile secure store fails to save rotated tokens, the next launch presents a retired token | That session ends; the user signs in again | Device testing (phases 07 and 08) |
| `pnpm audit`: 2 moderate `minimatch` advisories through Expo | Build-time tooling only | Technical lead; recheck on the next Expo patch |
| Local PostgreSQL 17 may differ from the managed Launch engine | Possible version mismatch | Phase 07 |
| The landing page is not implemented | None; its design note stays exploratory and its concept image is still pending | Phase 02, after owner decision 6 |

### Outstanding decisions for the owner

Business rules default to the business flow until these are answered. Sources are in the [import report](import-report.md#conflicts-and-resolutions). Decisions 1 to 3 were closed on December 10, 2026 ([status](status.md#owner-decisions--december-10-2026)).

4. **Business-verification papers.** Recommendation: decide the accepted official papers before [phase 02](phases/02-retail.md). The business flow leaves this open.
5. **Uncertain automatic renewal (P1).** No decision has been made. A [proposal](../product/proposals/uncertain-renewal-payment.md) covers entitlements while pending, the maximum period, late confirmation, duplicate-charge prevention, notifications, and finance escalation and audit. Needed before phase 02 ships automatic renewal.
6. **Landing page.** The [visual direction](../landing/design.md) is exploratory. Upload `docs/landing/landing-concept.png`, and approve the direction and copy before the landing page is built in phase 02.
7. **New, from phase 01: may a shop manager revoke a cashier's assignment at their own shop?** The business flow lets managers invite cashiers to their shop but does not say who may remove them. Until decided, only the retailer owner revokes, with MFA (deny by default; [roles and permissions](../product/roles-permissions.md#capabilities-as-implemented)). This does not block phase 02.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 |
| ~~PostgreSQL row-level security; runtime provider circuit breaker; sign-in and send rate-limit thresholds~~ | Done in 01 ([0006](../decisions/0006-tenant-isolation.md), [0007](../decisions/0007-provider-failure-handling.md), [0008](../decisions/0008-abuse-rate-limits.md)) |
| Production connection budget | 07 |
| Geospatial extension (for example PostGIS) | 02 or 06 |
| Idempotency replay retention; claim rate-limit thresholds | 04 |
| Edge caching of public discovery | 06 |
| IaC tool; help-desk and status-page vendors; mobile release toolchain | 07 (the toolchain must be chosen before the first store release) |

The Launch, Growth and Scale architecture is unchanged. No Kubernetes, Redis, sharding, external connection pooler or additional services were introduced. New dependencies, each justified in an ADR: `libphonenumber-js` (0005), `expo-secure-store` (0005), `@playwright/test` (0004).

### Blockers

None for the phase 01 boundary. Phase 02 needs decisions 4, 5 and 6 and the owner's authorization. Later phases depend on the external gates in [status](status.md#external-qualification).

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
