# Decision 68A · Pickup-code integrity and presentation

A corrective pass on [decision 68](../decision-68/README.md): how long a pickup code may be shown, and what the page says while a replacement has no answer. The rules for collecting a reward did not change.

**Accepted with Stage C2 by [decision 69](../decision-69/README.md#3-acceptance-of-stage-c2) (December 28, 2026).** The rest of this page is the record as it was.

**Followed by [decision 68B](../decision-68b/README.md) (December 28, 2026).** The verified parts of this pass and C2-02 are accepted. One case in [part 5](#5-limits) was a fault, C2-03: after the background a code could be shown before the server was asked. It is corrected there. [Part 6](#6-a-decision-for-the-owner) is answered: accepted for development only, to be resolved before the pilot.

**State on December 27: implemented. Stage C2 stays open.** It waits for the independent verification of this pass and then for the owner's formal acceptance. C3 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

| Read | For |
|---|---|
| This page | Decisions, the two corrections, limits |
| [Visual comparison](visual-comparison.md) | Before and after, both languages |
| [Testing](testing.md) | What was run, what was simulated, what was seen on the emulator, what was not checked |

## 1. Owner decisions (December 27, 2026)

| # | Decision | State |
|---|---|---|
| D1 | The verified parts of [decision 68](../decision-68/README.md) accepted | Recorded |
| D2 | Correct C2-01, with clock changes and app suspension | [Implemented](#2-c2-01-how-long-a-code-is-shown) |
| D3 | Correct C2-02, in English and Arabic | [Implemented](#3-c2-02-a-replacement-without-an-answer) |
| D4 | Visual differences 4, 5 and 7 to 12 approved; 13 subject to C2-01 and C2-02; 14 subject to C2-02 | [Register](../decision-68/visual-comparison.md#differences). No new function is authorized by it |
| D5 | Targeted regression and new Android emulator evidence | [Testing](testing.md) |
| D6 | Collection rules, ownership of rewards, recovery and earlier protections stay | Unchanged |
| D7 | Record the slow notices test and the Expo Go restart; no unrelated investigation, no longer time limits | [Observations](testing.md#observations-carried-over-from-decision-68) |
| D8 | No new dependency, migration, infrastructure or expense without approval | None added |
| D9 | C2 open until verified independently and accepted formally | In force |
| D10 | C3 to C8, stage D and checkpoint 4 on hold; OD-06 undecided | In force |

Both findings were reproduced on `38fd41c` before anything was changed ([how](testing.md#the-findings-before-the-change)).

## 2. C2-01: how long a code is shown

**What was wrong.** The countdown used only the phone's settable clock. With the clock put back five minutes, a code with two minutes left said *Valid for 6:59*, was still shown at the moment the server had ended it, and could reappear after its end.

**No clock of the phone is enough alone.**

| Clock | Can be set? | Runs while the phone sleeps? |
|---|---|---|
| The date and time (`Date.now()`) | Yes, by the customer or the network | Yes |
| The steady clock (`performance.now()`) | No | Not on Android. Apple: not verified |

A clock with both properties exists on the phone, but nothing installed gives it to the app. It would need native code. That was not added (D8), and is not needed for the rule below.

**The rule** (`apps/mobile/src/rewards/code-time.ts`):

1. The server decides when a code ends. The phone counts from a time the server named, starting when the *request left*, so a slow network only shortens what is shown.
2. While both clocks report the same time passed, within two seconds, that is the time passed. The larger value counts.
3. When they differ, the phone slept or its clock was changed, and it cannot tell which. **The code is hidden.** The reward is read once by itself, and the server's time in that answer makes the count known again. No new code is asked for.
4. The steady clock is never ahead. Once it alone proves the end, the code is over, whatever the date says.
5. At its end, or at the reward's deadline if that is earlier, the code leaves the app's memory. Nothing can bring it back.

| Event | The code |
|---|---|
| Clock put forward or back | Hidden until the server's time is known; then the true time left |
| Another time zone | No change: both clocks count the same |
| App in the background | Not drawn by the app. On return it is checked before it is drawn (by the phone's clocks only; since [68B](../decision-68b/README.md) by the server). [Android's own picture](#6-a-decision-for-the-owner) is another matter |
| Phone asleep | On return hidden until the server answers, if the steady clock stood still |
| Ended while away | Gone on return, or hidden if the phone cannot tell |
| Refresh fails, time known | Stays, with its own end, under the usual warning (C2-R01) |
| Refresh fails, time not known | *Your code is hidden for now*, with *Try again* |
| A later answer of the server | Can shorten a count the phone trusts, never lengthen it |

The cashier's screens keep their own countdown and did not change.

## 3. C2-02: a replacement without an answer

**What was wrong.** After *Show a new code* without an answer, the page still said *Show this code*, told the customer to show it to the cashier, and gave it a definite time. The warning stood below the ticket. By then the server may already have replaced that code.

| | A · Refresh failed | B · Replacement unanswered | C · Replacement confirmed | D · Code ended |
|---|---|---|---|---|
| Title | *Show this code* | *New code not confirmed* | *Show this code*, or the notice that it exists and cannot be shown | *This code has expired* |
| Before the ticket | The information may be old | The code below may no longer work, then **Try again** | — | The reward is still the customer's |
| Under the code | *Valid for 8:12* | *May no longer work · 8:12 left at most* | Its own time | No code |
| *Show a new code* | Offered | Not offered | Offered | Offered |

- While the first request is still on its way, the page says *Getting a new code…* and the old code is marked *Being replaced*.
- **Try again** sends the same request: same operation, same content, same key. While it runs, the warning stays. Nothing is ever sent by itself.
- The old code keeps its own end and goes when that comes. The open request stays, and *Try again* still finds out what became of it.
- If the server did issue the new code, it does not repeat it: the page says so and offers another. That protection is unchanged.
- If the reward was paused, collected or expired meanwhile, that state is shown instead.
- A screen reader hears that the code is an earlier one that may no longer work.

## 4. Where

| File | Change |
|---|---|
| `apps/mobile/src/rewards/code-time.ts` | New: the rule above, free of React Native |
| `apps/mobile/src/customer-flow.ts` | Holds the count, hides and ends the code, knows whether the app is in front |
| `apps/mobile/src/rewards/RewardScreen.tsx`, `CodeTicket.tsx` | The states above |
| `apps/mobile/src/customer-page.tsx`, `CustomerHome.tsx` | One place for a page's own message; front or background |
| `packages/i18n/src/rewards.ts` | The texts, English and Arabic |

No package, migration, API route, stored code, background service, workflow or security rule was added or changed. The API and the website are untouched.

## 5. Limits

- **One case the phone misses** (corrected in [68B, C2-03](../decision-68b/README.md)): it sleeps, *and* its clock is put back by the same time to within two seconds, *and* nothing answers afterwards. The code would then be shown too long, until the next successful read. The server still refuses it. Closing this needs a native clock, and with it the owner's approval.
- **The price of caution:** after a sleep without a connection, a code that is still valid stays hidden until something answers.
- **Android's saved picture.** The list of recent apps, and the first third of a second of a return, show the last screen with the code on it, even if it has ended. The app itself does not draw it. This pass neither caused nor removed it; see [part 6](#6-a-decision-for-the-owner).
- A code does not survive a restart of the app, as before.
- Android emulator only. iPhone, physical phones and an installed build are not verified; how Apple's steady clock behaves in sleep is therefore open. The rule holds in both cases.
- [Pilot and production blockers](../../../delivery/release-readiness.md) all stay open. This pass closes none.

## 6. A decision for the owner

*Decided in 68B, D7 and D8: accepted for C2 development; a mandatory requirement before the pilot; no option chosen yet.*

**Should Android be kept from showing its saved picture of a page with a code?** Decision 68A asks that a return never briefly shows an ended code. The app meets that for everything it draws. It cannot for the picture Android keeps, which it can neither change nor remove without a native setting ([what was seen](testing.md#what-android-shows-on-return)).

| Choice | Effect |
|---|---|
| Accept it for C2, decide before the pilot | Nothing changes now. An ended code can be seen for about a third of a second; the server refuses it in any case |
| Mark the page as private (recommended before the pilot) | No picture of it is kept. The customer can also not take a screenshot of the code. Needs one more package, for example Expo's own `expo-screen-capture`, and checks on real phones |

Nothing was added, because D8 asks for approval first.
