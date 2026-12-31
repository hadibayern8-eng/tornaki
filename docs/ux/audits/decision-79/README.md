# Decision 79 · Stage C4 closed, Stage C5 assessed

The owner accepts Stage C4 for development. Stage C5, the customer's preferences for messages from shops, is examined against Astra's design, the approved rules and the running app. **Nothing was built or corrected.**

**State (December 31, 2026):** C4.3.2 and Stage C4 are **accepted and closed for development** at `b1c6d03`. C5 is **assessed; its implementation is not authorized** (later authorized by [decision 80](../decision-80/README.md)). C6 to C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was accepted, the result of the assessment, its evidence and limits |
| [Matrix](matrix.md) | 30 pages and states and 12 journeys, with the figures; [the full table](traceability-matrix.csv) |
| [Findings](findings.md) | Eight faults, nine differences between Astra and the rules, consent, the look |
| [Readiness](readiness.md) | What the server offers, the structure of the app, one proposed assignment |
| [Decisions for the owner](owner-decisions.md) | C5-D01 to C5-D10; five are needed before C5 |
| [Index of pictures](evidence/index.csv) | Every picture with its state, data and what of it is simulated |

## 1. The owner's decisions

Accepted: decisions 78, 78A and 78B, Stage C4.3.2, and with it Stage C4 as a whole.

| | Decision |
|---|---|
| D1 | The three corrections of 78A and the one of 78B are accepted, with the way an unresolved change of sign-in methods is treated while the customer confirms anew |
| D2 | The remaining words of 78, 78A and 78B are approved for development, the messages of doubt in both languages included. **A final reading of the Arabic by a person stays required before the real pilot** |
| D3 | All visual differences approved earlier stay, each permanent or temporary as before |
| D4 | The [coverage of C4](../decision-78/coverage.md) is accepted: 25 of 28 states work with local stand-ins. Terms of use, privacy policy and help are deferred; account recovery is deferred outside the 28. None of them counts as built |
| D5 | Every requirement for pilot and production stays: real providers, their artwork, account recovery, finding out what became of a request, and the known limits |
| D6 | **For real providers:** `methods-flow.ts` keeps each unanswered request whole in the memory of the app, the provider's temporary credential included ([line 150](../../../../apps/mobile/src/profile/methods-flow.ts#L150)). Before real providers are connected: assess keeping less, clearing what is no longer needed, and a small identifier for each attempt. Recorded in [release readiness](../../../delivery/release-readiness.md); not built |
| D7 | **For stage E:** when an attempt is refused while an earlier one is still in doubt, the refusal may have to say more clearly that it speaks of this attempt only. Recorded in the [plan](../decision-63/implementation-plan.md#e--final-check); no text changes now |

**Evidence for the closure:** GitHub Actions [run 52854655397](https://github.com/hadibayern8-eng/tornaki/actions/runs/52854655397), the full regression on `b1c6d03`. Read again on GitHub for this decision, not repeated.

| Jobs | Unit | Component | Integration | Browser | Together |
|---|---|---|---|---|---|
| 9 of 9 successful | 5,469 | 558 | 1,020 | 174 passed, 106 skipped | 7,221 passed |

## 2. Result of the assessment

| | |
|---|---|
| Function | **19 of 30 states work fully (63%)**, 8 partly, 2 cannot be verified here, 1 is deferred. No function is missing |
| Look | **0 of the 6 states Astra drew are followed (0%)**; 2 partly, 3 not, 1 unverified |
| Journeys | 8 of 12 work, 3 partly, 1 is deferred |
| Server and database | **Complete for C5.** Nothing to add |
| Cost | **None** |
| Most serious fault | [C5-F01](findings.md#1-faults): after a failed read, consent can be given although its wording is no longer on the page |
| Proposed | One assignment in the app: corrections and redesign together |
| Needed first | The owner's answers C5-D01 to C5-D05 |

Preferences works and protects well against lost answers and double sending. It reads like a document, and its first shop comes late. Astra drew it short, but partly with switches the approved rules do not know. So C5 is not a matter of copying the drawing.

## 3. How it was examined

- **The repository** at `b1c6d03`: app, texts, rules, API, migrations, tests. Astra's drawings in both languages with their specifications.
- **The Android emulator,** with the local API, a disposable database, provider stand-ins and synthetic data. Two losses were simulated by a local proxy: a cut answer and a refused read. The second session was a real one of the same synthetic customer.
- **Five short observations of the flow** by a script that is not in the repository.
- **Pictures:** 16 new, 4 boards. The top of the page is taken from [decision 72](../decision-72/README.md), whose pictures still hold.

**Limits.** No iPhone, physical phone, installed build, screen reader or real provider. The look is the implementer's judgment. The Arabic was not read by a native reader. The boards show Astra's *Android* drawings; those for iPhone were not compared.

## 4. Checks

Links and anchors of the documentation, whitespace, and the index of pictures with its existing test, `evidence-index.test.ts`. **No complete suite, component, integration, browser or Maestro test ran on this computer,** because no code changed (75B). The result on GitHub is reported to the owner.

**Corrected after the first push:** the index of pictures held a word where that test allows only a file or nothing. The test was missed before the push; GitHub found it.

**Found by GitHub Actions and not corrected:** since December 31, 2026, 00:19 UTC, the audit of dependencies reports two new advisories of high severity for `ws`, a package below Expo. The packages are those of the accepted run. Any run is red until they are updated, and a change of dependencies is not authorized here: [release readiness](../../../delivery/release-readiness.md). **Corrected later by [decision 79A](#5-decision-79a-ws-updated).**

## 5. Decision 79A: `ws` updated

**December 31, 2026. Baseline `78ace84`. Implemented; formally accepted at `c4adcc6` by [decision 80](../decision-80/README.md#1-decision-79a-accepted).** Only `pnpm-lock.yaml` and records changed.

**Why.** [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w) (decompression goes on after the size limit) and [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) (parsing of frames blocks the process), both high, denial of service. The failed runs stay as evidence: [52931513325](https://github.com/hadibayern8-eng/tornaki/actions/runs/52931513325) on `3712660` and [52931968931](https://github.com/hadibayern8-eng/tornaki/actions/runs/52931968931) on `78ace84`.

| Before | After | Asked for by | Their range |
|---|---|---|---|
| `ws` 7.5.15 | **7.5.16** | `react-native` 0.88.2, `@react-native/dev-middleware` 0.88.2, `metro` 0.87.3 and 0.88.1 | `^7.5.10` |
| | | `react-devtools-core` 6.1.5 | `^7` |
| `ws` 8.23.2 | **8.23.4** | `@expo/cli` 58.1.24 | `^8.12.1` |
| | | `@expo/ws-tunnel` 2.1.2 (peer) | `^8.0.0` |
| | | `jsdom` 26.1.0, tests only (`vitest`, `jest-expo`) | `^8.18.0` |

GitHub names 7.5.16 and 8.23.4 as the first corrected versions. Every range already allowed them, so there is no override, no direct dependency and no exception. The lockfile was changed by pnpm 10.34.9: 16 lines, all of them `ws`. Both integrity values equal those of the npm registry, and the registry's signatures are valid.

| Check, in a clean copy of the repository | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Succeeds; only 7.5.16 and 8.23.4 are installed |
| `pnpm audit --prod --audit-level high` | Succeeds: no high, 2 moderate |
| `expo config` | Resolves, SDK 58.0.0 |
| Android production bundle | Builds. Its JavaScript is byte for byte that of the baseline and holds no WebSocket server. The compiled files have the same size and differ in 39 bytes; why was not examined |
| Expo's development server | Messages, debugger and live reload each accept a connection and return a ping; messages and live reload also answer a request. The baseline gives the same answers |

**Remaining.** In the production audit, two moderate advisories of `minimatch` 10.2.6, there before: [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4). **Outside it,** in development tools only, one high advisory of `parse5` 7.3.0, [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84), with moderate and low ones of `glob`, `minimatch` and `@isaacs/nonrecursive-glob-match`. CI does not check these. They are not part of 79A and were not changed.

**Limits.** No phone, emulator, iPhone or iOS bundle on this computer; the iOS bundle is built by CI. The advisories were not attacked; that they are resolved rests on the published ranges and the audit. No complete local suite ran (75B). The result on GitHub is reported to the owner.
