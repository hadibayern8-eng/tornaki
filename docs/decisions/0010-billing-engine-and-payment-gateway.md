# 0010 · Billing engine, payment gateway port and money arithmetic

- **Status:** Accepted; points 3 and 7 superseded by [0013](0013-billing-corrections.md)
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's phase 02 authorization
- **Context:** The business flow and [billing](../product/billing.md) require prepaid terms, shared renewal dates, proration, stacked extensions, upgrade credit, refunds, freezes, uncertain-payment handling (revision R3), idempotent callbacks and one accounting event per settlement. NetCommerce is the candidate gateway and is not qualified. Odoo is the accounting candidate. Both API (commands, finance approvals) and worker (renewals, lookups, callbacks, outbox) apply settlements.

## Decision

1. **`packages/billing`** holds the transactional billing engine shared by the API and the worker. Its modules are: subscriptions and quotes, invoices, payments, settlement, renewals, refunds, finance, webhooks, outbox delivery, read models and idempotency. Pure rules (catalog, pricing, proration, state machine, entitlements, business days) live in `packages/domain/src/billing`, so the landing calculator and the server use the same functions.
2. **One settlement function** (`settleAttempt`) is the only place a payment produces an effect. Every billing transaction locks in the same order: subscription, then invoice, then attempt. Uniqueness in PostgreSQL backs each invariant in [billing: financial invariants](../product/billing.md#financial-invariants).
3. **Gateway port** (`PaymentGateway`): hosted checkout, stored-method charge, lookup, refund and webhook verification. The platform's attempt ID is the provider order reference and idempotency key. Each outcome is explicit: succeeded, declined or uncertain. Callbacks are matched by provider reference, or by the order reference the provider echoes back. The local `FakePaymentGateway` supports every failure mode named in [integrations](../architecture/integrations.md), and keeps its state in a local folder shared by the API and worker. It is refused outside local and test. No NetCommerce adapter is built until written terms and sandbox access exist.
4. **Accounting port** (`AccountingSink`, Odoo candidate): one event per settled invoice or refund, posted from the outbox and keyed by the event ID. The local fake writes one file per key.
5. **Money:** integer minor units. Proration is time-proportional to the millisecond over the line's service period, computed as an exact rational with BigInt and rounded once, half up. Terms are calendar months in UTC, clamped at month end.
6. **Technical defaults** (none is a business rule; each can change without an owner decision):
   - quote validity: 30 minutes
   - unpaid change invoices voided after 24 hours
   - invitation validity: 7 days
   - outbox: 8 attempts with exponential backoff, then dead-letter and an alert
   - billing worker pass: every 30 seconds
   - finance business days: Monday to Friday, until finance supplies a holiday calendar
7. **Interpretations awaiting confirmation** were listed in billing. That list was removed when owner decisions 8 to 12 approved them (revisions R6 to R10); the two financial ones are now in [billing: compensation](../product/billing.md#compensation-revision-r6) and [billing: invoice-line funding](../product/billing.md#invoice-line-funding-revisions-r7-and-r10). The two financial ones (compensation amount, cash and credit split of a refund after an upgrade) never execute without a finance approver.
8. **Automatic renewal** is configuration (`AUTO_RENEWAL`). It is refused unless the gateway is the fake (local and test), so no environment can enable it before NetCommerce qualifies.
9. **Idempotency-Key** is required on the two payment commands (commit a change, pay an invoice), scoped per actor and command, and replayed from `idempotency_records`. The effects are idempotent on their own as well: a committed quote returns its invoice, and an open checkout is returned rather than duplicated.

## Alternatives considered

- **Billing inside `apps/api` only.** The worker must settle callbacks and renewals, which would mean duplicating settlement code.
- **Floating-point or decimal libraries.** Integer minor units plus BigInt rationals give exact results with no dependency.
- **Day-based proration.** It would introduce a time-zone and rounding choice per day. Time-proportional proration rounds once and matches the business flow's "unused fraction of the paid service period".
- **Stripe-style subscription objects at the provider.** The business flow makes the platform the owner of terms and credits.

## Evidence

`packages/billing/test/engine.int.test.ts` (BILL-01 to BILL-04 and revision R3 boundaries), `packages/domain/test/billing.test.ts`, `apps/api/test/retail.int.test.ts`, `apps/worker/test/billing-worker.int.test.ts`. Results: [status](../delivery/status.md#phase-02-evidence).

## Consequences

A NetCommerce adapter, real accounting posting, tax rates and the business-day calendar remain external gates ([release readiness](../delivery/release-readiness.md)). [0007](0007-provider-failure-handling.md) does not yet add a circuit breaker for the gateway. Gateway timeouts already become uncertain attempts with scheduled lookups, so a breaker is added only once real latency is measured.
