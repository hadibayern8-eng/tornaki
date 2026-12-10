# 0004 · Testing and quality tooling

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 00), within the owner's phase 00 authorization
- **Context:** The [test strategy](../testing/test-strategy.md) recommends:
  - a TypeScript unit runner
  - real PostgreSQL integration tests
  - Playwright web journeys
  - React Native component tests
  - Maestro or an equivalent for mobile flows
  - k6 for load

  It asks for exact versions in phase 00. The [coding contract](../architecture/coding.md) requires root commands for formatting, lint and type checks. [Security and privacy](../security/security-privacy.md) requires dependency and secret scanning in CI.

## Decision

| Need | Tool | Adopted | Command |
|---|---|---|---|
| Unit tests | Vitest 5.1.2 (`unit` project) | Phase 00 | `pnpm test` |
| PostgreSQL integration tests | Vitest (`integration` project) against a real PostgreSQL. Files run one at a time because they share one test database. The API and worker are exercised by starting their built entry points as processes. | Phase 00 | `pnpm test:integration` |
| Lint | ESLint 10 with typescript-eslint's `strict` preset, one flat config at the root | Phase 00 | `pnpm lint` |
| Formatting | Prettier 3 for code and configuration. Markdown is excluded, because docs are edited as reviewed prose. | Phase 00 | `pnpm format`, `pnpm format:check` |
| Type checks | `tsc -b` for the server and packages, plus the test sources and the web and mobile projects | Phase 00 | `pnpm typecheck` |
| Dependency scanning | `pnpm audit --prod`, failing on high or critical | Phase 00 (CI) | CI job `security` |
| Secret scanning | gitleaks 8.30.1 over the full Git history, with reviewed false positives in `.gitleaks.toml` | Phase 00 (CI) | CI job `security` |
| Web journeys | Playwright | Phase 02, with the first web journey | — |
| React Native component tests | React Native Testing Library | Phase 01, with the first interactive screen | — |
| Mobile flows | Maestro | Phase 04, with the cashier and scan flows | — |
| Load | k6 | Phase 07, for the baseline load exercise | — |

Integration tests fail, rather than skip, when `TEST_DATABASE_URL` is missing, so a green run always means PostgreSQL was exercised.

**Deviation from the test strategy.** The strategy asks for exact versions of every tool in phase 00. Only the tools phase 00 uses are installed and pinned. Playwright, React Native Testing Library, Maestro and k6 are selected here, but each is pinned in the lockfile when its first test is written in the phase shown. Pinning unused tools now would leave untested versions to go stale.

## Alternatives considered

- **Jest.** Its ESM support still needs extra configuration, and NestJS 12 is ESM only. Vitest runs the TypeScript ESM sources directly.
- **Testing the API in-process with Nest's testing module.** Vitest's transformer does not emit decorator metadata. Starting the built entry point tests the real artifact instead, and the explicit injection tokens ([0002](0002-workspace-and-toolchain.md)) remove the metadata dependency anyway.
- **Testcontainers.** It would start PostgreSQL per run. Compose locally and GitHub Actions service containers in CI already provide one, with fewer moving parts.
- **Detox instead of Maestro.** Detox couples to native build tooling, and the mobile release toolchain is not yet chosen ([0001](0001-technology-baseline.md#unresolved)).

## Evidence

Observed runs are recorded in [status](../delivery/status.md#implementation-phases).

## Consequences

- The CI layers follow the test strategy:
  - format, lint, typecheck and unit tests
  - PostgreSQL migrations and integration tests
  - builds
  - a one-command Compose boot
  - security scans
- Each later phase adds its tool to the lockfile and to this table's Adopted column when it starts using it.
