# 0013 · Billing corrections: effective entitlement, funding, durable retries, gateway outcomes and named dual control

- **Status:** Accepted. Supersedes points 3 (gateway outcomes) and 7 (interpretations awaiting confirmation) of [0010](0010-billing-engine-and-payment-gateway.md); the rest of 0010 stands.
- **Date:** December 11, 2026
- **Decider:** Technical lead (phase 02 independent-review corrections), within the owner's decisions 8 to 12 (business-flow revisions R5 to R9)
- **Context:** The independent review of commit `76bf013` found that benefits followed the stored status even when the worker was behind (finding 3); that a system calculation could stand in for the finance proposer (finding 4); that a gateway exception or timeout could be treated as a failure, and two processes could act on one attempt (finding 5); and that retry de-duplication lived in worker memory. The owner approved revisions R5 to R9 the same day.

## Decision

1. **Effective entitlement** is one pure function, `effectiveEntitlement` (`packages/domain/src/billing/effective.ts`), loaded by `loadEffectiveEntitlement` (`packages/billing/src/effective.ts`). Its inputs are stored facts and the injected clock: status, paid-through, cancellation, and the renewal date of a qualifying uncertain automatic-renewal attempt. It never calls a provider. Grace runs 72 hours from the renewal date. The API (overview, subscription view, cashier operational status, publishing, purchase guards) and phase 03 use it; nothing grants benefits from `subscriptions.status` alone.
2. **Invoice-line funding** (`invoice_line_funding`) records how each charge line was paid, traced to root sources (cash attempt or account credit), with the upgrade path in `via_line_id`. Allocation is pure and deterministic (`allocateFunding`): unused credit goes to the same shop's new line first; the rest, account credit and then cash (with tax) are split in proportion to the remaining balances by the largest-remainder method. Rows are written at settlement, or computed the first time a refund needs them for invoices settled earlier. A rejected shop's refund is per root: its lines' rows, less rows that moved out through its lines, less earlier refunds, with cash capped at what remains on the attempt.
3. **Durable retry decisions.** Each failure writes the retry decisions (scheduled, skipped with a reason, exhausted) in the same transaction, from `retryDecisionsAfterFailure` (pure). Running a retry locks its row and requires the earlier one decided and no open attempt. Workers keep no memory between passes.
4. **Explicit gateway outcomes.** `createHostedCheckout` returns `created`, `rejected`, `unavailable` (nothing sent) or `uncertain`. Only `rejected` and `unavailable` close an attempt. A thrown error, a timeout or an unexpected answer is uncertain, as is a capture whose amount or currency does not match. Stored-card charges and lookups follow the same rule.
5. **Attempt lease.** An attempt in `created` carries `lease_until`, set by the creator. Only the holder calls the provider. Recovery claims the lease with a conditional update after it lapses, so concurrent workers act once. The attempt ID stays the provider's idempotency key.
6. **Named two-person control.** System calculations are stored as `suggested`, never as proposals. A finance operator proposes (named, timestamped), and a different finance approver approves. The service checks both people and rechecks the role inside the transaction; migration 0005 adds named dual-control constraints for refunds, compensations and manual case resolutions. Compensation amounts are fixed by the R6 formula; the operator cannot change them.
7. **Module boundaries** (finding 6): quotes move from `subscriptions.ts` to `quotes.ts`; retailer evidence and case submission move from `RetailService` to `VerificationService`; the web quote box and the finance console are separate components. `settlement.ts` keeps one settlement function with its helpers (one responsibility, one lock order). `landing.css` stays as it is: it holds one page's styles and the corrective task forbids a redesign.

## Phase 02 closure amendment · December 11, 2026

- **Decision 13 approved.** Point 2 above, the proportional, largest-remainder funding allocation, is now an approved business rule (revision R10), not a technical default.
- **Renewal capture date.** The renewal branch of settlement no longer treats every original renewal attempt as on time. An attempt counts as on time only if it was captured by the renewal date, or within the 72-hour window counted from when the platform made it. Compensation covers the time effective entitlement actually withheld benefits, including a lapse caused by a late worker, and excludes the grace. No schema change. **Superseded on December 12, 2026** by owner decision 15 (business-flow revision R12): the 72-hour-from-the-attempt window was never approved; only a capture at or before the renewal deadline keeps it, and compensation is derived from historical availability ([0015, points 11 and 15](0015-historical-entitlement-and-ledger-integrity.md#final-corrections-migration-0008); [billing: renewal timing](../product/billing.md#renewal-timing-revision-r12)).

## Alternatives considered

- **Have the worker keep the status current and trust it.** A stopped or late worker would grant benefits past coverage. Reads must judge the clock themselves.
- **Fix the funding split credit-first instead of proportionally.** Either is deterministic. The proportional split was implemented as the neutral default, and the owner approved it on December 11, 2026 (owner decision 13, business-flow revision R10). Credit-first is not used.
- **A separate lock table or advisory locks for attempts.** A lease column on the attempt row is visible in data, survives restarts and needs no new mechanism.
- **Keep `pending_approval` with a null proposer for system refunds.** That is exactly the defect: one person could approve a system suggestion alone.

## Evidence

- `packages/domain/test/corrections.test.ts`: formula, month-length, partial-day and coverage cases for compensation; funding conservation and tracing; every retry-decision row; effective-entitlement boundaries.
- `packages/domain/test/renewal-timing.test.ts` and the closure block of `packages/billing/test/corrections.int.test.ts`: on-time, late-worker, genuinely late, retry, manual late payment and duplicate settlement under a controlled clock.
- `packages/billing/test/corrections.int.test.ts` (PostgreSQL): R5 dates, R8 under concurrent and restarted workers, R9 choices and stale quotes, stale-status entitlement, gateway outcomes and crash recovery, R7 refunds by source, dual control including revoked roles and database constraints.
- `packages/db/test/retail-schema.int.test.ts`: 0005 on a populated 0004 database (backfill, balances, rerun, old-release writes).
- CI evidence is recorded in [status](../delivery/status.md).

## Consequences

- [billing](../product/billing.md) documents the states, effective entitlement, retry table, funding, compensation, the R9 extension choice and gateway outcomes. [data and API](../architecture/data-api.md) lists migration 0005 and the new routes and fields.
- Phase 03 must call `loadEffectiveEntitlement` (with a shop ID for shop coverage) for earning, publishing, campaigns, nearby alerts and purchase QRs.
- A real gateway adapter must map its answers onto these outcomes and time out well inside the lease.
