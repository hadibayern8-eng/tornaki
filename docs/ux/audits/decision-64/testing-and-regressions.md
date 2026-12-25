# Testing and regressions

December 25, 2026. Everything ran locally on Windows with a temporary database, synthetic people and fake providers. Codes came from the fake provider; no message was sent. The CI result for the final commit is on [GitHub Actions](https://github.com/hadibayern8-eng/tornaki/actions).

## Automated checks

| Check | Result |
|---|---|
| Unit tests of the app and shared packages | 1,058 passed; after the last correction, the 304 of the app and tokens again |
| Component tests | 84 passed in 9 files, of them 54 new |
| Session integration tests against a real PostgreSQL: sign-out 14, device tokens 17, device ownership 18 | 49 passed |
| Typecheck, lint, format | Passed |
| Production bundles for Android and iOS | Built; the development specimen is not inside |
| Dependency audit (production, high and above) | Passed; 2 moderate advisories remain |

The full repository suite was not run locally. The change touches the app, the shared tokens and the texts; CI runs the rest.

**No existing test was changed or removed.** Four existing files changed, by additions only: `tokens.test.ts`, `text-direction.test.ts` and `sign-in-flow.test.ts` got new tests (two import lines grew with them), and `tsconfig.int.json` now includes the new design-file test, which reads files and so needs Node's types.

New tests cover: contrast of every new pair of colours, type roles and line heights, component states and names, fonts that load, fail or never finish, right to left, icons path for path, font checksums, and each sign-in step with its errors.

## Journeys on the emulator

Emulator `Tornaki_Pixel_7`, Android 16 (API 36), Expo Go 58.0.7.

**Sign-in journey:** start → number, empty → keyboard → refused number → sending → code → wrong code → right code → signed in → sign-out → start.

| Size | English | Arabic |
|---|---|---|
| 411 × 914 dp | Passed | Passed on the second attempt |
| 360 × 640 dp | Passed | Passed |
| 411 × 914 dp, text size 1.5 | Passed | Passed |

**Other runs**, 411 × 914 dp:

| Run | Result |
|---|---|
| Synthetic identities, delivery not confirmed, server error (English, Arabic) | Passed after the script corrections below |
| Main button held down (English) | Passed |
| Customer signs in: wallet, history, notices, account, preferences; then sign-out (English, Arabic) | Passed; the screens look as before |
| Cashier signs in: tiles and purchase form; the app is closed and opened again; session restored; sign-out (English, Arabic) | Passed |
| Development page with every shared component (English, Arabic) | Passed |
| Existing Maestro smoke flow, unchanged | Passed |
| Existing Maestro sign-in flow of phase 05, unchanged | Passed |

## Failed attempts

| What happened | Cause | Then |
|---|---|---|
| First Arabic journey stopped at the number | The capture script typed in front of the old digits | Script corrected; the whole journey was repeated |
| Going back from *delivery not confirmed* stopped the script, in both languages | The script expected the start screen. The app correctly returns to the number | Script corrected; both runs repeated |
| The Arabic server-error picture showed *sending* | The script took it too early | Script now waits for the message; picture taken again |
| The busy indicator stood at the end of the button | An error in the new component; component C13 draws it at the start | Corrected in `baafb4a` with a test; sending was captured again in all six settings |
| On the Arabic development page, a value starting with Latin letters stood at the left, away from its label | Android aligns such text by its first letter. Sign-in does not use this kind of field | Corrected in `56e2e84` with a test; the page was captured again |
| Dependency audit failed with two high advisories | An unused branch below `react-native-svg` | The branch is not installed ([dependency overrides](../../../security/security-privacy.md)) |
| New component tests failed at first | Mistakes in the new tests, and a slow first render | Tests corrected; no threshold was lowered for existing tests |
| First integration run stopped | A wrong database name was refused by the safeguard; then a time limit of the runner cut one file off | Each file ran again in its own temporary database |

Between runs the temporary database's request limits and code requests were emptied, so that the limits did not stop the captures. The rules themselves were not changed.

The component suite prints *A worker process has failed to exit gracefully* when all files run together. Every test passes, and the message does not appear when a file runs alone. Its cause was not found.

## What stayed the same

| Area | Evidence |
|---|---|
| Sign-in modes, code rules, limits, session restore, secure storage, account isolation, retry protection, sign-out, pending operations | Their code is unchanged and their existing tests pass |
| Server, database, migrations | No file changed |
| Screens after sign-in | Their code is unchanged. The frame around them moved to its own file |

**One intended change:** Back now also clears the message of the step it leaves. Before, an old error could follow the customer to the next step.

## Not checked

| Item | Reason |
|---|---|
| iOS simulator, physical phones | Deferred (D23). The iOS bundle builds; it was not seen |
| TalkBack and VoiceOver by ear | Names, states and announcements are tested in code only |
| Apple, Google, Facebook and WhatsApp for real | Not activated |
| Wide screens and landscape | Not captured |
| Expired code, sign-in switched off, storage failure | Component tests only; no screenshot |
| The complete cashier journey | Not part of this pilot ([MDA-R03](audit-corrections.md#mda-r03--the-cashier-journey)) |
