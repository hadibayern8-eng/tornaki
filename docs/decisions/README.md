# Technical decisions

This folder records significant technical decisions and their rationale. Product and business rules do not belong here; they live in the [business flow](../product/business-flow.md).

## When to write a decision record

Write one when a choice affects several modules, is costly to reverse, or settles an item listed as unresolved in [0001](0001-technology-baseline.md#unresolved). Examples include an IaC tool, an ORM, a connection pooler or a mobile release toolchain. Library versions live in the lockfile; the decision record explains the choice, not the version.

## Format

Name files `NNNN-short-title.md`, numbered in order. Each record states:

- **Status**: proposed, accepted, superseded by NNNN, or rejected
- **Date** and **decider**
- **Context**: the requirement and the source section it serves
- **Decision**
- **Alternatives considered**
- **Evidence**: test, benchmark or quote that supports it, or "pending"
- **Consequences**: which docs, code and tests change

To change an accepted decision, write a new record that supersedes it and update the old record's status line. Don't rewrite the old record's reasoning.

## Index

| No. | Decision | Status |
|---|---|---|
| [0001](0001-technology-baseline.md) | Technology baseline and stage classification from the imported sources | Accepted (from the approved business flow) |
| [0002](0002-workspace-and-toolchain.md) | Workspace, package manager and toolchain versions | Accepted (phase 00) |
| [0003](0003-database-access-and-migrations.md) | Database access, migrations and connection pools | Accepted (phase 00); production connection budget open until phase 07 |
| [0004](0004-testing-and-quality-tooling.md) | Testing and quality tooling | Accepted (phase 00); Playwright adopted in phase 01 |
| [0005](0005-identity-sessions-and-phone-verification.md) | Identity, platform sessions and phone verification | Accepted (phase 01); real Cognito behavior pending the proof of concept |
| [0006](0006-tenant-isolation.md) | Tenant isolation; PostgreSQL row-level security not adopted at Launch | Accepted (phase 01) |
| [0007](0007-provider-failure-handling.md) | Runtime provider failure handling and circuit breakers | Accepted (phase 01) |
| [0008](0008-abuse-rate-limits.md) | Abuse rate limits for sign-in and verification sends | Accepted (phase 01); claim and outage limits added in phase 04 |
| [0009](0009-platform-staff-and-privileged-access.md) | Platform staff roles, MFA, dual control and privileged-access audit | Accepted (phase 02) |
| [0010](0010-billing-engine-and-payment-gateway.md) | Billing engine, payment gateway port and money arithmetic | Accepted (phase 02); NetCommerce adapter pending qualification |
| [0011](0011-verification-evidence-storage.md) | Verification evidence storage, uploads and scanning | Accepted (phase 02); S3 adapter and scanner pending |
| [0012](0012-web-typography-and-spacing-tokens.md) | Web typography and spacing tokens; system stacks for the dashboard and app, self-hosted OFL fonts for the public website | Accepted (phase 02); amended for the landing refinement; amended December 14, 2026 with the approved, not yet implemented, mobile editorial headings (owner decision 20) |
| [0013](0013-billing-corrections.md) | Billing corrections: effective entitlement, invoice-line funding, durable retries, gateway outcomes, named dual control | Accepted (phase 02 review corrections); supersedes points 3 and 7 of 0010 |
| [0014](0014-programs-and-loyalty-ledger.md) | Loyalty programs, versions and the ledger foundation: schema guards, lifecycle from the clock, ledger semantics, selection, contact-email verification | Accepted (phase 03) |
| [0015](0015-historical-entitlement-and-ledger-integrity.md) | Historical entitlement, program versions at the purchase instant, the Basic template catalog, ledger numeric capacity, original operation results, lock order, bank value dates; final corrections (0008): renewal timing R12, term calendars, program-specific inputs, slot activation and one-snapshot reads, compensation from availability, complete snapshots | Accepted (phase 03 review corrections and final corrections); supersedes the renewal-capture point of 0013 |
| [0016](0016-mobile-end-to-end-testing.md) | Mobile end-to-end testing: Maestro, Expo Go, and an iOS simulator on GitHub macOS runners; repository privacy deferred | Accepted (owner decisions 24 to 26, December 14, 2026); amends the Maestro schedule in 0004 |
| [0017](0017-checkout-transactions.md) | Checkout: sale state machine, transactions and lock order, claim-first operations and retention, claim tokens, receipt identity with an optional till, provisional credit, outage receipts, long polling | Accepted (phase 04, owner decision 41); amended by 0018 |
| [0018](0018-checkout-corrections.md) | Checkout corrections: competing receipts to support, one lock per receipt, reconciliation before outage credit, paged lists, the customer's recorded choice, submission recovery, POS parking by shop | Accepted (phase 04 corrective pass, owner decision 42) |
| [0019](0019-outage-reconciliation-and-proof-scans.md) | Online purchases closed by an outage approval, one owner per proof scan attempt, bounded scanning on review pages | Accepted (phase 04 second corrective pass, owner decision 43) |
| [0020](0020-proof-capacity-and-related-purchases.md) | A limit on external proof work that counts the work itself, potentially related purchases for the outage review, recovery of an outage claim after an unknown answer, a paged shop list; since decision 45 the same recovery for purchase claims and manager decisions; since decision 46 the rules for one stored purchase shared by several tabs | Accepted (phase 04 third to fifth corrective passes, owner decisions 44 to 46) |
| [0021](0021-returns-rewards-complaints.md) | Returns and corrections from purchase inputs, reward pause, the collection state machine with customer confirmation, complaints with clock-derived ownership, platform support, wallet and history read models, deletion intake, staff-read audit and an append-only audit log | Accepted (phase 05, owner decision 51) |
| [0022](0022-discovery-campaigns-and-reporting.md) | Phase 06: module boundaries, the customer anchor and lock order, the dispatch commit point, reservation, dispatch and attempt state machines, exposure days and time zones, bounding-box discovery, proximity pilot interfaces, campaign and offer authoring on the phase 04 offers, reporting projections and attribution | **Accepted** (owner decision 59), with its time-zone refinements (automatic device zones, the three coordinated allowance checks, governmental zone changes); written under owner decision 57 and corrected under decision 58. Checkpoint 2 implemented its foundations (accepted and closed, decision 61); checkpoint 3 implemented consent, preferences and devices (decision 61, section 24); later checkpoints need their own authorization |
