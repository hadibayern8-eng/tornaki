# QA and acceptance

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Recommended tooling: TypeScript unit runner, real PostgreSQL integration tests, Playwright web journeys, React Native component tests, Maestro or equivalent mobile flows, k6 load scenarios. Choose exact versions in phase 00. The tools and versions chosen, and when each is adopted, are in [0004](../decisions/0004-testing-and-quality-tooling.md). Use synthetic shoppers, a second retailer and shops belonging to different brands on every integration run. Use a fake clock and deterministic provider adapters with the failure modes listed in [integrations](../architecture/integrations.md). Stub external delivery, not database constraints.

Phase 02 runs BILL-01 to BILL-04 in `packages/billing/test/engine.int.test.ts` (real PostgreSQL, fake clock, fake gateway). It covers the revision R3 boundaries (lookups up to 24 h, escalation at 24 h, freeze at 72 h, original-date term, compensation with dual approval) in the same file. Its API-level acceptance is in `apps/api/test/retail.int.test.ts`, and its English and Arabic web journeys in `apps/web/e2e/landing.spec.ts` and `retail.spec.ts`. Results: [status](../delivery/status.md#phase-02-evidence).

The phase 02 review corrections (revisions R5 to R9, findings 3 to 5; [0013](../decisions/0013-billing-corrections.md)) add:

- `packages/domain/test/corrections.test.ts`: the R6 compensation formula (the $60, 30-day, 2-day example gives $4; month lengths; partial days; time outside coverage; overlap detection), R7 funding (all cash, all credit, mixed, several shops, after an upgrade, exact conservation), every R8 retry decision, effective-entitlement boundaries and R5 dates.
- `packages/billing/test/corrections.int.test.ts` (PostgreSQL): R5 delayed payment, late confirmation, duplicate callbacks, month end and annual terms; R8 with three concurrent workers and a restarted worker, an uncertain retry, and manual payment; R9 keep, confirm, stale quotes and concurrent commits; a stale stored status after coverage and after 72 hours without the worker; gateway rejection, not-initiated, timeout after create, exceptions, and crash recovery under a lease across workers; R7 refunds by source with concurrent rejections, failed and uncertain refunds and duplicate callbacks; dual control with missing proposers, self-approval, revoked roles, concurrent approvals and database checks.
- `packages/db/test/retail-schema.int.test.ts`: migration 0005 over a populated 0004 database (backfill, balances, rerun, previous-release writes).
- BILL-02 now checks that the rejected shop's value returns to each original payment, and BILL-04 that both thresholds passing during uncertainty leave one overdue retry and then Pay now.

Phase 03 ([0014](../decisions/0014-programs-and-loyalty-ledger.md)) adds:

- `packages/domain/test/programs.test.ts`: zones, DST gaps and fall-back, local cutoffs, terms validation, the coverage limit and the BRF example, extension decisions, integer earning, spend parsing, and sharing/exclusive selection, including the required three-program case.
- `packages/domain/test/renewal-timing.test.ts` (owner decision 15, R12): the deadline boundary to the millisecond, a capture later the same calendar day, late workers, retries and manual payments, bank value dates on and after the deadline; unavailable time from historical availability (attempt creation before uncertainty, grace from R, failure ending grace); interval compensation with exact half-up rounding.
- `apps/api/test/programs.int.test.ts` (PostgreSQL, fake clock, fake gateway, seeded tenants):
  - drafts, manager scope and owner-only publication with MFA
  - cross-brand shops (service and database)
  - contact and verification gates
  - publication beyond paid coverage
  - the local cutoff to the millisecond
  - grace and freeze with the worker stopped
  - extension without lost progress or duplicate rewards, and no shortening or reopening
  - corrections and immutability triggers
  - ledger reconciliation, duplicate and concurrent earning
  - brand isolation, cashier tiles with revocation, and the three-program preview
- `apps/api/test/programs-api.int.test.ts`: the same rules through the built API, including the contact-email code from the local mailbox, error details, no existence oracle across retailers, and no route that grants credit.
- `packages/db/test/programs-schema.int.test.ts`: 0006 over a populated 0005 database.
- `apps/mobile/test/cashier-tiles.test.ts`: the tile view in English and Arabic.
- `apps/web/e2e/programs.spec.ts`:
  - **English owner, desktop:** contact email and mobile verified by code, the builder's terms preview, publication, extension with the deadline comparison.
  - **Arabic manager, Pixel 7, RTL:** a draft for their own shop, with no Publish button.

Phase 03 independent-review corrections ([0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md)) add:
- `packages/billing/test/bank-transfer.int.test.ts` (owner decision 14, R11): the January 1 / January 3 / April 1 example; a pg `Date` and a string, under four process time zones; invalid and future value dates; an initial payment cleared before eligibility; on-time and late renewal transfers; the quarterly and annual restriction, exact amount and dual control; duplicate bank references and pending transfers; concurrent approvals with a conflicting rejection; an open card payment and an invoice already paid by card; compensation suggested, proposed, approved once.
- `packages/billing/test/history.int.test.ts`: historical entitlement across activation, expiry, unpaid gaps, stacked periods, cancellation, shop slots and removal, shop activation, grace (valid, expired, ended by failure, confirmed late), upgrades, and missing evidence (`unresolved`).
- `apps/api/test/ledger-integrity.int.test.ts`: the version in force at the purchase instant (before publication, corrections, extensions, posting after expiry, an extension forced after expiry, concurrent version changes); database guards against moving shops, truncation, inconsistent snapshots and stored-result edits; historical entitlement through the ledger; original-result recovery and identity binding (lost response, later progress, expiry, freeze, correction and extension, other inputs, other shop, other customer, concurrent duplicates, reversals and adjustments, entries from before 0007); exact capacity (the largest LBP purchases, overflow with rollback, adjustments at the bound, JSON, concurrent increments, reconciliation).
- `apps/api/test/templates.int.test.ts`: the three Basic templates (item quantity versus transaction count, the inclusive visit minimum, multiple items, same-day visits, duplicate transactions, currency mismatch, whole-unit points), manager and owner authorization, tile input metadata, sharing and exclusive combinations across templates; extension coverage across every shop (a confirmed removal, an uncovered shop, a billing change in flight, duplicates); contact-email concurrency and address changes.
- `packages/db/test/loyalty-integrity-schema.int.test.ts`: 0007 over a populated 0006 database, with the phase 03 release's writes; `packages/db/test/exact-values.test.ts` and `packages/domain/test/loyalty-integrity.test.ts`: the pure rules.
- `apps/web/e2e/programs.spec.ts`: the template step (English desktop, Arabic Pixel 7), the Visit card's own fields and preview.

Phase 03 final corrections ([0015, migration 0008](../decisions/0015-historical-entitlement-and-ledger-integrity.md#final-corrections-migration-0008)) add:
- `packages/domain/test/phase03-closure.test.ts`: market-calendar terms (March 1 to June 1 and January 1 to April 1 in Beirut, January 31 and leap-year clamping, twelve months, positive, negative and half-hour zones, four process time zones, a spring-forward gap, a fall-back overlap with milliseconds, card terms unchanged, extensions of a bank-dated boundary); historical shop coverage from slot activation, re-subscription gaps, missing evidence and shop activation; program-specific inputs (coffee versus sandwich, explicit zero, identical qualifying items and reuse keys, spend targets with their own eligible spend, Visit cards sharing the total against different minimums, the decision 16 boundary table, wrong currency, unknown, repeated and misrouted inputs, other-brand candidates, mixed sharing and exclusive with deterministic order, the ledger's accepted facts); snapshot problems for every contradicted field, legacy, correction and extension snapshots.
- `packages/billing/test/corrections.int.test.ts`: a crash-recovered charge and a five-day-late worker captured after R start a full term at the capture with no compensation; an attempt made at R that became uncertain two hours later and was confirmed after the grace compensates exactly R to R + 2 h and R + 72 h to R + 90 h; interval-based overlap refusal and a disjoint suggestion inside the grace; duplicates; a definitive failure later found captured; BILL-04; a late automatic capture confirmed after the grace and a late manual payment confirmed while frozen compensate only paid time after the capture, once.
- `packages/billing/test/history.int.test.ts`: an initial payment and an add-on captured before their confirmation; a removed shop subscribed again; a live slot or active shop without activation evidence; the activation default and write-once guard; current and historical entitlement agreeing at the same states; concurrent settlement, upgrade and removal against lookups.
- `packages/billing/test/bank-transfer.int.test.ts`: April 1, 00:00 Beirut; the eligibility safeguard keeping its wall time; a March 1 value date to June 1, a card extension to September 1 and an on-time card renewal to December 1 in the market calendar, with subscription, invoice, invoice lines, covered period and compensation agreeing; a card-dated term extended by bank transfer staying UTC.
- `apps/api/test/templates.int.test.ts` and `programs-api.int.test.ts`: per-program selection through the service and the built API (coffee only, refused inputs, the former shared fields refused with 400, version binding after a correction, the ledger's own facts per program, a retry with changed inputs); `ledger-integrity.int.test.ts`: a contradictory legacy snapshot fails closed with its fields while the earlier version still applies.
- `packages/db/test/phase03-closure-schema.int.test.ts`: 0008 over a populated 0007 database (values unchanged, activations backfilled only from settling invoices, rerun, the 0007 release's writes); every contradicted snapshot field refused by direct SQL; missing current version, wrong order, backdating, silent content changes, rewrites and deletions refused; valid templates, legacy, correction, extension and concurrent versions accepted.
- Negative control: the same scenarios run against the reviewed baseline `91db701` reproduce each defect (late worker on time, May 29 01:00, the sandwich card credited, shop coverage before activation, no unavailable time before uncertainty, a contradictory snapshot accepted) and pass now ([status](../delivery/status.md#phase-03-final-corrections--december-12-2026)).

React Native component tests stay in phase 04, with the scanner screens ([0004](../decisions/0004-testing-and-quality-tooling.md)).

Mobile language switching and state preservation (owner decision 30, [status](../delivery/status.md#mobile-language-switching-and-state-preservation--december-15-2026)) adds unit tests for the screens' React-free flows, against scripted APIs that count requests:
- `apps/mobile/test/sign-in-flow.test.ts`: a language switch keeps the challenge, entered number and code, personas and session and sends nothing; one pending code request; errors kept as codes with attempts and seconds, in either language, including errors that arrive after a switch; offline sign-out (tokens deleted, notice, retry, recovery); a refresh during sign-out; a refused refresh ends the session. A structural guard keeps `SignInScreen.tsx` and `CashierTiles.tsx` effects independent of the language until component tests exist.
- `apps/mobile/test/cashier-flow.test.ts`: shop, tiles, empty and no-shop states kept with no repeated assignment, shift or tile request; shop changes and both retry targets reach the server; stale and closed-panel answers dropped.
- `apps/mobile/test/refresh.test.ts`: sign-out during a refresh and during the token write leaves no tokens; a voided refresh neither joins nor clears a later sign-in.

Single-currency program enforcement (business-flow revision R15, owner decision 35, [status](../delivery/status.md#single-currency-program-enforcement-r15--december-16-2026)) adds:
- `packages/domain/test/reward-currency.test.ts`: Visit Card and Spend Target in all four USD and LBP pairs; Stamp Card fixed rewards in both currencies; item and percentage rewards for every mechanic; unsupported currencies reported as before; problem order beside amount problems; no conversion; a mixed-currency version snapshot still valid history.
- `apps/web/test/program-r15.test.ts`: new USD and LBP spend programs; a valid draft; a mixed draft opened exactly as stored, flagged and corrected only by an explicit currency and amount choice; Stamp Card, item and percentage rewards; the English and Arabic messages and the API problem mapping.
- `apps/api/test/programs-api.int.test.ts`: accepted and refused creation (owner and manager), refused unchanged update and publication of a stored mixed draft with stored values, versions, audit and outbox unchanged; authorization and `draft_stale` first; the corrected draft saved and published.
- `apps/api/test/ledger-integrity.int.test.ts`: a program published before R15 (fixture written with every database guard enabled) earns, completes a reward, resolves versions, shows on the cashier tile and preview, is corrected and extended, and keeps its terms, versions, ledger entries, stored results, progress and reward.
- `apps/web/e2e/programs.spec.ts`: the decision 35 journey (English and Arabic, desktop).

The Android request-count evidence uses local flows and a counting proxy that are not committed; the method is recorded in that status section.

Mobile session and sign-out security (owner decision 31, [status](../delivery/status.md#mobile-session-and-sign-out-security-correction--december-15-2026)) stages every race with gates, never with timing. `apps/mobile/test/support/controls.ts` holds a secure-storage operation or a request at a chosen point and releases it in a chosen order, and the sign-out deadline expires only when a test says so. `support/fake-api.ts` applies the server's strict rules: rotation, replay revocation, and `unauthenticated` for rotated-away access tokens.
- `refresh.test.ts`: obsolete refreshes neither overwrite nor delete a newer sign-in (success, refusal, lost response); storage order under sign-out; a new sign-in waits for an unfinished delete; a refused delete is reported and retried; every sign-out outcome (valid or expired token, a refresh in flight, rotation, refusal, lost refresh and revocation responses, offline, deadline, repeated sign-out).
- `sign-in-flow.test.ts`: the signing-out and sign-out-failed states, the notice for each outcome in English and Arabic, the reported ST-01 sequence through the screen's flow, and sign-in after sign-out.
- `sign-out.int.test.ts` (integration project): the app's transport, credential owner and flow against the built API. The outcome is read from the `sessions` row. Expiry is staged by moving `access_expires_at` into the past, so no lifetime changes. Its type check uses `apps/mobile/test/tsconfig.int.json`, because Expo's React Native types conflict with the Node helpers.

Maestro mobile flows were adopted on December 14, 2026 (owner decisions 25 and 26; [0016](../decisions/0016-mobile-end-to-end-testing.md)).

- **The flow:** `apps/mobile/e2e/smoke.yaml` opens Tornaki in Expo Go, asserts its own sign-in header in English, switches to Arabic (RTL title) and back. It needs no backend.
- **Platforms:** the same flow runs on the Android emulator locally and on an iOS Simulator in the manual `iOS simulator smoke` workflow.
- **Not covered:** native features, push, deep links into a standalone app, and physical-device behavior (release checks above). Expo Go and simulators do not stand in for them.
- **Phase 04:** adds cashier and scan flows with `testID` selectors.

Commands: [local development](../operations/local-development.md#mobile-end-to-end-tests-maestro).

Phase ownership of the scenarios added by the technical pattern review: QR-04 and DB-01 in phase 04 (DB-01 index checks extend to each phase's migrations), BILL-04 in phase 02, PRV-01 in phases 01 and 04, OPS-02 locally in phase 07 and again on each stage's infrastructure before that stage goes live. Real-provider behavior stays pending until observed in a sandbox or live check.

| ID | Test through normal entry points | Pass condition |
|---|---|---|
| AUTH-01 | Remove a cashier’s assigned shop during a shift | Next write is denied; another authorized assignment still works |
| BILL-01 | BRF buys six Basic locations and prepays annually | Monthly quote $35, annual quote $350 at provisional prices; one shared renewal |
| BILL-02 | Extend then upgrade; replay settlement and reject an extended add-on | Unused credit allocated once per source line; refunds reconcile; Odoo event emitted once |
| BILL-03 | Fail renewal, retry at 24h/72h, then manually pay | Freeze immediately; correct entitlements and new paid-through date; no extra retry |
| QR-01 | Two phones race for last offer; duplicate claim after timeout | One valid allocation, one exhausted response, one debit; losing sale can proceed without discount |
| QR-02 | Approve, lose confirm-paid acknowledgement, retry, concurrently void | Exactly one final state; held/consumed stock and usable credit reconcile |
| QR-03 | Scan in browser before installation, complete late signup; edit or expire QR | Authorized pending purchase resumes once; an invalidated or late initial scan fails |
| LED-01 | Earn across Dior A/B; buy at Guerlain; return one item | Shared Dior progress updates once; Guerlain isolated; original earning rule reversed |
| OUT-01 | Submit outage receipt twice; original purchase before program expiry | One approved ordinary credit; seven-day deadline if reward issued after expiry |
| RWD-01 | Expired collection QR, refusal near expiry, manager misses weekend response | Fresh QR under deadline; timed escalation and seven-day upheld collection |
| MSG-01 | Two branches trigger the same program; user mutes before dispatch | Timers/caps enforced and muted marketing suppressed |
| QR-04 | Shopper's phone loses the claim response and retries with the same operation ID; the camera re-reads the consumed QR; a second shopper scans the same QR | One credit; the retry returns the original receipt (same transaction ID, programs and progress); the second shopper gets already-processed with no claimant details |
| BILL-04 | Fake gateway charges a renewal then times out; a duplicate success callback arrives under a new event ID; a refund event precedes its capture; the 24h retry falls due while the attempt is uncertain | No second charge; one term extension and one accounting event; out-of-order event reconciled by lookup; retry waits for resolution; finance case opened if still uncertain |
| PRV-01 | Fake WhatsApp fails, times out and reports tier exhaustion during a capped campaign | Retry-later shown; no promotional slot consumed; already-verified shoppers redeem; ordinary claims and settlement without discount proceed; campaign enrollment paused; alert raised |
| OPS-01 | Worker crashes after transaction commit but before provider response | Durable job survives restart; retries and reconciliation prevent duplicate effects |
| OPS-02 | Deploy a release that fails readiness (Compose at Launch; ECS deployment circuit breaker at Scale), and separately take a provider offline | Previous image serves again on a compatible schema with no lost confirmed purchase; the provider outage triggers degraded behavior, not a rollback |
| DB-01 | Run the hot-path checkout queries against seeded volume; race duplicate claims, redemptions and receipts | Each query uses its intended index (plan recorded as evidence); unique constraints reject every duplicate under concurrency |
| UX-01 | Run shopper, cashier and retailer scenarios in Arabic and English | Correct direction, locale, error recovery and unchanged transaction meaning |

Build CI in layers: lint/typecheck/unit → ephemeral PostgreSQL + migrations/integration → API contract and web journey → build artifacts. Include real-device release checks for scanner, background limits, permissions, deep links and push. Record device/OS, build ID and screenshots or redacted event evidence. Seed a synthetic account explicitly excluded from business reports.

Baseline load exercise: 10 QR issues/second for 15 minutes and a 10,000-recipient campaign; include actual status polls, login spikes, backoff, task/DB pressure and p95 scan confirmation. Test twice forecast busy-hour peak and two-second target with no lost/duplicate confirmed purchases. From Growth remove one serving instance. Record observed figures; passing a toy local test does not establish production capacity.
