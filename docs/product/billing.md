# Subscription and accounting implementation

> **Authority.** This is an implementation contract derived from the [business flow](business-flow.md). Where the two differ, the business flow governs business behavior.

One retailer plan applies to all subscribed brand-locations. One shop is included. Gate additional location creation on the add-on subscription; gate activation separately on verification. First shop approval makes the retailer eligible to pay; the first paid term starts on the verified successful payment date, and activation requires settled payment (revision R5). Additional shops accrue from subscription including review time. A final rejection refunds that shop’s affected fees.

Publish versioned Basic/Growth/Platinum catalogs. The initial proposed base rates are $10/$20/$30 and add-ons $5/$8/$12 monthly. Terms are prepaid 1, 3 or 12 months, with annual fee equal to ten monthly fees. Preview full renewal, effective dates, invoice references and tax for the billing country. Public signup and local billing eligibility are distinct.

| Operation | Rule to implement |
|---|---|
| Add shop | Prorate to the shared paid-through date at the applicable term rate; preview amount due now and whole-account renewal |
| Upgrade | Quote new term and all shops, credit unused discounted base/add-on lines across every paid interval including future extensions, carry excess noncash credit; settle once |
| Extend term | Append 3 or 12 months on same plan after resolving pending cancellation/downgrade. Reschedule renewal reminders. Owner can separately lengthen a live loyalty program through paid coverage without resetting progress |
| Downgrade or remove | Schedule for next renewal, keep paid access and allow reversal before effective date. Preview settings trimmed and incompatible campaigns stopped |
| Late payment | Freeze benefits immediately; automatic mode retries at 24h and 72h; manual mode only prompts. Restart paid term on successful late payment. Preserve history, complaints and collection access through valid deadlines |
| Manual transfer | Unique reference and cleared-funds reconciliation. Quarterly/annual or qualified low-cost domestic monthly channel. Issue instructions early. The term is dated at the cleared-funds value date; benefits start at the dual-control approval ([bank transfers, R11](#bank-transfers-revision-r11)) |

The platform owns subscriptions and credit allocation; provider owns payment events; acquirer/network decides disputes; Odoo posts invoices and credit notes. A browser redirect is never sufficient evidence of payment. Webhook receiver verifies and records the raw-event digest, worker processes idempotently; daily reconciliation opens a finance exception for unmatched amounts. Default to local synthetic gateway. Release automatic variable-amount renewals only after contract and test evidence. Include the BRF six-shop example, two stacked periods, quote expiry, duplicate success and rejected-shop refund after upgrade in regression fixtures.

## Payment callbacks, duplicates and timeouts

Governing sections: business flow launch answer 1 ("Never pay the same value twice"), launch answer 2, follow-up answer 12, *Subscription experience*, and *QR and billing integrity* under *Production reliability and security*. Provider-side rules are in [integrations](../architecture/integrations.md#provider-failure-behavior).

- **Receipt of a callback.** Verify the signature over the raw body. Store the raw-event digest and the provider event ID under a unique `(provider, provider_event_id)` constraint, acknowledge with 2xx and leave processing to the worker. A repeated delivery of the same event is acknowledged and not processed again.
- **One effect per payment attempt.** Every charge belongs to one platform payment attempt, tied to a quote or invoice reference. The term extension, covered period, credit allocation and accounting event commit in one transaction keyed by that attempt. A second success report for the same attempt, even under a different event ID, is recorded for reconciliation and changes nothing. If a gateway sends its settlement callback twice, the retailer's term extends once (test BILL-02 and BILL-04).
- **Out-of-order events.** A failure after a success, a refund before its capture, or a dispute notice for an unknown charge is checked against the provider's current state by lookup before anything is applied.
- **Redirects.** A browser redirect from hosted checkout is never evidence of payment. Activation, upgrade, extension and add-on unlock commit only on a verified settlement.
- **Uncertain result.** This covers a gateway call that times out, such as a merchant-initiated renewal or a refund, and a hosted checkout that returns without a callback. Record the attempt as uncertain and keep its pending state. Do not start another charge for the same invoice, whether a scheduled 24-hour or 72-hour retry or a Pay now, until a lookup by the provider reference resolves the earlier attempt. If the lookup cannot settle it, open a finance reconciliation case. The retailer sees that payment confirmation is pending. A timeout can occur after the provider has already charged.
- **Uncertain renewal: approved.** The owner approved the uncertain-payment rules on December 11, 2026 (business-flow revision R3, *Subscription experience*). The [earlier proposal](proposals/uncertain-renewal-payment.md) is superseded. The state machine below implements them.

## Subscription states and transitions

Derived from *Retailer account and subscription*, *Subscription experience* (including revision R3) and *Cancellation and shop removal*. Implemented in `packages/domain/src/billing/state.ts` (pure) and `packages/billing` (transactions).

| State | Meaning | Benefits |
|---|---|---|
| `awaiting_approval` | Plan, term and renewal mode chosen; no shop approved yet | None. Nothing is charged. |
| `awaiting_initial_payment` | First shop approved: the retailer may pay; no term has started (R5) | None. No confirmation grace (R3, rule 17). |
| `active` | Paid through `paid_through` | All plan benefits |
| `renewal_pending_confirmation` | The automatic renewal charge at `paid_through` is uncertain | All plan benefits, for at most 72 hours from the renewal date |
| `frozen` | Renewal failed, a manual renewal is unpaid at the deadline, or grace expired | Frozen: no new earning, publishing, campaigns, nearby alerts or purchase QRs. Collection-only access to earned rewards. |
| `ended` | Cancelled and the paid term is over | None |

| From | Event | To | Effect |
|---|---|---|---|
| `awaiting_approval` | First shop approved | `awaiting_initial_payment` | Initial invoice created for the base plan (service dates shown as a preview); no term starts |
| `awaiting_initial_payment` | Initial invoice settled | `active` | Term starts at the provider's capture time; `paid_through` = capture time + term; invoice lines and the covered period carry those dates (R5) |
| `active` | Automatic renewal charge succeeds | `active` | Captured at or before the old `paid_through`: new term from it; captured after it: a full term from the capture ([R12](#renewal-timing-revision-r12)) |
| `active` | Automatic renewal charge declined | `frozen` | Retries at 24 h and 72 h after the original attempt; Pay now offered |
| `active` | Automatic renewal charge uncertain | `renewal_pending_confirmation` | Lookups at 15 min, 1 h, 6 h, 24 h; banner and notices "Do not pay again" |
| `active` | Manual renewal unpaid at `paid_through` | `frozen` | Pay now offered; no automatic charge |
| `renewal_pending_confirmation` | Provider confirms capture | `active` | Captured at or before the original renewal date: new term from that date, however late the confirmation (R12) |
| `renewal_pending_confirmation` | Provider confirms failure | `frozen` | Failed-payment rules: retries anchored to the original attempt (24 h, 72 h), decided durably as in [retry decisions](#retry-decisions-revision-r8) |
| `renewal_pending_confirmation` | 72 hours pass unresolved | `frozen` (`confirmation_grace_expired`) | Finance case continues; notice "frozen at the grace limit" |
| `frozen` | Renewal payment later confirmed captured at or before the renewal date | `active` | Term from the original renewal date; compensation for the time benefits were actually unavailable (rule 11, R6) |
| `frozen` | A payment captured after the renewal date settles: the original attempt captured late, a retry, Pay now or a bank transfer with a later value date | `active` | Full term from the successful payment date; pending retries cancelled; the unpaid gap is not compensated |
| `frozen` | Upgrade settles | `active` | Fresh term at the higher tier from settlement; obsolete retries cancelled |
| `active` with cancellation | `paid_through` reached | `ended` | No charge |

Cancellation, downgrades and shop removals are scheduled changes, not states: they take effect at the next renewal date and can be reversed before it.

## Financial invariants

Each is enforced in PostgreSQL (constraint or unique index) or by one locked transaction, and has a test.

1. **Integer minor units.** Every amount is an integer number of minor units with an ISO currency. Proration is computed as an exact rational and rounded once, half up, per line.
2. **One open attempt per invoice.** A partial unique index allows at most one `created`, `pending` or `uncertain` payment attempt per invoice. While one exists, no charge, retry, Pay now or bank-transfer settlement can start for that invoice (R3, rules 12 and 13).
3. **One effect per invoice.** An invoice is settled by exactly one attempt (`paid_by_attempt_id`). A second success for the same attempt, under any event ID, changes nothing. A success from a different attempt for an already-paid invoice is a duplicate payment and creates one refund to its original method (R3, rule 15).
4. **One provider event.** `payment_events (provider, provider_event_id)` is unique; a redelivered event is acknowledged and not processed again.
5. **Unused credit once per source line.** An upgrade credits each prepaid base or add-on line at most once (`invoice_lines.source_line_id` unique among active credit lines).
6. **Account credit never negative.** `account_credits.remaining_minor` stays between zero and the issued amount; applications are unique per credit and invoice.
7. **One accounting event per settlement.** `accounting_events (kind, source_id)` is unique and the event is written only in the settlement or refund-success transaction (R3, rule 24).
8. **Refunds once.** Each refund has a unique source key, such as the rejected shop slot or the duplicate attempt.
9. **Dual control.** A reconciliation resolution, a manual refund or adjustment, a bank-transfer settlement and a compensation grant each need a proposer and a different approver, checked by a constraint (R3, rule 22).
10. **Server-side prices.** Quotes are computed on the server from the versioned catalog, bound to the subscription's version and expire. A commit with an expired or stale quote is refused.
11. **Browser redirects prove nothing.** Returning from hosted checkout only schedules a provider lookup.

12. **Funding conserves value.** Every settled invoice records how each charge line was funded (below); the rows of one invoice add up exactly to what funded it, and a refund never exceeds the remaining value of a root source.
13. **Named two-person control.** A system calculation is a *suggestion*, never a proposal. Proposals carry a named finance proposer; approvals a different named approver. The database refuses an approved or granted dual-control record without both people, or with the same person twice (migration `0005`).
14. **Effective entitlement is time-aware** (below): a stale stored status never grants benefits beyond paid coverage or the 72-hour grace.

## Effective entitlement

`effectiveEntitlement` in `packages/domain/src/billing/effective.ts` decides benefits from the stored state, the paid-through date, the qualifying uncertain renewal attempt and the injected clock. It never calls a provider. The billing package loads its inputs (`loadEffectiveEntitlement`, optionally inside a protected write's transaction). The API, the dashboard and phase 03 use only this function, never the stored status alone.

| Stored status | Clock | Effective state | Benefits |
|---|---|---|---|
| `active` or `renewal_pending_confirmation` | now < `paid_through` | `active` | Yes |
| same | now ≥ `paid_through`, renewal cancelled | `ended` | Collection only |
| same | now ≥ `paid_through`, an uncertain automatic renewal attempt for that date exists, now < `paid_through` + 72 h | `grace` | Yes (payment pending) |
| same | otherwise | `lapsed` (treated as frozen) | Collection only |
| `frozen` | any | `frozen` | Collection only |
| `ended` | any | `ended` | Collection only |
| `awaiting_approval`, `awaiting_initial_payment`, none | any | the same | None |

The 72 hours run from the renewal date (`paid_through`), both here and in the worker's freeze, so a late worker never lengthens the grace. Without a qualifying uncertain attempt there is no grace. An additional shop whose removal date has passed is not covered (`shopCovered`).

## Historical entitlement

Earning for a purchase is judged at the purchase instant, which may be long before the credit is posted (a pending claim, a retry, an outage receipt). `loadHistoricalEntitlement` (`packages/billing/src/history.ts`, pure policy `historicalEntitlementAt`) answers from durable facts only; [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md) explains the design and the phase 04 uses.

| Fact | Counts as available |
|---|---|
| A covered period | From the later of its start and its invoice's settlement (`paid_at`) to its end, or to the upgrade that superseded it. A backdated period (an on-time renewal confirmed late, a bank transfer approved after its value date) is not evidence that benefits were live before the confirmation. |
| An uncertain automatic renewal attempt | From when it became uncertain to its first definitive resolution, never past 72 hours from its renewal date. Earning there stays valid whatever the outcome. |
| The current freeze | Nothing from `frozen_at` onwards. |
| A shop slot | From the later of `subscribed_at` (the payment) and `activated_at` (the settlement that made its benefits live, migration 0008) until its removal took effect (`ended_at` or `removal_effective_at`, whichever is earlier). Each slot counts on its own: a new slot for a previously removed shop never covers the gap after the removal. A shop with no active slot today was still covered when its slot was. |
| The shop | Verified and activated (`shops.activated_at`, set once at its first activation) before the instant. A shop never activated is `ineligible` (`shop_not_active`); a shop active today without the record is `unresolved`. |

A later renewal never covers an earlier unpaid gap. A missing fact (a covered period whose settlement is not recorded, a removed slot with no end date, a live slot whose activation is not recorded, an active shop without its activation time, a started subscription without covered periods) gives `unresolved`: the ledger refuses it (`entitlement_unresolved`) for manual review. Migrations 0007 and 0008 guard these facts against rewrites, and *Keep this shop* is refused once a removal has taken effect.

**One consistent snapshot.** Every fact of one evaluation is read by a single SQL statement, so under PostgreSQL's read-committed isolation it sees one snapshot: never a settlement, an upgrade, a slot activation or a removal half-applied by a concurrent transaction. It takes no lock, so it never waits for or blocks a billing or loyalty transaction and adds nothing to their lock order. The same facts and policy give `availabilityIntervals`, which compensation uses.

**Slot activations recorded before 0008.** Migration 0008 sets `activated_at` only where the settling invoice identifies it: the included slot from the subscription's paid initial invoice, an additional slot from the first paid add-on invoice carrying it (`invoices.paid_at`, the moment its settlement made the slot live). Any other live slot keeps `NULL` and is `unresolved`. A writer that does not set the column (the 0007 release) gets the time of the settling transaction from the database.

## Bank transfers (revision R11)

Owner decision 14. A finance operator proposes the transfer with the bank reference and value date; a different approver settles it.

| Rule | Implementation |
|---|---|
| Date convention | The value date is a calendar day in the market's `markets.time_zone` (Asia/Beirut for Lebanon). The payment is dated at that day's 00:00 local (the first valid instant after a spring-forward gap), and its term's months are counted in the market's local calendar ([term calendars](#term-calendars)). Cleared January 1, quarterly term: paid through April 1, 00:00 Beirut, after the March clock change. Cleared March 1: paid through June 1, 00:00 Beirut. `bankTransferCapture` in `packages/domain/src/billing/bank.ts`; `addTermMonths` in `packages/domain/src/billing/dates.ts`. |
| Benefits | Only at the approval (the settlement time, `invoices.paid_at`). |
| Kept apart | `bank_transfers.value_date` (the bank's date), `bank_transfers.decided_at` (the approval) and `payment_attempts.captured_at` (the dated payment); the approval audit records the value date, its instant, the dated payment, its basis and the zone. |
| Refused | An invalid date (`value_date_invalid`, 422), a date after today in the market zone (`value_date_in_future`, 422), a market without a zone, a bank reference already recorded (`bank_reference_duplicate`), a second pending transfer for the invoice (`transfer_already_proposed`), a monthly term, an amount or currency that differs from the invoice. The approval time is never substituted. |
| Eligibility | Never dated before the invoice was issued: for the initial invoice, the first shop's approval (basis `payment_eligibility`; the term then starts at that instant, not at midnight, and its months keep that local wall time; the audit event records the value date, the dated payment and the basis). At approval, under the billing locks: the transfer is still proposed, the approver is not the proposer, the invoice is open, no other payment for it is open, the initial invoice still awaits its first payment, a renewal invoice is still for the current renewal date, a change invoice still matches the subscription version. Otherwise `invoice_not_open`, `payment_confirmation_pending` or `payment_not_eligible`; finance then rejects the transfer and returns the funds outside the platform. |
| Renewals, upgrades, extensions | Unchanged rules, applied to the dated payment ([R12](#renewal-timing-revision-r12)): a value date whose local midnight is at or before the renewal deadline keeps the renewal date; a later one starts a full term at the value date; an upgrade starts at the dated payment; an extension appends at the paid-through date in that boundary's calendar. |
| Compensation | The paid service time between the term start and the approval during which benefits were not actually available (historical entitlement) is recorded as an R6 suggestion for initial, renewal and upgrade invoices; a named finance proposer and a different approver decide whether the delay qualifies. Once per attempt. |
| Console entry | The finance operator types the amount as a whole number of the invoice currency's minor units, exactly the invoice total. The console refuses anything else before sending (owner decision 39, [coding: Integer input](../architecture/coding.md#integer-input)); the API's checks above are unchanged and still decisive. |
| Concurrency | Lock order subscription → invoice → transfer → attempt. Concurrent approvals, a rejection and a card payment settle the invoice once; the others get `transfer_not_proposed` or `invoice_not_open`. Reconciliation-case approval takes the same order. |

Final validation of the convention with finance and the bank provider is a [release-readiness](../delivery/release-readiness.md) item.
## Renewal timing (revision R12)

Owner decision 15 (option B), business-flow revision R12. `renewalTermStart` (pure, `packages/domain/src/billing/compensation.ts`) applies it when a renewal invoice settles.

**The boundary.** The original persisted renewal deadline R (`invoices.renewal_for`, the paid-through instant being renewed) is compared to the verified successful-payment instant: the provider's capture time, or for a bank transfer its dated value date (R11). Captured at or before R: on time. Captured after R, even seconds later on the same calendar day: genuinely late. Never used instead of the payment time: the attempt's creation, a provider notification or webhook, a worker run, a reconciliation or a finance approval.

| Payment | Term starts | Compensation |
|---|---|---|
| Captured at or before R, confirmed at once | R | — |
| Captured at or before R, confirmed later | R | For the time benefits were actually unavailable since R ([below](#compensation-revision-r6)) |
| The original automatic attempt captured after R (a slow provider, or a platform worker that ran late) | The capture: a full term | Never the unpaid gap before the capture. If the confirmation came later, the paid time after the capture without benefits (grace excluded) |
| A retry after a definitive failure, or a late manual card payment (Pay now) | The capture | Never the unpaid gap before the capture. If the confirmation came later while benefits stayed frozen, that paid time after the capture |
| A bank transfer whose value date's local midnight is at or before R | R | The approval delay, as for any on-time renewal (R11) |
| A bank transfer with a later value date | The value date (00:00 local in the market zone) | The approval delay after the value date (R11) |
| A renewal fully covered by account credit held at the deadline | R (no money moves; the credit pays at the deadline) | As for any on-time renewal |

**Grace is separate.** The 72-hour confirmation grace runs from R, applies only to a qualifying uncertain automatic renewal attempt, is never extended by a late worker, ends at a definitive failure, and only decides whether benefits were available meanwhile. It never decides whether a payment was on time. Lookups (15 min, 1 h, 6 h, 24 h), the finance escalation and the 24 h and 72 h retries are unchanged.

**Consequence to note.** The worker charges an automatic renewal when it finds R has passed, so a capture normally comes seconds or minutes after R and starts the new term at the capture: the renewal date moves forward by the worker's latency each term. This follows R12 as approved and is recorded for the owner in [release readiness](../delivery/release-readiness.md); charging before the deadline would change approved charge timing and is not done.

The phase 02 reading that an original attempt captured within 72 hours of when the platform made it was on time was never approved and is removed.

## Term calendars

`addTermMonths` (`packages/domain/src/billing/dates.ts`) is the one calculation of a term boundary, used by settlement, quotes, renewal invoices and the compensation service period. Each covered period records the calendar its months were counted in (`covered_periods.calendar_zone`, migration 0008):

| Term | Calendar | Example |
|---|---|---|
| Starts at a timestamped card capture (initial, upgrade, late renewal) | UTC (`NULL`), unchanged since phase 02: the same UTC day and time N months later, clamped to month end | Captured January 31, 10:15 UTC, monthly: February 28, 10:15 UTC |
| Starts at a date-only bank value date (R11) | The market's local calendar (`markets.time_zone`): the same local date and wall time N months later, clamped to month end, resolved with the zone's gap and overlap rules | March 1, 00:00 Beirut, quarterly: June 1, 00:00 Beirut |
| An extension, or an on-time renewal | The calendar of the boundary it appends to, whichever channel pays | A card extension of a bank-dated term ending June 1, 00:00 Beirut: September 1, 00:00 Beirut |

Local arithmetic reads the wall-clock fields in the zone, adds months to the local date, clamps the day, and resolves the local date and time to an instant: a nonexistent local time (spring forward) becomes the first instant after the gap; an ambiguous one (fall back) its first occurrence. It never depends on the server's time zone. Subscription `paid_through`, the invoice and invoice-line service dates, the covered period and a compensation's service period are written from the same computed instants, so they always agree. Periods written before 0008 are UTC-calendar periods. Applying the market calendar to card terms is not done: it would change approved card behavior around month ends and clock changes.
## Retry decisions (revision R8)

Thresholds are fixed at the original renewal attempt time T0: retry 1 at T0 + 24 h, retry 2 at T0 + 72 h. Each `renewal_retries` row keeps its `threshold_at` and a durable status (`scheduled`, `done`, `skipped`, `exhausted`) with the reason. Decisions are taken in the transaction that resolves the earlier attempt, or that starts the retry, with the rows locked:

| Event at time F | Retry 1 | Retry 2 |
|---|---|---|
| Original attempt fails, F < T0 + 24 h | scheduled at its threshold | scheduled at its threshold |
| Original fails, T0 + 24 h ≤ F < T0 + 72 h | due at F (overdue) | scheduled at T0 + 72 h |
| Original fails, F ≥ T0 + 72 h | due at F (the one overdue retry) | `skipped` (both thresholds passed while uncertain) |
| Retry 1 fails before T0 + 72 h | `done` | runs at T0 + 72 h |
| Retry 1 fails at or after T0 + 72 h | `exhausted` | `skipped` (final threshold passed while retry 1 was unresolved) |
| Retry 2 fails | `done` | `exhausted` |
| Pay now, a bank transfer or an upgrade settles the invoice | `cancelled` if still scheduled | `cancelled` if still scheduled |

`exhausted` marks the retry whose failure left nothing to schedule: automatic charging stops and the dashboard offers Pay now only (`banners.payNowOnly`).

A retry never starts while any attempt for the invoice is open, nor before the earlier retry is decided, and it is claimed with a row lock, so concurrent workers and restarts cannot run it twice. Nothing is kept in worker memory between passes.

## Invoice-line funding (revisions R7 and R10)

The proportional allocation below is approved as business-flow revision R10 (owner decision 13, December 11, 2026). Credit-first allocation was considered and not chosen.

At settlement, `allocateFunding` (pure, `packages/domain/src/billing/funding.ts`) assigns every unit of value that paid the invoice to its charge lines, traced to *root* sources: a cash payment (attempt) or an account credit. The rows are stored in `invoice_line_funding`.

1. **Unused-value credit follows its source shop.** Each unused-credit line funds the new charge line of the same shop first (base credit funds the base line), up to that line's amount; any rest funds the remaining line balances in proportion. A credit's value is traced through to the root sources of the line it came from, scaled by credit ÷ source-line amount; such rows record `via_line_id`.
2. **Account credit, then cash,** fund the remaining balances in proportion to them. Cash also carries the tax, in proportion.
3. **Rounding:** each proportional split uses exact integer ratios with the largest-remainder method; ties go to the lower line ID, then the lower root key. Every split adds up exactly.
4. **Existing invoices** settled before migration `0005` get their rows computed the same way the first time a refund needs them (deterministic from stored lines, applications and the settling attempt).

**Rejected shop refund.** For the slot's charge lines: the sum of their root rows, minus every row (on any line) whose `via_line_id` is one of the slot's lines (value already moved out by an upgrade credit), minus earlier refunds of the slot, per root. Cash roots are refunded to their attempt, capped at what remains refundable on that attempt; account-credit roots are restored as account credit. A refund with any via row, any account-credit root or more than one funding kind needs a named finance proposer and a different approver; a cash-only refund without an upgrade follows the approved rule automatically.

## Compensation (revision R6)

`compensationForIntervals` (pure, `packages/domain/src/billing/compensation.ts`): net eligible charge = invoice subtotal − unused credit (tax excluded, after discounts); credit = net × the counted unavailable milliseconds ÷ the paid service period's milliseconds, the intervals added first and rounded once, half up.

**Where the unavailable time comes from.** The settlement first reads when benefits were actually available, from the same facts and policy as [historical entitlement](#historical-entitlement) (`loadAvailability`, before anything changes), then counts the parts of the paid service period, from its start until this settlement restores benefits, that were not available. Grace time is available time and never counts; time before an attempt actually became uncertain does count (an attempt made at R that became uncertain at R + 2 h left R to R + 2 h without benefits); a definitive failure ends the grace; time outside the paid service period never counts.

**When.** Every renewal settlement, over its own paid service period: from R when on time, from the capture when genuinely late (R12), whatever the channel; and a bank transfer approved after its value date (initial, renewal or upgrade; R11). The unpaid gap before a late payment lies before its service period and is never counted; a capture confirmed at once leaves nothing to count; never an extension.

**Record.** The suggestion keeps the net charge, the service period (the invoice's own dates), the span of the counted intervals in `unavailable_from` and `unavailable_until`, each counted interval in `unavailable_intervals` (migration 0008) and the audit event's interval list and total milliseconds. A new suggestion overlapping any counted interval of an earlier one for the subscription is refused; a disjoint interval inside an earlier span (for example in its uncompensated grace) is not an overlap. Suggestions from before 0008 have no interval list, and their span is used. One suggestion per attempt. A finance operator proposes it, a different approver grants it, and only then is noncash credit issued (with a `credit_issued` accounting event). Nothing is issued automatically.
## Extension with a scheduled shop removal (revision R9)

An extension quote for a subscription with a scheduled removal requires a choice, `keepScheduledRemovals: true | false`. *Keep*: the removal is cancelled when the change is committed and the shop is in the extension. *Confirm*: the shop is excluded and keeps access until its recorded `removal_effective_at` (the paid-through date when removal was scheduled), when the worker removes it. The quote shows the removal date, the extension start, the covered shops and the amount; scheduling or cancelling a removal bumps the subscription version, so older quotes are stale.

## Gateway outcomes and crash recovery

Every provider call has an explicit outcome (`CheckoutOutcome`, `ChargeOutcome`, `LookupResult` in `packages/billing/src/gateway.ts`). Only a definitive answer closes an attempt:

| Outcome | Meaning | Effect |
|---|---|---|
| `created` / `succeeded` | The provider made the session or captured | Pending, or settled after amount, currency and attempt checks |
| `rejected` / `declined` | The provider refused this request | Hosted checkout: `not_settled`. Stored charge: failed (retry rules apply) |
| `unavailable` | Nothing was sent (no provider configured, circuit open) | `not_settled` with `gateway_unavailable_not_initiated`; the owner may try again |
| `uncertain`, a timeout, an unexpected answer or any thrown error | The provider may have acted | `uncertain`: lookups, no new attempt, finance after 24 hours |

A capture whose amount or currency differs from the attempt is never applied: the attempt stays uncertain and a finance case opens.

**One process per attempt.** An attempt in `created` carries a short lease (`payment_attempts.lease_until`, two minutes). Only the holder calls the provider; a crashed holder's attempt is recovered by the worker after the lease lapses, with a conditional update that only one worker wins. Recovery resends a stored-card charge under the same attempt ID (the provider's idempotency key) and closes a hosted checkout as `not_settled` only when the provider has no session for it. Provider calls must time out well inside the lease.

## Technical defaults

| Topic | Implemented behavior |
|---|---|
| Proration granularity | Time-proportional to the millisecond over the line's service period. |
| Business days (finance target) | Monday to Friday, without a holiday calendar, until finance supplies one. |
| Tax | The Lebanese rate is not confirmed by local tax advice. Quotes show tax separately and mark it unconfirmed (zero until confirmed). |
| Quote validity | 30 minutes (technical default). |
| Attempt lease | Two minutes (technical default). |
| Renewal preview after an extension | Priced on the subscription's current term; only an upgrade changes the term length. |
| Funding split | Proportional to the remaining line balances (largest remainder). Approved as revision R10 (owner decision 13); no longer a technical default. |
