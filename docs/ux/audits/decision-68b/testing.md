# Testing

Run on December 28, 2026 on a Windows computer with a temporary PostgreSQL 17 database. The full suites run in CI on the pushed commit; that result is reported to the owner.

## The finding before the change

A temporary test ran the unchanged flow of `4ce12da` on a simulated phone, with the server's answer held. It was not kept: the tests below replace it. [What it showed](README.md#2-c2-03-what-was-wrong).

The new tests were then run against the unchanged source. **32 of 92 failed in `code-integrity.test.ts`, 12 of 134 in the rendered pages, 1 in the domain.** Those that passed there protect behaviour that was already right.

## Automated

| Check | Result |
|---|---|
| Unit tests of the app, the domain and the texts | 2,682 passed, 52 files |
| Mobile component tests | 318 passed, 14 suites |
| The app's flows, program details and the collection of rewards, against the real API and PostgreSQL | 113 passed, 8 files |
| Type check (all projects and tests), lint and format of the changed parts | Clean |

The new tests found one fault of their own: an answer without a usable server time was accepted ([record](README.md#2-c2-03-what-was-wrong)). It was corrected in the check of the answer, not in the test.

### Required cases

All use a **simulated** phone with two clocks and answers that the test holds. `code-integrity.test.ts` looks at every state in between, not only at the last; `component/rewards.test.tsx` at what is drawn, in English and Arabic.

| Required | Covered by |
|---|---|
| 1, 2 Return before and after the end | Hidden until the answer, then the true time; ended while awake: gone at once |
| 3, 4 Asleep 8 and 11 minutes, clock put back as much | Hidden, then 2:00; hidden, then ended, never drawn |
| 5 Within the two seconds the clocks may differ | Hidden like any other return |
| 6, 11 Slow answer; answer after the end | Only shorter; nothing shown |
| 7, 8, 9 No connection, timeout, 500, 503, too many requests; then *Try again* | Hidden, not called expired; then the true time |
| 10 Empty answer, no server time, a time that is none or lies in the past, another reward, another program | Hidden |
| 12 Reward deadline first | Counts |
| 13, 14 Clock moved during the check; another time zone | Hidden until the next check; no change |
| 15 to 19 Two returns; the first check answers while the app is away, and after the second starts, fails or succeeds | It never shows the code and never ends the second check |
| 20 Refresh from before the app left | The same |
| 21, 22 First code or replacement asked for before, answered after or while away | Kept, hidden, checked, shown with its true time |
| 23 The same event twice | One read, no change |
| 24 Left from the shops, the terms or a report | Checked with Back |
| 25, 26 Sign-out, another account, another reward | Nothing shown or kept |
| 27, 28 Failed refresh in front; ended code | The code stays; it never returns |
| 29 to 31, 34 Replacement without an answer | Same words, request and key; no request by itself |
| 32, 33 Paused, collected, expired, handover; session over, reward gone; ownership | That state is shown; the code goes |

### Tests that changed

No test was removed for convenience, no assertion weakened, no time limit raised.

| Test | Change |
|---|---|
| `code-integrity.test.ts`, *asleep and set back by just as much* | **It accepted 600 seconds on screen before the answer.** Replaced by stricter ones: hidden, then 120 |
| `code-integrity.test.ts`, *is not drawn while the app is away* | Expected the code at once on return. Now hidden until the answer |
| `component/rewards.test.tsx`, `component/cards.test.tsx` | Sent `active` without ever leaving. They now leave first, as a phone does. The failed refresh in front is reached with Back from the shops, with the same expectations |
| `program-detail.test.ts` | Its sample reward had no `serverTime`, which the API always sends |

## On the emulator

The real app in Expo Go, the real local API, a temporary database, synthetic people. The emulator was started read-only. **No clock was changed, neither the emulator's nor the computer's.** Pictures: [visual comparison](visual-comparison.md).

| Done | Seen | Kind |
|---|---|---|
| Home, recent apps and back, answer held | *Checking your code…*; then the same code, counting on | Real app switch, real answer |
| The same, as after 8 minutes asleep | *Checking your code…*; then under two minutes left | **Simulated sleep:** the answer's server time is 8 minutes later, while the phone's clocks agree |
| The same, 11 minutes | Then *This code has expired*; the code not drawn | Simulated in the same way |
| Return without an answer; *Try again* | *Your code is hidden for now*; then the same code | Answers lost by the proxy |
| Replacement without an answer, then away and back | *New code not confirmed* with the code hidden; then the earlier code as doubtful | Answer lost by the proxy |
| Left and returned twice, the first check answers during the second | Still *Checking your code…* | Answers held for different times |

The emulator does not stop its steady clock, so a real unnoticed sleep cannot be made there. Moving the server's time instead gives the app the same facts: its clocks report almost no time, the server reports eight or eleven minutes.

### What draws what on a return

The return was filmed in both languages: [English](evidence/comparisons/return-filmed-411-en.png), [Arabic](evidence/comparisons/return-filmed-411-ar.png).

- The list of recent apps and the opening movement show **Android's saved picture**, with the old code and its old time.
- Android then fades that picture out over the app's first own frame. **That frame already says *Checking your code…*, without the code.** The English film caught both at once: the code belongs to the picture that fades.
- The app draws the code again only after the answer, with its true time.

The saved picture is [a requirement before the pilot](README.md#6-before-the-pilot-the-mobile-privacy-assessment), not part of C2-03.

### Journeys (Maestro)

Unchanged files, all passed the first time: `customer-recovery-p52` (leaves the app while a new code is on its way), `customer-operations-p53` (a code whose answer was cut off, then recovered), `customer`, and `navigation-p65` (Back from every inner page). These are the journeys that show a pickup code; the others were not run.

## Not verified

- **A real sleep of a phone**, with or without a changed clock. Simulated only.
- iPhone and its `inactive` state, iOS simulator, physical phones, an installed build, a real camera, screen readers on a device.
- Independent verification: outstanding.
- The slow notices test and the restart of Expo Go, recorded in [decision 68A](../decision-68a/testing.md#observations-carried-over-from-decision-68), were not investigated.
