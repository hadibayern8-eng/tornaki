# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 12, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 03 · Programs, entitlements and loyalty ledger**: implemented, and verified locally with fake providers. That covers unit tests, real PostgreSQL integration with a fake clock, the built API and Chromium journeys in English and Arabic ([status: phase 03 evidence](status.md#phase-03-evidence)). Stopped at the phase 03 boundary. **Phase 04 waits for a new independent Git review and the owner's explicit authorization.** Phase 02 is closed ([closure](status.md#phase-02-closure--december-11-2026); CI [run 48880988096](https://github.com/hadibayern8-eng/tornaki/actions/runs/48880988096) on `b1d95c7`, green). |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 02 closure: `b1d95c7`. Phase 03 is `33b111c`. Its CI run [48953589114](https://github.com/hadibayern8-eng/tornaki/actions/runs/48953589114) failed the build job: the web journeys' workspace packages were not declared on the web app. The fix is `bc96737`, green in CI ([run 48954189715](https://github.com/hadibayern8-eng/tornaki/actions/runs/48954189715), all five jobs). The evidence is the commit after it. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revisions **R1** to **R10**, recorded in [baseline.md](../product/baseline.md#approved-revisions). Phase 03 changes no business rule. |
| Owner decisions recorded | 1 to 13, all closed: [status: owner decisions](status.md#owner-decisions--december-11-2026). |
| Scope completed | The [phase 03 brief](phases/03-programs.md) and the owner's phase 03 instructions:<br>• programs with one retailer and brand, verified participating shops, zone and local cutoff, stamps or threshold points, spend currency, item or discount reward, sharing or exclusive, return policy, terms preview<br>• manager drafts and owner-only publication with MFA, after contact email, mobile, business, brand and shop verification<br>• effective-entitlement and paid-coverage limits, including shop removals<br>• content corrections and live extension as versions; immutability enforced by the database<br>• the ledger foundation: append-only entries, transactional derived progress, one completion and reward per customer and program, reversals, adjustments and reconciliation<br>• the sharing/exclusive selection engine and preview<br>• the retailer dashboard (English and Arabic) and mobile cashier tiles<br>Excluded, as the brief requires: QR issuance, claims, settlement, returns processing, collection, complaints, wallet, campaigns, discovery. |
| Last verified milestone | December 12, 2026, locally and in CI ([run 48954189715](https://github.com/hadibayern8-eng/tornaki/actions/runs/48954189715), all five jobs green). Unit 254; integration 198; browser 40 passed and 4 skipped; format, lint, type check and builds passed. Details: [status](status.md#phase-03-evidence). |
| Demonstration | `pnpm local:up`, then `pnpm --filter @tornaki/web dev -- --port 3001`. Follow the phase 02 demonstration, then [local development: programs demonstration](../operations/local-development.md#programs-demonstration-phase-03). The ledger is exercised by `apps/api/test/programs.int.test.ts`; no route grants credit. |
| Module structure | `packages/domain/src/programs/` holds pure terms, window, lifecycle, coverage, extension, earning, selection, zones and spend; it is also exported as `@tornaki/domain/programs`. `apps/api/src/loyalty/` holds `programs.service.ts`, `ledger.ts`, `cashier.service.ts`, `contact-email.service.ts`, `program-rows.ts` and `programs.controller.ts`. The web adds `components/dashboard/programs.tsx`; mobile adds `src/cashier-tiles.ts` and `src/CashierTiles.tsx`. Design: [0014](../decisions/0014-programs-and-loyalty-ledger.md). No new package. |
| Migrations | **`0006_programs_ledger`**, forward-only and additive; 0001 to 0005 untouched. It was tested on an empty database and over a populated 0005 database (no row changed, the rerun was a no-op, phase 02 writes were still accepted). Readiness requires 0006. **Rollback:** deploy `b1d95c7`; it requires 0005, accepts 0006 and ignores the new tables. That release's API was not run against 0006. Nothing is deployed. |
| Fixtures and reset | No new seed. Tests make Retailer A verified and paid in-process through the billing engine and the fake gateway. `pnpm local:reset` or `pnpm db:reset`. |
| Environment variables | API: `EMAIL_MODE` and `LOCAL_MAILBOX_DIR` (contact-email codes; `local` needs `VERIFICATION_CODE_KEYS`). Compose mounts the shared `mailbox` volume into the API. [Local development](../operations/local-development.md#environment-variables). |
| Provider modes | All local fakes or disabled, as in phase 02. Contact-email codes go to the local mailbox; there is no real email provider. No real charge, message, document, provider account or cloud resource exists. |
| Running services, credentials | Only the local Compose stack with synthetic secrets. |
| Next concrete task | 1. Independent Git review of phase 03.<br>2. With the owner's authorization, run `/tornaki-phase 04`. Open [phases/04-checkout.md](phases/04-checkout.md) first. Phase 04 creates sales, checks the customer's choice against `selectPrograms`, and calls `recordEarning` inside the claim transaction. |

### Questions for the owner

No owner question is open. The mixed-payment funding split was approved as decision 13 (revision R10).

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
| **Pre-existing phase 02 defect:** `pg` returns `date` columns as `Date` objects; `approveBankTransfer` builds `${transfer.value_date}T00:00:00.000Z`, which is invalid, so an approved bank transfer's value date is ignored and its capture time falls back to the approval time | A bank-transfer renewal or initial term would start at approval rather than at the value date | Owner and finance: confirm the intended capture time; then a one-line fix using `localDateText` (`@tornaki/db`) and a test. Not changed in phase 03 (billing logic is out of scope) |
| Cashier tiles not observed on iOS or Android devices or simulators; React Native component tests not yet adopted | Rendering is checked only through tested view logic | Phase 04 (React Native Testing Library and Maestro, [0004](../decisions/0004-testing-and-quality-tooling.md)); devices in phase 07 |
| Contact-email codes use the local mailbox only | No real email verification possible | SES adapter before the first real program ([release readiness](release-readiness.md)) |
| Program drafts have no idempotency key | A double submit creates two drafts | Harmless; revisit if drafts gain side effects |
| A refund left `submitted` by a crash during its provider call is not swept | Finance sees it in the console; the provider call is idempotent by refund ID | **Production release blocker** for real payments: [release readiness](release-readiness.md#production-release-blockers). Built on the qualified provider's refund idempotency and lookup |

### Outstanding decisions for the owner

No numbered owner decision is open. Phase 04 needs a new independent review and the owner's authorization.

One question is raised, non-blocking: **the capture time of a bank-transfer payment.** The phase 02 code intends the bank's value date (when earlier than approval), but the defect above makes it the approval time. Which should start a term?

### Technical choices to settle by ADR during implementation

These are not owner decisions. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 |
| ~~Row-level security, circuit breaker, sign-in and send limits~~ | Done in 01 |
| ~~Platform staff model, billing engine, evidence storage, typography tokens; billing corrections~~ | Done in 02 ([0009](../decisions/0009-platform-staff-and-privileged-access.md) to [0013](../decisions/0013-billing-corrections.md)) |
| ~~Programs, versions and ledger foundation~~ | Done in 03 ([0014](../decisions/0014-programs-and-loyalty-ledger.md)) |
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
