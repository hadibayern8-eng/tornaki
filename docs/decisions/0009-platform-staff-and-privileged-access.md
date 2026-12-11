# 0009 · Platform staff roles and privileged access

- **Status:** Accepted
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's phase 02 authorization
- **Context:** Phase 02 needs Tornaki staff to review business, brand and shop evidence, moderate public profiles, reconcile payments and approve refunds and adjustments ([roles and permissions](../product/roles-permissions.md): platform reviewer/support, finance/operations). The business flow requires MFA for platform administrators, separation of moderation, document review and finance, logged evidence access, and (revision R3) a different approver for manual financial resolutions. Phase 01 deferred platform roles ([status](../delivery/status.md#deferred-phase-01-requirements)).

## Decision

1. **A separate table, `platform_staff_assignments`,** with five roles: `platform_admin`, `verification_reviewer`, `moderator`, `finance_operator`, `finance_approver`. Retailer roles never produce a platform capability, and platform roles never produce a retailer capability.
2. **Capabilities in one pure policy,** `packages/domain/src/platform-permissions.ts`. Document review (`verification.*`), moderation (`moderation.*`) and finance (`finance.*`) are disjoint. Finance proposals belong to `finance_operator` and approvals to `finance_approver`.
3. **Every platform capability needs an MFA-verified session** (the same 12-hour freshness as owner MFA, [0005](0005-identity-sessions-and-phone-verification.md)). Roles are read from PostgreSQL on every request. Protected writes lock the actor's staff rows and session `FOR SHARE` inside their own transaction ([0006](0006-tenant-isolation.md), point 5), through a `guard` passed into each billing and finance command.
4. **Dual control is enforced three times:** by role separation, by the service (approver ≠ proposer, `self_approval_forbidden`), and by database checks on `reconciliation_cases`, `refunds`, `bank_transfers` and `entitlement_compensations`. An administrator cannot grant roles to themselves, and one person cannot hold both finance roles (`dual_control_conflict`).
5. **Conflict of interest:** staff cannot claim, read evidence for, decide or moderate a case at a retailer where they hold any active retailer role (`conflict_of_interest`).
6. **Least disclosure:** the queue shows metadata only. Evidence files are listed and downloadable only by the reviewer the case is assigned to, while it is under review, and only once scanned clean. Downloads are `attachment`, `no-store`, with a sandbox CSP.
7. **Audit:** grants, revocations, claims, decisions, moderation, finance proposals and approvals, every evidence access (`evidence.accessed`) and every refusal (`evidence.access_denied`, `platform.access_denied`). Audit details hold identifiers and outcomes, never document content or payment payloads.
8. **Bootstrap:** local and test environments seed synthetic staff (`db/seeds/0003_synthetic_platform_staff.sql`). For a real environment, the first administrator is inserted once by an operator with database access, under the release runbook (phase 07). After that, all grants go through the API.

## Alternatives considered

- **Platform roles as rows in `role_assignments`.** Its scope constraints are retailer-shaped, and a shared table makes it easy for a retailer path to read a staff role by mistake.
- **One "admin" role.** It would collapse dual control and give reviewers finance access.
- **Time-limited elevation for every action.** The business flow asks for it for emergency operations elevation, which phase 07 handles. Phase 02 actions are routine.

## Evidence

`apps/api/test/retail.int.test.ts` (evidence authorization, conflict of interest, retailer roles refused, dual-control grants, immediate revocation), `packages/billing/test/engine.int.test.ts` (self-approval refused), `packages/db/test/retail-schema.int.test.ts` (database dual-control checks), `packages/domain/test/policies.test.ts`. Results: [status](../delivery/status.md#phase-02-evidence).

## Consequences

The first real administrator bootstrap and the production MFA factor are pending (phase 07 and the Cognito proof of concept). Support staff (complaints) arrive with phase 05 as a new role.
