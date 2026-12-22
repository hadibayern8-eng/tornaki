# Phase 05 · Returns, rewards, complaints and wallet

**Status.** **Implemented under owner decision 51** (December 22, 2026); open pending independent review and owner acceptance. Business rules: decision 51 (P05-D1 to P05-D16, interpretations I1 to I9), recorded as business-flow revision R23; design: [0021](../../decisions/0021-returns-rewards-complaints.md); evidence: [status](../status.md#phase-05-evidence). The [readiness review](../phase-05-readiness.md) (decision 50, D5) found the entry condition met; where its recommendations differ from decision 51 (D7, D8, D14), decision 51 governs.

**First corrective pass (owner decision 52, December 22, 2026).** P05-05 to P05-13 corrected and P05-R01 to P05-R03 completed: paused rewards never collected and reviews ended by a pause; deadlines decided after the locks; handover answers bound to their review; complete paged queues and a one-query wallet page; client recovery in the app; the effective pickup deadline; short-code issuance as an operation; the POS refund business date (revision R24); web notices; the manager's shop history; staged race tests. Customer-only confirmation is permanent (D4). Migration `0014_phase05_corrections`. Evidence: [status](../status.md#phase-05-first-corrective-pass--december-22-2026). Phase 05 stays open; phase 06 is not authorized.

**Scope delivered.** Returns, corrections and compensating corrections by the purchasing shop's manager; reward pause and resume under the published return policy; post-collection review cases; short codes, reservation, single-use collection QRs bounded by the deadline, customer confirmation, handover review; complaints with the 24-hour first response, automatic escalation, customer escalation, takeover at actual expiry, a minimal platform support role; customer wallet, history and notices in the Expo app and on the web; deletion intake; staff-read audit and an append-only audit log. **Not in scope:** phase 06 (discovery, campaigns, reports), Support Supervisor and contested outage receipts, complaint uploads, deletion processing, in-app camera, native builds.

**Entry condition.** A purchase can settle exactly once end to end.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [checkout rules](../../product/checkout-rules.md), [test strategy](../../testing/test-strategy.md), [security and privacy](../../security/security-privacy.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)).

**Claude Code prompt**

> Implement phase 05 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Implement partial returns, corrections with reason, earned/collected/expired history, pickup short code and collection QR, refusal reports, 24h escalation, case handling and exceptional pickup windows. Add customer deletion intake and staff-access audit.

**Acceptance.** Run LED-01 and RWD-01. Verify reward and receipt history for both roles, return after collection and open complaint when a retailer expires. Confirm dispute status survives a freeze.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
