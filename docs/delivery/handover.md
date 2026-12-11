# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 11, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 02 · Retailer signup, verification and subscription**, with the **independent-review corrections and owner decisions 8 to 12** implemented and verified locally with fake providers (unit, real PostgreSQL integration, Chromium journeys in English and Arabic, migration upgrade, old-reader and old-behavior checks). **And in CI** on `b17e6ad`: [run 48835989252](https://github.com/hadibayern8-eng/tornaki/actions/runs/48835989252), all five jobs green ([status](status.md#independent-review-corrections--december-11-2026-phase-02)).<br>**Then a landing-page-only visual refinement**, requested by the owner. It covers the photographic hero, self-hosted editorial typography and tactile feature cards ([design](../landing/design.md#visual-refinement--december-11-2026), [0012](../decisions/0012-web-typography-and-spacing-tokens.md); [evidence](status.md#landing-visual-refinement--december-11-2026-phase-02)). Billing and decision 13 are untouched. Stopped at the phase 02 boundary for the owner's independent visual and technical review. Phase 03 waits for the owner's explicit authorization. |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 02 is `b49efe2` (evidence `76bf013`); the corrections are `b17e6ad`, and their CI evidence is `372b800`. The landing refinement is `5b2920e`, green in CI ([run 48852738869](https://github.com/hadibayern8-eng/tornaki/actions/runs/48852738869), all five jobs; unit 211, integration 173, Playwright 38). Its evidence is `baa440f` (CI green). The owner then chose to show the photograph in Arabic and asked for a curved underline. That follow-up is the commit titled "feat: phase 02 landing Arabic hero photograph and curved underline" ([status](status.md#landing-visual-refinement--december-11-2026-phase-02)). |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revisions **R1** to **R4**, and **R5** to **R9** (December 11: R5 initial term from the payment date, a deliberate policy change; R6 compensation; R7 refunds by funding source; R8 retry decisions; R9 extension with a scheduled shop removal), recorded in [baseline.md](../product/baseline.md#approved-revisions). The original provenance and hash are unchanged. |
| Owner decisions recorded | 1 to 3 (December 10) and 4 to 12 (December 11) are all closed: [status: owner decisions](status.md#owner-decisions--december-11-2026). |
| Scope completed | Everything in the [phase 02 brief](phases/02-retail.md):<br>• landing page and pricing ([design](../landing/design.md))<br>• market eligibility<br>• registration<br>• business, brand and shop verification with private evidence, review, more-information, rejection, resubmission and moderation<br>• platform staff with MFA, dual control and audit ([0009](../decisions/0009-platform-staff-and-privileged-access.md))<br>• the billing engine: versioned provisional catalog, quotes with expiry, first term from the confirmed payment (R5), add-ons, shared paid-through dates, stacked extensions, upgrades with unused credit, downgrades, shop removal, cancellation, freezes, failed and uncertain renewals, reconciliation, refunds by funding source (R7), compensation by formula (R6), durable retries (R8), extension with a scheduled removal (R9), time-aware entitlement, accounting events ([billing](../product/billing.md), [0010](../decisions/0010-billing-engine-and-payment-gateway.md))<br>• invitations and shop switch<br>• manager cashier revocation<br>• English and Arabic dashboard and console |
| Last verified milestone | December 11, 2026, landing refinement and the Arabic photograph and curved-underline follow-up (local Chromium): landing journeys 19 passed and 1 skipped (capture, desktop project only); rendered fonts per role checked in both languages; 320 px without overflow in both languages; no request to another origin; format, lint, type check, token and i18n units, and the static export all passed ([status](status.md#landing-visual-refinement--december-11-2026-phase-02)). Earlier, the corrections: unit 210, integration 173, browser 30 passed; format, lint, type check and build passed; 0005 upgraded the local database and reran as a no-op; the `b49efe2` release served on it; the 7-probe old-behavior suite failed on `76bf013` and passed on the corrections. Details: [status](status.md#independent-review-corrections--december-11-2026-phase-02). |
| Demonstration | `pnpm local:up`, then `pnpm --filter @tornaki/web dev -- --port 3001` and the five steps in [local development: retail and billing demonstration](../operations/local-development.md#retail-and-billing-demonstration-phase-02). |
| Module structure | As in phase 02, plus: `packages/billing` gains `quotes.ts` (split from `subscriptions.ts`), `effective.ts` and `funding.ts`; `packages/domain/src/billing` gains `effective.ts`, `compensation.ts` and `funding.ts`; the API gains `retail/verification.service.ts` (split from `RetailService`); the web gains `subscription-quote.tsx` and `admin-finance.tsx`. Design: [0013](../decisions/0013-billing-corrections.md). |
| Migrations | `0004_retail_billing` and now **`0005_billing_corrections`**, forward-only; 0001 to 0004 untouched. Tables, backfill and checks: [data and API](../architecture/data-api.md). Checked over a populated 0004 database, on the local Compose volume (applied once, then none) and with the `b49efe2` release reading it. Rollback: deploy `b49efe2` over 0005, within the limits in [status](status.md#independent-review-corrections--december-11-2026-phase-02); prefer rolling forward once corrected refunds or retries exist. Nothing is deployed. |
| Fixtures and reset | New seed `0003_synthetic_platform_staff.sql` (reviewers, moderator, finance operator and approver, administrator) and two applicant personas ([local development](../operations/local-development.md#database)). `pnpm local:reset` or `pnpm db:reset`; the safeguards are unchanged. |
| Environment variables | New for the API: `PAYMENT_GATEWAY_MODE`, `LOCAL_GATEWAY_DIR`, `PAYMENT_WEBHOOK_SECRET`, `AUTO_RENEWAL`, `EVIDENCE_STORE_MODE`, `LOCAL_EVIDENCE_DIR`, `MALWARE_SCAN_MODE`, `PUBLIC_WEB_BASE_URL`, `API_PUBLIC_BASE_URL`. New for the worker: `BILLING_INTERVAL_MS`, the gateway variables, `ACCOUNTING_MODE`, `LOCAL_ACCOUNTING_DIR`, `WHATSAPP_NOTICE_MODE`, `LOCAL_NOTICE_DIR`. Only synthetic values exist (Compose, `.env.example`, tests). Definitions: [local development](../operations/local-development.md#environment-variables). |
| Provider modes | All local fakes or disabled:<br>• payment gateway (no NetCommerce adapter)<br>• accounting sink (no Odoo)<br>• WhatsApp billing notices<br>• evidence store (no S3)<br>• malware scanner<br>• identity and MFA as in phase 01<br>No real charge, message, document, provider account or cloud resource exists. |
| Running services, credentials | Only the local Compose stack with the synthetic password and synthetic webhook secret. |
| Next concrete task | 1. The owner reviews the landing refinement: compare `docs/landing/screenshots/refinement/*-fold.png` with [the concept](../landing/landing-concept.png). The Arabic page now shows the same photograph (owner's choice A).<br>2. The owner reviews the corrections and answers the question below (non-blocking).<br>3. With the owner's authorization, run `/tornaki-phase 03`. First file: [phases/03-programs.md](phases/03-programs.md). Phase 03 must take benefits from `loadEffectiveEntitlement` (with a shop ID for shop coverage), never from `subscriptions.status`; the `program.publish` route already uses it; contact email verification comes before the first program goes live. |

### Questions for the owner

The five interpretations listed at the previous handover are closed by owner decisions 8 to 12 (revisions R5 to R9; [status](status.md#owner-decisions--december-11-2026)). One technical default touches money and is raised for the owner's confirmation; it does not block anything, because every refund it affects needs two finance people:

1. **How a mixed invoice's value is split between its shops (revision R7).** When one invoice is paid partly with account credit and partly by card, each shop's share of credit and of cash is today **in proportion to its line balance** (largest remainder; unused credit first stays with its own shop, as the business flow requires). The alternative is **credit first to the earliest lines** (or to the base plan), cash after. Impact: only on the cash and credit mix returned when one shop of a mixed invoice is rejected; totals are identical. Options: keep proportional (current), or credit-first. A change would be one pure function (`allocateFunding`) and needs no migration for invoices not yet refunded.

Values still owed by finance or advisers: the Lebanese tax rate, a holiday calendar for the two-business-day target, the accepted Lebanese document names, and the legal review of collecting representative IDs.

### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| NetCommerce, Odoo, S3 evidence, malware scanner and the WhatsApp notice channel are fakes only | No real payment, posting, storage or message is possible; automatic renewal is refused outside local and test | [Release readiness](release-readiness.md) finance and verification rows |
| Lebanese document names and legal validity; representative-ID collection | Shown as provisional (`pending_legal_validation`) | Legal advisers before paid launch |
| Evidence retention sweep (90 days after closure) not implemented | Evidence is kept | After legal confirmation ([0011](../decisions/0011-verification-evidence-storage.md)) |
| Landing imagery is AI-generated, and its usage terms are not yet reviewed. The hero photograph's phone lettering is English on the Arabic page too (owner's choice). | Both heroes show the captioned generated image. All meaningful text is localized HTML. | Owner: review the terms or supply licensed photography; optionally supply a neutral or Arabic hero asset ([landing design](../landing/design.md#remaining-asset-needs)) |
| Public-site fonts (OFL, self-hosted) tested in Chromium only | Arabic shaping on Safari, iOS and Android is unobserved | Phase 07 device checks |
| Map search, invitation QR, mobile invitation and shift screens | Manual coordinates; link and user-ID invitations on the web only | Phases 04 and 06 |
| Real Cognito, WhatsApp delivery, owner and staff MFA factor, native devices, Safari and Firefox | Unchanged from phase 01 | [Status: deferred phase 01 requirements](status.md#deferred-phase-01-requirements) |
| `pnpm audit`: 2 moderate `minimatch` advisories through Expo | Build-time tooling only | Technical lead; recheck on the next Expo patch |
| Local PostgreSQL 17 may differ from the managed Launch engine | Possible version mismatch | Phase 07 |
| Invoice references wrap on narrow screens | Cosmetic | UX pass in phase 04 |
| A refund left `submitted` by a crash during its provider call is not swept | Finance sees it in the console; the provider call is idempotent by refund ID | Add a refund recovery sweep before NetCommerce qualification |

### Outstanding decisions for the owner

No numbered owner decision is open. The one non-blocking question above remains. Phase 03 needs the owner's authorization.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 |
| ~~Row-level security, circuit breaker, sign-in and send limits~~ | Done in 01 |
| ~~Platform staff model, billing engine, evidence storage, typography tokens; billing corrections~~ | Done in 02 ([0009](../decisions/0009-platform-staff-and-privileged-access.md) to [0013](../decisions/0013-billing-corrections.md)) |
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
