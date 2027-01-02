# Local development

This is the authoritative list of local commands, environment variables and fakes. It covers implementation phase 00 (local foundation and CI) and phase 01 (identity, tenants and permissions). Toolchain choices are in [0002](../decisions/0002-workspace-and-toolchain.md), database access in [0003](../decisions/0003-database-access-and-migrations.md) and test tooling in [0004](../decisions/0004-testing-and-quality-tooling.md).

Everything here is local and synthetic. No command contacts a cloud account, payment gateway or messaging provider.

## Prerequisites

- Node.js 24 (see `.nvmrc`)
- pnpm, through Corepack: `corepack enable`. It picks the version pinned in `package.json`.
- Docker with Compose v2 (Docker Desktop on Windows and macOS)

## Repository layout

| Path | Contents |
|---|---|
| `apps/api` | NestJS REST API: health, sign-in, sessions, account, phone verification, staff assignments and shifts ([identity and session API](../architecture/data-api.md#identity-and-session-api)) |
| `apps/worker` | Separate NestJS process with no HTTP server: heartbeat and identity housekeeping; email adapter wired but unused |
| `apps/web` | Next.js static export: development shell and the English and Arabic sign-in screens (`/en/sign-in/`, `/ar/sign-in/`). It is not the landing page. |
| `apps/mobile` | Expo / React Native app for customers and cashiers: English and Arabic sign-in |
| `packages/platform` | Clock (system and fake), environment guards, email adapters, circuit breaker, WhatsApp code adapters (fake and disabled) |
| `packages/contracts` | Wire schemas (zod) shared by the API and its clients |
| `packages/domain` | Pure rules: phone normalization, staff capability policy |
| `packages/i18n` | English and Arabic catalogs, text direction, digit handling |
| `packages/db` | Bounded pools, Kysely types, the migration runner, seeds and reset, the `cli.js` command |
| `packages/tokens` | Approved color tokens from [colors.md](../ux/colors.md) |
| `db/migrations`, `db/seeds` | Versioned SQL schema and synthetic fixtures |
| `tests/support` | Shared helpers for integration tests |

## Everyday commands

Run from the repository root. Which tests a change needs: [local testing policy](../testing/test-strategy.md#local-testing-policy).

| Task | Command |
|---|---|
| Install dependencies | `pnpm install` |
| **Boot the local stack** (PostgreSQL, migrate and seed, API, worker) | `pnpm local:up` |
| Stop it, keeping data | `pnpm local:down` |
| **Reset**: delete the local database and mailbox, then boot clean | `pnpm local:reset` |
| Follow logs | `pnpm local:logs` |
| Format, or check formatting | `pnpm format`, `pnpm format:check` |
| Lint | `pnpm lint` |
| Type check everything | `pnpm typecheck` |
| Unit tests | `pnpm test` |
| Integration tests (needs PostgreSQL and a build) | `pnpm build:server`, then `pnpm test:integration` with `TEST_DATABASE_URL` set |
| Browser journeys for the sign-in screens (needs PostgreSQL) | `pnpm build:server`; then `NEXT_PUBLIC_API_BASE_URL=http://localhost:4100 pnpm --filter "@tornaki/web..." run build`; once, `pnpm exec playwright install chromium`; then `pnpm test:e2e` with `TEST_DATABASE_URL` set. It resets `tornaki_test`, starts the API on port 4100 and the static export on port 4173. |
| React Native component tests | `pnpm test:components` |
| Part of a suite | Name files: `pnpm exec vitest run --project unit apps/mobile/test/refresh.test.ts` (or `--project integration`), `pnpm test:components deletion`, `pnpm test:e2e sign-in.spec.ts` |
| Documentation links | `node scripts/ci/check-doc-links.mjs` |
| Full regression on GitHub, by hand | `gh workflow run ci.yml --ref main` ([what it runs](../testing/test-strategy.md#continuous-integration)) |
| Build every entry point | `pnpm build` |

`pnpm local:up` runs `docker compose up --build --wait`. It returns when PostgreSQL is healthy, migrations and seeds have completed, the API reports ready and the worker has recorded a heartbeat. The API listens on `http://127.0.0.1:3000`.

## Running one part on its own

| Part | Command | Notes |
|---|---|---|
| API | `pnpm --filter @tornaki/api build`, then `pnpm --filter @tornaki/api start` | Needs the variables below in the environment |
| Worker | `pnpm --filter @tornaki/worker build`, then `pnpm --filter @tornaki/worker start` | As above |
| Web | `pnpm --filter @tornaki/web dev -- --port 3001` (development server), or `... build` (static export to `apps/web/out`) | Open `http://localhost:3001/en/sign-in/` with the local stack running. The Compose API allows the `http://localhost:3001` origin. `NEXT_PUBLIC_API_BASE_URL` selects the API (default `http://localhost:3000`). |
| Mobile | `pnpm --filter @tornaki/mobile start` (Expo development server) or `... build` (Android and iOS JavaScript bundles in `apps/mobile/dist`) | `EXPO_PUBLIC_API_BASE_URL` selects the API (default `http://127.0.0.1:3000`; an Android emulator reaches the host at `10.0.2.2`). On the Android emulator and the iOS Simulator it runs in Expo Go ([mobile end-to-end tests](#mobile-end-to-end-tests-maestro)). Native builds and physical devices are not exercised yet. |

## Mobile end-to-end tests (Maestro)

Adopted under owner decisions 25 and 26 ([0016](../decisions/0016-mobile-end-to-end-testing.md)). The app runs in **Expo Go**: no development build, signing, Apple account or EAS service. One Maestro flow, `apps/mobile/e2e/smoke.yaml`, runs on both platforms through `scripts/mobile/run-maestro.mjs <android|ios>`. The script:

- sets Expo Go's app ID and `exp://127.0.0.1:8081`
- waits up to 120 s for Metro
- on Android, runs `adb reverse tcp:8081 tcp:8081`

Output goes to `.local/maestro/<platform>/`: JUnit, screenshots and the hierarchy on failure.

**Tested versions** (December 14, 2026):

| Area | Versions |
|---|---|
| Common | Expo 58.1.2, React Native 0.88.2, Node 24, pnpm 10.34.9, Maestro CLI 2.13.0 |
| Android | Expo Go 58.0.7; emulator 37.3.10; system image `system-images;android-36;google_apis;x86_64` (Android 16), Pixel 7 profile, 2 vCPU, 2 GB; JDK 17; WHPX on Windows |
| iOS (workflow) | Expo Go 58.0.9 simulator build; `macos-26` runner; Xcode 26.6; iOS 26.5; iPhone 17 |

### Android emulator (local)

One-time setup:

1. Install JDK 17 and set `JAVA_HOME`.
2. Install the Android SDK, and set `ANDROID_HOME` and the PATH entries for `platform-tools`, `emulator` and `cmdline-tools/latest/bin`.
3. Install the image: `sdkmanager "system-images;android-36;google_apis;x86_64"`.
4. Create the AVD on an SSD, not a slow hard disk: `avdmanager create avd -n Tornaki_Pixel_7 -k "system-images;android-36;google_apis;x86_64" -d pixel_7`.
5. Install the matching Expo Go, which is `androidClientUrl` for SDK 58 in `https://api.expo.dev/v2/versions/latest`: `adb install -r Expo-Go-58.0.7.apk`.
6. Install Maestro from `https://github.com/mobile-dev-inc/maestro/releases/download/cli-2.13.0/maestro.zip`. Its SHA-256 is `ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff`. Put its `bin` folder on PATH.
7. Optionally opt out of telemetry with `MAESTRO_CLI_NO_ANALYTICS=true`.

Metro loads `@tornaki/i18n`, `@tornaki/tokens` and `@tornaki/domain` from their built `dist/` folders. After a fresh checkout, or after changing those packages, build them first:

- **bash:** `pnpm --filter "@tornaki/mobile^..." run build`
- **Windows PowerShell:** run `pnpm build`. The `cmd` shim behind `pnpm` and `corepack` swallows the `^`, so the filter would also run the app's own export.

Without the build, Expo Go shows "Unable to resolve module @tornaki/i18n".

Each session:

```sh
emulator -avd Tornaki_Pixel_7 -no-boot-anim        # quick boot about 6 s; first boot about 2 min
adb wait-for-device
pnpm --filter @tornaki/mobile start --localhost     # Metro on 127.0.0.1:8081 only; own terminal
node scripts/mobile/run-maestro.mjs android         # MAESTRO_DEVICE=emulator-5554 picks a device
adb -s emulator-5554 emu kill                       # graceful stop; saves the quick-boot snapshot
```

To try the app against the local API: `pnpm local:up`, then start Metro with `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000`.

Reload: open the Expo Go developer menu (Ctrl+M, or `adb shell input keyevent 82`) and choose Reload. Fast Refresh on file changes needs Metro without `CI=1`; in CI mode Metro does not watch files.

### iOS Simulator (GitHub Actions, manual)

The workflow `.github/workflows/ios-simulator.yml` ("iOS simulator smoke") runs only when dispatched. Steps:

1. Build the app's workspace packages, then boot the pinned simulator.
2. Download Expo Go 58.0.9 and check its SHA-256.
3. Install Maestro 2.13.0 and check its SHA-256.
4. Start Metro on loopback.
5. Run the same flow.
6. Keep the evidence for 3 days, then delete the simulator.

The job is limited to 45 minutes, and the Maestro step to 25. Only one run at a time is allowed. The artifact can be tens of megabytes (the simulator log); on a slow connection `gh run download` may drop, and `curl -C -` against `/repos/<owner>/<repo>/actions/artifacts/<id>/zip` resumes it.

```sh
gh workflow run ios-simulator.yml --ref main
gh run watch "$(gh run list --workflow ios-simulator.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh run download <run-id> -n ios-simulator-smoke -D .local/ios-simulator-smoke
```

**Cost check before dispatching.** Standard GitHub-hosted runners are free and unlimited while the repository is **public**: `gh repo view --json visibility`. The privacy change (owner decision 24) is deferred. If the repository becomes private, macOS minutes ($0.062 per minute) draw on the account's included Actions usage. Before dispatching:

- check GitHub → Settings → Billing and licensing → Usage, or `gh api /users/<user>/settings/billing/usage`, which needs a token with the `user` scope
- confirm that no payment method is on file, or that a $0 budget with "Stop usage" exists, so exhausting the allowance blocks the run instead of charging

### Decision 52 emulator evidence (local tools)

Two local tools, synthetic data only: `scripts/mobile/phase05-corrections-setup.mjs` prepares the state through the API on a disposable database, and `scripts/mobile/fault-proxy.mjs` sits between the app and the API to delay or fail chosen requests (rules re-read per request). It gives every request its own connection: Android resends a request by itself when a reused connection is reset, and a lost answer would stay unnoticed (found by decision 89). For example: reset `tornaki_test` (`APP_ENV=test node packages/db/dist/cli.js reset`), start the built API on port 4200 in test mode with the fake providers (as `apps/web/playwright.config.ts` does), run the setup script against it, start the proxy on 4201, start Metro with `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:4201`, then run `apps/mobile/e2e/phase05/customer-recovery-p52.yaml` (proxy rules in its header; `MAESTRO_ENV_DEADLINE` is the program's end as shown) and `customer-pause-review-p52-ar.yaml`. Decision 54: on a freshly reset database, `node scripts/mobile/phase05-p54-setup.mjs http://127.0.0.1:4200 .local/d54/rules.json` prepares three complaints and writes the proxy's rules (`alterOnce` drops or replaces a field of an answer; `thenOnce` sends a support decision after the API committed the escalation); start the proxy on that rules file and run `customer-complaints-p54.yaml` and `customer-complaints-p54-ar.yaml` with `MAESTRO_ENV_REF_A`, `MAESTRO_ENV_REF_B` and `MAESTRO_ENV_REF_C` set to the printed references. The rules file holds a short-lived synthetic support token: keep it under `.local/`.

Decision 53 adds two proxy rules that forward the request, so the API commits it, and then spoil the answer: `loseOnce` (the connection is reset; a lost answer) and `breakOnce` (a 200 whose JSON is cut off). After the decision 52 setup, `scripts/mobile/phase05-p53-setup.mjs` adds 45 purchases of Synthetic Customer 1 (a history of one source over three pages). Then run `customer-operations-p53.yaml` with `{"breakOnce":[{"method":"POST","pathEndsWith":"/code"}],"loseOnce":[{"method":"POST","pathEndsWith":"/complaints"}]}` and `customer-handover-p53-ar.yaml` with `{"loseOnce":[{"method":"POST","pathEndsWith":"/handover"}]}`, and check `reward_codes`, `reward_complaints` and `reward_cases` in `tornaki_test` (queries in [status](../delivery/status.md#phase-05-second-corrective-pass--december-22-2026)).

### Limits of Expo Go and simulators

- Expo Go only runs JavaScript and the Expo SDK modules it bundles. Custom native code, the app's own icon, splash, permissions text and URL scheme need a development build. `app.json` configures the Logo A launcher and adaptive icons (owner decision 34), so they take effect only in such a build; no native splash is configured. Push, background limits, geofencing and the camera scanner need physical devices.
- Since decision 65 there is no "You are signed in" panel. A flow recognizes a signed-in person by the wallet, the shop choice or the programs, and signs out with `apps/mobile/e2e/phase05/signout.yaml` (customers: Account; staff: end of the screen).
- The flow uses visible text as selectors until phase 04 adds `testID`s. `adb shell input text` is ASCII only; Maestro `inputText` typed Arabic-Indic digits on Android.

### Mobile troubleshooting

| Symptom | Fix |
|---|---|
| `device offline` or `Device server died` in Maestro while `adb shell` works (seen after the host slept) | Restart the emulator with a **cold boot** (`emulator -avd Tornaki_Pixel_7 -no-snapshot-load`). A quick boot restores the same state. |
| The home screen covers Expo Go right after a restart | The flow starts with `launchApp: stopApp: true`, which waits for Expo Go before `openLink`. A bare `stopApp` immediately followed by `openLink` raced the force-stop transition. |
| Expo Go stays on its own home screen ("Development servers") after `openLink`, seen once on Android on December 15, 2026 | The link arrived about 0.4 s after launch, while Expo Go's home activity was still starting. Re-run the flow. Local evidence flows wait for `Development servers\|Enter URL` before `openLink`; the shared smoke flow is unchanged. |
| Expo Go shows "Metro has encountered an error … `@tornaki/i18n` … could not be resolved" | The workspace packages are not built (`dist/` is gitignored). Build them, as above. This was seen on the first iOS workflow run, which then gained a build step. |
| Expo Go shows "Failed to download remote update" | Metro is not reachable. Check `http://127.0.0.1:8081/status`, and on Android re-run `adb reverse tcp:8081 tcp:8081` (lost when adb restarts). |
| `expo prebuild` stays at "Running prebuild" with one CPU busy (seen twice on Windows, December 16, 2026: about 40 and 15 minutes, both stopped) | No native project is part of the workflow, so prebuild is not needed. To check native icon generation, call Expo's icon generators directly (`setIconAsync` and `generateUniversalIconAsync` from `@expo/prebuild-config`) in a scratch folder. They finished in about 6 s ([status](../delivery/status.md#logo-a-integration--december-16-2026)). |
| The app opens on "Sign-out is not complete" or "Tornaki could not read the sign-in saved on this device" | Secure storage refused to delete the tokens of an earlier sign-out, or could not be read ([0005, section 5](../decisions/0005-identity-sessions-and-phone-verification.md), *Durable local termination*). Press **Try again**. On a local emulator only, clearing Expo Go's data (`adb shell pm clear host.exp.exponent`) resets the device's storage; never as a fix on a real device. To check what is stored on the emulator, list entry names only, never values (`adb root`, then `grep -o 'name="[^"]*"'` on Expo Go's project `SecureStore.xml`) |
| "We cannot reach Tornaki" in the app | The API is not running or `EXPO_PUBLIC_API_BASE_URL` is wrong. Use `10.0.2.2` on the Android emulator and `127.0.0.1` on the iOS Simulator. The smoke flow does not need the API. |

## Database

| Task | Command |
|---|---|
| Apply pending migrations | `pnpm db:migrate`. Safe to repeat; a second run applies nothing. |
| Load synthetic fixtures | `pnpm db:seed` (local and test only) |
| Drop everything, migrate and seed | `pnpm db:reset` (local and test only) |
| Run migrations again inside Compose | `docker compose run --rm migrate` |
| Open psql | `docker compose exec postgres psql -U tornaki -d tornaki` |

These commands read `APP_ENV` and `DATABASE_URL` from the environment. The local server has two databases: `tornaki` for the running stack and `tornaki_test`, which integration tests empty freely.

**Safeguards on destructive and fixture commands.** `seed`, `reset` and the integration-test helper that empties the schema check their target first, using `assertDisposableDatabase` in `packages/db/src/maintenance.ts`. All three checks must pass before any SQL that writes runs:

1. `APP_ENV` is `local` or `test`.
2. The connection string explicitly names a local host: `localhost`, `127.0.0.1`, `::1`, or `postgres` (the Compose service). `host`, `hostaddr` and `service` overrides in the query string are refused. This check happens before connecting.
3. The server reports `current_database()` as `tornaki` or `tornaki_test`. The test helper accepts only `tornaki_test`, so tests can never empty the database the running stack uses.

A managed, remote or differently named database is refused even when `APP_ENV` is wrong. Migrations are not destructive and are not limited this way.

**Synthetic fixtures** (`db/seeds/0001_synthetic_tenants.sql`, mirrored in `packages/db/src/fixtures.ts`):

- Synthetic Retailer A, with brands Cedar Cup (two shops) and Olive Crumb (one shop)
- Synthetic Retailer B, with brand Harbor Pages (one shop)

All names are invented, and every retailer is marked `is_synthetic`.

**Synthetic identities** (`db/seeds/0002_synthetic_identities.sql`, mirrored in `SYNTHETIC_PERSONAS` and `SYNTHETIC_PHONES`):

| Persona | Method | Account and roles |
|---|---|---|
| `synthetic-owner-a` | Google | Owner of Retailer A |
| `synthetic-manager-a` | Apple | Manager at Cedar Cup · Shop 1 |
| `synthetic-cashier-a` | Facebook | Cashier at Cedar Cup · Shops 1 and 2 (the AUTH-01 cashier) |
| `synthetic-owner-b` | Google | Owner of Retailer B |
| `synthetic-cashier-b` | Google | Cashier at Harbor Pages · Shop 1 |
| `synthetic-customer-1` | Google | Customer, no verified number |
| `synthetic-customer-2` | Apple | Customer with verified number +1 202 555 0102 |
| `synthetic-newcomer-1`, `synthetic-spare-apple`, `synthetic-spare-facebook` | Google, Apple, Facebook | No account yet: signing in creates one; linking attaches one to an existing account |
| Phone +1 202 555 0101 | Phone | "Synthetic Phone Customer", a phone-only account |

Every user is marked `is_synthetic`. All phone numbers lie in the fictional +1 202 555 0100–0199 block.

**Phase 02 personas** (`db/seeds/0003_synthetic_platform_staff.sql`):

| Persona | Account and roles |
|---|---|
| `synthetic-applicant-1`, `synthetic-applicant-2` | No account yet: sign in, then register a retailer |
| `synthetic-reviewer`, `synthetic-reviewer-2` | Verification reviewers |
| `synthetic-moderator` | Moderator |
| `synthetic-finance-operator`, `synthetic-finance-approver` | The two finance roles (dual control) |
| `synthetic-platform-admin` | Platform administrator |

The migration also inserts the provisional plan catalog (version 1) and the markets LB, AE and SA. Seeded retailers A and B have no subscription; their shops count as active (legacy).

## Environment variables

`.env.example` lists synthetic values. The Compose file sets its own values. The API and worker refuse to start with an invalid configuration and report every problem at once.

| Variable | Used by | Values | Default |
|---|---|---|---|
| `APP_ENV` | all | `local`, `test`, `staging`, `production` | **Required; no default** |
| `DATABASE_URL` | all | PostgreSQL URL | Required |
| `PORT` | API | port | `3000` |
| `DB_POOL_MAX` | API and worker | positive integer | API 10 (max 50); worker 4 (max 20) |
| `AUTH_MODE` | API | `fake` (local and test only), `cognito`, `disabled` | `disabled` |
| `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_IDS` | API, only with `AUTH_MODE=cognito` | Region such as `eu-central-1`; pool ID in that region; comma-separated app client IDs | None: all three are required and validated |
| `WHATSAPP_MODE` | API | `fake` (local and test only), `disabled` | `disabled` |
| `LOCAL_CODE_SINK_DIR` | API, with `WHATSAPP_MODE=fake` | folder | `.local/codes` |
| `VERIFICATION_CODE_KEYS` | API; required unless `WHATSAPP_MODE=disabled` | Comma-separated `<key id>:<secret>`; IDs lower-case up to 32 characters, secrets at least 32. The first signs new codes. Secrets starting `synthetic-` are refused outside local and test. Rotation: [0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 7 | None: startup fails without it. Compose and `.env.example` set a synthetic local key; tests set their own. |
| `MFA_MODE` | API | `fake` (local and test only), `disabled` | `disabled` |
| `CORS_ORIGINS` | API | Comma-separated exact origins (`https`, or `http` in local and test) | None (no CORS) |
| `TRUST_PROXY_HOPS` | API | 0 to 5 trusted proxies in front of the API | `0` |
| `WORKER_ID` | worker | letters, digits, `.`, `_`, `-` | `worker-<hostname>` |
| `HEARTBEAT_INTERVAL_MS` | worker | 1000 to 300000 | `10000` |
| `HOUSEKEEPING_INTERVAL_MS` | worker | 60000 to 86400000 | `3600000` |
| `NEXT_PUBLIC_API_BASE_URL` | web build | API base URL | `http://localhost:3000` |
| `EXPO_PUBLIC_API_BASE_URL` | mobile | API base URL | `http://127.0.0.1:3000` |
| `EXPO_PUBLIC_UI_SPECIMEN` | mobile, development server only | `1` opens the page of shared components (`apps/mobile/src/dev/Specimen.tsx`) instead of the app, for design evidence. It makes no request, and no production bundle contains it | unset |
| `EMAIL_MODE` | worker; API since phase 03 (contact-email codes, which need `VERIFICATION_CODE_KEYS`) | `local` (local and test only), `disabled` | `disabled` |
| `LOCAL_MAILBOX_DIR` | worker, API | folder (Compose: the shared `mailbox` volume) | `.local/mailbox` |
| `MIGRATIONS_DIR`, `SEEDS_DIR` | db CLI | folder | `db/migrations`, `db/seeds` (set to `/app/db/...` in the image) |
| `PAYMENT_GATEWAY_MODE` | API and worker | `fake` (local and test only), `disabled` | `disabled` |
| `LOCAL_GATEWAY_DIR` | API and worker, fake gateway | folder shared by both | `.local/gateway` |
| `PAYMENT_WEBHOOK_SECRET` | API and worker; required unless the gateway is disabled | at least 32 characters; `synthetic-…` refused outside local and test | None |
| `AUTO_RENEWAL` | API and worker | `enabled` (only with the fake gateway), `disabled` | `disabled` |
| `EVIDENCE_STORE_MODE`, `LOCAL_EVIDENCE_DIR` | API | `local` (local and test only) or `disabled`; folder | `disabled`; `.local/evidence` |
| `MALWARE_SCAN_MODE` | API | `fake` (local and test only), `disabled` (uploads stay quarantined) | `disabled` |
| `PUBLIC_WEB_BASE_URL`, `API_PUBLIC_BASE_URL` | API | where hosted checkout returns and purchase QR links point (Compose: overridable, with `CORS_ORIGINS`); where the fake hosted page lives | `http://localhost:3001`, `http://127.0.0.1:3000` |
| `BILLING_INTERVAL_MS` | worker | 1000 to 3600000 | `30000` |
| `CHECKOUT_INTERVAL_MS` | worker | 500 to 300000 (QR, claim and parking expiry; reward notices) | `5000` |
| `ACCOUNTING_MODE`, `LOCAL_ACCOUNTING_DIR` | worker | `fake` (local and test only) or `disabled`; folder | `disabled`; `.local/accounting` |
| `WHATSAPP_NOTICE_MODE`, `LOCAL_NOTICE_DIR` | worker | `fake` (local and test only) or `disabled`; folder | `disabled`; `.local/notices` |
| `TEST_DATABASE_URL` | integration tests | PostgreSQL URL that may be emptied | Required by `pnpm test:integration` |
| `POSTGRES_HOST_PORT`, `API_HOST_PORT` | Compose | host ports | `15432`, `3000` |

The PostgreSQL host port defaults to 15432, not 5432, to avoid clashing with a PostgreSQL already installed on the machine. It sits below 49152 because Windows (Hyper-V/WinNAT) reserves blocks of the dynamic port range 49152–65535, and those blocks shift between restarts. Inside Compose, services reach the database at `postgres:5432`.

## Fakes and their guards

| Fake | How to use | Guard |
|---|---|---|
| Fake identity provider | `AUTH_MODE=fake`. Sign in with `POST /v1/auth/sessions` and the body `{"credential":"fake-<persona>","client":"mobile"}`, where the persona is one of the synthetic identities above. Then call the API with `Authorization: Bearer <accessToken>`. Any other credential is rejected, including object property names such as `constructor` and values with extra text. `fake-<persona>` is a sign-in credential, not a session token. To confirm a deletion request, name each confirmation: `fake-<persona>.<attempt>`, 8 to 128 letters, digits, `-` or `_`; the same one counts once ([0005, section 9](../decisions/0005-identity-sessions-and-phone-verification.md)). | Startup fails when `AUTH_MODE=fake` and `APP_ENV` is `staging` or `production`, or when `APP_ENV` is missing. The adapter also refuses to construct outside local and test. `disabled` and `cognito` never fall back to the fake. |
| Local WhatsApp codes | `WHATSAPP_MODE=fake` writes each code as JSON in `LOCAL_CODE_SINK_DIR` (in Compose, the `codes` volume: `docker compose exec api sh -c 'cat /home/node/codes/*'`). Only +1 202 555 0100–0199 is delivered. 0190 simulates quota exhaustion, 0191 a timeout before sending, 0192 a rejected recipient and 0193 a timeout after the code was sent. | Local and test only. `disabled` sends nothing, and the API answers `verification_unavailable`. |
| Fake MFA and recovery | `MFA_MODE=fake`: `POST /v1/auth/mfa/verify` with `{"code":"000000"}`. Backup codes `synthetic-backup-1` and `synthetic-backup-2` work once per user, recorded in PostgreSQL (`mfa_backup_code_redemptions`), so they stay spent across restarts until the database is reset. Owner actions need an MFA-verified session. | Local and test only. `disabled` makes MFA unavailable, so owner actions stay denied. |
| Local email | `EMAIL_MODE=local` writes each message as JSON in `LOCAL_MAILBOX_DIR` (in Compose, the `mailbox` volume). Tests use the in-memory mailbox. | Same rule: local and test only. `disabled` sends nothing. |
| Fake clock | `FakeClock` from `@tornaki/platform`, injected wherever code reads time (for example the worker heartbeat) | Used by tests only; processes use `SystemClock` |

## Identity demonstration (AUTH-01)

With the stack running (`pnpm local:up`), these calls remove a cashier's shop during a shift. Each response carries an `accessToken`; use it in place of the `<…>` placeholders.

1. The cashier signs in: `curl -s -X POST http://127.0.0.1:3000/v1/auth/sessions -H "content-type: application/json" -d '{"credential":"fake-synthetic-cashier-a","client":"mobile"}'`
2. The cashier starts a shift at Cedar Cup · Shop 1: `curl -s -X POST -H "authorization: Bearer <cashier>" -H "idempotency-key: demo-shift-0001" http://127.0.0.1:3000/v1/shops/00000000-0000-4000-8000-00000000c001/shift`. The answer is 200. Each new shift start needs a new key (8 to 128 letters, digits, `-` or `_`); without one the answer is 400. Repeating the same call with the same key is a retry: 200 again, with no second `shift.started` audit entry ([shift start](../architecture/data-api.md#shift-start-st-04)).
3. The owner signs in as in step 1 with `fake-synthetic-owner-a`, then verifies MFA: `curl -s -X POST -H "authorization: Bearer <owner>" -H "content-type: application/json" -d '{"code":"000000"}' http://127.0.0.1:3000/v1/auth/mfa/verify`
4. The owner revokes the assignment: `curl -s -X POST -H "authorization: Bearer <owner>" -H "content-type: application/json" -d '{"reason":"Synthetic offboarding"}' http://127.0.0.1:3000/v1/retailers/00000000-0000-4000-8000-00000000a001/assignments/00000000-0000-4000-8000-0000000e0003/revoke`
5. The cashier repeats step 2 with the same token, with its key or a new one: 403 `forbidden`. The same call for Shop 2 (`…c002/shift`, with a new key such as `demo-shift-0002`) still answers 200.

`pnpm local:reset` restores the fixtures afterwards.

## Retail and billing demonstration (phase 02)

With `pnpm local:up` running, start the web app: `pnpm --filter @tornaki/web dev -- --port 3001`.

1. Open `http://localhost:3001/en/` (landing). Choose **Get started**, then sign in with Google as **Synthetic Applicant 1**.
2. Register a retailer in Lebanon. On **Subscription**, choose a plan; the MFA prompt accepts `000000`.
3. On **Brands and shops**:
   - Upload three PDFs to the business case and submit it.
   - Add a brand and submit its case.
   - Add a shop, upload its link document and submit it.
4. In another browser profile, open `http://localhost:3001/ar/admin/` and sign in as **Synthetic Reviewer**. Open, claim and approve each case. Once the shop, brand and business are all approved, the initial invoice is due; no term has started yet (revision R5).
5. Back as the owner, choose **Pay** under Subscription. On the synthetic hosted page, choose **Pay (synthetic)**. The return page asks the API to confirm with the provider, and the subscription becomes Active. The first term starts at the confirmed payment time. The worker also processes the callback, posts the accounting event to the `accounting` volume and emails the notice to the `mailbox` volume.

Synthetic gateway state lives in the `gateway` volume, and evidence in the `evidence` volume. `pnpm local:reset` clears everything.

An existing local database at `0004_retail_billing` upgrades to `0005_billing_corrections` with `pnpm db:migrate` (or on the next `pnpm local:up`); the API refuses readiness until it has. Tests script the fake gateway with `queueCharges` (`succeed`, `decline`, `timeout_before`, `timeout_after`, `throw_after`), `queueCheckouts` (`create`, `reject`, `unavailable`, `timeout_after_create`, `throw`), `queueLookups` and `queueRefunds`.

## Programs demonstration (phase 03)

Start from a verified paid retailer, as in the phase 02 demonstration above. In that demonstration the owner is the account you registered as Synthetic Applicant 1.

1. Open **Loyalty programs** at `http://localhost:3001/en/dashboard/programs/`. Under **Contact details**, choose **Send a code**; the MFA prompt accepts `000000`. Read the code from the newest JSON file in the `mailbox` volume: `docker compose exec worker sh -c 'cat /home/node/mailbox/$(ls -t /home/node/mailbox | head -1)'`. Then enter it.
2. The owner's mobile number must be verified on their account: phase 01's `POST /v1/me/phone/challenges` and `…/{id}/verify`, with the code from the `codes` volume. Without it, publication answers `contact_verification_required`.
3. Choose **New program**, then one of the three template cards: **Item Stamp Card**, **Visit Card** or **Spend Target**. The form shows only that template's conditions (the qualifying item; the minimum spend of one transaction, where exactly the minimum counts; or the spend per earning unit). **Change template** goes back.
   - Name it, pick the brand and its shops, and set the reward, sharing and return policy.
   - Set dates within the latest allowed end date shown under the form.
   - The customer terms preview updates as you type. Choose **Save draft**, then **Publish**.
4. On the published program, enter a later end date, choose **Review the new deadline** to compare the old and new deadlines, then **Confirm extension**. A date before the current end, or beyond the paid term, is refused.
5. As a manager (invite one from **Staff**), the builder offers only that manager's shops, and there is no **Publish** button.
6. Cashier tiles: run the Expo app (`pnpm --filter @tornaki/mobile start`) and sign in as a cashier of a shop in the program. The tiles list only live programs at the chosen shop, each with what the cashier will enter (items, the purchase total, or the eligible spend). Purchases: [checkout demonstration](#checkout-demonstration-phase-04).
7. Bank transfer (decision 14): in the platform console, a finance operator proposes a transfer against a quarterly or annual invoice reference with the bank's value date, and a different finance approver approves it. The term starts at the value date's midnight in Beirut and its months are counted in Beirut's calendar (a March 1 value date pays through June 1, 00:00 Beirut); benefits start at the approval.
8. Selection preview (phase 04 entry point): `POST /v1/shops/{shopId}/program-selection` as a cashier takes the transaction's `currency` and `transactionSpendMinor` once and each stamp card's `itemCount` or spend target's `eligibleSpendMinor` in its own `programs[]` entry ([data and API](../architecture/data-api.md#program-selection-inputs)). The former shared `itemCount` is refused with 400.

The ledger is exercised through `apps/api/test/programs.int.test.ts`, `ledger-integrity.int.test.ts` and `templates.int.test.ts`, with synthetic sources only.

An existing local database upgrades to the latest migration (`0013_returns_rewards_complaints`) with `pnpm db:migrate` (or on the next `pnpm local:up`); the API refuses readiness below `0013_returns_rewards_complaints`. Slots settled before 0008 get their activation time from the invoice that settled them, where it can be identified; synthetic shops seeded before 0004 have no `shops.activated_at`, so historical earning at them is `unresolved` until a shop is verified through the review flow (tests record the activation in their fixtures).

## Checkout demonstration (phase 04)

Synthetic data only. The preparation script refuses any database that is not local or test, and no API endpoint creates offers or outages.

1. Boot and prepare (bash):

   ```sh
   pnpm local:up            # migrates an existing phase 03 database too
   pnpm build:server
   APP_ENV=local DATABASE_URL=postgres://tornaki:tornaki_local_only@127.0.0.1:15432/tornaki node apps/api/dist/demo/checkout-demo.js
   pnpm --filter @tornaki/web dev -- --port 3001
   ```

   Synthetic Retailer B (Harbor Pages · Shop 1) is now paid, with **Harbor coffee card** (stamps), **Harbor visits** (minimum $5) and **Harbor points** (exclusive), POS parking supported, and a capped offer, **Synthetic first coffee**, with three slots. The script is safe to repeat.

2. People: cashier `Synthetic Cashier B`, manager `Synthetic Manager B`, shoppers `Synthetic Customer 1` (no verified number) and `Synthetic Customer 2` (verified), and `Synthetic Newcomer 1` (no account yet).
3. Cashier on the Android emulator: start Metro with `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000` ([Android emulator](#android-emulator-local)) and sign in with Google as Synthetic Cashier B.
4. **Ordinary claim.** Choose the coffee card, enter a quantity, **Review purchase** and **Generate QR**. The QR holds `http://localhost:3001/c/#t=…`. An emulator cannot be scanned by a phone, so decode a screenshot with any QR reader and open the link in a browser on this machine. Sign in as a shopper and claim. The cashier returns to the programs by itself as soon as the link opens.
   - To scan with a real phone on the same network, set `PUBLIC_WEB_BASE_URL` and `CORS_ORIGINS` to this machine's address (`http://<LAN IP>:3001`) before `pnpm local:up`, run the web with `NEXT_PUBLIC_API_BASE_URL` pointing at the API, and make the API reachable: Compose publishes it on 127.0.0.1 only. Not tested in phase 04. Never expose it through a public tunnel.
5. **Edit:** tap **Edit** before the scan, correct the quantity, review and generate again. The first link now says the code was replaced.
6. **Capped offer:** attach the offer. The script set this shop's POS parking to supported; the owner changes it under **Brands and shops** (`Synthetic Owner B`, MFA), and the change applies to new sales. After the scan, **Park sale**, then **Parked sales** and **Resume**. Claim as Synthetic Customer 2. The cashier sees **Offer approved · awaiting payment**; enter a receipt reference and **Confirm paid**.
   - As Customer 1, the claim page first asks for a WhatsApp number: use one from +1 202 555 0140 to 0189. The code is in the `codes` volume.
   - Instead of paying, try **Void sale** or **Finish without offer**.
7. **Lost answer:** `docker stop tornaki-api-1` before **Confirm paid**. The app shows **Settlement pending**. `docker start tornaki-api-1`, then **Try again**.
8. **Outage receipt:** run the preparation script again with `--record-outage`, at least a few seconds after the programs were published. It prints an outage that just ended, covering at most the last 15 minutes. As a shopper, open `http://localhost:3001/en/outage/` and send a purchase time inside it, a receipt reference and any small PNG, JPEG or PDF (never a real receipt). As Synthetic Manager B, review it at `http://localhost:3001/en/dashboard/outage/`: **Review**, enter the items and an eligible spend for **Harbor points**, **Check what it earns**, pick the customer's choice, then **Approve credit**.
   - Send the same receipt and till as the other shopper first: both claims can only go to support.
   - Create a purchase in the app with the same receipt reference and scan it: the approval waits until it is claimed, voided or expires.
   - Find the shop by typing part of its name, or with **Next**. To see an unknown outcome, stop the API (`docker stop tornaki-api-1`) before **Send for review**, start it again, then **Try again**.
   - Create a purchase in the app with no receipt or another one, within 15 minutes of the claimed time, and do not scan it: **Review** lists it under **Potentially related purchases**.
   - Create one and let its QR expire unscanned instead: the approval goes through, and the app then shows the purchase as already credited, with **Done** only.
9. **Shift close:** sign in to the app as `Synthetic Manager B` and tap **Shift close**. Open a scanned, parked or awaiting-payment sale to confirm, resume or void it.
10. **Reset:** `pnpm local:reset` deletes the local database and volumes, then repeat step 1.

## Rewards, returns and complaints demonstration (phase 05)

Synthetic data only; every provider stays a fake. Prepare as for the [checkout demonstration](#checkout-demonstration-phase-04) (step 1), or use Retailer A from the integration fixtures. New synthetic people (seed `0005_synthetic_phase05_staff.sql`): `Synthetic Cashier A2` and `Synthetic Manager A2` at Cedar Cup · Shop 2, and `Synthetic Support Agent` (platform support, MFA). Reward short codes need `VERIFICATION_CODE_KEYS` (set by Compose locally).

1. **Earn a reward:** complete purchases until a program's threshold is reached ([checkout demonstration](#checkout-demonstration-phase-04)). The customer's app opens the customer area (staff accounts open the cashier panel): **Wallet** shows the progress and the reward under **Ready to collect**.
2. **Collect:** in the customer's reward, **Show my collection code**. On the cashier's first page, **Verify reward**, type the code, check the reward, **Hand over and show QR**. Decode the QR screenshot (it holds `http://localhost:3001/r/#t=…`), open it in a browser on this machine signed in as the customer, and press **Yes, I received it**. The cashier's screen shows **Collected**.
   - Decision 52: only the customer confirms. A return that pauses a reward (a pause-policy program) ends its handover question; the reward reads paused and asks nothing.
   - Let the QR run out (five minutes, or less near the deadline): **Show a fresh QR**. Or **Customer left without confirming**: the customer's reward then asks whether it was received; the manager sees the case under **Rewards**.
3. **Return:** as the shop's manager, open `http://localhost:3001/en/dashboard/returns/`, find the purchase by its reference, enter the returned items with a reason (and the POS return reference with its **Business date of the refund in the POS**, which starts at the shop's date, when the purchase had a receipt) and **Record return**; entering the same refund again is refused. **Shop history**, below the search, lists the shop's purchases, returns and collections page by page; **Open** shows a purchase. Try **Record correction** and **Correct this return**. A return below the threshold after collection opens a case under **Rewards**.
4. **Complaint:** in the customer's reward, **Report a refused reward**. The manager responds, upholds or rejects under **Rewards**. To see the 24-hour escalation without waiting, the integration test `apps/api/test/complaints.int.test.ts` (RWD-01) runs it on a controlled clock; locally, support's queue is at `http://localhost:3001/en/admin/support/` (Synthetic Support Agent, MFA).
5. **Customer web and deletion:** `http://localhost:3001/en/account/` (wallet, codes, history, notices, reports, deletion request; every list page by page). The public page `/en/legal/account-deletion/` leads there. A request is recorded and acknowledged; nothing is deleted, disabled or signed out. In the app: **Profile**, **Privacy & permissions**, **Delete account**. Ten minutes after signing in, it asks to confirm with a linked method; the local provider accepts only the person who is signed in, and a WhatsApp code comes from the local code sink (decision 75).
6. **Reset:** `pnpm local:reset`, as for checkout.
## Health endpoints

- `GET /v1/health/live` returns `{"status":"ok"}` while the process runs. It never touches the database.
- `GET /v1/health/ready` returns 200 only when the database answers and the applied schema includes the version the API needs. Otherwise it returns 503 with `checks.database` and `checks.schema`. Errors are reported by class only; no connection details are included.

The worker has no HTTP port. `node dist/healthcheck.js` exits 0 when its last heartbeat is younger than three intervals. Compose uses it as the worker's healthcheck.

## Preferences demonstration (phase 06 checkpoint 3)

Synthetic data only; no message is ever sent. With the local stack (`pnpm local:up`) or a disposable `tornaki_test` started as in the [decision 52 evidence](#decision-52-emulator-evidence-local-tools):

1. Make a brand visible and related to a customer: `TEST_DATABASE_URL=… node scripts/mobile/phase06-preferences-setup.mjs` (Cedar Cup and Olive Crumb for Synthetic Customer 2, marketing off; `tornaki_test` only).
2. Web: sign in as Synthetic Customer 2 (Apple) at `/en/account/`, open **Preferences**, turn a brand's marketing on and off, mute a brand and a program. The database holds one `marketing_consent_events` row per change of consent and none for mutes.
3. App on the Android emulator: start the API on 4200 in test mode with the fake providers, `node scripts/mobile/fault-proxy.mjs 4201 http://127.0.0.1:4200 .local/p61/rules.json`, Metro with `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:4201`, then `node scripts/mobile/run-maestro.mjs android apps/mobile/e2e/phase06/preferences-grant-p61.yaml`; with the rules `{"loseOnce":[{"method":"POST","pathEndsWith":"/marketing-consent"}]}`, `preferences-lost-p61.yaml`; with `{}`, `preferences-ar-p61.yaml` and `preferences-switch-p61.yaml`. Change the emulator's zone with `adb shell cmd alarm set-timezone Europe/Paris` and reopen the app to see the next registration report it (restore with `Asia/Beirut`).
   Decision 62: `preferences-hold-p62.yaml` with `MAESTRO_ENV_ACTION=off` or `on` and the `loseOnce` rule holds a change; change the brand or the preference elsewhere; `preferences-settle-p62.yaml` (`MAESTRO_ENV_NOTICE`, `MAESTRO_ENV_STATE`, `MAESTRO_ENV_SHOT`) retries it. In Arabic: `preferences-superseded-ar-p62.yaml`, a withdrawal elsewhere, `preferences-settle-ar-p62.yaml`. After clearing Expo Go's data, close its developer menu once by hand. Start the emulator with `-read-only` to leave the virtual device unchanged.
   Decision 80, the pages of *Messages from shops* from end to end: prepare Synthetic Customer 1 with `node scripts/mobile/phase05-corrections-setup.mjs http://127.0.0.1:4200` (`DATABASE_URL`: the disposable database), then `preferences-p80.yaml` and `preferences-p80-ar.yaml`. Their proxy rules stand at the top of each file; Harbor Pages' marketing must be off and nothing muted before each run.
4. Check `device_bindings` (one attached binding per installation; `os_permission = unavailable`, no token, in Expo Go) and `customer_messaging_profiles` (the zone, `device`, the server's observation time).

The consent wording seeded here is synthetic and marked as not legally approved; the API refuses it outside `local` and `test`.

## Processes and cleanup

Permanent rules for every person, script and coding agent working in this repository (owner decision 66A, D9). The computer also runs the owner's other work. During decision 66 a script ended every Python process on it; that must not happen again.

| When | Rule |
|---|---|
| Starting | Use disposable resources of your own: a container named and labelled for the task (`--label tornaki.task=<task>`), its own port, `--rm`, no named volume. Never test on the development database, its containers or volumes |
| | Write down each process you start: its ID, start time and command line, and for a container its ID and label |
| Before stopping | Look the ID up again. The start time and command line must be the ones written down: Windows gives old IDs to new processes |
| Stopping | Stop that ID only. Ask first (`docker stop`, `adb -s <serial> emu kill`, closing the program), force only your own process that does not answer |
| Never | End processes by program name (`taskkill /IM`, `Stop-Process -Name`, `pkill`, `killall`) or by any filter that can match someone else's |
| Never | `docker system prune` and other broad cleanup; deleting containers, images, volumes, databases, temporary folders or files you did not create; restarting unrelated programs |
| In doubt | Leave it running and report it |
| A mistake | Say so at once: what was stopped or changed, when, and what may be affected |

Shared services such as the `adb` server on port 5037 are not yours if they ran before you. A read-only emulator (`emulator -avd Tornaki_Pixel_7 -read-only`) leaves the saved device unchanged.

## Troubleshooting

- **`apps/web/AGENTS.md` appears as untracked.** `next dev` writes it. Leave it uncommitted (owner decision 62, D7): stage files by name, not whole folders, and look at `git status` before committing.
- **"ports are not available" on 15432 or 3000.** Something else holds the port. Set `POSTGRES_HOST_PORT` or `API_HOST_PORT` in your shell or in a `.env` file, and update `TEST_DATABASE_URL` to match.
- **`TEST_DATABASE_URL is not set`.** Integration tests never skip silently. Run `pnpm local:up` and export `TEST_DATABASE_URL` from `.env.example`.
- **Integration tests start a stale API.** They run the built `dist/` entry points, so run `pnpm build:server` first.
