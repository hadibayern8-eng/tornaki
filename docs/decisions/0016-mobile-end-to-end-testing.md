# 0016 · Mobile end-to-end testing: Maestro, Expo Go and an iOS simulator on GitHub macOS runners

- **Status:** Accepted
- **Date:** December 14, 2026
- **Decider:** Project owner (owner decisions 24 to 26; accepted as delivered by decision 28 on December 15, 2026), implemented in the separate mobile development and testing infrastructure assignment (not a roadmap phase)
- **Context:** [0004](0004-testing-and-quality-tooling.md) selected Maestro for mobile flows and scheduled it for phase 04. The mobile app had never been observed on a device, emulator or simulator. The project has no Mac, no paid Expo plan and no Apple Developer account, and zero additional expenditure is mandatory. The repository is public, so standard GitHub-hosted runners, macOS included, are free and unlimited for it ([GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)).

## Decisions

| Owner decision | Outcome |
|---|---|
| 24. Change the repository from public to private | **Deferred** by the owner on December 14, 2026, until further authorization. The repository stays public. Billing safeguards could not be verified with the available GitHub permissions, and the owner chose not to grant more. |
| 25. Adopt GitHub Actions macOS runners for iOS testing | Adopted. One workflow, `.github/workflows/ios-simulator.yml`, **manual dispatch only**, on the standard `macos-26` runner (no larger runner). |
| 26. Adopt Maestro for mobile end-to-end testing | Adopted now, ahead of the phase 04 schedule in 0004. Free CLI only (no Maestro Cloud). Pinned to **2.13.0**. |
| 28. Accept the delivered Android and iOS development and testing infrastructure (December 15, 2026) | Accepted as delivered, with repository privacy (decision 24) still deferred. The accepted infrastructure is this ADR, the workflow, the shared flow and the local runbook; it verifies runtime behavior only where a run records evidence. Physical devices, development builds and accessibility technology are not part of it. |

## How it works

- **One flow for both platforms.** `apps/mobile/e2e/smoke.yaml` uses `appId: ${APP_ID}` and `openLink: ${APP_URL}`. `scripts/mobile/run-maestro.mjs <android|ios>` supplies Expo Go's app ID (`host.exp.exponent` on Android, `host.exp.Exponent` on iOS) and `exp://127.0.0.1:8081`. It waits up to 120 s for Metro, and on Android runs `adb reverse tcp:8081 tcp:8081`.
- **Expo Go, not a development build.** The app has no custom native code, so it runs in the official Expo Go build for SDK 58:
  - Android: 58.0.7
  - iOS Simulator: 58.0.9, whose archive SHA-256 is pinned in the workflow
  - No signing, Apple account, EAS service, `eas.json`, bundle identifier or native project is involved, and `app.json` is unchanged.
  - Development builds remain the approved route for physical-device pilots ([0001](0001-technology-baseline.md)).
- **Loopback only.** Metro runs with `--localhost`. The iOS Simulator shares the runner's loopback. The Android emulator reaches the host through `adb reverse`. No tunnel, and no public endpoint.
- **The smoke flow needs no backend.** It asserts Tornaki's own sign-in header in English, switches to Arabic (RTL header, Arabic title) and back. These elements render before `/v1/auth/config` answers. The Expo Go launcher alone cannot satisfy it. Its screenshots (`smoke-en`, `smoke-ar`, `smoke-en-again`) are the alignment evidence: a visible-text assertion cannot show alignment. Without a backend, the iOS run cannot reach the signed-in, phone, code or cashier states.
- **iOS workflow bounds:**
  - Job: 45 minutes, with per-step timeouts.
  - Concurrency group `ios-simulator`, no cancellation.
  - `scripts/mobile/ios-simulator.sh` bounds the boot, install and log collection, and deletes the simulator at the end.
  - Evidence (JUnit, Maestro screenshots and hierarchy, Metro log, final screen, Expo Go log) is kept 3 days.
  - Pinned: `macos-26`, Xcode 26.6, iOS 26.5 runtime, iPhone 17, Expo Go 58.0.9, Maestro 2.13.0 (zip SHA-256 pinned).
  - Hardened on December 15, 2026, after two runs failed before reaching the app: `MAESTRO_DRIVER_STARTUP_TIMEOUT` is 300000 ms (the XCTest driver started 2 s after Maestro's default wait), and the flow waits for the iOS "Open in Expo Go?" prompt or the app before its optional tap (the prompt appeared after the tap had given up). The first app wait is 480 s and each language-switch wait 60 s, and the Maestro step is bounded at 25 minutes (job limit unchanged at 45): one runner needed 330 s for the first render and 11.7 s per tap. Runner speed varies widely; a failure before the app renders is investigated from the run's screenshots and logs before redispatching.

## Alternatives considered

- **Expo Simulators, Revyl, Run Cloud.** All were rejected for now:
  - Expo Simulators is paid, has no documented spending cap, and uses an unauthenticated Metro tunnel.
  - Revyl and Run Cloud need an account and a native simulator build.
  - Revyl's tunnel authentication is undocumented.
  - Run Cloud has no simulator route to a private backend and accepts ASCII-only iOS text.

  The full evaluation is outside the repository: `E:\Tornaki-Development\Mobile-Environment\ios-*.md` on the development machine.
- **Detox.** Still rejected, for the reason given in 0004.
- **Separate Android and iOS flows.** Rejected; only the Expo Go app ID differs.

## Consequences

- Maestro, Expo Go and the simulator are not npm dependencies. Nothing is added to `package.json` or the lockfile. Maestro is installed per machine (local development) or per job (CI) at the pinned version, with checksum verification.
- **If the repository becomes private** (decision 24), each iOS run draws on the account's included Actions usage. macOS costs $0.062 per minute against the Free plan's $12 per month ([Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)), and the existing push-triggered CI also counts. Before that change, verify that no payment method is on file or that a $0 stop-usage budget exists, and recheck the remaining allowance before each dispatch.
- React Native component tests stay in phase 04 (0004).
- Phase 04 flows will add stable `testID`s instead of text selectors where text is not unique.
