# Working on Tornaki

Tornaki is an international retail loyalty platform launching first in Lebanon. These rules apply to every session.

## Before any task

- Read [docs/README.md](docs/README.md), [docs/delivery/status.md](docs/delivery/status.md), [docs/delivery/handover.md](docs/delivery/handover.md) and the authoritative documents for the task.
- Run `git status` and preserve uncommitted user changes and existing Git configuration.
- Before changing code, identify the requirement and its acceptance criteria. If a requested change conflicts with an approved business rule, raise the conflict before implementing it.

## Sources of truth

- [docs/product/business-flow.md](docs/product/business-flow.md) governs business behavior. Only its sections through **Verification before paid launch** are active. The appendix under **Earlier business-flow wording and review record** is historical.
- Contracts under `docs/` govern implementation within the business flow. A phase brief scopes one change.
- Items the business flow labels recommended, provisional, candidate or pilot keep that status. Proposed or deferred features never silently become launch scope. Check [docs/decisions/0001-technology-baseline.md](docs/decisions/0001-technology-baseline.md) before adopting a technology.
- Use [docs/ux/colors.md](docs/ux/colors.md) for the shared web and mobile design tokens, and [docs/ux/ui-patterns.md](docs/ux/ui-patterns.md) for interaction patterns.
- Keep each business rule in one authoritative place and link to it from elsewhere. Never create files named FINAL, FINAL-v2, latest or similar; Git history holds revisions.

## Keeping docs current

- When the owner approves a product or technical decision, update its authoritative document in the same change.
- When code changes a documented API, schema, permission, screen flow, environment variable, deployment step or recovery procedure, update the affected docs and tests in the same change.
- Track approved, implemented and verified separately in [docs/delivery/status.md](docs/delivery/status.md). An approved requirement can be unimplemented. Mark something verified only with evidence, never from code review alone. Real-provider and physical-device checks stay pending until observed.
- At a phase boundary or session handover, update the one current [handover](docs/delivery/handover.md) with the active phase, last verified milestone, outstanding decisions, blockers and next concrete task. Link to specs instead of copying them.
- If an unresolved financial, eligibility or privacy rule blocks you, record the exact question in the handover and continue with independent work.

## Implementation boundaries

- Work one phase at a time, end to end: migrations, UI, authorization, automated tests and evidence. Stop at its boundary.
- Start from a local synthetic retailer and synthetic data.
- Keep vendors behind adapters with local fakes. Never send real messages, process real charges or provision paid infrastructure in a local phase.
- Stop and delete only what this task started. Before starting or stopping any process, container or other resource, follow [Processes and cleanup](docs/operations/local-development.md#processes-and-cleanup).
- Never put credentials, tokens, signing keys, claim tokens, raw identity documents or production customer data in documentation or Git.

## Reporting

At the end of each implementation task, report:

- what changed
- what was tested, and the result
- which docs were updated, or a brief note that none were affected

Don't rewrite unrelated files.
