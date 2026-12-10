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
- **Open owner question.** The business flow defines the freeze that follows a failed automatic renewal. It does not say which benefits apply while a renewal at the paid-through date is uncertain. It also does not say how long that state may last before finance must resolve it. This is recorded in the [handover](../delivery/handover.md#outstanding-decisions-for-the-owner) and must be answered before phase 02 ships automatic renewal. A proposal for the owner, which is not approved, is in [proposals/uncertain-renewal-payment.md](proposals/uncertain-renewal-payment.md).
