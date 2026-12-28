# Decision 68 · Stage C2, rewards and collection codes

The reward page, its ticket and its pickup code follow Astra's design in the customer app. The rules for collecting a reward did not change.

**Accepted, and Stage C2 closed, by the owner on December 28, 2026, at `d245ba8`** ([decision 69](../decision-69/README.md#3-acceptance-of-stage-c2)). It accepts the development, not readiness for production or a pilot. The rest of this page is the record as it was.

**State before that: implemented, C2 open.** The independent review found two faults, corrected in [decision 68A](../decision-68a/README.md), which also records the accepted parts and the visual differences, and then a third, corrected in [decision 68B](../decision-68b/README.md). C2 waits for the verification of that last pass, and then for the owner's formal acceptance. C3 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

| Read | For |
|---|---|
| This page | The decisions, what was built, how it protects the customer, limits |
| [Visual comparison](visual-comparison.md) | Astra beside the app, both languages, and every difference |
| [Testing](testing.md) | What was run, what it showed, what was not checked |

## 1. Owner decisions (December 27, 2026)

| # | Decision | State |
|---|---|---|
| D1 | [Decision 67](../decision-67/README.md) accepted: the C1 closure record, decisions 66 to 66C, the Q67-01 correction and the C2 assessment. Its independent review (67, D8) is complete | Recorded |
| D2 | Correction of the test Q67-02, tests only, in its own commit | [Done](#6-the-corrected-test-q67-02) |
| D3 | Stage C2 authorized | Implemented |
| D4 | C2-D01 to C2-D07, [below](#the-seven-answers) | Implemented |
| D5 | Evidence in English and Arabic on the Android emulator, targeted regression, CI | [Testing](testing.md) |
| D6 | C3 to C8, stage D, OD-06 and checkpoint 4 on hold | In force |

Two baselines, kept apart: **C1 was accepted at `fa2d2ad`**. `6668d7a` is the later commit that records and verifies decision 67.

Every [production and pilot blocker](../../../delivery/release-readiness.md#production-release-blockers) stays open.

### The seven answers

| # | Answer | In the app |
|---|---|---|
| C2-D01 | A reward kept although progress fell shows *Completed*, without a count | The count appears only while progress really reaches the target. The wallet shows the true progress, such as 9/10 |
| C2-D02 | The ready rewards stay listed under the cards until Home exists | Unchanged |
| C2-D03 | A valid code stays on screen when a refresh fails | [C2-R01](#c2-r01-the-code-on-screen) |
| C2-D04 | No scanner. The page explains the phone's own camera and the sign-in on the website | Under the code, in both languages |
| C2-D05 | States Astra did not draw use the same parts | They need [independent visual review](visual-comparison.md#states-astra-did-not-draw) |
| C2-D06 | A ready notice opens its own reward | [C2-R03](#c2-r03-a-notice-opens-its-reward) |
| C2-D07 | No live tracking of a cashier's reservation; a refusal is explained | [Reservation](#reservation-a-correction-to-decision-67) |

## 2. Screens

| Astra | State | Shown when |
|---|---|---|
| CUS-05-050 | You earned a reward | The reward can be collected |
| 050 notice | Your reward is ready | The same, opened from a notice |
| 050 expired | Pickup expired | The server says the deadline passed |
| 051, 087 | Show this code | A code is valid. 087 is the same page for another brand |
| 055 | Pickup only | An individual deadline is later than the program's end |
| 056 | Personal pickup code | A code of such a reward |
| 060 | Pickup paused | The server says it is paused |
| 061 | Reward honored | [All conditions of C2-R02](#c2-r02-the-words-follow-the-facts) |

Not drawn by Astra as part of C2, built with the same parts: collected (after CUS-05-054), a code that ran out, a request without an answer, a code that was issued but cannot be shown, old information after a failed refresh, the handover question and its held answer, a return under review and its outcome, a report on this reward, a reward that is gone, loading and error, and the list of pickup shops.

## 3. Safeguards

### C2-R01: the code on screen

| Event | The code |
|---|---|
| No connection, server fault, too many requests, unusable answer | **Stays**, with its own end, under a warning with *Try again*. No new code is asked for |
| The server says paused, expired, collected, or handed over without a confirmation | Goes |
| The server refuses a new code for one of these reasons, or because of a reservation | Goes. The reason stays on screen and the reward is read again |
| The reward is gone, or the session is refused | Goes, with the reward |
| Its end, or the reward's deadline if that is earlier | Goes, on the second. The page offers a new one |
| Shops, terms or the report form opened from the reward | Stays; Back shows it again |
| Another reward, a tab, sign-out, another account | Goes |
| A new code was asked for and no answer came | Stays, with a warning that it may no longer work. *Try again* sends the **same** request. The page still called the old code usable: corrected in [68A, C2-02](../decision-68a/README.md#3-c2-02-a-replacement-without-an-answer) |
| The new code arrives, or is known to exist | Goes; the new one or the explanation takes its place |

A code belongs to one reward by its identifier and is never drawn on another. It is held in memory only and does not survive a restart.

**The countdown can only be short, never long** on a slow network. (With the phone's clock changed it could be long: corrected in [68A, C2-01](../decision-68a/README.md#2-c2-01-how-long-a-code-is-shown).) It starts from the moment the request left the phone. Before, it started when the answer arrived, so on a slow network the app could show a code some seconds after the server had ended it.

### C2-R02: the words follow the facts

Whether a reward can be collected is only the server's `state`. The app chooses the words:

| Shown | Conditions |
|---|---|
| Extended | Available, and `extendedUntil` is set |
| Honored | Available, the policy is *honor until deadline*, progress is **below** the target, no individual deadline, no upheld report |
| Ready | Available in every other case, also a paused reward that an upheld report opened again |

The text of a paused or honored reward says that progress *is now below* the target. It does not say why: a return or a correction can be the cause, and the answer does not tell which.

### C2-R03: a notice opens its reward

- Only `reward_ready`, `reward_resumed` and `pickup_available` open something, and only with a valid identifier. All other notices stay plain text.
- The reward is read through the existing address, so the server checks whose it is. Someone else's reward looks the same as one that does not exist.
- A late answer never replaces what was opened since.
- Back returns to the notices as they were left, without a request.

### Reservation: a correction to decision 67

[Decision 67](../decision-67/README.md), gap G3, says that a customer's request for a code can be refused with `reward_reserved`. **That is not so.** The server refuses a second cashier this way, never the customer: asking for a code during a reservation still works. The app has a clear text for that refusal (C2-D07), but no route sends it to a customer today. No route was changed for it.

## 4. Data

`GET /v1/me/rewards/{id}` also answers with `brand`, `balance`, `threshold`, `earning` and `returnPolicy`: read only, no further query, no migration ([contract](../../../architecture/data-api.md)). An older API without them still works: the page then shows the program's name and *Completed*, and never says *honored*. A malformed or contradictory value makes the whole answer a failed read.

## 5. Structure

`apps/mobile/src/rewards/`, taken out of `CustomerHome.tsx`:

| File | Owns |
|---|---|
| `RewardScreen.tsx` | The page: title, order, actions |
| `RewardTicket.tsx` | The ticket, for every state that has one |
| `CodeTicket.tsx` | The code, its spacing and countdown |
| `HandoverQuestion.tsx` | The question and its two answers |
| `PickupScreen.tsx` | The shops of the reward |
| `reward-text.ts` | Which state, count and date are told |

State, requests and navigation stay in `customer-flow.ts`. `NoticesScreen.tsx` left `CustomerHome.tsx` so that it can stay under an opened reward. Three type roles and the ticket's measures joined the shared tokens; no colour was added. The texts of the app start with `pickup.`; those shared with the website did not change.

## 6. The corrected test (Q67-02)

`response-consistency.int.test.ts`, *stays unconfirmed through every answer of that shop, and is settled once*. The app's own status question brought the true answer before the test had looked at the uncertain state. With that order forced, the old test fails each time. The test now holds that one answer until it has looked, as Q67-01 does. No assertion was removed, and one was added about the held answer. 15 runs in a row passed. No production file changed.

## 7. Not changed

Codes, QR links, their lifetimes, reservations, single use, idempotency keys, deadlines, complaints, the cashier's screens, the website, migrations, packages, workflows and permissions. Astra's files are unchanged.

## 8. Limits

- Android emulator only. No iOS simulator, no physical device, no real camera.
- A code does not survive a restart of the app; the customer asks for a new one.
- The website, not the app, confirms a collection. The app shows it at its next refresh.
- The notices list and the report pages keep their earlier look (C7).
