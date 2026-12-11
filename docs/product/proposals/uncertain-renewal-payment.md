# Proposal · Uncertain automatic renewal payment

**Status: superseded on December 11, 2026.** The owner approved owner decision 5 with specific rules. They are now authoritative in the [business flow](../business-flow.md), *Subscription experience* (revision R3 in [baseline](../baseline.md#approved-revisions)), and implemented as described in [billing](../billing.md#subscription-states-and-transitions). Nothing in this file governs. It is kept unchanged below for the record.

---

**Status (original):** Proposal awaiting the owner's decision (handover decision 5). **None of it is approved.** Until the owner decides, the [business flow](../business-flow.md) governs and the only defined behavior is the one marked *Approved* below. When the owner decides, record the chosen rules in the business flow's *Subscription experience* section and in [billing](../billing.md), then mark this file superseded.

**The gap.** An automatic renewal charge at the paid-through date times out, or the gateway cannot yet say whether the card was charged. The business flow defines only the *failed* case. A timeout can happen after the provider has already charged the retailer.

## Already approved or specified

These are not part of the proposal. They constrain it.

| Rule | Source |
|---|---|
| A failed automatic renewal freezes plan benefits immediately, retries at 24 h and 72 h, then stops and shows Pay now. | Business flow, *Subscription experience* |
| After a late payment, the full term starts on the successful payment date. | same |
| During a freeze, new earning, publishing, campaigns, nearby alerts and new purchase QRs are blocked. Customers keep history, earned rewards and complaints. | same |
| Never pay the same value twice. | Business flow, launch answer 1 |
| Process signed gateway events idempotently, reconcile daily and send mismatches to finance. Audit refunds and adjustments. | Business flow, prior answer 12; *QR and billing integrity* |
| Alert on stuck renewals and unprocessed payment webhooks. | Business flow, *Production monitoring and incident response* |
| An uncertain attempt stays pending. No new charge for the same invoice (no scheduled retry, no Pay now) until a provider lookup resolves it. An unresolvable lookup opens a finance reconciliation case. The retailer sees that confirmation is pending. | [Billing](../billing.md#payment-callbacks-duplicates-and-timeouts) (implementation contract) |

## Proposed rules for the owner to accept, change or reject

Durations are placeholders for the owner to set. Each row names the main alternative.

| # | Topic | Proposed behavior | Alternative |
|---|---|---|---|
| 1 | **Entitlements while pending** | Keep plan benefits during a *confirmation grace* period. The retailer acted on time and the charge may have succeeded. The dashboard shows "Payment confirmation pending". Purchases that would create or change charges on the account (upgrade, term extension, adding a shop) wait until it resolves. Customer earning during grace stands whatever the outcome. | Freeze immediately, exactly as for a failed payment. This is simpler, but it penalizes a retailer who may have paid. |
| 2 | **Maximum period** | The worker looks the attempt up automatically, for example at 15 minutes, 1 hour, 6 hours and 24 hours. If it is still unresolved at 24 hours, finance gets a case. Grace ends at **72 hours**, the same point as the last failed-payment retry. Benefits then freeze as for a failure while finance continues. Finance target: resolve within **2 business days** of the case opening. | A shorter grace, such as 24 hours, or no cap until finance resolves it. |
| 3 | **Confirmed after the renewal date** | If the provider shows the charge was captured at the original attempt, the new term starts on the **original renewal date**. The approved late-payment rule does not apply, because the payment was not late. If benefits were frozen after grace, the owner chooses compensation: none, or noncash account credit for the frozen days. Adding days would move the shared renewal date. | Start the term on the confirmation date, as for a late payment. This is consistent with existing code paths but charges the retailer for days before the term starts. |
| 4 | **Preventing duplicate charges** | One payment attempt per invoice, with the attempt ID sent to the gateway as its idempotency or order reference where supported. Pay now, scheduled retries and bank-transfer matching for that invoice stay blocked while the attempt is uncertain. Settlement commits once per attempt, as already specified. Pay now reopens only after the attempt is confirmed failed, or after finance records written provider confirmation that it did not settle. If two payments still settle for one invoice, finance refunds the later one to its original payment method. Credit is used only if the retailer asks for it. | Allow Pay now after the grace period and refund any duplicate automatically. This is faster for the retailer but briefly takes the same value twice. |
| 5 | **Notifications** | Retailer: an immediate dashboard banner and an email to the billing contact, with WhatsApp if the retailer opted in. It says "Payment confirmation pending. Do not pay again." Send further notices when the attempt is confirmed, fails, reaches the grace limit (with freeze and next steps) and when a duplicate is refunded. All are transactional, with no promotional copy. Customers: no billing message. They see a change only if a freeze occurs, through the approved freeze behavior. Cashiers see the pending or frozen status. | Also notify affected shop managers. |
| 6 | **Finance escalation and audit** | The case carries the invoice and attempt IDs, the provider reference, amounts, lookup history and the retailer-facing state. Only finance can resolve an attempt manually, by recording the provider evidence reference. One person records the resolution and a second approves it. Every state change is logged with actor, time, reason and evidence reference: pending, looked up, confirmed, failed, frozen, refunded and closed. The Odoo invoice posts only on confirmed settlement. A case past its target pages the billing alert owner. | A single approver for amounts under a threshold. |

## Questions the owner must answer

1. Keep benefits during a grace period (row 1), or freeze at once?
2. The grace limit and the finance resolution target (row 2).
3. Which term start date applies when the charge is confirmed late (row 3), and any compensation for frozen days?
4. When the retailer may pay again during uncertainty (row 4).
5. Whether this applies only to automatic renewal, or also to a manual Pay now through hosted checkout that returns without a callback.

**Needed by:** before [phase 02](../../delivery/phases/02-retail.md) ships automatic renewal. Automatic renewal also depends on NetCommerce qualification ([release readiness](../../delivery/release-readiness.md)).
