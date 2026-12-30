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

## Testing and evidence

Owner decision 75B. The rules in full: [local testing policy](docs/testing/test-strategy.md#local-testing-policy), [visual evidence in proportion](docs/testing/test-strategy.md#visual-evidence-in-proportion), [continuous integration](docs/testing/test-strategy.md#continuous-integration).

- **Targeted by default.** Name what changed, its direct consumers and the credible regressions; run the local tests and static checks that cover those, and no others. GitHub Actions runs the broader regression.
- **No complete local suite by routine:** not all unit, component, PostgreSQL, browser or Maestro tests, nor unrelated builds or Docker boots. Go broader only for a reason in the policy (sessions, authorization, tenants, money, migrations, shared code, architecture, shown cross-module risk, an owner's requirement), only as far as needed, and record the reason.
- **Do not repeat a passed test** while its code, dependencies, configuration and environment are unchanged. After a correction, rerun the affected tests. Do not run several heavy suites at once.
- **Visual evidence:** a significant mobile screen change is shown in English and Arabic at 411 × 914 with normal text and at 360 × 640 with text size 1.5, in the affected states. A small correction needs a before and an after. Do not capture unchanged screens again.
- **CI:** the change decides which jobs run; every doubt means the full regression. `CI result` must be green. Accepting a stage or phase needs a successful **full** run on the exact implementation commit; a reduced run does not replace it. Do not commit documentation only to report a CI result.

## Reporting

At the end of each implementation task, report:

- what changed
- what was tested, and the result
- which broader local suites ran and why, which checks were left to CI, and which tests were repeated and why
- which docs were updated, or a brief note that none were affected
- the time spent, where it applies: implementation; local unit, component and integration tests; emulator and Maestro; screenshots and evidence; documentation; GitHub Actions elapsed; waiting for CI; total. Use measured durations, write "not measured" instead of an estimate, and say which activities overlapped.

Don't rewrite unrelated files.
