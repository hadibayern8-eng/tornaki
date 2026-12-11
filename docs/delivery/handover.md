# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 11, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 02 · Retailer signup, verification and subscription: implemented and verified locally with fake providers** (unit, real PostgreSQL integration, Chromium journeys in English and Arabic, Compose boot, old-reader check), **and in CI** on `b49efe2`: [run 48784622866](https://github.com/hadibayern8-eng/tornaki/actions/runs/48784622866), all five jobs green. Stopped at the phase 02 boundary. Phase 03 waits for the owner's explicit authorization. |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 02 builds on `55a084f` (phase 01 corrections, accepted by the independent review). The phase 02 commit SHA is in `git log`. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revisions **R1** (cashier permissions), **R2** (verification documents), **R3** (uncertain renewal payments) and **R4** (shop-manager cashier revocation), recorded in [baseline.md](../product/baseline.md#approved-revisions). The original provenance and hash are unchanged. |
| Owner decisions recorded | 1 to 3 (December 10) and 4 to 7 (December 11) are all closed: [status: owner decisions](status.md#owner-decisions--december-11-2026). The [uncertain-payment proposal](../product/proposals/uncertain-renewal-payment.md) is superseded. |
| Scope completed | Everything in the [phase 02 brief](phases/02-retail.md):<br>• landing page and pricing ([design](../landing/design.md))<br>• market eligibility<br>• registration<br>• business, brand and shop verification with private evidence, review, more-information, rejection, resubmission and moderation<br>• platform staff with MFA, dual control and audit ([0009](../decisions/0009-platform-staff-and-privileged-access.md))<br>• the billing engine: versioned provisional catalog, quotes with expiry, first term at approval, add-ons, shared paid-through dates, stacked extensions, upgrades with unused credit, downgrades, shop removal, cancellation, freezes, failed and uncertain renewals, reconciliation, refunds, compensation, accounting events ([billing](../product/billing.md), [0010](../decisions/0010-billing-engine-and-payment-gateway.md))<br>• invitations and shop switch<br>• manager cashier revocation<br>• English and Arabic dashboard and console |
| Last verified milestone | December 11, 2026: unit 185, integration 148, browser 30 passed; lint, format and type checks passed; Compose from clean volumes ready on `0004_retail_billing`; the phase 01 API served on the new schema. BILL-01 to BILL-04 and the phase acceptance demonstrations: [status: phase 02 evidence](status.md#phase-02-evidence). |
| Demonstration | `pnpm local:up`, then `pnpm --filter @tornaki/web dev -- --port 3001` and the five steps in [local development: retail and billing demonstration](../operations/local-development.md#retail-and-billing-demonstration-phase-02). |
| Module structure | New package `packages/billing` (engine, gateway and accounting ports, fakes). New API folders `retail`, `billing`, `platform`; invitations in `authorization`. Worker billing loop. Domain billing rules, verification policy and platform capabilities. Tokens gain spacing and typography ([0012](../decisions/0012-web-typography-and-spacing-tokens.md)). See [overview](../architecture/overview.md). |
| Migrations | `0004_retail_billing`, forward-only and additive. Tables and constraints: [data and API](../architecture/data-api.md). Existing shops default to `active`; existing retailers get no subscription; no backfill. Checked over a populated 0003 database and from clean volumes; the phase 01 release (`55a084f`) serves on it (`required 0003`). Rollback: deploy the phase 01 images over the newer schema ([0003](../decisions/0003-database-access-and-migrations.md)). 0001 to 0003 were not edited. Nothing is deployed. **A local Compose volume migrated by an earlier work-in-progress build of 0004 must be reset with `pnpm local:reset`.** |
| Fixtures and reset | New seed `0003_synthetic_platform_staff.sql` (reviewers, moderator, finance operator and approver, administrator) and two applicant personas ([local development](../operations/local-development.md#database)). `pnpm local:reset` or `pnpm db:reset`; the safeguards are unchanged. |
| Environment variables | New for the API: `PAYMENT_GATEWAY_MODE`, `LOCAL_GATEWAY_DIR`, `PAYMENT_WEBHOOK_SECRET`, `AUTO_RENEWAL`, `EVIDENCE_STORE_MODE`, `LOCAL_EVIDENCE_DIR`, `MALWARE_SCAN_MODE`, `PUBLIC_WEB_BASE_URL`, `API_PUBLIC_BASE_URL`. New for the worker: `BILLING_INTERVAL_MS`, the gateway variables, `ACCOUNTING_MODE`, `LOCAL_ACCOUNTING_DIR`, `WHATSAPP_NOTICE_MODE`, `LOCAL_NOTICE_DIR`. Only synthetic values exist (Compose, `.env.example`, tests). Definitions: [local development](../operations/local-development.md#environment-variables). |
| Provider modes | All local fakes or disabled:<br>• payment gateway (no NetCommerce adapter)<br>• accounting sink (no Odoo)<br>• WhatsApp billing notices<br>• evidence store (no S3)<br>• malware scanner<br>• identity and MFA as in phase 01<br>No real charge, message, document, provider account or cloud resource exists. |
| Running services, credentials | Only the local Compose stack with the synthetic password and synthetic webhook secret. |
| Next concrete task | 1. The owner reviews phase 02 and answers the questions below.<br>2. With the owner's authorization, run `/tornaki-phase 03`. First file: [phases/03-programs.md](phases/03-programs.md). Phase 03 reuses `entitlementsFor` (publishing blocked while frozen), the `program.publish` route that already authorizes, and contact email verification before the first program goes live. |

### Questions for the owner (non-blocking interpretations)

Implemented conservatively, as listed in [billing: interpretations awaiting confirmation](../product/billing.md#interpretations-awaiting-confirmation). None changes an approved rule. The two financial ones never execute without a finance approver.

1. **Compensation arithmetic (R3, rule 11).** Which base (net renewal charge, before tax?), which unit (exact time or whole days, and in which time zone), and which rounding? Today the exact interval is recorded and a time-proportional amount is suggested; finance proposes and a second person approves.
2. **Refunding a rejected add-on after an upgrade.** Is the split right: cash back to the original payments up to what they paid, and the remainder as noncash credit? Today such refunds wait for finance approval.
3. **Retry timing when an uncertain renewal is confirmed failed late.** Retries stay anchored to the original attempt; an overdue retry runs once, one per pass, never more than two. Confirm.
4. **Initial term when payment comes much later than approval.** The term starts on the approval date, as the business flow states. Confirm this also holds for long delays.
5. **Extending the term while a shop removal is scheduled.** Treated like a pending cancellation (resolve first). Confirm.

Values still owed by finance or advisers: the Lebanese tax rate, a holiday calendar for the two-business-day target, the accepted Lebanese document names, and the legal review of collecting representative IDs.

### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| NetCommerce, Odoo, S3 evidence, malware scanner and the WhatsApp notice channel are fakes only | No real payment, posting, storage or message is possible; automatic renewal is refused outside local and test | [Release readiness](release-readiness.md) finance and verification rows |
| Lebanese document names and legal validity; representative-ID collection | Shown as provisional (`pending_legal_validation`) | Legal advisers before paid launch |
| Evidence retention sweep (90 days after closure) not implemented | Evidence is kept | After legal confirmation ([0011](../decisions/0011-verification-evidence-storage.md)) |
| Licensed merchant photography and display typeface | Hero uses an illustrated composition and system fonts | Owner supplies rights-cleared photos ([landing design](../landing/design.md)) |
| Map search, invitation QR, mobile invitation and shift screens | Manual coordinates; link and user-ID invitations on the web only | Phases 04 and 06 |
| Real Cognito, WhatsApp delivery, owner and staff MFA factor, native devices, Safari and Firefox | Unchanged from phase 01 | [Status: deferred phase 01 requirements](status.md#deferred-phase-01-requirements) |
| `pnpm audit`: 2 moderate `minimatch` advisories through Expo | Build-time tooling only | Technical lead; recheck on the next Expo patch |
| Local PostgreSQL 17 may differ from the managed Launch engine | Possible version mismatch | Phase 07 |

### Outstanding decisions for the owner

No numbered owner decision is open. The non-blocking questions above remain. Phase 03 needs the owner's authorization.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 |
| ~~Row-level security, circuit breaker, sign-in and send limits~~ | Done in 01 |
| ~~Platform staff model, billing engine, evidence storage, typography tokens~~ | Done in 02 ([0009](../decisions/0009-platform-staff-and-privileged-access.md) to [0012](../decisions/0012-web-typography-and-spacing-tokens.md)) |
| Geospatial extension (for example PostGIS) | 06. Phase 02 stores a pin only and needed no geospatial query. |
| Production connection budget | 07 |
| Idempotency replay retention; claim rate-limit thresholds | 04 (billing `idempotency_records` are kept until then) |
| Edge caching of public discovery | 06 |
| IaC tool; help-desk and status-page vendors; mobile release toolchain | 07 |

The Launch, Growth and Scale architecture is unchanged. No Kubernetes, Redis, external pooler or additional service was introduced. No new runtime dependency was added; `@tornaki/billing` is a workspace package.

### Blockers

None for the phase 02 boundary. Paid launch still depends on the external gates in [status](status.md#external-qualification).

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
