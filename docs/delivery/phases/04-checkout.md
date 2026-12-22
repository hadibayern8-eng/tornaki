# Phase 04 · Checkout, web claim and settlement

**Status.** **Accepted and closed by the project owner on December 22, 2026 (owner decision 50) at `0b8f549`**, CI [run 51003011753](https://github.com/hadibayern8-eng/tornaki/actions/runs/51003011753), all five jobs green ([closure](../status.md#phase-04-closure--december-22-2026)). Development acceptance with local fakes, not production readiness: the checkout row of [release readiness](../release-readiness.md) still applies. Phase 05 implementation is not authorized; its [readiness review](../phase-05-readiness.md) is delivered.

| Step | Owner decision | Findings | Design | Evidence |
|---|---|---|---|---|
| Delivery | 41 | — | [0017](../../decisions/0017-checkout-transactions.md) | [Phase 04](../status.md#phase-04-evidence) |
| First corrective pass | 42 | P04-01 to P04-06, POS parking by shop | [0018](../../decisions/0018-checkout-corrections.md) | [December 20](../status.md#phase-04-corrective-pass--december-20-2026) |
| Second corrective pass | 43 | P04-07 to P04-09 (P04-07 and P04-08 accepted by decision 44 within their verified scope) | [0019](../../decisions/0019-outage-reconciliation-and-proof-scans.md) | [December 21](../status.md#phase-04-second-corrective-pass--december-21-2026) |
| Third corrective pass | 44 | P04-10, which completes P04-09; P04-11; P04-12; P04-R01 to P04-R03 | [0020](../../decisions/0020-proof-capacity-and-related-purchases.md) | [December 21](../status.md#phase-04-third-corrective-pass--december-21-2026) |
| Fourth corrective pass | 45 | P04-13 to P04-15 (P04-10 to P04-12, P04-R02 and P04-R03 accepted by decision 45 within their reviewed scope) | [0005](../../decisions/0005-identity-sessions-and-phone-verification.md), section 5; [0020](../../decisions/0020-proof-capacity-and-related-purchases.md), section 5 | [December 21](../status.md#phase-04-fourth-corrective-pass--december-21-2026) |
| Sixth corrective pass | 47 | P04-20, P04-21 and SEC-01 (phase 02 maintenance); P04-16 to P04-19 and P04-R04 accepted by decision 47 within their verified scope | [0005](../../decisions/0005-identity-sessions-and-phone-verification.md), section 5; [0020](../../decisions/0020-proof-capacity-and-related-purchases.md), section 7; revision R21 | [December 21](../status.md#phase-04-sixth-corrective-pass--december-21-2026), with the updated [acceptance evidence](../status.md#acceptance-evidence-for-the-phase-04-review) |
| Seventh corrective pass | 48 | P04-22 (complete validation of a scan's answer) and SEC-02 (the `plist` advisory, a parent-scoped override); P04-20 and SEC-01 accepted, P04-21 accepted subject to P04-22; other-account replacement confirmed | [0020](../../decisions/0020-proof-capacity-and-related-purchases.md), section 7; revision R22; [security: Dependency overrides](../../security/security-privacy.md) | [December 22](../status.md#phase-04-seventh-corrective-pass--december-22-2026), with the updated [acceptance evidence](../status.md#acceptance-evidence-for-the-phase-04-review) |
| Secret-scan correction | 49 | P04-22 accepted completely; SEC-02 and the `plist` override accepted within their limitations; one gitleaks allowlist entry for the reviewed `tornaki.claim.pending.v1` false positive | [security: Secret-scan allowlist](../../security/security-privacy.md) | [December 22](../status.md#phase-04-secret-scan-correction--december-22-2026) |
| Closure | 50 | Decision 49 accepted completely; final CI and security verification accepted; phase 04 closed at `0b8f549` | — | [December 22](../status.md#phase-04-closure--december-22-2026) |
| Fifth corrective pass | 46 | P04-16 to P04-19 and P04-R04 (P04-13 and P04-14 accepted by decision 46 within their verified scope, P04-15 completely) | [0005](../../decisions/0005-identity-sessions-and-phone-verification.md), section 5; [0020](../../decisions/0020-proof-capacity-and-related-purchases.md), section 6 | [December 21](../status.md#phase-04-fifth-corrective-pass--december-21-2026), with the [acceptance evidence](../status.md#acceptance-evidence-for-the-phase-04-review) |

**Entry condition.** Program publication and transactional progress pass.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [checkout rules](../../product/checkout-rules.md), [security and privacy](../../security/security-privacy.md), [data and API contract](../../architecture/data-api.md), [screens](../../ux/screens.md) (with [colors](../../ux/colors.md) and [UI patterns](../../ux/ui-patterns.md)).

**Claude Code prompt**

> Implement phase 04 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Build issue/edit/expiry, shopper scan and web fallback, capped-offer identity, park/resume, payment confirmation, void, no-offer settlement, long poll and reconciled receipt path. Use PostgreSQL notification plus committed state re-read. Implement outage receipt claims through manager review.

**Acceptance.** Run QR-01 through QR-03 and OUT-01 on real PostgreSQL. Walk through a shopper on mobile web and a cashier on the app. Replay concurrent last-slot claims and lost settlement acknowledgement.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
