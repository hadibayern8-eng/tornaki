# Delivery status

Last updated: December 10, 2026. Product baseline: [business flow, revision (4)](../product/business-flow.md).

This file tracks three things separately:

- **Approved** means the rule or design is in an authoritative document.
- **Implemented** means code exists on a branch.
- **Verified** means there is recorded evidence, such as a command and its result, a CI run or a device test.

An approved requirement can still be unimplemented. Never mark anything verified from code review alone. Record evidence paths or commands in the Evidence column.

## Phase 0 · Documentation and planning

| Step | State | Evidence |
|---|---|---|
| Import supplied materials into `docs/` | Done; committed | [Import report](import-report.md); commit `562ab9b` |
| Technical pattern review (14 patterns) | Done; documentation only. Scenarios QR-04, BILL-04, PRV-01, OPS-02 and DB-01 are approved but not implemented or verified. | [Import report: pattern review](import-report.md#technical-pattern-review--december-10-2026) |
| Landing page visual direction | Recorded as exploratory. Not approved for implementation. Concept image `docs/landing/landing-concept.png` not uploaded yet. | [landing/design.md](../landing/design.md); commit `1774c97` |
| Uncertain renewal payment proposal | Drafted. Awaiting the owner; not approved. | [Proposal](../product/proposals/uncertain-renewal-payment.md) |
| Phase 0 closure: Git sync and documentation checks | Done | [Handover](handover.md#phase-0-closure-checks) |

## Implementation phases

*Phase 0* is documentation and planning. *Implementation phase 00* is local foundation and CI. The owner set this naming on December 10, 2026. The phase numbers and brief filenames below are unchanged.

| Phase | Brief | Implemented | Verified | Evidence |
|---|---|---|---|---|
| 00 | [Local foundation and CI](phases/00-foundation.md) | Not started | — | — |
| 01 | [Identity, tenants and permissions](phases/01-identity.md) | Not started | — | — |
| 02 | [Retailer signup, verification and subscription](phases/02-retail.md) | Not started | — | — |
| 03 | [Programs, entitlements and loyalty ledger](phases/03-programs.md) | Not started | — | — |
| 04 | [Checkout, web claim and settlement](phases/04-checkout.md) | Not started | — | — |
| 05 | [Returns, rewards, complaints and wallet](phases/05-rewards.md) | Not started | — | — |
| 06 | [Discovery, campaigns and reporting](phases/06-campaigns.md) | Not started | — | — |
| 07 | [Deployment, monitoring and recovery](phases/07-operations.md) | Not started | — | — |
| 08 | [End-to-end qualification and handover](phases/08-pilot.md) | Not started | — | — |

## External qualification

These checks depend on providers, accounts or devices and stay pending until observed. The full list and their owners are in [release readiness](release-readiness.md).

| Gate | State |
|---|---|
| NetCommerce written terms and sandbox tests | Pending: no merchant-specific confirmation on file |
| WhatsApp business verification, templates and live tier | Pending: unverified |
| Cognito Lite proof of concept (four sign-in methods, WhatsApp challenge, MFA recovery) | Pending |
| EU readiness (Article 3 assessment, Article 27 representative) | Pending: no representative appointed |
| Physical-device QR, deep link, push and geofence tests | Pending |
