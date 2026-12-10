# Phase 01 · Identity, tenants and permissions

**Entry condition.** Phase 00 has a working local integration test.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [architecture overview](../../architecture/overview.md), [data and API contract](../../architecture/data-api.md), [security and privacy](../../security/security-privacy.md), [roles and permissions](../../product/roles-permissions.md), [integrations](../../architecture/integrations.md).

**Claude Code prompt**

> Implement phase 01 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Implement canonical user, verified number, role/assignment, session revocation, tenant-scoped guards, MFA/recovery adapter contracts and account linking. Create EN/AR login screens and test personas. Provisioning uses local identities first; wire real provider adapters behind environment configuration.

**Acceptance.** Run AUTH-01; demonstrate denial across tenants and shops, revoked sessions and duplicate phone/link conflict. Disabled provider credentials must never fall back to fake auth in production.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
