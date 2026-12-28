# Testing

Run on December 28, 2026 on a Windows computer with temporary PostgreSQL 16 databases (the project uses 17, which CI runs). The CI result of the pushed commit is reported to the owner.

## Automated

| Check | Result |
|---|---|
| All unit tests | 3,718 passed, 87 files, with this record's own index |
| All mobile component tests | 362 passed, 16 suites |
| All integration tests, real API and PostgreSQL | 755 passed, 62 files; the mobile ones again after the last correction: 114 passed, 8 files |
| Type check, lint, format, production bundles of web and app (Android and iOS) | Clean |

### 3,699 or 3,701 unit tests?

Decision 70 recorded 3,699 locally, CI counted 3,701. Both are right. [`evidence-index.test.ts`](../../../../apps/mobile/test/evidence-index.test.ts) makes two tests for every evidence index **that Git tracks**. The local run came before the index of decision 70 was committed: 27 tests in that file instead of 29. Shown by removing that index from Git's list in a temporary copy of the list. No test was skipped or lost. This record's index adds two more.

### New tests

| What | Where |
|---|---|
| **C3-R01**, storage empty and with an older choice, over a restart; kept later; a slow write; several choices. The first two failed before the correction | `device-language.test.ts`, `messaging-language.int.test.ts` |
| **C3-R01 on Android:** a write that is accepted, read back and lost | The same, with `AndroidStorage` |
| Every picture in every density: size, shape, transparent background, not blank | `auth-assets.test.ts` |
| The page of revision 02: one page, six boxes, one field, left to right, providers, which action runs | `component/first-screens.test.tsx` |
| The keyboard comes with each code, and only when the field can be used | `component/code-field.test.tsx`, `component/first-screens.test.tsx` |

### Tests that changed

No test was removed without a successor, and no time limit was raised.

| Test | Change |
|---|---|
| `device-language.test.ts`, a choice the phone cannot keep | It required that the choice is **reported**. That was C3-R01. It now requires that it is shown and not reported |
| `component/SignInScreen`, `first-screens`, `navigation`, `screen-messages` | New texts and one page fewer. *Back* on the sign-in page now clears the number first |

## Maestro

On the emulator, in Expo Go, with the real local API, a temporary database for each group, a proxy for lost and broken answers, and synthetic people. **Every journey that passes through the changed pages was run, in its last form.**

| Journey | Language | Result |
|---|---|---|
| `smoke` | Both | Passed |
| **`phase06/entry-p71`**, new: country, incomplete number, wrong code, Back that keeps and then forgets | English | Passed |
| `phase06/navigation-p65`: customer, every Back, sign-out, a checkout by staff | English | Passed |
| `phase05/customer-recovery-p52` | English | Passed |
| `phase05/customer-pause-review-p52-ar` | Arabic | Passed |
| `phase05/customer-operations-p53`, interrupted requests | English | Passed |
| `phase05/customer-handover-p53-ar`, unusable answer | Arabic | Passed |
| `phase05/customer-complaints-p54` | English | Passed |
| `phase05/customer-complaints-p54-ar` | Arabic | Passed |
| `phase05/customer-handover-ar` | Arabic | Passed |
| `phase05/customer` | English | Passed |
| `phase05/cashier`, `phase05/cashier-confirmed`: a reward collected | English | Passed |
| `phase05/cashier-expiry-ar`, five real minutes | Arabic | Passed |
| `phase06/preferences-grant-p61`, `-lost-p61`, `-switch-p61` | English | Passed |
| `phase06/preferences-ar-p61` | Arabic | Passed |
| `phase06/preferences-hold-p62`, `-settle-p62` | English | Passed |
| `phase06/preferences-superseded-ar-p62`, `-settle-ar-p62` | Arabic | Passed |
| `phase06/recovery-p65a`, `-ar`, lost answers of purchase and reward | Both | Passed |
| `phase06/recovery-p65b`, `-ar`, unusable answers | Both | Passed |

`signin.yaml` and `signout.yaml` were exercised by these callers. No journey is blocked.

**Not everything passed at once.** What failed, and why:

| Journey | Cause | Correction |
|---|---|---|
| `customer-handover-ar`, after `customer-complaints-p54-ar` | The earlier journey left the app in Arabic, and since decision 70 the phone keeps it | The complaints journey now ends in English, as the others do. Both run again, one after the other |
| `preferences-ar-p61` | It looked for the title of a page that stays scrolled down. Older than this work | It scrolls to the title, then checks it |
| `preferences-lost-p61` | One lost answer was not enough: Android's network layer seems to have repeated the request itself, with the same key. The database held one withdrawal | The proxy drops two answers |
| `recovery-p65b`, first run | The app was still open with a session of an earlier database | Each group starts with a closed app and a clean phone |
| `recovery-p65b`, second run | The packages were rebuilt meanwhile, and the development server reloaded the app in the middle | Run again with nothing else going on |
| `recovery-p65b`, third run | The fault proxy was set to cut off 60 reads of the reward. A slow run used them up, the next read was whole, and the app rightly showed the cancelled collection before the flow could tap *Try again* | 600 instead of 60, in the instructions of the flow as well. No step or assertion changed |

No check was weakened.

## On the emulator, by hand and by script

| Done | Kind |
|---|---|
| All code states, both languages, at 411 dp with text 1.0 and at 360 dp with text 1.5; the main ones also at 360 dp with 1.0 and 411 dp with 1.5 | Observed. The fake WhatsApp answers by number |
| The minute before *Resend code* | **Really waited**, once in each language. Elsewhere the emulator's clock was moved |
| The second code signs in; the app restarts into the wallet | Observed: logo, waiting, wallet, never a sign-in page |
| Expired, locked, hourly limit | Simulated in the temporary database; the server's answers are real |
| Replacement not sent | The API's own protection after five failed sends |
| Replacement answer lost; no answer at the start | A local proxy dropped the answer |
| Session ended elsewhere | Simulated in the temporary database |
| **C3-R01:** the phone's file made unwritable, Arabic chosen, return to the app, restart, then writable again | **Observed**, with the server's row beside it |

Not observed: iPhone, a physical phone, an installed build, a real sign-in provider, a real WhatsApp message, a provider that is not available (tests only).
