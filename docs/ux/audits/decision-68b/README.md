# Decision 68B · A pickup code after the background

The last corrective pass on [decision 68A](../decision-68a/README.md): when the app returns from the background, an existing pickup code is shown only once the server was asked again. The rules for collecting a reward did not change.

**Accepted by the owner, and Stage C2 closed at `d245ba8`, on December 28, 2026** ([decision 69](../decision-69/README.md#3-acceptance-of-stage-c2)). The [requirement before the pilot](#6-before-the-pilot-the-mobile-privacy-assessment) stays open. The rest of this page is the record as it was.

**State before that: implemented, Stage C2 open.** It waits for the independent verification of this pass and then for the owner's formal acceptance. C3 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

| Read | For |
|---|---|
| This page | Decisions, the fault, the rule, limits, what must happen before the pilot |
| [Pictures](visual-comparison.md) | Before and after, a filmed return, every state in both languages |
| [Testing](testing.md) | What was run, what was simulated, what was seen on the emulator, what was not checked |

## 1. Owner decisions (December 28, 2026)

| # | Decision | State |
|---|---|---|
| D1 | The verified parts of [decision 68A](../decision-68a/README.md) accepted | Recorded |
| D2 | C2-02 and its corrections in English and Arabic accepted | Recorded |
| D3 | C2-03: a fresh server time before an existing code is shown after the background | [Implemented](#3-the-rule) |
| D4 | A code may be unavailable for a while after a failed check. An ordinary failed refresh keeps its behaviour | [Implemented](#3-the-rule) |
| D5 | No earlier or delayed answer shows a code after the app left again | [Implemented](#late-answers) |
| D6 | The test that accepted the wrong countdown corrected; regression tests added | [Testing](testing.md) |
| D7 | Android's saved picture accepted for C2 development only. Its resolution is **mandatory before the pilot** | Recorded, [not resolved](#6-before-the-pilot-the-mobile-privacy-assessment) |
| D8 | Native screenshot and recent-app privacy: a separate assessment before the pilot | Recorded, not started |
| D9 | New Android emulator evidence in both languages | [Pictures](visual-comparison.md) |
| D10 | No dependency, native module, migration, infrastructure or expense | None added |
| D11 | C2 open until verified independently and accepted formally | In force |
| D12 | C3 to C8, stage D and checkpoint 4 on hold; OD-06 undecided | In force |

## 2. C2-03: what was wrong

Decision 68A trusted the phone while its two clocks agreed. They also agree when the phone sleeps, so that its steady clock stands still, *and* its date is put back by as much. To the app no time has passed. It showed the old code at once on return, before the server had answered.

Reproduced on `4ce12da` with a simulated phone and a ten-minute code:

| Asleep, clock put back as much | While the server is asked | After its answer | Truly left |
|---|---|---|---|
| 8 minutes | *Valid for 10:00* | *Valid for 2:00* | 2:00 |
| 11 minutes | *Valid for 10:00*, an ended code | Ended | Nothing |
| 8 minutes, no connection | *Valid for 10:00* | **Still *Valid for 10:00*** | 2:00 |
| 11 minutes, no connection | *Valid for 10:00*, an ended code | **Still *Valid for 10:00*** | Nothing |

Without a connection nothing corrected it. The finding was accurate, and this part was worse than an instant on screen. The server would still have refused the ended code.

**A second fault, found by the new tests.** An answer about the reward without a usable server time was accepted. The countdown then had no number. Such an answer is now a failed read, as it already was for a program's page.

## 3. The rule

1. **Leaving the front hides the code** and marks it as not checked. It stays in memory only; nothing is stored.
2. **Coming back does not show it**, whatever the clocks say. The page is *Checking your code…*
3. The reward is read once, as on every return. Only an answer to a read **sent since this return** gives the code its time again. The same code then appears with the time that is left.
4. The time counts from the moment the request left, so a slow answer only shortens it. It is never longer than what the steady clock already proves to be gone. A server time that lies before that proven moment is no use, and the code stays hidden.
5. A code that ended, or whose reward's deadline passed, leaves the memory and cannot come back.

| On return | The page |
|---|---|
| Waiting for the answer | *Checking your code…*, *Code hidden* |
| Answered, time left | The same code, its true time |
| Answered, ended | *This code has expired* |
| The phone was awake and counted past the end itself | *This code has expired*, at once |
| No connection, no answer in 15 seconds, server fault, an answer that cannot be used | *Your code is hidden for now*, the reward is still the customer's, **Try again** |
| Reward paused, collected, expired or in a handover | That state |
| Session over, reward gone | As before: the code goes |
| Replacement without an answer | *New code not confirmed* and **Try again** throughout; the earlier code is hidden until it is checked, then shown as doubtful |

- **Try again** reads the reward. It never asks for another code. With an unanswered replacement it sends that same request again, with its key.
- **Left from the shops, the terms or a report:** the check comes with Back to the reward.
- **The app stayed in front:** nothing changed. A refresh that fails leaves a code whose time is known, with its own end, under the usual warning.
- **The same event twice** changes nothing and asks nothing twice.
- On iPhone, `inactive` counts as leaving, for example under a system dialog. Not seen on a device.

### Late answers

Every request already has its place in an order. Leaving and returning now have one too. An answer sent before the last of them never times a code:

| Late answer | What it does |
|---|---|
| A check of an earlier return, before, during or after the present one | Shows nothing and does not end the present check |
| A refresh from before the app left | The same |
| A first code or a replacement asked for before the app left | Kept, because the server never repeats a code. Hidden until the reward was read since the return |
| Of another reward, another account or a closed session | Dropped, as before |

### What the check does not say

The read brings the server's time and whether the reward can be collected. It does not say whether *this* code was replaced: the API has no such answer and none was added. The page therefore keeps its separate warning about a replacement.

## 4. Where

| File | Change |
|---|---|
| `apps/mobile/src/customer-flow.ts` | Marks the code at each leaving and return; decides which answers count; a repeated read says that it is running |
| `apps/mobile/src/rewards/code-time.ts` | Never more time than the steady clock allows; a server time from the past is no use |
| `apps/mobile/src/CustomerHome.tsx` | Reads the page once for each return |
| `packages/domain/src/rewards/program-detail.ts` | A reward's answer needs a usable server time. The API has always sent one |

No screen, text, colour or component changed: the page already had these states. No package, migration, API route, workflow or security rule was added or changed.

## 5. Limits

- **The price:** every return needs an answer before the code is there again. Without a connection it stays hidden, also when it is still valid.
- **A clock set back by exactly the time asleep *while the app stays in front*** is not covered by the check. The app gets no news of leaving then. A phone that sleeps takes the app from the front.
- **Android's saved picture** can still show the code: [part 6](#6-before-the-pilot-the-mobile-privacy-assessment).
- While the code is checked, *Show a new code* is offered as the main button, as in decision 68A. The page usually stands for a moment only. A tap would replace a code that may still be good. It is the owner's choice whether to tone it down later. **Answered by decision 69, D4:** yes, [in stage E](../decision-69/README.md#deferred-to-stage-e-the-replacement-button).
- A code does not survive a restart of the app, as before.
- Android emulator only. A real sleep, iPhone, physical phones and an installed build are [not verified](testing.md#not-verified).
- [Pilot and production blockers](../../../delivery/release-readiness.md) all stay open.

## 6. Before the pilot: the mobile privacy assessment

**Two different things:**

| | Who draws it | State |
|---|---|---|
| The page on return | The app | Never the old code before the check (C2-03) |
| The picture in the list of recent apps, and the first moment of a return | Android, from its own saved picture of the last screen | Can show the code, even an ended one. The app cannot change it. **Not resolved** |

The owner accepts the second for the development of C2 only. **It must be resolved before a real retailer pilot** ([release readiness](../../../delivery/release-readiness.md)). First comes one assessment for all such screens. It is not started.

Screens to cover:

- the customer's pickup code
- the cashier's purchase QR
- the reward collection QR
- verification codes
- any other screen found sensitive on the way

Questions to answer:

- keeping a screen out of the recent-apps picture, where the system allows it
- blocking screenshots and screen recording on sensitive screens
- what Android and iOS each offer
- compatibility, accessibility, and good reasons to take a screenshot
- what happens on systems without support

Android's `setRecentsScreenshotEnabled`, from API level 33, is one candidate. **No option is chosen**, and nothing native was added or configured.
