# Phase 07 · Deployment, monitoring and recovery

**Entry condition.** Core workflows pass locally.

**Read first.** [CLAUDE.md](../../../CLAUDE.md), the applicable active sections of the [product baseline](../../product/business-flow.md), [status](../status.md), [handover](../handover.md) and these domain contracts: [deployment and recovery](../../operations/deployment-and-recovery.md), [integrations](../../architecture/integrations.md), [security and privacy](../../security/security-privacy.md), [test strategy](../../testing/test-strategy.md).

**Claude Code prompt**

> Implement phase 07 in the shared repository. Begin by checking existing code, the previous handover and the product rules governing this phase. Deliver stage-aware infrastructure, CI release artifacts, production-mode configuration validation, dashboards, synthetic journeys, budget alarms, backup/restore runbook, incident roles and reconciliation tools. Generate plans locally before any authorized cloud deployment.

**Acceptance.** Produce infrastructure plan and rollback evidence; rehearse local restore, outbox recovery and duplicate webhook. Record remaining paid/account-dependent checks and run the target-stage drills in an authorized environment.

**Handover.** Record commands and observed results, migrations and version compatibility, files changed, known issues, test data reset procedure and any external evidence still required. Leave a reproducible demonstration and the precise next entry point.
