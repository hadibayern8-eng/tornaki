# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 14, 2026 (phase 03 closed; mobile design revision 01 awaiting independent review)

| Item | Value |
|---|---|
| Active phase | **None in progress.** Implementation phase 03 · Programs, entitlements and loyalty ledger is **closed and accepted by the project owner** (December 13, 2026) after ChatGPT's independent technical review, at `34e0587` ([status: phase 03 closure](status.md#phase-03-closure--december-13-2026)). **Phase 04 is not started and on hold** pending separate owner authorization. Final mobile design acceptance is pending the owner after ChatGPT's review. The Android and iOS development and testing infrastructure (owner decisions 24 to 26) is delivered as a separate assignment; see the next row. |
| Mobile development and testing infrastructure (separate, not a phase) | [0016](../decisions/0016-mobile-end-to-end-testing.md). **Maestro 2.13.0** adopted (decision 26): one shared smoke flow, `apps/mobile/e2e/smoke.yaml`, run by `scripts/mobile/run-maestro.mjs`. Tornaki runs in **Expo Go**, and the smoke flow passes, on the local Android emulator and on the iOS Simulator. iOS runs through the **manual-only** workflow `ios-simulator.yml` on the standard `macos-26` runner (decision 25; [run 49401008501](https://github.com/hadibayern8-eng/tornaki/actions/runs/49401008501), $0 on the public repository). Evidence is in [status](status.md#mobile-development-and-testing-infrastructure--december-14-2026). **Decision 24 (make the repository private) is deferred:** the repository stays public, so standard runners are free. Before any privacy change, verify the billing safeguards ([local development](../operations/local-development.md#ios-simulator-github-actions-manual)). No application source, `app.json`, dependency or existing CI job changed. |
| Branding assignment (separate, not a phase) | **Logo A, "The Return"**, approved as owner decision 17 ([status](status.md#owner-decisions--december-13-2026)). Astra's package has been imported unchanged into [docs/brand/](../brand/README.md): the canonical master SVGs, the mobile, dashboard and landing exports, store icons, email and social files, and the [manifest](../brand/asset-manifest.csv) with checksums. Prepared runtime copies are in `apps/mobile/assets/brand/` and `apps/web/public/images/brand/`, but **nothing references them**. The app, site, dashboard and emails still show the earlier typeset wordmark. `app.json`, metadata, fonts and tokens are unchanged. Evidence: [status: brand asset import](status.md#brand-asset-import--december-13-2026). Logo integration needs its own authorization. |
| Mobile design references (separate, not a phase) | Astra's **Stage A and B** concepts were received on December 12 and archived unchanged on December 14, 2026, in [docs/ux/mobile/](../ux/mobile/README.md). That covers three directions and six screens, each for iOS and Android in English and Arabic, plus the [design review PDF](../ux/mobile/stages-a-b/Tornaki-Review.pdf), the [comparison viewer](../ux/mobile/stages-a-b/viewer.html), the [asset manifest](../ux/mobile/asset-manifest.csv) and the [review notes](../ux/mobile/review-notes.md). The concepts reflect Astra's revision `8195093` and the earlier wordmark. **Not approved:** the final combined direction, navigation, mobile typography (0012 stays) and the mobile design system. No owner decision was recorded. Logo A remains the approved identity. Evidence: [status: mobile design references](status.md#mobile-design-references--december-14-2026). Now historical: the owner chose the direction later the same day (decisions 18 to 20). |
| Mobile design decisions and final package (separate, not a phase) | **Owner decisions 18 to 20** recorded ([status](status.md#owner-decisions--december-14-2026)): hybrid direction (A customer-facing, B operational, C rewards), navigation (Home, Discover, Wallet, Profile, separate Scan, cashier workspace), mobile typography (Libre Baskerville Bold and Noto Naskh Arabic Bold for selected headings, native functional text). [0012](../decisions/0012-web-typography-and-spacing-tokens.md) amended (section 4); **native fonts not integrated**. Astra's **final design package** (prepared against `dbe60a3`) is archived unchanged in [docs/ux/mobile/final-design/](../ux/mobile/README.md#final-design-candidate): 3,143 files, 192 base designs, 1,358 exports, 39 journeys. The [independent technical review](../ux/mobile/final-review.md) concluded **ready subject to limited corrections**; on the owner's instruction Claude made them as **[revision 01](../ux/mobile/revisions/01/README.md)** (F-01 to F-11 and the parked-sale gap; evidence in [status](status.md#mobile-design-revision-01--december-14-2026)). Review the assembled package (`assemble.ps1`). **Design acceptance is pending** the owner after ChatGPT's review. Evidence: [status: final mobile design package](status.md#final-mobile-design-package--december-14-2026). Brand assets, application source, tokens, translations and `app.json` unchanged. |
| Phase naming | *Phase 0* is documentation and planning (closed). *Implementation phase 00* is local foundation and CI (closed). Phases 01 to 08 follow the roadmap. |
| Branch and commits | `main`, tracking `origin/main` at `github.com/hadibayern8-eng/tornaki`. Phase 03: `33b111c`, `bc96737`, `8195093`; review corrections `de4b058` with evidence `91db701` (CI [run 48981762298](https://github.com/hadibayern8-eng/tornaki/actions/runs/48981762298)). Final corrections: `54f80c2` (CI [run 49011987680](https://github.com/hadibayern8-eng/tornaki/actions/runs/49011987680), all five jobs green) and evidence `95dcc67` (CI [run 49012565553](https://github.com/hadibayern8-eng/tornaki/actions/runs/49012565553), all five jobs green). Compensation edge case ([status](status.md#phase-03-compensation-edge-case--december-12-2026)): `752ac1b` (CI [run 49013895174](https://github.com/hadibayern8-eng/tornaki/actions/runs/49013895174), all five jobs green) and evidence `34e0587` (CI [run 49014454293](https://github.com/hadibayern8-eng/tornaki/actions/runs/49014454293), all five jobs green, independently verified). **Accepted baseline: `34e0587dd443e9b57b1466c62ab44caab8494735`.** The closure record is the documentation-only commit after it, checked by its own run. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4) with owner revisions **R1** to **R13** ([baseline](../product/baseline.md#approved-revisions)). R12 (decision 15): renewal timing by the actual successful payment date. R13 (decision 16): inclusive Visit card minimum. |
| Owner decisions recorded | 1 to 26 recorded ([status: owner decisions](status.md#owner-decisions--december-14-2026)): 21 keeps the scoped `.gitattributes` exceptions, 22 sets Western digits for displayed numbers, 23 requires marketing consent for nontransactional reminders (business-flow revision R14). Approved, not implemented. 25 (GitHub macOS runners for iOS) and 26 (Maestro) are implemented. 24 (repository private) is deferred by the owner. Final mobile design acceptance is the next owner decision. |
| Scope completed in this session | R12 and R13; market-calendar bank terms; program-specific selection inputs and tile metadata; slot benefit activation, shop activation evidence and one-snapshot historical reads; compensation from actual availability with per-interval records; complete snapshot guards and fail-closed legacy reads. Design: [0015, migration 0008](../decisions/0015-historical-entitlement-and-ledger-integrity.md#final-corrections-migration-0008). Excluded, as instructed: QR issuance, claims, checkout, outage receipts, returns, collection, wallet, campaigns, advanced templates, real providers, emulators, mobile redesign. |
| Last verified milestone | Phase 03 closure baseline `34e0587`: CI [run 49014454293](https://github.com/hadibayern8-eng/tornaki/actions/runs/49014454293), all five jobs green and independently verified: unit **300** passed; PostgreSQL integration **263** passed; browser **40** passed, **4** documented skips; **603** passing in total; no secret leak detected. Earlier local evidence (December 12): format, lint, type check, builds; Compose upgrade to 0008 with readiness; the 0007 release's API on 0008; negative controls failing on `91db701` and on the previous compensation gate. |
| Demonstration | `pnpm local:up`, then `pnpm --filter @tornaki/web dev -- --port 3001`; [local development: programs demonstration](../operations/local-development.md#programs-demonstration-phase-03) (step 8: the new selection input shape). Billing behaviors: `packages/billing/test/{corrections,history,bank-transfer}.int.test.ts`; loyalty: `apps/api/test/{ledger-integrity,templates}.int.test.ts`; schema: `packages/db/test/phase03-closure-schema.int.test.ts`. No route grants credit. |
| Module structure | Unchanged layout. New pure helpers: `addMonthsInZone` (`zoned-time.ts`), `addTermMonths` (`billing/dates.ts`), `programEarningInputs` and `PurchaseInputs` (`programs/selection.ts`), `acceptedEarningInputs` (`terms.ts`), `snapshotProblems` (`versions.ts`); `boundaryCalendar` (`billing/context.ts`); `loadHistoricalEntitlement` rewritten as one statement. `unavailableAfterRenewal` removed. No new package or dependency. |
| Migrations | **`0008_phase03_closure`**, forward-only; 0001 to 0007 untouched. `covered_periods.calendar_zone`, `subscription_slots.activated_at` (reliable backfill only), `entitlement_compensations.unavailable_intervals`, `program_terms_snapshot` and the strengthened version guards. Readiness requires 0008. **Rollback:** `91db701` runs on 0008 but keeps its defects; roll forward ([status](status.md#phase-03-final-corrections--december-12-2026)). Nothing is deployed. |
| Fixtures and reset | No new seed. Test fixtures record `shops.activated_at` for the seeded shops (which predate 0004), as the review flow does. `pnpm local:reset` or `pnpm db:reset`. |
| Environment variables | No new variable. |
| Provider modes | All local fakes or disabled. No real charge, message, document or cloud resource. |
| Running services, credentials | Only the local Compose stack with synthetic secrets. |
| Next concrete task | None authorized. ChatGPT reviews the [revision 01 closure](../ux/mobile/revisions/01/README.md#closure-amendment--december-14-2026) (assemble with `assemble.ps1`), then the owner decides design acceptance. Upcoming, each only on its own owner assignment: the Arabic runtime alignment investigation and the monetary input review (both in known issues, before phase 04), logo integration, then phase 04 ([phases/04-checkout.md](phases/04-checkout.md)). The Android and iOS environments are in place (0016); decision 24 (repository privacy) awaits further owner authorization. |

### Questions for the owner

None blocking. One consequence of R12 to confirm before real automatic renewals ([release readiness](release-readiness.md)): a running worker captures seconds or minutes after the deadline, so each automatic renewal starts at its capture and the renewal date drifts by that latency. Charging before the deadline would change approved charge timing and was not done.

Values still owed by finance or advisers: the Lebanese tax rate, a holiday calendar for the two-business-day target, the accepted Lebanese document names, the legal review of collecting representative IDs, and validation of the bank value-date convention, its market-calendar arithmetic and approval-delay compensation (R11).
### Known issues and deferred checks

| Item | Impact | Owner and retest |
|---|---|---|
| NetCommerce, Odoo, S3 evidence, malware scanner, the WhatsApp notice channel and any bank integration are fakes or manual only | No real payment, posting, storage, message or bank feed; automatic renewal is refused outside local and test | [Release readiness](release-readiness.md) finance and verification rows |
| Bank value-date convention (00:00 local in the market zone), market-calendar term arithmetic and approval-delay compensation suggestions | Implemented per R11; not yet validated with finance and the bank | Finance before paid launch ([release readiness](release-readiness.md)) |
| Slots settled before 0008 whose settling invoice cannot be identified, and shops active without `activated_at` (only pre-0004 synthetic seeds locally) | Historical earning there is `unresolved` (manual review) | None needed before production; such data exists only locally |
| Ledger entries written before 0007 have no stored original result | A retry of one is refused (`original_result_unavailable`); only local databases hold such entries | None needed before production; recheck if any 0006 data is ever promoted |
| Lebanese document names and legal validity; representative-ID collection | Shown as provisional (`pending_legal_validation`) | Legal advisers before paid launch |
| Evidence retention sweep (90 days after closure) not implemented | Evidence is kept | After legal confirmation ([0011](../decisions/0011-verification-evidence-storage.md)) |
| Logo A: no trademark clearance, written copyright assignment or wordmark-typeface licence confirmation on file; launcher, adaptive and themed icon, and splash not observed on devices; the splash symbol needs an inset under the Android 12 and later circular mask (Astra's final package proposes one, `final-design/01-Design-System/brand/Android-splash-inset.svg`, which fits the safe circle on paper; runtime unchanged) | Assets prepared but not used, so no user-visible impact | Owner (legal) before public use; device checks at logo integration ([brand README](../brand/README.md#outstanding-qualification)) |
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
| Arabic runtime alignment: on the Android emulator, Arabic titles, labels, banners and program tile text render left-aligned although the header reverses correctly (reported by the Android environment assignment) | Arabic screens read with the wrong alignment | Targeted runtime investigation of `SignInScreen.tsx`, `CashierTiles.tsx` and shared text styles, on its own assignment before phase 04; not changed by the design work |
| Monetary input: `parseSpend` (`packages/domain/src/programs/spend.ts`) removes "," as grouping, so the Arabic display "4,50" could be read as USD 450; it rejects the Arabic LBP display "450.000" | Wrong or refused amounts for Arabic users once checkout input exists | Pre-phase 04 implementation review: inspect every caller, keep exact integer minor units, accept only explicitly supported locale inputs, reject ambiguous ones (owner decision 22); not changed by the design work |
| A refund left `submitted` by a crash during its provider call is not swept | Finance sees it in the console | **Production release blocker** for real payments ([release readiness](release-readiness.md#production-release-blockers)) |

### Outstanding decisions for the owner

- ~~Phase 03 closure~~: closed and accepted by the owner on December 13, 2026.
- **Phase 04**: not started; on hold until separately authorized.
- ~~Mobile direction, navigation and typography~~: approved as decisions 18 to 20 on December 14, 2026.
- **Final mobile design acceptance**: the [review](../ux/mobile/final-review.md) findings are resolved in [revision 01](../ux/mobile/revisions/01/README.md) and its [closure amendment](../ux/mobile/revisions/01/README.md#closure-amendment--december-14-2026) (R01-01 to R01-05). The numeral convention, reminder consent and `.gitattributes` exceptions are now owner decisions 22, 23 and 21. Pending: design acceptance only. Astra's open decisions stay as classified in the [review](../ux/mobile/final-review.md#outstanding-decisions).
- **The Android and iOS development and testing environment**: separate upcoming assignment.
- **Logo A integration**: approved identity (decision 17); integration on each surface still to be authorized.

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

None for the phase 03 closure. The production release blockers in [release readiness](release-readiness.md#production-release-blockers) remain open. Paid launch still depends on the external gates in [status](status.md#external-qualification).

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
