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
| Web journeys | Playwright 1.65 (Chromium; desktop and narrow-mobile viewports) against the built static export and the built API | Phase 01, with the first web journey (the sign-in screens). Planned for phase 02; it moved earlier because the first web journey did. | `pnpm test:e2e` |
| React Native component tests | React Native Testing Library 14.1.1 on Jest 30.5.2 with `jest-expo` 58.0.16 | Phase 04 (owner decision 41, D2). Planned for phase 01; see the notes below. | `pnpm test:components` |
| Mobile flows | Maestro 2.13.0 (free CLI), in Expo Go on an Android emulator and on an iOS Simulator | December 14, 2026, ahead of phase 04 (owner decision 26; [0016](0016-mobile-end-to-end-testing.md)). Not an npm dependency: pinned per machine and per CI job. | `node scripts/mobile/run-maestro.mjs android` (or `ios`); manual workflow `iOS simulator smoke` |
| Load | k6 | Phase 07, for the baseline load exercise | — |

Integration tests fail, rather than skip, when `TEST_DATABASE_URL` is missing, so a green run always means PostgreSQL was exercised.

**Phase 01 changes (December 10, 2026).**
- Playwright was adopted for the web sign-in journeys. It ran in the CI integration job after the PostgreSQL tests until decision 75B, and its report and screenshots are kept as a build artifact.
- React Native Testing Library moved to phase 04. Running React Native component tests needs a second runner (Jest with the Expo preset) beside Vitest. Phase 01 keeps the mobile sign-in logic thin and shares its texts and digit handling with the web through `packages/i18n`, which Vitest tests. The web journey covers the same API behavior in a real browser. Phase 04 adds the runner together with Maestro, when the cashier screens need both. Until then the mobile screen is checked by type checking and the JavaScript bundle build only, and device checks stay pending.

**CI by change (owner decision 75B, December 30, 2026).** The browser journeys left the integration job for one of their own, the integration tests run in two shards of Vitest, and the changed files decide which jobs run. No tool or package was added. The rules: [continuous integration](../testing/test-strategy.md#continuous-integration).

**Phase 04 additions (owner decision 41, D2).** All pinned in `apps/mobile/package.json`, all MIT, all for Expo SDK 58 and React Native 0.88.

| Package | Version | Why |
|---|---|---|
| `qrcode-generator` | 2.0.4 | Runtime. Pure JavaScript with no dependencies and no native module, so it runs in Expo Go; the app draws the modules with plain views. `react-native-qrcode-svg` was not chosen because it adds a native SVG module |
| `@testing-library/react-native` | 14.1.1 | Component tests |
| `jest`, `@jest/globals` | 30.5.2 | The runner it needs, for `apps/mobile/test/component` only; Vitest runs everything else |
| `jest-expo`, `@react-native/jest-preset`, `test-renderer` | 58.0.16, 0.88.2, 1.3.0 | The Expo preset and its peers |

Not added: a camera or scanning library, deep-link configuration, a native build, or a QR decoder. The rendered QR was decoded outside the repository for the phase 04 evidence.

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
