# Testing and regressions

## Before the correction

The new tests were first run on the unchanged application (`6d6cfd8`).

| Suite | Result on the baseline |
|---|---|
| `sign-in-flow.test.ts` | 13 new tests failed, 1 new test passed, the older ones passed |
| `SignInScreen.test.tsx`, `ui.test.tsx` | 4 new tests failed, the older ones passed |
| `evidence-index.test.ts` | Failed on decision 64's index |

## After the correction

| Check | Result |
|---|---|
| Unit tests of the app, translations, tokens and website (36 files) | 1,083 passed |
| Component tests of the app (9 files) | 92 passed |
| Evidence index | 3 passed |
| Integration tests of the app: sign-in, refresh, revocation and replay, on a temporary PostgreSQL | 49 passed |
| Types, lint, format, whole repository | Passed |
| `pnpm audit --prod --audit-level high` | Passed. 2 moderate advisories |
| Clean installation, then both bundles | Android and iOS build without `css-select` |
| Control: an import of `react-native-svg/css` | The bundle fails, as intended |

No existing assertion was changed or removed. The complete suites run in GitHub's CI, not on this computer.

## Journeys on the emulator

One continuous journey for each of six settings: 360 × 640, 411 × 914 and 411 × 914 with text 1.5, each in English and Arabic. App `b19b1dd`, the real API, a temporary database and fake providers. Every button was pressed once, with one ordinary tap and the keyboard left open.

| Checked in each setting | Result |
|---|---|
| Whole main action above the keyboard: number, number after a refusal, code, code after a wrong one, delivery not confirmed | 6 of 6 |
| One tap with the keyboard open sends or verifies | 6 of 6 |
| Number and code held while a slowed-down request is pending; the keyboard closes | 6 of 6 |
| Number kept for correction; the second challenge starts empty, with its button off | 6 of 6 |
| Wrong code explained and the field open again; then signed in | 6 of 6 |
| After sign-out the number is empty | 6 of 6 |
| Another code asked for at once: the server says how long to wait | 6 of 6 |

## Failed attempts, and why

| What failed | Cause | Outcome |
|---|---|---|
| After a wrong code at 360 × 640 the page stayed at the top, but not always | On the new architecture a scroll command overtakes the layout it depends on | The scroll is sent one frame later (`fecd28d`). Ten openings in a row were then identical |
| Two other corrections for that defect: no animation, and another scroll property | Wrong assumption | The second was removed again: it was right once in eight openings |
| The first wording of the delivery notice filled five lines and pushed the button off a 360 × 640 screen | Too long | Shortened (`b19b1dd`) |
| Several journey checks failed on a correct app | The script measured the label instead of the button, or looked for the wrong text | Script corrected, journeys run again |
| Two journeys ran on the emulator at once and typed into the same field | An earlier run had not been stopped | Both discarded with all their pictures. A lock now allows one run |
| Once, a second code was sent although the check expected a waiting time | The server counts per clock minute and a new minute had begun. Correct behaviour | The script now sends early in a minute; the check was repeated and passed |
| A clean installation stopped halfway | Time limit of the command | Repeated to the end |

## Not checked

- iOS simulator, iPhone and physical Android phones (deferred, D14).
- Real WhatsApp delivery and real Google sign-in. Both are fakes here.
- Screen readers by ear. Labels, roles and the disabled state are covered by component tests.
- Phones that place a floating or split keyboard over the page.
