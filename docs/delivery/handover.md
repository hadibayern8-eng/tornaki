# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 12, 2026

| Item | Value |
|---|---|
| Active phase | **Implementation phase 03 · Programs, entitlements and loyalty ledger**, with the **independent-review corrections and owner decision 14** applied. Implemented and verified locally with fake providers ([status: review corrections](status.md#phase-03-independent-review-corrections--december-12-2026)). **Final technical acceptance of phase 03 is pending a new independent Git review.** Stopped at the phase 03 boundary: **phase 04 waits for that review and the owner's explicit authorization.** |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 03: `33b111c`, build fix `bc96737`, evidence `8195093` (reviewed; CI [run 48954630743](https://github.com/hadibayern8-eng/tornaki/actions/runs/48954630743) green). The corrections are `de4b058`, green in CI ([run 48981279170](https://github.com/hadibayern8-eng/tornaki/actions/runs/48981279170), all five jobs); this evidence is the commit after it. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revisions **R1** to **R11** ([baseline](../product/baseline.md#approved-revisions)). R11 (decision 14) dates bank-transfer terms at the cleared-funds value date. |
| Owner decisions recorded | 1 to 14 closed; **15 open** ([status: owner decisions](status.md#owner-decisions--december-12-2026)). |
| Scope completed in this session | Decision 14 (R11) and every review finding: historical entitlement at the purchase instant; the program version in force at the purchase instant and publication boundaries, with stronger guards; the three Basic templates (Visit card added, stamp card's qualifying item) with the template step in the builder and tile input metadata; bigint ledger capacity bounded to exact integers; stored original results; extension coverage across every shop; contact-email lock order; reconciliation-case approval lock order; key-rotation overlap. Design: [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md). Excluded, as instructed: QR issuance, claims, checkout, outage receipts, returns and collection, wallet, campaigns, advanced templates, real providers. |
| Last verified milestone | December 12, 2026, locally: unit 273; integration 244; browser 40 passed, 4 skipped; format, lint, type check, builds; Compose upgrade to 0007; the previous release on the new schema; a negative-control probe failing on `8195093` and passing now. CI: [run 48981279170](https://github.com/hadibayern8-eng/tornaki/actions/runs/48981279170) on `de4b058`, all five jobs green. |
| Demonstration | `pnpm local:up`, then `pnpm --filter @tornaki/web dev -- --port 3001`. Follow [local development: programs demonstration](../operations/local-development.md#programs-demonstration-phase-03): **New program** now starts with the three template cards. The ledger, history and bank-transfer behaviors are exercised by `apps/api/test/ledger-integrity.int.test.ts`, `apps/api/test/templates.int.test.ts`, `packages/billing/test/history.int.test.ts` and `packages/billing/test/bank-transfer.int.test.ts`; no route grants credit. |
| Module structure | Pure rules: `packages/domain/src/programs/` (adds `templates.ts`, `versions.ts`) and `packages/domain/src/billing/` (adds `history.ts`, `bank.ts`). Billing: `packages/billing/src/history.ts` (`loadHistoricalEntitlement`). API: `apps/api/src/loyalty/program-versions.ts` (`resolveProgramVersionAt`) and the rewritten `ledger.ts`. Web: `components/dashboard/programs/` (model, template picker, form, terms preview, detail with extension, correction and version history, contact card) replaces the single 1,051-line file. No new package or dependency. |
| Migrations | **`0007_loyalty_integrity`**, forward-only; 0001 to 0006 untouched. Market time zones; history guards on billing facts; the `visits` mechanic, `min_spend_minor`, `qualifying_item`; stronger program-shop, version and truncate guards; bigint ledger columns; `ledger_operations`. No backfill of facts that were never recorded. Readiness requires 0007. **Rollback:** `8195093` runs on 0007 (its API passed its journeys) but misreads Visit-card programs, stores no results and dates bank transfers at approval; roll forward once a Visit card or real ledger use exists ([status](status.md#phase-03-independent-review-corrections--december-12-2026)). Nothing is deployed. |
| Fixtures and reset | No new seed. Tests build verified, paid retailers in-process with the billing engine and the fake gateway. `pnpm local:reset` or `pnpm db:reset`. |
| Environment variables | No new variable. The bank time zone is data (`markets.time_zone`). [Local development](../operations/local-development.md#environment-variables). |
| Provider modes | All local fakes or disabled. Bank transfers are recorded by finance users only; no bank integration exists. No real charge, message, document or cloud resource. |
| Running services, credentials | Only the local Compose stack with synthetic secrets. |
| Next concrete task | 1. Owner decision 15 (below); optionally confirm the visit minimum reading.<br>2. A new independent Git review of phase 03.<br>3. With the owner's authorization, `/tornaki-phase 04`: open [phases/04-checkout.md](phases/04-checkout.md) and [0015: how phase 04 uses this](../decisions/0015-historical-entitlement-and-ledger-integrity.md#how-phase-04-uses-this). Claims check the customer's selection with `resolveProgramVersionAt` and `selectPrograms`, then call `recordEarning` with the purchase instant inside the claim transaction, after authorizing the actor, and roll back on any `LedgerRefusal`. |

### Questions for the owner

1. **Decision 15 (open, non-blocking): what "captured on the original renewal date" means in R3.** Since the phase 02 closure, an original automatic renewal attempt captured within 72 hours of when the platform *made* the attempt counts as on time: the term keeps the renewal date R, and the time without benefits is compensated. This is a material reading, not only a clarification. Options:
   - **A (current behavior, recommended):** on time if captured at or before R, or (original attempt only) within 72 hours of the attempt. A late worker is the platform's delay: the shared renewal date is kept and unavailable time is compensated (R6).
   - **B (literal):** on time only if captured on the renewal date itself (before R, or the same local calendar day in the market zone). Later captures start a new term at the capture; nothing is compensated for a late worker, but the renewal date moves.
   - **C:** on time if captured within the 72-hour grace measured from R (not from the attempt). A worker more than 72 hours late makes the payment late: new term from the capture, no compensation.
   In all three the grace stays anchored to R, a late confirmation never moves the capture time, and a genuinely late payment gets a full term. The code keeps A until you decide.
2. **Visit card minimum (confirmation).** "Five qualifying transactions above a published minimum" is implemented as *at least* the minimum (spending exactly $5 counts), shown in the terms as "at least $5". Confirm, or choose *strictly more than*.

Values still owed by finance or advisers: the Lebanese tax rate, a holiday calendar for the two-business-day target, the accepted Lebanese document names, the legal review of collecting representative IDs, and validation of the bank value-date convention and approval-delay compensation (R11).

### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| NetCommerce, Odoo, S3 evidence, malware scanner, the WhatsApp notice channel and any bank integration are fakes or manual only | No real payment, posting, storage, message or bank feed; automatic renewal is refused outside local and test | [Release readiness](release-readiness.md) finance and verification rows |
| Bank value-date convention (00:00 local in the market zone) and approval-delay compensation suggestions | Implemented per R11; not yet validated with finance and the bank | Finance before paid launch ([release readiness](release-readiness.md)) |
| Ledger entries written before 0007 have no stored original result | A retry of one is refused (`original_result_unavailable`); only local databases hold such entries | None needed before production; recheck if any 0006 data is ever promoted |
| Lebanese document names and legal validity; representative-ID collection | Shown as provisional (`pending_legal_validation`) | Legal advisers before paid launch |
| Evidence retention sweep (90 days after closure) not implemented | Evidence is kept | After legal confirmation ([0011](../decisions/0011-verification-evidence-storage.md)) |
| Landing imagery is AI-generated, and its usage terms are not yet reviewed | Both heroes show the captioned generated image | Owner ([landing design](../landing/design.md#remaining-asset-needs)) |
| Public-site fonts and the dashboard tested in Chromium only | Safari, Firefox, iOS and Android rendering unobserved | Phase 07 device checks |
| Map search, invitation QR, mobile invitation and shift screens | Manual coordinates; link and user-ID invitations on the web only | Phases 04 and 06 |
| Real Cognito, WhatsApp delivery, owner and staff MFA factor, native devices | Unchanged from phase 01 | [Status: deferred phase 01 requirements](status.md#deferred-phase-01-requirements) |
| `pnpm audit`: 2 moderate `minimatch` advisories through Expo | Build-time tooling only | Technical lead; recheck on the next Expo patch |
| Local PostgreSQL 17 may differ from the managed Launch engine | Possible version mismatch | Phase 07 |
| Invoice references wrap on narrow screens; the terms preview shows "Reward: ." before a reward is typed | Cosmetic | UX pass in phase 04 |
| Cashier tiles (now with input lines) not observed on iOS or Android; React Native component tests not yet adopted | Rendering checked only through tested view logic | Phase 04 tooling; devices in phase 07 |
| Contact-email codes use the local mailbox only | No real email verification possible | SES adapter before the first real program |
| Program drafts have no idempotency key | A double submit creates two drafts | Harmless; revisit if drafts gain side effects |
| A refund left `submitted` by a crash during its provider call is not swept | Finance sees it in the console | **Production release blocker** for real payments ([release readiness](release-readiness.md#production-release-blockers)) |

### Outstanding decisions for the owner

- **Decision 15** (open): the R3 renewal-timing interpretation, options A, B and C above. Non-blocking: corrections continued; the current behavior (A) is unchanged.
- **Visit card minimum**: confirm "at least".
- **Phase 04**: needs a new independent review of phase 03 and the owner's authorization.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ~~Query library, package manager, versions, test tools~~ | Done in 00 |
| ~~Row-level security, circuit breaker, sign-in and send limits~~ | Done in 01 |
| ~~Platform staff model, billing engine, evidence storage, typography tokens; billing corrections~~ | Done in 02 ([0009](../decisions/0009-platform-staff-and-privileged-access.md) to [0013](../decisions/0013-billing-corrections.md)) |
| ~~Programs, versions and ledger foundation; historical entitlement and ledger integrity~~ | Done in 03 ([0014](../decisions/0014-programs-and-loyalty-ledger.md), [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md)) |
| Geospatial extension (for example PostGIS) | 06 |
| Production connection budget | 07 |
| Idempotency replay retention for checkout operation IDs; claim rate-limit thresholds | 04 (the ledger's uniqueness and stored results are permanent) |
| Edge caching of public discovery | 06 |
| IaC tool; help-desk and status-page vendors; mobile release toolchain | 07 |

The Launch, Growth and Scale architecture is unchanged. No new service, package or runtime dependency was added.

### Blockers

None for the phase 03 boundary. Paid launch still depends on the external gates in [status](status.md#external-qualification).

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
