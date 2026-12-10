# Engineering handover

This is the one current handover. Replace the **Current state** section at each phase boundary or session handover. Link to specs instead of copying them. Git history keeps earlier versions.

## Current state · December 10, 2026

| Item | Value |
|---|---|
| Active phase | **Phase 0 · Documentation and planning: closed.** No implementation phase has started. Implementation phase 00 waits for the owner's explicit authorization. |
| Phase naming | *Phase 0* is documentation and planning. *Implementation phase 00* is local foundation and CI, and phases 01 to 08 follow the roadmap. The owner set this on December 10, 2026. Brief filenames and numbers are unchanged. |
| Branch and commits | `main` tracks `origin/main` at `github.com/hadibayern8-eng/tornaki`. History: `562ab9b` (import), `1774c97` (landing design note, added from ChatGPT), then the Phase 0 closure commit. The commit message records the closure SHA. |
| Product baseline | [business-flow.md](../product/business-flow.md), revision (4), SHA-256 recorded in [baseline.md](../product/baseline.md). Unchanged in Phase 0 closure. |
| Last verified milestone | Phase 0 closure checks (below). |
| Running services, migrations, credentials | None. No application code, dependencies, cloud resources or provider accounts exist. |
| Next concrete task | The owner answers decisions 1 to 4 below and authorizes implementation phase 00. Then run `/tornaki-phase 00`. First file to open: [phases/00-foundation.md](phases/00-foundation.md). |

### Outstanding decisions for the owner

Business rules default to the business flow until these are answered. Each recommendation below **awaits owner confirmation**. None is recorded as approved. Sources are in the [import report](import-report.md#conflicts-and-resolutions).

1. **Colors.** Recommendation: keep the documented palette in [colors.md](../ux/colors.md). It still calls itself a proposed baseline. Needed before the first screens are built (phase 00 shells can use the tokens provisionally).
2. **Languages.** Recommendation: English and Arabic at launch, French deferred. This matches the business flow; [colors.md](../ux/colors.md) mentions French. Needed before phase 01, which builds the English and Arabic login screens.
3. **Cashier permissions.** Recommendation: follow the detailed checkout workflow. Cashiers may select Confirm paid, void their own sale before settlement and verify reward short codes. The permissions section of the business flow is narrower. See [roles and permissions](../product/roles-permissions.md). Needed before [phase 01](phases/01-identity.md), which builds role guards. Checkout in [phase 04](phases/04-checkout.md) exercises it.
4. **Business-verification papers.** Recommendation: decide the accepted official papers before [phase 02](phases/02-retail.md). The business flow leaves this open.
5. **Uncertain automatic renewal (P1).** No decision has been made. A [proposal](../product/proposals/uncertain-renewal-payment.md) covers entitlements while pending, the maximum period, late confirmation, duplicate-charge prevention, notifications, and finance escalation and audit. It separates approved rules from proposed ones. Needed before phase 02 ships automatic renewal.
6. **Landing page.** The [visual direction](../landing/design.md) is exploratory. Upload `docs/landing/landing-concept.png`, and approve the direction and copy before the landing page is built in phase 02.

### Technical choices to settle by ADR during implementation

These are not owner decisions. Each is decided in its own record when its phase starts. Details are in [the technology register](../decisions/0001-technology-baseline.md#unresolved).

| Choice | Phase |
|---|---|
| ORM or query library, package manager, library and test-tool versions | 00 |
| PostgreSQL connection pooling and connection budget | 00 or 07 |
| PostgreSQL row-level security; runtime provider circuit breaker; sign-in and send rate-limit thresholds | 01 |
| Geospatial extension (for example PostGIS) | 02 or 06 |
| Idempotency replay retention; claim rate-limit thresholds | 04 |
| Edge caching of public discovery | 06 |
| IaC tool; help-desk and status-page vendors; mobile release toolchain | 07 (the toolchain must be chosen before the first store release) |

The Launch, Growth and Scale architecture is unchanged. Kubernetes, sharding and custom consistent hashing remain deferred.

### Blockers

None for implementation phase 00, which needs no cloud account, credential or production retailer. Phase 02 depends on decisions 4 and 5. Later phases depend on the external gates in [status](status.md#external-qualification).

### Phase 0 closure checks

Run December 10, 2026. Documentation and Git only. No application tests were run because there is no code.

| Check | Result |
|---|---|
| Git reconciliation | `git fetch`: local `main` and `origin/main` were both at `1774c97`, with no divergence. The ChatGPT landing note was already in local history. Nothing was reset, rebased or force-pushed. |
| Root files | `README.md`, `CLAUDE.md`, `.gitignore` and `.gitattributes` were untracked. They are added in the closure commit. The six project skills in `.claude/skills/` were already tracked. |
| Git exclusions | The supplied ZIP and two original source files are ignored. Added: mobile signing keys, `.claude/settings.local.json` and generated output. A pattern search for keys and tokens found no secrets. |
| Relative links and anchors | Every relative Markdown link and anchor resolves. Checked with a local script. |
| Source-of-truth hierarchy | Every derived contract carries an authority line. The landing note and the renewal proposal defer to the business flow. The business flow is unchanged. |
| Phase numbering | Briefs 00 to 08, the status table and the index agree. *Phase 0* refers only to documentation. |
| Roadmap and technology | No technology was promoted. PostGIS is a candidate with a fallback. IaC, ORM, pooling, row-level security, the toolchain and circuit breakers stay unresolved, each with a phase. |
| Landing note | Its color values match [colors.md](../ux/colors.md). It forbids invented prices and claims, and it keeps pilot features out of launch copy. The concept image is not in the repository. |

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
