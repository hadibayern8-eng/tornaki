# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 10, 2026

| Item | Value |
|---|---|
| Active phase | Documentation import (owner's "Phase 0") and its technical pattern review are complete and awaiting owner review. The owner's latest request called this work "Phase 00", which is also the pack's name for local foundation and CI (decision 1 below). No implementation phase has started. |
| Branch and commits | `main`, no commits yet. The import is uncommitted in the working tree. Remote `origin` is `github.com/hadibayern8-eng/tornaki`. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4), SHA-256 recorded in [baseline.md](../product/baseline.md) |
| Last verified milestone | Documentation import: every supplied file mapped, local links checked, baseline hash matched. Technical pattern review: all 14 patterns mapped to an authoritative home, with links and anchors checked. See the [import report](import-report.md#technical-pattern-review--december-10-2026). |
| Running services, migrations, credentials | None. No application code, dependencies, cloud resources or provider accounts exist. |
| Next concrete task | Owner reviews [docs/README.md](../README.md) and the [import report](import-report.md), answers the decisions below, and commits the import. Then start [phase 00 · Local foundation and CI](phases/00-foundation.md) with `/tornaki-phase 00`. First file to open: [phases/00-foundation.md](phases/00-foundation.md). |

### Outstanding decisions for the owner

Business rules default to the business flow until these are answered. Details and sources are in the [import report](import-report.md#conflicts-and-resolutions).

1. **Phase naming.** Confirm that the pack's phase 00 (local foundation and CI) is the first implementation phase and that the documentation import stays a separate pre-phase.
2. **Colors status.** [colors.md](../ux/colors.md) calls itself a proposed baseline. Confirm its palette is approved for implementation.
3. **French.** [colors.md](../ux/colors.md) mentions French. The business flow approves only Arabic and English. Confirm whether French is in scope, and when.
4. **Cashier permission wording.** Confirm that cashiers may select Confirm paid, void their own sale before settlement and verify reward short codes. The business flow's checkout sections allow this; its permissions section is narrower. See [roles and permissions](../product/roles-permissions.md).
5. **Accepted business-verification papers.** The business flow says the exact official papers accepted remain open. Needed before [phase 02](phases/02-retail.md).
6. **Uncertain automatic renewal (P1).** The question: when an automatic renewal charge at the paid-through date times out and the gateway cannot yet confirm whether it was charged, does the retailer keep plan benefits, or are they frozen as for a failed payment? How long may that state last before finance must resolve it? If the charge is later confirmed, does the term start on the original renewal date or on the confirmation date? The business flow defines only the failed case (*Subscription experience*). Meanwhile no second charge is attempted ([billing](../product/billing.md#payment-callbacks-duplicates-and-timeouts)). Needed before [phase 02](phases/02-retail.md) ships automatic renewal.

### Technical choices to settle by ADR during implementation

These choices are not owner decisions. They are recorded in [the technology register](../decisions/0001-technology-baseline.md#unresolved): IaC tool, PostgreSQL connection pooling and connection budget, PostgreSQL row-level security, geospatial extension availability, runtime provider circuit breaker, abuse rate-limit thresholds, idempotency replay retention, edge caching of public discovery, mobile release toolchain, and test tool versions.

### Blockers

None for phase 00, which needs no cloud account, credential or production retailer. Later phases depend on the external gates listed in [status](status.md#external-qualification).

## Session-end checklist

At each session end, update **Current state** and record the following, linking to evidence rather than pasting it:

- Phase, commit/branch, product baseline revision and scope completed
- Normal user journey demonstrated and exact local commands to reproduce
- Schema migrations, backfill, compatibility, rollout and rollback procedure
- Tests executed with observed pass/fail counts, evidence path and skipped tests with reasons
- Environment variables by name, synthetic fixtures and how to reset them
- Provider mode for each integration (fake, sandbox, live) and evidence of any real test
- Known defects, impact, workaround, owner and retest condition
- Next phase, first file to open and first command to run

For a deployment handover, add the artifact digest, environment, deploy timestamp, configuration version, dashboard and alert destinations, incident owner and last successful restore. Never paste real customer data, credentials or payment payloads.
