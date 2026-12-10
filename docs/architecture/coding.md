# Coding and contribution contract

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Use strict TypeScript, typed requests/responses, runtime validation at external boundaries, and explicit domain error codes. Avoid logging entire requests. Add a formatting, lint and type-check command in the root. Pick supported dependency versions during phase 00; pin package manager and lockfile. Document how to run the web, API, worker and mobile build independently.

Store monetary amounts as integer minor units with currency metadata. Use a decimal or rational representation for proration, round once under the recorded currency policy, and test annual discount and zero-decimal currencies. Store instants in UTC plus IANA zone for business dates. Inject clock, identifier source and provider clients for deterministic tests. Parse durations and end dates once at the API boundary.

Each write validates actor and shop, entitlement, expected entity state, and idempotency. Commit ledger entries, derived progress, reward and outbox in one database transaction when they arise from one purchase. Keep network calls outside that transaction. Use stable event identifiers, bounded retries, dead-letter state and reconciliation. Return the recorded result for the same idempotency key and payload; reject conflicting reuse. The checkout-specific transaction contents, retry responses and required constraints are in [data and API](data-api.md#checkout-transactions). Use version checks or row locks plus unique constraints for races. Parameterize queries. Paginate by stable cursor and indexed columns.

Migration sequence: add compatible schema → deploy compatible readers/writers → backfill resumably → verify counts/invariants → retire obsolete columns in a later release. Check old clients against the new API. Every PR includes the user path, tenant boundary, failed/retried path, tests run and migration/rollback implications. Design decisions affecting several modules go into a dated ADR in [docs/decisions](../decisions/README.md) with alternatives and evidence.
