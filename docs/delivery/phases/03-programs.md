# Phase 03 · Programs, entitlements and loyalty ledger

**Status.** Closed and accepted by the project owner on December 13, 2026, at `34e0587` ([status: phase 03 closure](../status.md#phase-03-closure--december-13-2026)).

**Entry condition.** A verified paid retailer can manage shops.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [billing](../../product/billing.md), [data and API contract](../../architecture/data-api.md), [checkout rules](../../product/checkout-rules.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)).

**Claude Code prompt**

> Implement phase 03 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Implement owner publication and manager drafts, selected same-brand branches, versioned earning terms, spend currency, program timezone, points/stamps, ledger and derived progress. Add fixed paid-term validation and extension without lost progress. Render program builder, preview and cashier tiles.

**Acceptance.** Use a controlled clock at local cutoff. Reject cross-brand scope and shortening. Extend a live program without duplicating awards or resetting progress. Verify exclusive-versus-sharing selection with three programs.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
