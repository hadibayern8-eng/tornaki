# Phase 05 · Returns, rewards, complaints and wallet

**Status.** Not started. **Implementation not authorized** (owner decision 50, D6). The [readiness review](../phase-05-readiness.md) (decision 50, D5) found the entry condition met and lists the owner decisions needed first.

**Entry condition.** A purchase can settle exactly once end to end.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [checkout rules](../../product/checkout-rules.md), [test strategy](../../testing/test-strategy.md), [security and privacy](../../security/security-privacy.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)).

**Claude Code prompt**

> Implement phase 05 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Implement partial returns, corrections with reason, earned/collected/expired history, pickup short code and collection QR, refusal reports, 24h escalation, case handling and exceptional pickup windows. Add customer deletion intake and staff-access audit.

**Acceptance.** Run LED-01 and RWD-01. Verify reward and receipt history for both roles, return after collection and open complaint when a retailer expires. Confirm dispute status survives a freeze.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
