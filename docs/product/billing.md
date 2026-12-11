# Subscription and accounting implementation

> **Authority.** This is an implementation contract derived from the [business flow](business-flow.md). Where the two differ, the business flow governs business behavior.

One retailer plan applies to all subscribed brand-locations. One shop is included. Gate additional location creation on the add-on subscription; gate activation separately on verification. First paid term starts on first shop approval; activation requires settled payment. Additional shops accrue from subscription including review time. A final rejection refunds that shop’s affected fees.

Publish versioned Basic/Growth/Platinum catalogs. The initial proposed base rates are $10/$20/$30 and add-ons $5/$8/$12 monthly. Terms are prepaid 1, 3 or 12 months, with annual fee equal to ten monthly fees. Preview full renewal, effective dates, invoice references and tax for the billing country. Public signup and local billing eligibility are distinct.

| Operation | Rule to implement |
|---|---|
| Add shop | Prorate to the shared paid-through date at the applicable term rate; preview amount due now and whole-account renewal |
| Upgrade | Quote new term and all shops, credit unused discounted base/add-on lines across every paid interval including future extensions, carry excess noncash credit; settle once |
| Extend term | Append 3 or 12 months on same plan after resolving pending cancellation/downgrade. Reschedule renewal reminders. Owner can separately lengthen a live loyalty program through paid coverage without resetting progress |
| Downgrade or remove | Schedule for next renewal, keep paid access and allow reversal before effective date. Preview settings trimmed and incompatible campaigns stopped |
| Late payment | Freeze benefits immediately; automatic mode retries at 24h and 72h; manual mode only prompts. Restart paid term on successful late payment. Preserve history, complaints and collection access through valid deadlines |
| Manual transfer | Unique reference and cleared-funds reconciliation. Quarterly/annual or qualified low-cost domestic monthly channel. Issue instructions early |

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
| `awaiting_initial_payment` | First shop approved: the first paid term started on the approval date and its invoice is due | None. No confirmation grace (R3, rule 17). |
| `active` | Paid through `paid_through` | All plan benefits |
| `renewal_pending_confirmation` | The automatic renewal charge at `paid_through` is uncertain | All plan benefits, for at most 72 hours from the attempt |
| `frozen` | Renewal failed, a manual renewal is unpaid at the deadline, or grace expired | Frozen: no new earning, publishing, campaigns, nearby alerts or purchase QRs. Collection-only access to earned rewards. |
| `ended` | Cancelled and the paid term is over | None |

| From | Event | To | Effect |
|---|---|---|---|
| `awaiting_approval` | First shop approved | `awaiting_initial_payment` | Term starts on the approval date; initial invoice created for the base plan |
| `awaiting_initial_payment` | Initial invoice settled | `active` | `paid_through` = approval date + term |
| `active` | Automatic renewal charge succeeds | `active` | New term from the old `paid_through` |
| `active` | Automatic renewal charge declined | `frozen` | Retries at 24 h and 72 h after the original attempt; Pay now offered |
| `active` | Automatic renewal charge uncertain | `renewal_pending_confirmation` | Lookups at 15 min, 1 h, 6 h, 24 h; banner and notices "Do not pay again" |
| `active` | Manual renewal unpaid at `paid_through` | `frozen` | Pay now offered; no automatic charge |
| `renewal_pending_confirmation` | Provider confirms capture | `active` | New term from the original renewal date |
| `renewal_pending_confirmation` | Provider confirms failure | `frozen` | Failed-payment rules: retries anchored to the original attempt (24 h, 72 h), never duplicated |
| `renewal_pending_confirmation` | 72 hours pass unresolved | `frozen` (`confirmation_grace_expired`) | Finance case continues; notice "frozen at the grace limit" |
| `frozen` | Original renewal attempt later confirmed captured | `active` | Term from the original renewal date; compensation for the frozen interval (rule 11) |
| `frozen` | Retry, Pay now or bank transfer settles (late payment) | `active` | Term from the successful payment date; pending retries cancelled |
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

## Interpretations awaiting confirmation

These follow the approved rules as literally as possible. Each is recorded in the [handover](../delivery/handover.md#outstanding-decisions-for-the-owner) for the owner or finance to confirm. None changes an approved rule.

| Topic | Implemented behavior |
|---|---|
| Compensation amount (R3, rule 11) | The platform records the exact unavailable interval and proposes a time-proportional amount of the renewal invoice's net charge. The credit is granted only after a finance proposal and a different approver. Not issued automatically until the arithmetic is confirmed. |
| Rejected add-on refund after an upgrade | Net refundable value = the slot's paid charges, minus unused credit already returned from those lines, minus earlier refunds. Cash is refunded up to the cash paid on the invoices that carried the slot; any remainder returns as noncash credit. Refunds of this kind wait for finance approval; a plain cash refund (no upgrade involved) follows the approved rule automatically. |
| Retry timing after an uncertain attempt fails | Retries stay anchored to the original attempt (24 h and 72 h). A retry whose time passed while it was blocked runs once when the block lifts; there are never more than two retries per renewal. |
| Initial term when payment settles after approval | The term starts on the approval date, as the business flow states, whenever the initial payment settles. |
| Proration granularity | Time-proportional to the millisecond over the line's service period. |
| Business days (finance target) | Monday to Friday, without a holiday calendar, until finance supplies one. |
| Tax | The Lebanese rate is not confirmed by local tax advice. Quotes show tax separately and mark it unconfirmed (zero until confirmed). |
| Quote validity | 30 minutes (technical default). |
| Term extension with a scheduled shop removal | Treated like a pending cancellation or downgrade: the owner keeps or confirms the removal first. |
