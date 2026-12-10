# 0002 · Workspace, package manager and toolchain versions

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 00), within the owner's phase 00 authorization
- **Context:** [0001](0001-technology-baseline.md#unresolved) left the package manager and library versions to phase 00. The [coding contract](../architecture/coding.md) requires strict TypeScript, one root command each for formatting, lint and type checks, and a pinned package manager and lockfile. The business flow requires one repository for mobile, web, API and worker (*Languages, frameworks, and deployment*, Build and release row).

## Decision

1. **One pnpm workspace.** It contains `apps/api`, `apps/worker`, `apps/web`, `apps/mobile` and `packages/*`. pnpm is pinned through `packageManager` in the root `package.json` and enabled with Corepack. Installs run with `--frozen-lockfile` in CI and Docker. `pnpm-lock.yaml` is committed. pnpm keeps its default isolated `node_modules` layout: Expo 58, Next.js 16 and NestJS 12 all build under it, so no hoisting workaround is needed.
2. **Node.js 24 LTS** for every process, set in `.nvmrc` and `engines`, with `node:24-alpine` for container images.
3. **ECMAScript modules throughout.** NestJS 12 is published as ESM only, so the API, worker and shared packages are ESM too. Shared packages compile with `tsc -b` to `dist/` and expose it through `exports`. The web and mobile bundlers consume the same output.
4. **TypeScript 6.0**, strict, with `noUncheckedIndexedAccess`. TypeScript 7 (the native compiler) is excluded until typescript-eslint and the NestJS toolchain support it. Their published peer ranges stop below 6.1.
5. **No NestJS CLI.** The API and worker build with `tsc -b`. Injection uses explicit `@Inject(TOKEN)` parameters, so tests and builds do not depend on emitted type metadata.
6. **Exact versions** (`save-exact=true`). Updates are deliberate changes with their own pull request.

## Versions selected

The lockfile is authoritative. This table records the versions chosen on December 10, 2026.

| Area | Package | Version |
|---|---|---|
| Runtime | Node.js | 24 LTS (24.16 locally) |
| Package manager | pnpm | 10.34.9 |
| Language | typescript | 6.0.3 |
| API and worker | @nestjs/common, @nestjs/core, @nestjs/platform-express | 12.6.3 (Express 5.3) |
| | reflect-metadata / rxjs | 0.2.2 / 7.8.2 |
| Validation | zod | 4.6.7 |
| Database | pg / kysely | 8.23.1 / 0.29.9 ([0003](0003-database-access-and-migrations.md)) |
| Web | next / react / react-dom | 16.5.1 / 19.3.0 / 19.3.0 |
| Mobile | expo / react-native / expo-status-bar | 58.1.2 / 0.88.2 / 58.0.6 (the versions Expo SDK 58 pins) |
| Quality | eslint / typescript-eslint / prettier | 10.16.0 / 8.75.0 / 3.10.2 ([0004](0004-testing-and-quality-tooling.md)) |
| Tests | vitest / vite | 5.1.2 / 8.4.2 ([0004](0004-testing-and-quality-tooling.md)) |
| Local database | PostgreSQL image | `postgres:17-alpine` ([0003](0003-database-access-and-migrations.md)) |

Web and mobile share React 19.3.0 because Expo SDK 58 pins it and Next.js 16 accepts it.

## Alternatives considered

- **npm or Yarn workspaces.** npm's flat layout hides undeclared dependencies. pnpm's strict layout surfaced two of them during setup. Yarn Plug'n'Play needs extra Metro and Next.js configuration.
- **pnpm 12, the newest major.** Rejected for now. pnpm 10 was proven with this exact stack in this phase, including Docker `deploy`. Upgrading is a lockfile-only change.
- **pnpm hoisted layout** (`node-linker=hoisted`), formerly advised for React Native. Not needed: Expo 58 bundles under the isolated layout.
- **CommonJS.** Rejected because NestJS 12 ships as ESM only.
- **Turborepo or Nx.** Not needed at this size. `pnpm -r` runs builds in dependency order. Revisit when build times justify a cache.

## Evidence

Observed locally on December 10, 2026, and in CI. Results are in [status](../delivery/status.md#implementation-phases).

- `pnpm install --frozen-lockfile` succeeds.
- `pnpm typecheck` and `pnpm build` succeed across the API, worker, the web static export and the Android and iOS JavaScript bundles.

## Consequences

- Each command is listed in [local development](../operations/local-development.md).
- A new workspace package declares its own dependencies, because the isolated layout does not expose undeclared ones.
- Moving to TypeScript 7 needs a new record once the lint and NestJS toolchains support it.
