# Phase 00 · Local foundation and CI

**Entry condition.** An empty or inspected repository and this pack.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [architecture overview](../../architecture/overview.md), [coding contract](../../architecture/coding.md), [test strategy](../../testing/test-strategy.md).

**Claude Code prompt**

> Implement phase 00 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Create workspace, shared lint/types, static web shell, mobile shell, API readiness and worker heartbeat. Wire local PostgreSQL migrations, test tenant fixtures, fake clock, local email and guarded fake auth. Provide .env.example with synthetic values. Add documented commands for clean boot, reset, lint, tests and builds.

**Acceptance.** From a clean checkout run one command to boot local services. Verify readiness checks the database, run migrations twice safely, build all entry points and demonstrate a real integration test in CI.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
