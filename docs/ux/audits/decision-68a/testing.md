# Testing

*History: this page describes the app at decision 68A. One test accepted 600 seconds on screen before the server's answer after a sleep; [decision 68B](../decision-68b/testing.md) corrected the app and the test.*

Run on December 27 and 28, 2026 on a Windows computer with temporary PostgreSQL 17 databases. The full suites run in CI on the pushed commit; that result is reported to the owner.

## The findings before the change

A temporary test drew the real pages of `38fd41c` with a movable clock. It was not kept: the tests below replace it.

| Finding | Seen |
|---|---|
| C2-01 | Two minutes left, clock put back five: *Valid for 6:59*. At the server's end the code still stood there, *Valid for 5:00*. After its own end, a second change of the clock brought it back |
| C2-02 | Replacement without an answer: *Show this code*, *Show the cashier this code…* and *Valid for 10:00*, with the specific warning only below the ticket |

Both were accurate.

## Automated

| Check | Result |
|---|---|
| Unit tests of the app, the texts and the domain | 2,639 passed, 52 files |
| Mobile component tests | 306 passed, 14 suites, in parts |
| The app's flows, and the collection of rewards, against the real API and PostgreSQL | 113 passed, 8 files |
| Type check (all projects and tests), lint of the changed files, format | Clean |

In the first component run 8 tests failed. They faked the date but not the steady clock, which the app now rightly reads as a changed clock; one also sent an app event outside React's test wrapper. The tests now fake both clocks. In the new unit tests one expectation was wrong: a clock changed again *during* a check stays unknown until the next one.

### Required cases

All of these use a **simulated** phone with two clocks. `code-integrity.test.ts` checks the logic, `component/rewards.test.tsx` what is drawn.

| Case | Result |
|---|---|
| Normal countdown and exact end | The code goes on time and is forgotten |
| Clock back, forward, back after the end, changed twice, corrected by a second or less | No time gained; an ended code never returns |
| Another time zone | No change |
| Background, sleep, ended while away, clock changed while away | Checked before it is shown |
| Slow answer; an answer after the end | Only shorter; never shown |
| Reward deadline before the code's end | Ends with the deadline |
| Failed refresh with time known, and not known | Stays; hidden with an explanation |
| Confirmed replacement; unanswered one; its retry; several failures; too many requests | Same operation, content and key; no request by itself |
| Old code ends while in doubt | It goes, the request stays, the result is recovered |
| Reward paused, collected, expired or gone meanwhile | That state is shown |
| Another reward, sign-out, another account, late answers, timers after leaving | Nothing shown, nothing revived |

### Tests that changed

No test was removed for convenience, no assertion weakened, no time limit raised.

| Test | Change |
|---|---|
| `reward-page.test.ts` | Gives the flow two clocks. The end is asked of the flow itself, not of a stored moment |
| `component/rewards.test.tsx` | Fakes both clocks. The test of an unknown replacement was replaced by stricter ones: warning before the code, one action, no instruction to show it |
| `component/navigation.test.tsx` | Fakes both clocks |

## On the emulator

The real app in Expo Go, the real local API, a temporary database, synthetic people. The emulator was started read-only. **The clock was changed inside the emulator only, never on the computer.** Pictures: [visual comparison](visual-comparison.md).

| Done | Seen | Kind |
|---|---|---|
| Emulator's clock put back 5 minutes, no answers | Code hidden, with an explanation | Real clock change; the proxy lost the answers |
| Then *Try again*, with answers, the clock still 5 minutes back | The **same** code with its true time, 8:46 | Real |
| 20 seconds in the background | The same code, counting on | Real |
| Left and returned to without a connection, time known | The same code under the usual warning | Real app switch; answers lost by the proxy |
| Code ended while away, clock put back 5 minutes, no answers | *This code has expired*; the old code never drawn by the app | Real clock change; the end was brought forward |
| Code ended while shown | It went on its own | The end was brought forward from 10 minutes to under one |
| Replacement: the server issued it, the answer was lost | *New code not confirmed*; then *Try again*: issued, cannot be shown | Answer lost by the proxy |
| Replacement: the request never arrived | *Try again* brought the new code with a full ten minutes | Request refused by the proxy |
| Old code ended while the replacement was unknown | The code went; *Try again* stayed and resolved it | Both |

### What Android shows on return

The return was filmed. For about a third of a second, and in the list of recent apps, **Android shows its own saved picture of the screen, with the old code and its old countdown.** The app's own first picture is already without it: [five frames](evidence/comparisons/return-411-en.png).

React Native stops drawing before Android takes that picture (`onHostPause`), and the event that the window lost focus comes later still, so the app cannot remove the code first. The app before this pass uses the same React Native, so the same is to be expected there; it was not filmed. On a faster phone the time may differ. Preventing it needs a native setting, which is [the owner's decision](README.md#6-a-decision-for-the-owner).

### Journeys (Maestro)

Unchanged files, all passed the first time: `customer-recovery-p52` (a slow code), `customer-operations-p53` (a first code whose answer was cut off, then recovered), `customer`, and `navigation-p65` (Back from every inner page). These are the journeys that show a pickup code; the others were not run.

## Observations carried over from decision 68

Recorded, not investigated (D7):

- `CustomerHome.test.tsx`, *notices: Try again reads them again…*, went past its 5 seconds in 2 of 13 full runs under load in decision 68. It passed in this pass. The limit is unchanged.
- Expo Go restarted once while a report was being typed in decision 68. The cause is unknown. It was not seen in this pass.

## Not verified

- **A real sleep of the phone.** The emulator does not stop its steady clock; that case is simulated only.
- iPhone, iOS simulator, physical phones, an installed build, a real camera, screen readers on a device.
- Independent verification: outstanding.
