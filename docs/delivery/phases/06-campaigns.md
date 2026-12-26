# Phase 06 · Discovery, campaigns and reporting

**Status (current, owner decisions 63 to 65A).** Phase 06 is authorized by owner decision 57 as one coordinated phase of nine independently reviewed checkpoints (D2, D3). Checkpoints 1 and 2 are accepted and closed (decision 59, D11; decision 61, D2). Checkpoint 3 is **accepted and closed** by owner decision 63 (D2) at `c0b93cb` with the schema through `0018` ([closure](../status.md#phase-06-checkpoint-3-closure-and-mobile-design-audit--december-25-2026)); that is a functional acceptance, not a visual one. **Checkpoint 4 is explicitly on hold, and checkpoints 4 to 9 are not authorized** (decision 62A, D15). Decision 63's audit of the app against Astra's designs is delivered. Decision 64 accepted it as the baseline, corrected it, and built the design foundations and the sign-in pilot; decisions 64A and 64B corrected them. Decision 65 formally accepted all three and authorized the app's structure (Stage B, [delivered](../../ux/audits/decision-65/README.md), awaiting acceptance): Discover will join its bottom bar without a change of structure. Decision 65A corrected how it protects unanswered operations and typed input ([record](../../ux/audits/decision-65a/README.md)) and answered OD-08: notices move into Profile, with a mark on Home, once both exist. Checkpoint 4 stays on hold (decision 65, D6). It also put Home and Profile before checkpoint 4, each still needing its own authorization, and left Discover in checkpoint 4 (D5, D6). The [readiness review](../phase-06-readiness.md) found the entry conditions met. Its proposals are refined by 0022 and are not approved by being implemented. This brief's scope and acceptance are unchanged, except for the scope choices of D3 to D6.

**Authorization history** (superseded by the status above; kept as the record): decision 57 authorized checkpoint 1 only, the architecture, contracts and [ADR 0022](../../decisions/0022-discovery-campaigns-and-reporting.md) (D11). Decision 58 authorized a documentation-only corrective pass of checkpoint 1 for P06-01 to P06-05, approved feature-flag administration by an explicit platform-administrator capability (business-flow revision R26), and kept checkpoint 2 unauthorized (D11). Decision 59 accepted ADR 0022 with the time-zone refinements (revision R27), closed checkpoint 1 and authorized checkpoint 2 (D12 to D17). Decision 60 authorized the checkpoint 2 corrective pass and approved the opening-hours boundaries (revision R28, D6 and D7).

| Checkpoint | Scope (decision 57) | State |
|---|---|---|
| 1 | Architecture, ADR 0022 and technical contracts | **Accepted and closed** (decision 59, D11) |
| 2 | Foundations: plan features, feature flags and their administration, shop opening hours, customer time zones and related schema | **Accepted and closed** under decision 61 (D2) at `ed98f23` ([closure](../status.md#phase-06-checkpoint-2-closure--december-23-2026)); delivered under decision 59 and corrected under decision 60 |
| 3 | Consent, preferences and device management | **Delivered** under decision 61 (migration `0017_phase06_consent_devices`; [status](../status.md#phase-06-checkpoint-3--december-23-2026)) and corrected under decision 62 without a migration ([corrective pass](../status.md#phase-06-checkpoint-3-corrective-pass--december-24-2026)); corrected again under decision 62A with migration `0018_phase06_token_ownership` ([second corrective pass](../status.md#phase-06-checkpoint-3-second-corrective-pass--december-24-2026)); **accepted and closed** by decision 63 (D2) at `c0b93cb`. Consent is asked in the settings only; the other places are scheduled for checkpoint 4 |
| 4 | Foreground discovery; marketing consent on the brand page and on the claim result of a first enrollment (decision 62A, D9) | **On hold** (decision 63, D6 and D20; decision 64, D3): needs its own explicit authorization. Its screens must also meet the [visual acceptance standard](../../ux/audits/decision-63/visual-acceptance-standard.md) (D19) |
| 5 | Messaging engine, fake push provider, MSG-01 and OPS-01 | Not authorized |
| 6 | Reminder scheduling and eligibility | Not authorized |
| 7 | Campaigns and Platinum offer authoring | Not authorized |
| 8 | Feature-flagged fake proximity pilot adapter and server-side eligibility | Not authorized |
| 9 | Merchant reporting, attribution and final phase acceptance evidence | Not authorized |

**Scope choices (decision 57).**

- Shop opening-hours capture is included.
- Background geofencing is only a future feature-flagged adapter, a fake and server-side rules: no real background location tracking.
- Map search and invitation screens are deferred.
- Platinum retailers author offers on the phase 04 offer and redemption infrastructure; the separate first-purchase template stays deferred.
- `expo-location` is approved for foreground discovery at checkpoint 4. `expo-notifications`, `expo-task-manager`, native development builds, navigation frameworks, paid mapping and PostGIS are excluded.
- Campaign roles follow business-flow revision R25.

**Entry condition.** Enrollment, consent-capable identities and purchase history exist.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md), [0022](../../decisions/0022-discovery-campaigns-and-reporting.md) and these domain contracts: [notifications](../../product/notifications.md), [integrations](../../architecture/integrations.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)), [test strategy](../../testing/test-strategy.md).

**Claude Code prompt**

> Implement phase 06 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Build foreground discovery, consent/preferences, reminder scheduler, campaign targeting, provider retry and invalid-token cleanup. Implement staged feature flags and pilot-only background geofencing adapter; add merchant metrics per brand and exclude synthetic activity.

**Acceptance.** Run MSG-01 and OPS-01. Demonstrate brand mute and frozen-subscription races, local quiet hours, grouped alerts, failure recovery and correct first-brand-purchase attribution. Keep phone field-trial results pending unless observed. The staged definitions are in [test strategy: phase 06](../../testing/test-strategy.md#phase-06-acceptance-contract-proposed).

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
