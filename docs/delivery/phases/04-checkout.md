# Phase 04 · Checkout, web claim and settlement

**Status.** Implemented under owner decision 41 and awaiting independent review and owner acceptance; not closed ([evidence](../status.md#phase-04-evidence)). The independent review raised P04-01 to P04-06; the corrections authorized by owner decision 42 are implemented ([evidence](../status.md#phase-04-corrective-pass--december-20-2026)) and await the same review and acceptance. Technical decisions: [0017](../../decisions/0017-checkout-transactions.md), [0018](../../decisions/0018-checkout-corrections.md).

**Entry condition.** Program publication and transactional progress pass.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [checkout rules](../../product/checkout-rules.md), [security and privacy](../../security/security-privacy.md), [data and API contract](../../architecture/data-api.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)).

**Claude Code prompt**

> Implement phase 04 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Build issue/edit/expiry, shopper scan and web fallback, capped-offer identity, park/resume, payment confirmation, void, no-offer settlement, long poll and reconciled receipt path. Use PostgreSQL notification plus committed state re-read. Implement outage receipt claims through manager review.

**Acceptance.** Run QR-01 through QR-03 and OUT-01 on real PostgreSQL. Walk through a shopper on mobile web and a cashier on the app. Replay concurrent last-slot claims and lost settlement acknowledgement.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
