# Phase 02 · Retailer signup, verification and subscription

**Entry condition.** Identity and tenant authorization pass.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [billing](../../product/billing.md), [integrations](../../architecture/integrations.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)), [security and privacy](../../security/security-privacy.md), [roles and permissions](../../product/roles-permissions.md).

**Claude Code prompt**

> Implement phase 02 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Build landing/pricing, market eligibility, brand/location evidence submission, moderation and reviewer decisions; then quote, pay, term extension, proration, add-on refund, downgrade, freeze and cancellation. Wire manager invitations and shop switch. Use fake gateway and Odoo sink through production-shaped contracts.

**Acceptance.** Run BILL-01 through BILL-03. Demonstrate first approval→payment→activation, paid add-on→resubmit or reject→refund, and server denial of a cashier publishing or changing plans.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
