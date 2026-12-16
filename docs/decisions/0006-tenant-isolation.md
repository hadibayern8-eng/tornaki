# 0006 · Tenant isolation and PostgreSQL row-level security

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 01), within the owner's phase 01 authorization
- **Context:** The business flow requires "tenant, assigned-shop and role checks on every API operation", tests of "cross-retailer and cross-shop isolation" and "tenant isolation tests" (*Production reliability and security*; *Data and operations*). Row-level security (RLS) as a second layer appears only in the historical appendix, and [0001](0001-technology-baseline.md#unresolved) left it for phase 01 to settle. The runtime is a modular monolith with one application database role and bounded in-process pools ([0003](0003-database-access-and-migrations.md)). A shopper identity spans retailers, and the worker processes work for every tenant.

## Decision

Isolation is enforced in the application and the schema. **RLS is not adopted at Launch.**

1. **Deny by default.** A global guard rejects every route without a valid session unless the route is explicitly public: health checks and the sign-in exchange.
2. **Scope comes from the database, not the client.** `AuthorizationService` reads the actor's active `role_assignments` on every staff request and derives capabilities from `packages/domain/src/permissions.ts`.
   - Retailer and shop IDs in a path are only lookup keys.
   - Role claims, tenant headers and body fields are ignored.
   - Owner-derived capabilities need an MFA-verified session.
   - A foreign shop and a missing shop get the same 403, so responses do not reveal what exists.
3. **The schema keeps references inside a tenant.**
   - Shop assignments reference `shops (retailer_id, id)`, so an assignment cannot point at another retailer's shop.
   - A session's selected shift shop is constrained the same way.
   - Partial unique indexes allow one active role per user and shop, and one active owner per retailer.
4. **Queries that return tenant data filter by the resolved retailer**, as in `StaffService`. Revoking an assignment matches both its ID and the owner's retailer.
5. **Protected writes decide and write in one transaction** (added December 11, 2026, after the phase 01 independent review). A write that relied on an earlier, separate authorization read could commit after a concurrent revocation. Now:
   - The write passes its transaction to `AuthorizationService`, which locks the actor's active assignments `FOR SHARE` before reading them. Revocation locks the assignment `FOR UPDATE`. A revocation that commits first makes the write fail with 403; one that starts later waits for the write and then clears the selected shop as before.
   - The acting session (and its user) is locked `FOR SHARE` and rechecked, so a concurrent sign-out, sign-out everywhere, identity unlink or user disable either wins (401) or waits. This applies to starting a shift, revoking an assignment, linking and unlinking identities, confirming a number and releasing it.
   - Lock order prevents deadlocks: assignment and identity rows and advisory locks first, the session last. Two concurrent unlinks from two sessions of one account finish with one success and one 401, never a deadlock.
   - A write that then updates its own session row takes the session lock in the mode of that update, not `FOR SHARE` (owner decision 38, ST-07). Two such writes on one session would otherwise both hold `FOR SHARE` and deadlock when each upgrades. The shift start (`lockActiveForChange`) locks the session `FOR NO KEY UPDATE` and its user `FOR SHARE`, at the same place in the order. Other protected writes keep `lockActive` (`FOR SHARE`) and still run concurrently with each other. Token refresh locks the session `FOR UPDATE` but its user only `FOR SHARE`. A shift start already holds the user `FOR KEY SHARE` through its claim's foreign key when it reaches the session, so a refresh holding the session must never wait for that user row. A future user-disable procedure must lock the user's sessions before the user row, or take nothing stronger than `FOR NO KEY UPDATE` on the user before them. ([Data and API: shift start](../architecture/data-api.md#shift-start-st-04).)
   - Assignment revocation through the retailer route stays owner-only with MFA. Since December 11, 2026 (owner decision 7, business-flow revision R4), a shop manager also revokes cashier assignments at their own shop through `POST /v1/shops/{shopId}/assignments/{id}/revoke`, with the same locks: the manager's assignment `FOR SHARE`, the target `FOR UPDATE`, then the session.
   - Phase 02 billing and finance commands take a `guard` that runs this recheck first inside their own transaction ([0009](0009-platform-staff-and-privileged-access.md), [0010](0010-billing-engine-and-payment-gateway.md)).
6. **Isolation is tested at the API and in PostgreSQL:**
   - two synthetic retailers
   - shops of different brands
   - a manager confined to one shop
   - cashiers at one and two shops
   - spoofed role and tenant headers
   - the AUTH-01 revocation

## Alternatives considered

- **RLS on tenant tables now.** Every request would run in a transaction that sets the actor, for example with `SET LOCAL`, and every policy would need to cover several kinds of access:
  - shoppers whose wallet spans retailers
  - staff confined to their shop
  - platform support
  - the worker, which must see all tenants

  With one application role that owns the tables, RLS also needs `FORCE ROW LEVEL SECURITY` and a separate owner role for migrations. All of this has to hold with pooled connections; a transaction that forgets to set the actor fails open or closed depending on how the policy is written.

  Phase 01 has a single tenant-owned table with staff data, `role_assignments`. The first data-heavy tenant tables arrive in phases 02 to 04. Adding the session-variable discipline to every query path now would cost more than it protects. The risk RLS reduces, a forgotten tenant filter, is addressed by points 2 to 5 and by review.
- **A database role per tenant.** Incompatible with bounded shared pools at the expected number of retailers.
- **Schema per tenant.** It breaks cross-retailer shopper history and multiplies migrations.

## Revisit when

Write a superseding record before any of these happens:

- Anything other than the API and worker gets direct database access, such as reporting tools or analysts.
- A tenant-isolation defect reaches review or production.
- The Scale stage moves to RDS with separate services.
- A tenant table is added that has no composite tenant key.

## Evidence

`apps/api/test/identity.int.test.ts` covers AUTH-01, tenant and shop isolation, and role escalation. `packages/db/test/identity-schema.int.test.ts` covers the cross-retailer foreign keys and unique active roles. `apps/api/test/review-corrections.int.test.ts` holds a revocation or sign-out open in another connection and shows the racing write waits, then fails (or the revocation waits for the write). Results: [status](../delivery/status.md#phase-01-evidence).

## Consequences

- Every new tenant-owned table carries `retailer_id` and composite foreign keys to the tenant rows it references.
- Every new staff endpoint calls `AuthorizationService` with a named capability; there is no route-level role annotation.
- The [security review](../../.claude/skills/tornaki-security-review/SKILL.md) checks for both in each phase.
