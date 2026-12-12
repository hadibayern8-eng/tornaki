# 0014 · Loyalty programs, versions and the ledger foundation

- **Status:** Accepted (implementation phase 03)
- **Date:** December 12, 2026
- **Decider:** Technical lead, within the business flow and the owner's phase 03 authorization
- **Context:** Phase 03 adds loyalty programs, their versioned terms, live extension, the auditable ledger with derived progress, the sharing/exclusive selection engine and the cashier tiles ([phase brief](../delivery/phases/03-programs.md); business flow: **Creating a loyalty program**, **Cashier checkout**, **Completion, collection, and history**). Purchases, returns and collection come in phases 04 and 05, and they will write to this ledger.

## Decision

1. **Where the code lives.**
   - Pure rules are in `packages/domain/src/programs/`: terms validation, earning arithmetic, the program window and lifecycle, the coverage limit, extension decisions, selection, spend parsing and time-zone conversion. They are also exported as `@tornaki/domain/programs`, so the web and mobile bundles skip the phone library.
   - Orchestration is in `apps/api/src/loyalty/`:
     - `ProgramsService`: drafts, publication, corrections and extension
     - `ledger.ts`: earning, reversal, adjustment and reconciliation
     - `CashierProgramsService`: tiles and the selection preview
     - `ContactEmailService`
   - **No new package.** Only the API uses this code in phase 03. Phase 04 checkout will also live in the API.
2. **Schema** (`0006_programs_ledger`, forward-only and additive). The tables are `programs`, `program_shops`, `program_versions`, `ledger_entries`, `program_progress`, `program_rewards` and `contact_email_challenges`, plus two retailer columns. The database itself guards the invariants:
   - **Same brand and retailer.** `shops (retailer_id, brand_id, id)` becomes referenceable, and `program_shops` points to both the program and the shop through that triple. A shop of another brand or retailer cannot be attached, even by direct SQL.
   - **Published terms are immutable.** A trigger refuses any change to the earning rule, reward, sharing, return policy, zone, start, cutoff or status once a program is published, and refuses any shortening of the end. A second trigger refuses changes to `program_shops` of a published program.
   - **Append-only history.** `program_versions` and `ledger_entries` refuse `UPDATE` and `DELETE`.
   - **Uniqueness and scope.** Unique indexes allow one earning per originating transaction and program, one reversal per entry and source, one progress row per customer and program, and one reward per customer and program. Composite keys keep a reversal in its original's program and customer, and an entry's shop among the program's shops.
3. **Versions.**
   - Version 1 is the publication. A content correction (name, description or emblem) and an extension each add a version.
   - Earning terms are identical in every version by construction, so existing participants keep the terms they joined under.
   - Each ledger entry records the version in force at the purchase instant (0015).
4. **Lifecycle from the clock.**
   - A published program's phase (scheduled, active or expired) is computed from `starts_at`, `ends_at` and the injected clock. No worker has to run for a program to open or close at its local cutoff.
   - The window is local midnight on the start date to the published local cutoff on the end date, in one IANA zone. A local time that falls in a spring-forward gap moves to the first valid instant, which matters in Beirut, where clocks jump at midnight.
   - Conversion uses `Intl` only, with no new dependency.
5. **Entitlement.**
   - Publication, extension, tiles, the selection preview and earning all use `loadEffectiveEntitlement` with the shop ID, never `subscriptions.status`.
   - The end date may not pass the confirmed paid-through date, nor a participating shop's confirmed removal date (`coverageLimit`). An expected renewal never counts.
6. **Extension.**
   - It applies to a published, unexpired program, only later, and only within coverage.
   - The same date again is a no-op, which makes duplicates idempotent; concurrent requests serialize on the program row lock.
   - Rewards and any individual collection deadline (`program_rewards.individual_collect_until`, used by later phases) are untouched.
   - It writes `program.lifecycle` and `program.expiry_rescheduled` outbox events. Their consumers arrive with notifications (phase 06); the worker's dispatcher leaves unknown topics pending.
7. **Ledger semantics.**
   - **Progress.** Every entry is a signed integer delta. Progress is updated in the entry's transaction: a positive delta upserts, and a negative delta updates the existing row. PostgreSQL checks CHECK constraints on the proposed insert row before resolving a conflict, so a negative upsert would be refused.
   - **Completion.** Completion is claimed with a conditional update, so exactly one entry completes a program per customer, under any concurrency. Lock order is program (share), then the progress row.
   - **Timing.** Earning is judged at the original purchase time, as the outage-claim rule requires.
   - **No public endpoint grants credit.** The functions are an internal entry point for phases 04 and 05 and for tests.
8. **Selection.** `selectPrograms` is pure:
   - When every eligible program shares, they are all credited automatically.
   - When any eligible program is exclusive, the customer chooses between the sharing set and each exclusive program on its own.
   - Excluded programs carry a reason.
   - The API exposes it only as a cashier preview.
9. **Contact details before going live.**
   - **Mobile:** the owner's verified number from phase 01.
   - **Email:** confirmed with a six-digit code sent through the existing `EmailSender` port, which is the local file mailbox in local and test. The code is stored only as a keyed HMAC under `VERIFICATION_CODE_KEYS`, with its own digest context, so a phone digest can never verify an email code.
   - Changing the contact email requires verifying it again.
10. **Visual identity.** A program has an emblem from a fixed set. Replacing it is an allowed content correction. Program photographs wait for a public media store, because the evidence store is private and malware-scanned.

## Alternatives considered

- **A `packages/loyalty` package, like `packages/billing`.** Rejected for now: only the API uses this code. Extracting it later costs a move, not a redesign.
- **Lifecycle written by the worker (scheduled → active → expired).** Rejected for the same reason as stale billing status: a stopped worker would keep a program open after its cutoff.
- **Storing progress only, without entries.** Rejected: the business flow requires history, linked reversals and reconciliation.
- **Program images through the evidence store.** Rejected: that store is private and meant for verification documents.
- **A date and time library.** Not needed: `Intl` covers zone conversion, and the DST tests pass.

## Evidence

- `packages/domain/test/programs.test.ts`: zones and DST gaps, the cutoff, coverage and the BRF example, extension, integer earning, the three-program selection, spend parsing.
- `apps/api/test/programs.int.test.ts` (PostgreSQL, fake clock): the phase acceptance demonstrations.
- `apps/api/test/programs-api.int.test.ts`: the same through the built API.
- `packages/db/test/programs-schema.int.test.ts`: 0006 over a populated 0005 database.
- Browser and mobile view tests are listed in [status](../delivery/status.md#phase-03-evidence).

## Consequences

- Phase 04 must create sales and call `recordEarning` inside the claim transaction, with the customer's selection already checked against `selectPrograms`.
- Phase 05 implements returns through `reverseEntry` and applies each program's published return policy to `program_rewards`.
- **Date columns.** `pg` returns `date` columns as `Date` objects at local midnight; use `localDateText` (`@tornaki/db`). The phase 02 `bank_transfers.value_date` defect is fixed under owner decision 14 ([0015](0015-historical-entitlement-and-ledger-integrity.md), point 10).
- **Amended by [0015](0015-historical-entitlement-and-ledger-integrity.md).** Earning is judged under the version in force at the purchase instant (not `current_version`) and against historical, not current, entitlement; ledger columns are bigint; the Visit card is a third mechanic; retries return stored original results.
