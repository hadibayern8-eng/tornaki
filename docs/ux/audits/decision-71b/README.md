# Decision 71B · Honest recovery pages, two dependency advisories, one unreliable test

When a phone's storage refuses, the app now says what really failed: the sign-in, the session or the sign-out. Two high advisories in a build tool are gone, and a test that failed by chance no longer can.

**State: accepted by [decision 71C](../decision-71c/README.md), D1.** Stage C3, open at the time, is closed by [decision 72](../decision-72/README.md). C4 to C8, stages D and E and phase 06 checkpoint 4 stay on hold.

Baseline: `288ee30`, [decision 71A](../decision-71a/README.md). Checks: [testing](testing.md). Every picture: [index](evidence/index.csv).

| Part | Content |
|---|---|
| 1 | [Owner decisions](#1-owner-decisions-december-29-2026) |
| 2 | [The recovery page](#2-the-recovery-page-c3-04) |
| 3 | [Pictures](#3-pictures) |
| 4 | [Codes that countries share](#4-codes-that-countries-share) |
| 5 | [`node-forge`](#5-node-forge-sec-04) |
| 6 | [The unreliable test](#6-the-unreliable-test-q71a-01) |
| 7 | [Limits](#7-limits) |
| 8 | [For the owner](#8-for-the-owner) |

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1, D2 | `node-forge` 1.5.0; both Expo paths checked | [Done](#5-node-forge-sec-04) |
| D3 | Names of places from Unicode CLDR 48, with its short forms for Hong Kong, Macao and Palestine | **Accepted.** Answers question 1 of 71A. The licence notice stays due before a release |
| D4 | The list of countries, its search, the outline and arrow of the number field, the flags and what stands in for a missing one | **Accepted**, the flags for development |
| D5 | Android's confirmed storage, with the case where storage and server both fail | **Accepted for development.** Answers question 2 of 71A. To be checked again whenever a package it rests on changes ([0005](../../../decisions/0005-identity-sessions-and-phone-verification.md), *What Android's storage confirms*) |
| D6 | Correct the misleading recovery texts | [Done](#2-the-recovery-page-c3-04) |
| D7 | Say precisely what happens with shared calling codes | [Done](#4-codes-that-countries-share), with one finding |
| D8 | Correct Q71A-01 in the tests only | [Done](#6-the-unreliable-test-q71a-01) |
| D9 | All five CI jobs, with the audit and the scan of the whole history | Reported to the owner with the pushed commit |
| D10 | Later stages on hold, open requirements stay open | Kept. OD-06 undecided |

None of these accepts Stage C3.

## 2. The recovery page (C3-04)

**The fault.** When the phone refuses to delete tokens that nobody may use, one page asks the customer to finish. It was made for the sign-out, and it said *Sign out* and *Sign-out is not complete* also to a customer whose sign-in or renewed session could not be saved. Two causes: the app's state had one name for all cases, and the owner of the tokens reported a refused save with the same word as an answer lost on the way.

**Now** the state carries its cause, and the page speaks accordingly.

| What happened | Title | Button |
|---|---|---|
| A new sign-in could not be saved | **Couldn’t save your sign-in** · تعذّر حفظ تسجيل دخولك | Finish cleanup · إكمال الإزالة |
| A renewed session could not be saved | **Your session couldn’t be saved** · تعذّر حفظ جلستك | Finish cleanup |
| The customer signed out | **Sign-out is not complete** · لم يكتمل تسجيل الخروج | Try again · حاول مجددًا |
| Anything else: found at the start of the app, or the server refused the session, or its renewal was lost | **Cleanup is not complete** · لم تكتمل الإزالة | Finish cleanup |

The full texts stand in [`packages/i18n`](../../../../packages/i18n/src/index.ts) under `signIn.cleanup`.

- **After a restart no cause is named.** Nothing stored tells it, and nothing was added to storage to tell it. If the failure happens again during the start itself, it is named.
- **The button only deletes what is left on the phone.** It sends no request at all: no new code, no sign-in, no account. *Try again* stands only where the customer's own wish, to sign out, is tried again.
- **A renewed session that could not be saved, but was removed at once,** now leads to sign-in with *Your session couldn’t be saved on this device, so you are signed out here. Sign in again.* Before, it spoke of a sign-out whose end on the server was not confirmed.
- **Unchanged:** what is stored, sent and deleted, and in which order; the owner of the tokens, its queue, markers and generations; one refresh at a time; rotation and replay; deadlines; revocation. In [`refresh.ts`](../../../../apps/mobile/src/refresh.ts) only the reported reason `unsaved` is new.

Code: [`sign-in-flow.ts`](../../../../apps/mobile/src/sign-in-flow.ts) (`CleanupCause`), [`ending-text.ts`](../../../../apps/mobile/src/sign-in/ending-text.ts) (the words for each cause), one page as before ([`RetryStep.tsx`](../../../../apps/mobile/src/sign-in/RetryStep.tsx)).

## 3. Pictures

Whole screenshots of the Android emulator, before (`288ee30`) and now. The disk **really refused** in every one: the folder of the app's settings was made read-only while the app ran, as in decision 71A. The judgment is the implementer's.

| Board | English | Arabic |
|---|---|---|
| 411 × 914 dp, text 1.0: before and now | [Board](evidence/comparisons/recovery-411-en.png) | [Board](evidence/comparisons/recovery-411-ar.png) |
| 360 × 640 dp, text 1.5: before and now | [Board](evidence/comparisons/recovery-360x15-en.png) | [Board](evidence/comparisons/recovery-360x15-ar.png) |
| The page after the cleanup, once the disk works again | [Board](evidence/comparisons/recovered-en.png) | [Board](evidence/comparisons/recovered-ar.png) |

Look: the header, title, message and button of the other pages before sign-in, after revision 02. Revision 02 draws no such page. No new colour, size or component.

## 4. Codes that countries share

Decision 71A said that a flag appears only if one country can own the number. That was not the whole rule. What the app does:

| | Case | The page shows | Example |
|---|---|---|---|
| 1 | The customer **chose** a country that fits the number | The chosen country stays | Christmas Island chosen, `+61 412 345 678` |
| 2 | Only one country can own the number | That country, also against the choice | `+1 416 555 0123`: Canada |
| 3 | Several could, and none of them stands in the field | No flag | `+1 800 555 1212` with Lebanon |
| 4 | Several could, and one of them stands there only because an **earlier number** named it | That country stays | First `+1 416 555 0123`, then `+1 800 555 1212`: Canada |

*Since then corrected by [decision 71C](../decision-71c/README.md): in case 4 the page now shows no flag. The text below is the record of December 29, 2026 before that.*

**Case 4 is a finding, not corrected.** The approved principle is that a country the app only inferred is not shown as certain. The app keeps one country and does not remember who chose it. To reproduce it, enter the two numbers of case 4 one after the other, without touching the country. It would take a second mark in the state of the page, which this assignment reserves for the owner ([question 1](#8-for-the-owner)).

**The destination is right in all four cases:** a number with its own code keeps it, its prefix is never doubled, and the page names the whole number. The wrong thing in case 4 is a flag.

## 5. `node-forge` (SEC-04)

| | Before | Now |
|---|---|---|
| Installed | 1.4.4, one copy | **1.5.0**, one copy |
| `expo` > `@expo/cli` 58.1.24 | 1.4.4 | 1.5.0 |
| `expo` > `@expo/cli` > `@expo/code-signing-certificates` 0.0.7 | 1.4.4 | 1.5.0 |
| Production audit | 2 high, 4 moderate, 3 low | **0 high**, 2 moderate, 0 low |

- **No other path.** `expo-font`, `expo-secure-store`, `expo-status-bar` and `jest-expo` reach the same copy through `expo`.
- **Only the lockfile changed:** five lines, all of `node-forge`. Both parents ask for `^1.4.0`, so no override was needed. `pnpm update` left the file as it was, because 1.4.4 also satisfies that range; the entry was therefore written with the registry's version and checksum, and pnpm verified it in a frozen installation.
- **Where it is used:** Expo's command line on the developer's computer. It is not in the app.
- **What remains:** two moderate advisories of `minimatch` 10.2.6 through `@expo/fingerprint` ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)). Not part of this assignment.

**What happened when (UTC).** The report of decision 71A said that both advisories were published after the earlier CI had passed. That holds for GitHub's advisory database, not for the project's own pages.

| | [GHSA-q5xr-2c22-5qfr](https://github.com/advisories/GHSA-q5xr-2c22-5qfr) | [GHSA-9qhm-wq3j-j774](https://github.com/advisories/GHSA-9qhm-wq3j-j774) |
|---|---|---|
| Published by the project | December 27, 03:02 | December 27, 18:26 |
| Last changed by the project | December 28, 17:09 | December 28, 17:04 |
| **In GitHub's advisory database** | December 28, **21:29** | December 28, **21:48** |
| Last changed there | December 28, 21:29 | December 28, 21:48 |
| Corrected release | 1.4.6 on December 27, 03:01 | 1.5.0 on December 27, 18:29 |

| CI audit | Ran | Result |
|---|---|---|
| [Run 52381569468](https://github.com/hadibayern8-eng/tornaki/actions/runs/52381569468) on `bceefba` | December 28, 20:43 | Passed: 2 moderate, 2 low |
| [Run 52411093887](https://github.com/hadibayern8-eng/tornaki/actions/runs/52411093887) on `288ee30` | December 28, 23:46 | Failed: 2 high, 4 moderate, 3 low. **The scan of the history was skipped** |

The audit's answer carries the dates of the database, so the earlier run came before both entries. When exactly the registry began to answer with them is not known.

## 6. The unreliable test (Q71A-01)

**The cause is confirmed.** The test data gave each of 1,100 review cases its status by the order of random identifiers. How many open cases fell to one shop was therefore chance; the test needs 250.

| | Open and resolved, shop 1 | Shop 2 |
|---|---|---|
| Before, with identifiers chosen to be unlucky | **248** and 302: the test's own condition fails | 302 and 248 |
| Now, with the same identifiers | 275 and 275 | 275 and 275 |

The same ranking over 2,000 random draws fell below 250 three times; the smallest was 248, the number seen in decision 71A.

**The correction** is in the test data only ([`volume.ts`](../../../../apps/api/test/support/volume.ts)). The status now alternates **within each shop**, in the order of the customers, who are numbered. 550 cases in a shop always give 275 and 275. Identifiers stay random, five cases still share each instant, and the volume is the same. No assertion was changed or removed; one was added, for the four exact numbers.

## 7. Limits

- The words *Finish cleanup* are plain, not pretty. Nothing better was found that does not promise a sign-in.
- After a restart the page cannot say what failed. A customer who closed the app during a failed sign-in reads the neutral text.
- Android emulator in Expo Go only. iPhone, physical phones, an installed build, real providers and real WhatsApp are not observed. Real signing of an update with `node-forge` was not done; Expo's own functions were run with throwaway keys.
- The [limits of decision 71A](../decision-71a/README.md#7-limits) stay, except its misleading recovery page.

## 8. For the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | **An inferred country beside an ambiguous number** ([case 4](#4-codes-that-countries-share)) | Correct it later with a small change: remember whether the customer chose the country. It shows a wrong flag, never a wrong destination, so it need not hold up C3. **Answered by [decision 71C](../decision-71c/README.md): corrected** |
| 2 | Formal acceptance of Stage C3 with this work | After independent verification |

**Still open from before, unchanged:** every point under *Still open* in [decision 71A](../decision-71a/README.md#8-for-the-owner) and every row of [release readiness](../../../delivery/release-readiness.md).
