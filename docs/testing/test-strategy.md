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
- `apps/mobile/test/cashier-flow.test.ts`: shop, tiles, empty and no-shop states kept with no repeated assignment, shift or tile request; shop changes and the retry targets reach the server; stale and closed-panel answers dropped.
- `apps/mobile/test/refresh.test.ts`: sign-out during a refresh and during the token write leaves no tokens; a voided refresh neither joins nor clears a later sign-in.

Single-currency program enforcement (business-flow revision R15, owner decision 35, [status](../delivery/status.md#single-currency-program-enforcement-r15--december-16-2026)) adds:
- `packages/domain/test/reward-currency.test.ts`: Visit Card and Spend Target in all four USD and LBP pairs; Stamp Card fixed rewards in both currencies; item and percentage rewards for every mechanic; unsupported currencies reported as before; problem order beside amount problems; no conversion; a mixed-currency version snapshot still valid history.
- `apps/web/test/program-r15.test.ts`: new USD and LBP spend programs; a valid draft; a mixed draft opened exactly as stored, flagged and corrected only by an explicit currency and amount choice; Stamp Card, item and percentage rewards; the English and Arabic messages and the API problem mapping.
- `apps/api/test/programs-api.int.test.ts`: accepted and refused creation (owner and manager), refused unchanged update and publication of a stored mixed draft with stored values, versions, audit and outbox unchanged; authorization and `draft_stale` first; the corrected draft saved and published.
- `apps/api/test/ledger-integrity.int.test.ts`: a program published before R15 (fixture written with every database guard enabled) earns, completes a reward, resolves versions, shows on the cashier tile and preview, is corrected and extended, and keeps its terms, versions, ledger entries, stored results, progress and reward.
- `apps/web/e2e/programs.spec.ts`: the decision 35 journey (English and Arabic, desktop).

Numeric input validation (MI-03 and MI-04, owner decision 39, [status](../delivery/status.md#numeric-input-validation-closure-mi-03-and-mi-04--december-16-2026); grammar in [coding: Integer input](../architecture/coding.md#integer-input)) adds:
- `packages/domain/test/integer-input.test.ts`: Western, Arabic-Indic and Extended Arabic-Indic digits with exact results; leading zeros and outer whitespace; empty, zero, signs, fractions, exponents, base prefixes, grouping, inner spaces, mixed and unsupported numerals, over-long text; the 2^53 − 1 boundary; field bounds; invalid bounds; one function behind both entry points.
- `apps/web/test/finance-input.test.ts`: the bank-transfer amount sent as exactly the integer typed (Western and Arabic-Indic), never scaled; identifiers sent as entered; no request body for `1e3`, `0x10`, blank, zero, negative, fractional or unsafe amounts; English and Arabic messages.
- `apps/web/test/program-integers.test.ts`: every whole-number field of each template in English and Arabic forms, at its limits and beyond them, technical formats refused, Arabic-Indic input building the same terms as Western digits, inactive fields ignored, stored drafts round-tripping unchanged. Its "request body alone" block uses only what `6d56bb4` exported, as the MI-04 negative control.
- `apps/api/test/bank-transfer-amount.int.test.ts` (integration project): malformed amounts (400), mismatched amounts (409 `amount_mismatch`) and other roles (403) leave no `bank_transfers` row; the exact total is stored in the invoice's currency; the proposer cannot approve and a different approver settles it.
- `apps/api/test/programs-api.int.test.ts`: whole-number terms stored exactly at their limits on create and update; out-of-range, string and fractional values still refused with nothing written.
- `apps/web/e2e/finance.spec.ts` (one sign-in, desktop): the finance operator's English and Arabic journey with request bodies, response statuses and stored rows. `apps/web/e2e/programs.spec.ts`: the decision 35 journey continues with the decision 39 checks, with no new sign-in.

Shop coordinates and finance labels (MI-05 and MI-06, owner decision 40, [status](../delivery/status.md#shop-coordinates-and-finance-labels-mi-05-and-mi-06--december-16-2026); grammar in [coding: Coordinate input](../architecture/coding.md#coordinate-input)) add:
- `packages/domain/test/coordinate-input.test.ts`: Beirut-like, whole, negative and zero coordinates; inclusive bounds and values just outside them; Arabic-Indic and Extended Arabic-Indic digits with either decimal separator; exact conversion; empty, exponent, base-prefixed, grouped, signed, incomplete, spaced, mixed, unsupported and over-long text; more than 6 decimal places.
- `apps/web/test/shop-coordinates.test.ts`: the exact request body for valid pins, no body for any refused coordinate (a blank pin is never 0), display normalization, English and Arabic messages. `apps/web/test/finance-input.test.ts`: the three finance labels in both languages.
- `apps/api/test/retail.int.test.ts`: missing, null, string and out-of-range coordinates are 400 with no shop written; the owner without MFA and another retailer's owner are refused; a valid pin is stored as `33.893800`, `35.501800`.
- `apps/web/e2e/retail.spec.ts` (the existing owner journey, no new sign-in): refused coordinates explained and never sent in English and Arabic; the exact POST body and stored columns; Arabic-Indic digits shown in Western digits and accepted by the API's schema. `apps/web/e2e/finance.spec.ts`: the labels in English and Arabic address the unchanged field identifiers.

The Android request-count evidence uses local flows and a counting proxy that are not committed; the method is recorded in that status section.

Mobile session and sign-out security (owner decision 31, [status](../delivery/status.md#mobile-session-and-sign-out-security-correction--december-15-2026)) stages every race with gates, never with timing. `apps/mobile/test/support/controls.ts` holds a secure-storage operation or a request at a chosen point and releases it in a chosen order, and the sign-out deadline expires only when a test says so. `support/fake-api.ts` applies the server's strict rules: rotation, replay revocation, and `unauthenticated` for rotated-away access tokens.
- `refresh.test.ts`: obsolete refreshes neither overwrite nor delete a newer sign-in (success, refusal, lost response); storage order under sign-out; a new sign-in waits for an unfinished delete; a refused delete is reported and retried; every sign-out outcome (valid or expired token, a refresh in flight, rotation, refusal, lost refresh and revocation responses, offline, deadline, repeated sign-out).
- `sign-in-flow.test.ts`: the signing-out and sign-out-failed states, the notice for each outcome in English and Arabic, the reported ST-01 sequence through the screen's flow, and sign-in after sign-out.
- `sign-out.int.test.ts` (integration project): the app's transport, credential owner and flow against the built API. The outcome is read from the `sessions` row. Expiry is staged by moving `access_expires_at` into the past, so no lifetime changes. Its type check uses `apps/mobile/test/tsconfig.int.json`, because Expo's React Native types conflict with the Node helpers.

Cashier shift idempotency (ST-04, owner decision 37, [status](../delivery/status.md#cashier-shift-idempotency-st-04--december-16-2026)) adds:
- `apps/api/test/shift-idempotency.int.test.ts` (integration project): through the built API, the key's validation (missing, malformed), repeats, a response lost after the request was fully sent, reuse for another shop, A then B then a replay of A (`shift_superseded`) then A again, another session and another user, a foreign shop, a signed-out session. In process, races staged with held row locks, never timing: duplicates waiting on the claimed key (checked in `pg_stat_activity`) then committing one effect; unstaged parallel duplicates; a rolled-back transaction (no record, audit or shop) and its retry; a duplicate taking over a claim that rolled back; a new operation and a replay racing sign-out; a replay racing an assignment revocation; an expired session. Every test reads the `sessions`, `idempotency_records` and `audit_events` rows.
- `apps/mobile/test/cashier-flow.test.ts`: one key per logical start, in the server format; the same key across lost answers and retries; new keys for new selections, including a return to the same shop and a new panel's single-shop opening; tile-only retries after a confirmed start; a fresh start after `shift_superseded` or `idempotency_key_reused`; no request on a language switch; stale and closed-panel answers dropped. `operation-id.test.ts`: each generation path. `sign-in-flow.test.ts`: the same key after the coordinated refresh.
- `apps/web/e2e/programs.spec.ts` (the Arabic manager journey, without a new sign-in: the browser suite shares one address's limit of 30 sign-ins in 10 minutes): the web **Start shift here** retried after a lost answer with the same key, one audit event; the next press a new operation.
- Negative controls against `edde8b4`: 11 of the 17 integration tests, 9 of the 18 cashier-flow tests and the refresh-header test fail; the browser test fails with two audit events.

Shift concurrency and operation safety (ST-07 to ST-09, owner decision 38, [status](../delivery/status.md#shift-concurrency-and-operation-safety-st-07-to-st-09--december-16-2026)) adds:
- `apps/api/test/shift-idempotency.int.test.ts`, block *different shift operations on one session (ST-07)*. A hook inside the shift transaction holds a start at a chosen point; `pg_stat_activity` shows when another backend waits on a lock; there are no timing sleeps. Cases: two different keys for two shops and for one shop, seen queued at the session lock, each committing once, the last committed shop active; five distinct operations; duplicates mixed with a distinct key; a duplicate waiting on the claim holding no lock on `sessions` (`pg_locks`); a rolled-back operation releasing its claim while the queued one proceeds, then its retry; another session not delayed; a delayed replay of A queued behind a new B (`shift_superseded`, B stays); a replay after a later return to the same shop (no effect). Then against assignment revocation, sign-out, refresh in both orders, including a real refresh arriving between a start's claim and its session lock, a user disable in both orders, and protected writes holding the shared session lock in both orders, with protected writes still sharing it. Each reads `sessions`, `idempotency_records` and `audit_events`. Negative control: on `d4fe515` the multi-operation cases and the refresh case abort with `40P01`.
- `apps/web/test/shift-start.test.ts`: the web coordinator. Double click and a second shop in the same tick refused synchronously; busy exactly while a request is out; the same key after a lost answer or server error; new keys after success, `shift_superseded`, `idempotency_key_reused` or another shop; results after `reset()` stale, with the page busy until the old request settles; stale failures never clear a newer pending key.
- `apps/web/e2e/programs.spec.ts` (same journey, no new sign-in): a double click while the start is held sends one request, the button is disabled and the status says it is starting; the Arabic `shift_superseded` message; the next press a new key; four audit events in all, checked in PostgreSQL. Negative control: on `d4fe515` the button stays enabled while a start is pending.
- `apps/mobile/test/operation-id.test.ts`: fallback keys made in one millisecond by two app processes (the counter restarted) still differ (a finite sample, not a proof). `packages/i18n/test/i18n.test.ts`: specific English and Arabic messages for the two refused-replay codes.

Mobile session security closure (ST-05 and ST-06, owner decision 36, [status](../delivery/status.md#mobile-session-security-closure-st-05-and-st-06--december-16-2026)) adds durable termination and restart tests:
- `support/controls.ts`: `ControlledStorage` is now the device's secure storage as raw strings per key, like `expo-secure-store`. It outlives an app process: a **restart** is staged by building a new refresher and sign-in flow over the same instance, with nothing kept in memory. Every operation (token read, write, delete; marker read, write, delete) can be held or made to fail; an operation held and never released is one the app was closed during. It models the storage contract only, not Keychain or Keystore failures. `support/fake-api.ts` adds a session at the refresh limit (refused, not revoked) and scripted 401, 403 and 503 answers.
- `credential-lifecycle.test.ts`: (A) what each server answer establishes, as the refresher's outcome and as the notice in English and Arabic, with a guard that no line claims a server-side end (204, refusals for each cause, 401, 403, the refresh limit, rotation, a lost refresh, the deliberate replay, network and server failures, the deadline, a superseded refresh); (B) restarts after a completed, failed, offline or interrupted sign-out, every storage failure kind, malformed and legacy stored data; (C) concurrency with the marker: sign-out during a refresh or a write, late answers, concurrent and stale retries, a stale sign-out after a new sign-in, language switching in the recovery state.
- `sign-out.int.test.ts` gains the refresh-limit reproduction (`refresh_count` set to 10,000, with a control at 9,999) and restarts over the persistent storage against the real API, the `sessions` row read each time.

Maestro mobile flows were adopted on December 14, 2026 (owner decisions 25 and 26; [0016](../decisions/0016-mobile-end-to-end-testing.md)).

- **The flow:** `apps/mobile/e2e/smoke.yaml` opens Tornaki in Expo Go, asserts its own sign-in header in English, switches to Arabic (RTL title) and back. It needs no backend.
- **Platforms:** the same flow runs on the Android emulator locally and on an iOS Simulator in the manual `iOS simulator smoke` workflow.
- **Not covered:** native features, push, deep links into a standalone app, and physical-device behavior (release checks above). Expo Go and simulators do not stand in for them.
- **Phase 04:** the cashier journey was driven on the Android emulator and recorded in [status](../delivery/status.md#phase-04-evidence). No committed Maestro flow covers it: the flow cannot read the QR's token, which is shown only as a QR.

Commands: [local development](../operations/local-development.md#mobile-end-to-end-tests-maestro).

Phase 04 checkout suites ([evidence](../delivery/status.md#phase-04-evidence)):

| Suite | Covers |
|---|---|
| `packages/domain/test/checkout.test.ts`, `purchase-form.test.ts` | Transitions, exact deadlines, receipt identifiers, offer eligibility, purchase entry |
| `apps/api/test/checkout.int.test.ts` | QR-03, QR-04, selection, authorization, operation keys, receipt identity |
| `apps/api/test/checkout-offers.int.test.ts` | QR-01, QR-02, parking, receipt rules, PRV-01, long poll |
| `apps/api/test/checkout-races.int.test.ts` | Races staged with held row locks and `pg_stat_activity`; revocation, sign-out and refresh during Confirm paid; listener reconnect |
| `apps/api/test/outage.int.test.ts` | OUT-01, evidence access, the 48-hour boundary, submission recovery (P04-06) |
| `apps/api/test/outage-reconciliation.int.test.ts` | One credit per purchase after an outage approval (P04-07): every edit and reissue, void, offers, tills, shops and tenants, lost answers, and staged races with edit, reissue, correction and claim |
| `apps/api/test/outage-proofs.int.test.ts` | Scan ownership with a scanner the test controls (P04-08); review pages of 1, 20 and 50 unscanned proofs with an unavailable, hanging, failing and recovered scanner, with counted queries and scans (P04-09); calls that never end across repeated timeouts, counted by the test itself, with late files and verdicts, cancellation, deletions and recovery (P04-10) |
| `apps/api/test/outage-review.int.test.ts` | Competing claims, review pages, online reconciliation, the customer's choice (P04-01, 02, 03, 05), with staged races |
| `apps/api/test/checkout-reconciliation.int.test.ts` | Shift-close reconciliation (P04-04) and POS parking by shop |
| `apps/api/test/checkout-api.int.test.ts` | Two built API processes: a commit through one wakes a poll on the other; no token in logs |
| `packages/db/test/checkout-schema.int.test.ts` | Upgrades from 0008 and from a populated 0009, database guards, DB-01 (plans are written to `.local/evidence/db-01-plans.txt`) |
| `apps/mobile/test/checkout-flow.test.ts`, `test/component/` | The cashier flow and rendered screens (`pnpm test:components`) |
| `apps/api/test/proof-capacity.test.ts` | The places themselves, with fake timers (P04-10) |
| `apps/api/test/outage-related.int.test.ts` | Potentially related purchases: the exact window, midnight and daylight saving, receipts and tills, real histories, permissions, pages, and that a read writes nothing (P04-12) |
| `apps/api/test/outage-shops.int.test.ts` | More than 501 shops, shared names, filters, cursors (P04-11) |
| `apps/web/test/outage-submission.test.ts` | What each answer proves, and one key per exact request (P04-R01, P04-14) |
| `apps/web/test/account-continuity.test.ts`, `claim-model.test.ts`, `outage-model.test.ts` | One account per call with two people in one browser, with and without notifications or the API's check; the stored purchase claim; what a success must contain (P04-13, P04-14) |
| `apps/web/test/claim-store.test.ts` | Late answers and the one stored purchase: two purchases, one purchase in two tabs, two accounts, deadlines, earlier records, with and without Web Locks (P04-19) |
| `apps/web/test/account-presence.test.ts` | When a resumed page may show its account's data, and how often it asks (P04-18). `account-continuity.test.ts` also covers private files (P04-16) |
| `apps/web/test/session-refresh.test.ts` | Refreshes, questions and lock waits that are never answered, with controlled time: deadlines, lock release, no repetition, waiting tabs and late notifications, rotation before and after the deadline, late answers after a sign-out or another sign-in, gateway refusals, a body that never ends in a real `Response`, a resumed page (P04-20) |
| `apps/web/e2e/refresh.spec.ts` | The same in Chromium with connections that really stay open: a manager's unresolved decision and a shopper's claim survive and are sent once; pages that cannot restore their session in English and Arabic; two tabs; a lock held forever; a rotation never answered; a body that never ends (P04-20). Each journey waits the real 8-second limit |
| `apps/web/e2e/replacement.spec.ts` | The warning before an unfinished purchase is replaced, with scan requests and stored rows counted: returning, continuing, a double press, refused, expired and unanswered codes, the same purchase again, other tabs, another account, English and Arabic (P04-21) |
| `apps/web/e2e/verification-download.spec.ts` | The console's verification documents: the reviewer's account, refresh, late files after another sign-in or a sign-out, a page left without notifications, an expired second factor, other staff, Arabic errors (SEC-01) |
| `apps/web/e2e/journeys.ts` | Helpers the three files above share (not a spec) |
| `apps/web/e2e/checkout.spec.ts` | Shopper, capped-offer and outage journeys in Chromium |
| `apps/web/e2e/outage.spec.ts` | Claims the server really recorded whose answers are then lost or broken, the shop pages, and related purchases, in English and Arabic. `E2E_LIST_DELAY_MS=400` makes the paged lists slow to answer and to redraw, which the tests must survive (P04-R04) |
| `apps/web/e2e/recovery.spec.ts` | Two tabs and two accounts, with and without notifications, delayed answers, a file still being read, a resumed tab (P04-13); purchase claims, approvals and rejections whose answers are lost or broken, with their stored effects counted (P04-14) |
| `apps/web/e2e/continuity.spec.ts` | Proof downloads and who is audited (P04-16); a choice hidden from another account (P04-17); a suspended, restored or replaced dashboard, its second-factor prompt and its traffic (P04-18); late answers with two purchases, or one in two tabs, with the stored record compared (P04-19) |

**Phase 05 suites** (owner decision 51; [0021](../decisions/0021-returns-rewards-complaints.md)):

| Suite | Covers |
|---|---|
| `packages/domain/test/rewards.test.ts` | Return and correction arithmetic from inputs (the 12.99 example, correction then full return, visit minimum, LBP rounding, compensating corrections), QR and reservation deadlines (D8), reward state from the clock, complaint ownership, takeover and freeze (I3, I4), pickup and escalation windows across DST (D9, D10), the support role's capabilities |
| `apps/api/test/returns.int.test.ts` | LED-01; P05-01 cumulative returns, corrections, visit minimum, several programs, compensating correction; D1 ended programs; D2 shop and tenant denial; D3 POS references and duplicate refunds; D4 promotional purchases; honor and pause (I2); D6 review after collection; staged races on the purchase lock |
| `apps/api/test/rewards-collection.int.test.ts` | The full collection, single-use codes and tokens, two cashiers racing, participating shops and freeze (I6), rate limits, D8 boundaries at the deadline (RWD-01 part), reissue against confirmation (staged), handover review (D7), return and complaint against collection |
| `apps/api/test/complaints.int.test.ts` | RWD-01 end to end with the worker; takeover at the actual coverage end with a stale status; freeze; rejection window; support MFA, roles, masked phone, staff-read audit, conflict of interest |
| `apps/api/test/wallet-privacy.int.test.ts` | Wallet and history pages for both roles, an outage-approved purchase's return, deletion intake (D15), AUD-01, AUD-02, account separation, concurrent and delayed workers |
| `packages/db/test/phase05-schema.int.test.ts` | Upgrade from a populated 0012 database with the previous release's writes, database guards, DB-01 plans on 30,000 synthetic rewards, complaints and holds |
| `apps/mobile/test/rewards-flows.test.ts` | The cashier collection and customer flows: one key per action across Try again, a lost QR answer, refused commands, closed screens and sessions, staff and customer areas |
| `apps/api/test/rewards-integrity.int.test.ts` | Decision 52: a pause ends the exceptional review and nothing paused is collected (P05-05, both policies, corrections); D4 database guards and no staff outcome; a handover answer bound to its review (the review A/B regression, changed payload, foreign review, manager release, expired review, P05-07); short-code issuance, retry recovery and replacement (P05-11) |
| `apps/api/test/phase05-races.int.test.ts` | Decision 52 staged races and deadlines under contention (P05-06, P05-R03): a held row lock, commands queued in a chosen order (observed in `pg_stat_activity`, no sleeps), the controlled clock moved while they wait; QR confirmation, verification, QR issue, handover answer, complaint filing, manager response and decision, escalation, return at the program end, pickup notice delivery; return, correction, filing, handover report and manager release against collection or the answer, and code replacement against verification, each in both orders, with stored outcomes |
| `apps/api/test/returns-pos-date.int.test.ts` | Decision 52, D5: the refund's own business date across recording days and keys, bounds, shop-zone boundary, reuse on other dates, tills and shops, leading zeros, concurrent managers, partial returns, no receipt, 0013 rows |
| `apps/api/test/phase05-queues.int.test.ts` | Decision 52, P05-08 and P05-12: at least 250 synthetic records per queue in every state across shops, brands and retailers, identical timestamps; complete traversal, one view per complaint, foreign cursors, changes during traversal, the support coverage rule per subscription state; constant queries per page at 1, 20 and 50 and index plans at volume; the wallet at 0, 1, 20, 100 and 500 programs, holding 0, 1, 16, 80 and 400 rewards (four in five programs completed; at 500: 100 each expired, paused, collected, and available with an open review; decision 54, P05-R04). Decision 55 (P05-R04): exactly 500 earned rewards for one customer (625 programs, 125 in each of those states) among 6,000 other customers' rewards: stored counts asserted; every reward once (none missing, none repeated); 1 query for the first page and at most 2 for each later page, each page counted; first-page time printed, not asserted; the later page's plan |
| `apps/mobile/test/customer-recovery.test.ts`, `apps/mobile/test/component/CustomerHome.test.tsx` | Decision 52, P05-09: no command left blocked after navigation, late answers kept to their screen, background return, lost, failed and unreadable answers keep the key, the handover answer resent as itself, notices Try again and paging, the effective pickup date |
| `apps/api/test/phase05-history.int.test.ts` | Decision 53, P05-14 and P05-18: customer and shop histories of 0, 1, 20, 21, 75, 250 and 500 purchases of one source, outage purchases only, collections only, ties across page boundaries, microsecond timestamps, a mixed history of every source (pages of 7, 20 and 50), collected rewards at one instant, real service records, shops, brands and retailers, records added while paging; each compares the complete set of records the reader may see with the set reached by following the cursor; history cursors of another reader, history, kind or shop refused; first- and later-page query counts |
| `apps/api/test/phase05-races.int.test.ts` (P05-17) | Decision 53: verification waiting on the short code's own row past its expiry, exactly at it and 1 ms before; waiting on the reward row; a replacement queued behind, or committed before, a verification waiting on the code row; a committed verification replayed after expiry while the code row is held |
| `apps/api/test/phase05-queues.int.test.ts` (P05-18) | Decision 53: every pair of manager views, support open and resolved, review cases open and resolved and other list types refused; unknown and malformed cursors; another shop and retailer; anchors decided or resolved while paging still continue their list; queries for the first and later pages |
| `packages/domain/test/rewards-answers.test.ts`, `apps/web/test/pending-answers.test.ts` | Decision 53, P05-16: every phase 05 command answer: empty, unreadable, incomplete, invalid instants, wrong state, wrong record; fresh and recovered codes; on the web, an unusable 200 keeps the key and a valid answer closes it |
| `apps/mobile/test/customer-operations.test.ts`, `apps/mobile/test/rewards-flows.test.ts`, `apps/mobile/test/component/CustomerOperations.test.tsx`, `CustomerHandover.test.tsx` | Decision 53, P05-15 and P05-16: reproductions A (complaint edited after a lost answer), B (review B shown after a re-read), C (late answer of an earlier visit); disconnection, 500, 502, 503, 504 with codes, empty, cut-off and malformed bodies, every invalid code variant, a never-answered request, not-judged refusals, another account; the cashier's verification, QR and report; the held report and answer as rendered in English and Arabic |
| `apps/web/test/session-coordination.test.ts`, `apps/web/e2e/refresh.spec.ts` (P04-21) | Decision 53: a tab waiting for the refresh lock with the notification on time, late, never, or suspended; a given-up request that reaches the server later; a session question begun before the give-up; no lock-out; the marker's content and removal; storage unavailable. In Chromium, the timing of CI run 51109045511 restored as its own journeys (late and no notifications), with refresh requests, the stored session and the marker checked |
| `packages/domain/test/rewards-answers.test.ts` (P05-20) | Decision 54: complaint views per audience (missing, null and invalid actions; support notes outside support; missing reward and shop data; every status with its outcome and decision; invalid owner, escalation and instants; empty and truncated); purchase changes (an empty change, malformed lines and programs, another purchase, a change not listed or of another command, a return correction of another return, historical and nullable figures, a POS reference without its date or basis); the collection preview and a confirmation for another reward; whole deletion statuses; case outcomes by kind |
| `apps/mobile/test/customer-state-order.test.ts` (P05-21, P05-20 A) | Decision 54, with a staged fake server (judged on arrival, delivered when released): the reproduction (escalated, left, resolved by support, reopened closed, then the old answer); foreground during an escalation; older complaint and reward reads after newer ones; an older deletion status after a newer read; an old read after a newer command result; review A answered after review B is shown; a filing answered after the customer moved elsewhere; newer notices kept; delayed codes after reopening, after a pause, and a code cleared by a collected reward; sign-out with a late answer; incomplete escalation answers (no, null or invalid actions, no reward, no shop name, unknown status, empty, cut off) held and resolved once |
| `apps/mobile/test/component/CustomerComplaintAnswers.test.tsx` (P05-20 A) | Decision 54: an escalation answered without its actions, or with null actions, renders the last whole complaint with Try again (no exception; it threw `actions.map` at `6c39ad2`), and Try again resolves it under the same key, English and Arabic |
| `apps/web/e2e/returns-shops.spec.ts` (P05-22) | Decision 55 in Chromium with the database: Synthetic Manager B with a temporary second shop (a synthetic draft shop of Retailer B). A change of shop clears the open purchase, typed fields, search results, search text and a shown refusal, and shows the new shop's history. Delayed answers held by the network layer and released after the change (a search, a purchase read, Shop 1 → 2 → 1 with each) never replace the current screen. In flight and after a lost answer the selector is disabled and a change event sent to it directly is refused; Try again repeats the URL, key and body; after a confirmed result the change is allowed. Switching alone stores no change, ledger entry, reward, progress or purchase event. Server checks: another retailer's shop `forbidden`, the manager's other shop with this purchase `purchase_not_found`. Arabic on a phone-sized screen. Shared purchase helpers: `returns-fixtures.ts` |
| `apps/web/e2e/returns-continuity.spec.ts` (P05-19, P05-20) | Decision 54 in Chromium with the database: a return of five qualifying items without a POS receipt committed with its answer lost; every tab, the form and the search locked; leaving asks first; Try again with the same key and body; one change, one line, one ledger entry, one `purchase.returned`, progress 5 to 4; a second deliberate equal return under a new key (progress 3). A return correction in flight across a mode change, a purchase correction lost and then answered with an empty change, each recorded once with its audit event. Arabic on a phone-sized screen: a lost return and malformed lines. A confirmation answered for another reward never shows success; Try again collects the presented reward once |
| `apps/web/e2e/rewards-corrections.spec.ts` | Decision 52 in Chromium: code recovery and the review-bound answer, web notices page by page in Arabic, the POS refund date and duplicate refusal, the shop history, the complaint views and the resolved list to its end |
| `apps/web/e2e/rewards.spec.ts` | Manager returns and the rewards desk, the customer's collection confirmation and account page, the support desk, in English and Arabic |

**Sign-in budget.** The earlier browser specs already use almost all of the 30 sign-ins per address in 10 minutes. The limit is unchanged. The test API trusts one proxy hop, as production does, and the checkout journeys present their own client address; the other specs send none and keep theirs.

**PRV-01 scope.** Phase 04 covers the checkout part. Pausing campaign enrollment and raising its alert belong to phase 06, where campaigns exist.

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
| LED-01 | Earn across Dior A/B; buy at Guerlain; return one item | Shared Dior progress updates once; Guerlain isolated; original earning rule reversed. Phase 05: `apps/api/test/returns.int.test.ts` (Cedar Cup shops 1 and 2, Olive Crumb) |
| OUT-01 | Submit outage receipt twice; original purchase before program expiry | One approved ordinary credit; seven-day deadline if reward issued after expiry |
| RWD-01 | Expired collection QR, refusal near expiry, manager misses weekend response | Fresh QR under deadline; timed escalation and seven-day upheld collection. Phase 05: `apps/api/test/complaints.int.test.ts` with the worker sweeps |
| AUD-01 | Each staff read of a customer-linked record | One `staff_read.*` event with identifiers only (phase 05) |
| AUD-02 | Update, delete or truncate `audit_events` | Refused by the database (phase 05) |
| AUD-03 | Read return, case, complaint and history views as staff | No customer name, phone or account data; support sees a masked phone (phase 05) |
| MSG-01 | Two branches trigger the same program; user mutes before dispatch | Timers/caps enforced and muted marketing suppressed. Staged definition: [phase 06](#msg-01--two-branches-trigger-the-same-program-the-customer-mutes-before-dispatch) |
| QR-04 | Shopper's phone loses the claim response and retries with the same operation ID; the camera re-reads the consumed QR; a second shopper scans the same QR | One credit; the retry returns the original receipt (same transaction ID, programs and progress); the second shopper gets already-processed with no claimant details |
| BILL-04 | Fake gateway charges a renewal then times out; a duplicate success callback arrives under a new event ID; a refund event precedes its capture; the 24h retry falls due while the attempt is uncertain | No second charge; one term extension and one accounting event; out-of-order event reconciled by lookup; retry waits for resolution; finance case opened if still uncertain |
| PRV-01 | Fake WhatsApp fails, times out and reports tier exhaustion during a capped campaign | Retry-later shown; no promotional slot consumed; already-verified shoppers redeem; ordinary claims and settlement without discount proceed; campaign enrollment paused; alert raised |
| OPS-01 | Worker crashes after transaction commit but before provider response | Durable job survives restart; retries and reconciliation prevent duplicate effects. Staged crash points: [phase 06](#ops-01--worker-crashes-between-reservation-authorization-provider-call-answer-and-record) |
| OPS-02 | Deploy a release that fails readiness (Compose at Launch; ECS deployment circuit breaker at Scale), and separately take a provider offline | Previous image serves again on a compatible schema with no lost confirmed purchase; the provider outage triggers degraded behavior, not a rollback |
| DB-01 | Run the hot-path checkout queries against seeded volume; race duplicate claims, redemptions and receipts | Each query uses its intended index (plan recorded as evidence); unique constraints reject every duplicate under concurrency |
| UX-01 | Run shopper, cashier and retailer scenarios in Arabic and English | Correct direction, locale, error recovery and unchanged transaction meaning |

## Phase 06 acceptance contract (proposed)

Owner decision 57, checkpoint 1. **Proposed** with [0022](../decisions/0022-discovery-campaigns-and-reporting.md); no test below is implemented or run in checkpoint 1. Each checkpoint implements the rows it owns and records the evidence in [status](../delivery/status.md). Expected outcomes follow 0022: allowed and prohibited outcomes per race are in its [section 6.4](../decisions/0022-discovery-campaigns-and-reporting.md#64-race-analysis).

### Common fixtures and mechanisms

- **Retailers.** One **non-synthetic disposable retailer**, created per test, with a Platinum and a Growth variant: brand Cedar Cup, shops 1 and 2 in one program, a second brand Olive Crumb. Beside it, the **synthetic seed retailers**, whose activity must never appear in reports or receive a real send.
- **Customers.** A customer C with two device bindings (Android and iOS kinds, fake tokens) and a second customer D.
- **Consent.** A synthetic consent wording v0 in English and Arabic.
- **Shop hours and zones.** Shop hours in `Asia/Beirut`; a second shop in `Europe/Paris` for the DST and travel cases.
- **Clock.** The fake clock (`packages/platform`), set per step.
- **Push provider.** `FakePushProvider` with its delivery log as the only "external" evidence.
- **Staging.**
  - **Held locks.** A test transaction holds a row lock, and a second request is observed waiting (`pg_locks`) before the first commits. This is the phase 05 technique.
  - **Named hooks.** An injected `checkpoint(name)` function the worker awaits at each named point. The test resolves it, makes it throw (simulated crash, connection dropped without commit), or, for OPS-01 CP4 and CP5, kills a child worker process with `SIGKILL`.
- **Evidence per row:**
  - the test file and name;
  - the database rows after each step (reservation, dispatch, attempt states and reasons, exposure, timers, audit events);
  - the fake provider's delivery count;
  - the CI run.

### MSG-01 · two branches trigger the same program; the customer mutes before dispatch

- **Initial state.**
  - C has consented to Cedar Cup and has two attached bindings.
  - Nothing is dispatched today, the exposure is 0 of 3, and the program timer is absent.
  - Shops 1 and 2 are open, and C is outside quiet hours.
- **Staging (checkpoint 5 through the planner entry point; again at checkpoint 8 through the proximity API):**
  1. Planner transactions T1 (shop 1) and T2 (shop 2) start together. T1 inserts the reservation and is held before commit. T2's insert is observed waiting on the unique key.
  2. T1 commits. T2 completes with no row inserted.
  3. **Variant A, the mute first.** The mute M commits (`POST /v1/me/programs/{id}/mute`, or the brand mute). Then the worker runs authorization A.
  4. **Variant B, the mute during dispatch.** A is held by a hook after taking the anchor. M is observed waiting on the anchor. A commits the dispatch, then M commits, then the lease L runs.
  5. **Variant C, the allowed late mute.** L commits, then M commits, then the provider call runs.
- **Expected database effects.**
  - In every variant: exactly one reservation for the program, customer and window.
  - A: reservation `suppressed (program_muted | brand_muted)`; no dispatch, no attempt; exposure 0; no `brand_exposures`; **the timer not advanced**.
  - B: one dispatch whose attempts end `cancelled (program_muted)`; the dispatch closes `withheld`; exposure released to 0; the timer restored to its state before A, absent here ([0022, section 7.7](../decisions/0022-discovery-campaigns-and-reporting.md#77-reminder-timers)).
  - C: one dispatch `accepted`; exposure 1; one brand slot.
- **Expected provider effects.** A and B: 0 deliveries. C: one delivery per binding, two in total for one dispatch. No variant makes a second call.
- **Recovery.** None needed. Rerunning the planner and the worker changes nothing.
- **Classes.** A (local) and B (CI).

### OPS-01 · worker crashes between reservation, authorization, provider call, answer and record

C has consented, has one binding, and has one campaign reservation due. Each crash point is a separate test.

| Point | Crash | After restart: database | After restart: fake provider |
|---|---|---|---|
| CP1 | After the reservation commits, before authorization | Authorized once, then `accepted` | 1 |
| CP2 | Inside authorization, before commit (hook throws) | No partial dispatch, exposure or timer; then authorized once, `accepted` | 1 |
| CP3 | After authorization commits, before the lease | Attempt `ready`, leased and `accepted` | 1 |
| CP4 | After the lease commits, before the provider call (process killed) | After `lease_until`: attempt `uncertain (lease_expired)`, dispatch `uncertain`, exposure kept, **never resent** | **0**: the documented trade-off, a possible miss |
| CP5 | After the provider accepted, before the answer reached the worker (the fake accepts, then the process is killed) | `uncertain`, never resent | **1** |
| CP6 | After the answer, before the record commits | `uncertain`; a late record of the same lease, if it ever arrives, may set `accepted` | 1 |
| CP7 | After the record commits | `accepted`; nothing changes | 1 |
| CP8 | A retryable rejection, then a crash during the backoff | Attempt `ready` with `attempt_count` 1; later `accepted` | 2 calls, 1 accepted |

The reconciler and the worker heartbeat are observed. An `uncertain` count above its threshold raises the alert. Classes A and B. Real-provider timing is class F.

### Race, recovery and rule suites

| ID | Covers | Mechanism | Expected (database; provider) |
|---|---|---|---|
| MSG-02 | R01: consent off by default; nothing implies it | Enrollment by claim, brand page view, QR scan, collection, permission grant, plan upgrade | No consent event or preference written; reservations `suppressed (no_consent)`; 0 deliveries |
| MSG-03 | 0022 race 1; readiness 3 | Withdrawal staged before A, between A and L, after L | 0022 allowed outcomes only; earned rights, wallet, history and transactional notices unchanged (compared row for row) |
| MSG-04 | Race 2; readiness 2 | Brand mute and program mute, as MSG-03 | As MSG-03; a program mute leaves the brand's other programs eligible |
| MSG-05 | Race 3; readiness 4 | Billing freeze held against an expansion page, A and L; a lapse by clock only | No lease after the freeze or lapse; the run `paused_frozen`; reservations suppressed |
| MSG-06 | Race 14 | The first grant inserting the anchor while A runs | No send without consent; at most one wait |
| MSG-07 | R14 separation | Mute, withdraw and reach the cap, then trigger transactional notices | Transactional notices unaffected; never in `message_*` |
| MSG-08 | Readiness 17 | Program closed, shop removed or flag off between planning and A or L | `suppressed` or `cancelled` with the matching reason |
| REM-01 | Race 7; readiness 1 | Two planners (also MSG-01), two inactivity sweeps | One reservation |
| REM-02 | Race 5; readiness 5 | A claim held on progress against A and L | No reminder leased after the purchase; checkout waits at most one dispatch transaction (measured) |
| REM-03 | Race 6; readiness 6 | A completion between planning and A or L | The progress reminder suppressed; a collection nudge planned separately |
| REM-04 | Plans and program windows | Basic 30 days; Growth choices (P06-D08 values); a program ending before due | Scheduled only while live; one per inactive period (if approved) |
| OPS-03 | Race 8; readiness 7 | Two worker loops on one customer | One provider call per attempt |
| OPS-04 | Race 15; readiness 10 and 14 | Expired `pending`, `sending` and `ready` rows; a late record | `expired`, `uncertain`, `cancelled`; never `uncertain` → `ready` |
| OPS-05 | Provider failure classes; readiness 9 | Fake: permanent, retryable, ambiguous, quota, breaker open | Retries only for retryable within 3 and the window; ambiguous never resent; dead-letter alert |
| CAP-01 | Race 13; readiness 15 | Four candidates of three brands, two workers | Exactly 3 dispatches, distinct brands, priority and rotation order; the rest deferred or `daily_cap` |
| CAP-02 | Grouping; readiness 13 | Two shops of two brands qualify together | One grouped dispatch, one count; brand rows per P06-D07 (both options parameterized) |
| CAP-03 | Exposure release | Every attempt cancelled; every attempt permanently failed; one uncertain | Released, released, kept |
| DEV-01 | Registration | The same installation twice; the same token on another account | One active binding; the token moved and the old binding detached |
| DEV-02 | Sign-out | Sign-out with ready attempts | Attempts `cancelled (device_detached)`; 0 deliveries |
| DEV-03 | Race 9; readiness 11 | Token replaced around L and R | Old generation invalidated only; a retry uses the new token; no duplicate after accepted or uncertain |
| DEV-04 | Race 10; readiness 12 | A signs out; B signs in on the same installation | 0 of A's attempts reach B's binding |
| DEV-05 | Several devices; readiness 13 | Two bindings: accepted plus failed, accepted plus uncertain, both invalid | Outcome `accepted`, `accepted`, `failed`; one exposure |
| TZ-01 | R04 examples 1 to 4 and 8 | Device zones Dubai and Beirut; travel to Paris; repeated zone changes; no zone | Exposure days never overlap (exclusion constraint); at most 3 per day row; the fallback chain |
| TZ-02 | DST; R04 example 7 | Asia/Beirut spring-forward (00:00 missing) and fall-back; Europe/Paris | Day starts at the first local instant; 23 and 25 hour days; a nonexistent scheduled time refused at authoring |
| TZ-03 | Quiet-hour and opening-hour boundaries; R04 examples 5 and 6 | 20:59:59, 21:00:00, 08:59:59 and 09:00:00 local per device; overnight shop hours | Quiet from 21:00:00 to 08:59:59 inclusive; opening-hour precedence per P06-D09 (parameterized) |
| CMP-01 | Roles (R25) | Cashier, manager at own and another shop, owner without and with MFA, moderator, other retailer | Only the matrix in [roles](../product/roles-permissions.md) succeeds; refusals reveal nothing |
| CMP-02 | Versioning | Edit after scheduling; reservations planned before a new version | Refused (`campaign_not_editable`); each reservation keeps its version |
| CMP-03 | Race 4 | Cancellation against A and L, and against an offer approval | No lease or new approval after the cancellation; approved redemptions honored |
| CMP-04 | Downgrade and shop removal | Renewal to a lower tier; slot removal | Clamped or `disabled` in the campaigns loop; billing transaction unchanged |
| CMP-05 | Offer reuse | An authored offer through the existing QR-01 and QR-02 journeys; withdrawal | Phase 04 behavior identical; `offers` rows as phase 04 expects |
| GEO-01 | Accuracy | Points at exact radius, at the antimeridian, near the poles; zero distance | Exact haversine inclusion; correct split boxes |
| GEO-02 | Density and plans | 1,000, 10,000 and 100,000 shops, uniform and mall-clustered | The intended index in the plan; latency and candidate counts recorded (not targets) |
| GEO-03 | Ordering and pages | Several shops at one coordinate; pages of 1 | Deterministic `(distance, id)`; a cursor for another point refused |
| GEO-04 | Input | Invalid, out-of-range, over-precise and Arabic-Indic coordinates; a huge radius | 400 with no query; the point never in logs |
| PRX-01 | Readiness 16 (checkpoint 8) | Duplicate, out-of-order and stale events; re-entry at 29:59 and 30:00 minutes outside | One visit; no alert for stale events; every-visit at 30 minutes only |
| RPT-01 | Reports | Purchases at shops 1 and 2 by one customer; a second brand | Brand customers counted once; brands separate; isolation from another retailer |
| RPT-02 | Synthetic exclusion | Synthetic and non-synthetic activity side by side | The synthetic activity is absent from every report |
| RPT-03 | First brand purchase and attribution | A first purchase via a campaign offer; a first purchase without it; an outage-claim purchase; a return (P06-D11, P06-D12) | As the approved rules; redemption-linked count exact |
| RPT-04 | Corrections and delays | A return and a delayed outage approval dated earlier | The affected shop-days rebuilt; first-purchase record per P06-D11 |
| I18N-06 | English and Arabic | Consent text, preferences, Discover, campaign editor and reports in both languages, RTL, Western digits | Correct direction and digits; the wording's language recorded with the consent |

### Verification classes

| Class | What it can show | Phase 06 items |
|---|---|---|
| A. Local, zero cost | Everything above with fakes, PostgreSQL 17 and the fake clock | All rows |
| B. Mandatory GitHub CI | The same suites in the five existing jobs, with no workflow change | All rows |
| C. Android emulator | Discover with injected coordinates (`adb emu geo fix`, Maestro `setLocation`), consent and preferences, Arabic, local notification rendering only | Checkpoints 3, 4 and 5 screens |
| D. Native development build | Real token registration, background task wiring (deferred: P06-D16) | None in phase 06 unless authorized |
| E. Physical devices | Push display, background geofencing, battery, missed, late and wrong-shop rates (deferred: P06-D17) | None in phase 06 |
| F. Real providers and production | FCM and APNs code mapping, acceptance rates, the 10,000-recipient campaign with 10 QR per second, the production time-zone database | Release readiness |

Build CI in layers: lint/typecheck/unit → ephemeral PostgreSQL + migrations/integration → API contract and web journey → build artifacts. Include real-device release checks for scanner, background limits, permissions, deep links and push. Record device/OS, build ID and screenshots or redacted event evidence. Seed a synthetic account explicitly excluded from business reports.

Baseline load exercise: 10 QR issues/second for 15 minutes and a 10,000-recipient campaign; include actual status polls, login spikes, backoff, task/DB pressure and p95 scan confirmation. Test twice forecast busy-hour peak and two-second target with no lost/duplicate confirmed purchases. From Growth remove one serving instance. Record observed figures; passing a toy local test does not establish production capacity.
