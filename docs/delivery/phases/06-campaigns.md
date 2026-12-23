# Phase 06 · Discovery, campaigns and reporting

**Status.** Not started. **Implementation not authorized** (owner decision 56, D8). The [readiness review](../phase-06-readiness.md) (decision 56, D5 and D6) found the entry conditions met and lists the owner decisions required first (P06-D01 to P06-D04 before authorization). Its proposals are not approved; this brief's scope and acceptance are unchanged.

**Entry condition.** Enrollment, consent-capable identities and purchase history exist.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [notifications](../../product/notifications.md), [integrations](../../architecture/integrations.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)), [test strategy](../../testing/test-strategy.md).

**Claude Code prompt**

> Implement phase 06 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Build foreground discovery, consent/preferences, reminder scheduler, campaign targeting, provider retry and invalid-token cleanup. Implement staged feature flags and pilot-only background geofencing adapter; add merchant metrics per brand and exclude synthetic activity.

**Acceptance.** Run MSG-01 and OPS-01. Demonstrate brand mute and frozen-subscription races, local quiet hours, grouped alerts, failure recovery and correct first-brand-purchase attribution. Keep phone field-trial results pending unless observed.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
