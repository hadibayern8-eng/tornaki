# Decision 73A · Two corrections to Profile before acceptance

*Account access* shows a number only if it is written exactly as the server masks one. A press that begins before a deciding button answers does nothing, however long it lasts.

> **Accepted (December 29, 2026):** [decision 74](../decision-74/README.md) accepts these corrections and closes Stage C4.1 for development. The text below is the state before that.

**State:** implemented and tested. **Stage C4.1 is open and not accepted:** it waits for independent verification and the owner's formal acceptance. C4.2, C4.3, C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided.

Baseline: `a111747`, [decision 73](../decision-73/README.md). Corrections: `d953723` (numbers) and `13edc08` (presses). Evidence: [pictures](evidence/index.csv), [every timed touch](evidence/touch-timing.csv).

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | The direction of decision 73, subject to these corrections | Accepted. This does not accept C4.1 |
| D2 | Approved for the current scope: an icon that fits each row of Profile, the bell for notification access, the sentence on *Account access*, the date of each method | Recorded in the [differences of 73](../decision-73/README.md#differences) |
| D3 | One icon for all sign-in methods, **temporarily**, until official artwork is available and approved | Recorded there |
| D4 | Correct C4.1-01 | [Done](#2-c41-01-what-counts-as-a-masked-number) |
| D5 | Reproduce and correct C4.1-02 | [Done](#3-c41-02-presses-that-begin-too-early) |
| D6 | Every protection of sign-in, session, navigation, separate accounts and recovery stays | Kept |
| D7 | Targeted tests, Android emulator, CI | [Checks](#4-checks). The CI result of the pushed commit is reported to the owner |
| D8 | OPS-DB-01 stays recorded for its own investigation | Nothing changed |
| D9 | No refactoring, server or database change, new package or cost | Kept |
| D10 | Later stages on hold | Kept |

## 2. C4.1-01: what counts as a masked number

**Confirmed.** The check asked only for some text with at most five digits. An email address, a space or `12345` passed and was shown as the verified number.

**What the server writes** (`maskPhone`): `+`, the first three digits, one `•` for each digit left out but at least three, the last two digits. A stored number has 7 to 15 digits, so there are 3 to 10 dots. Text that is no number becomes `***`.

**The rule now** is `isMaskedPhone`, beside `maskPhone` in [`phone.ts`](../../../../packages/domain/src/phone.ts), so the format stands in one place. The app reads it through a new entry of the same package, `@tornaki/domain/phone`.

| Taken | Refused, with the whole answer |
|---|---|
| `+961•••01` to `+961••••••••••01`, and `***` | `+96171123401`, `12345`, nothing, white space, `customer@example.com`, any words |
| | `+961******01`, `+961••01`, `961••••••01`, `+961••••••1`, `**`, Arabic digits |
| | A space, a line, a null character or a mark of direction anywhere in it; a missing number or date |

**Answers that contradict themselves.** WhatsApp as a sign-in method without a verified number is refused as a whole. On the server the two belong together: signing in or linking by phone records the number in the same transaction, and releasing or replacing it is refused while the method is linked. The real API was asked: it answers 409 `phone_is_sign_in_identity`.

**Still shown:** a number for contact only, a number that signs in, social methods without a number, no method at all, several methods of one kind.

A refused answer is treated as any unusable one always was. When the page opens, it says that Tornaki cannot be reached and offers *Try again*. When the page is read again, it keeps the last good answer, marked as out of date. The refused text is not drawn, read aloud, logged or stored.

## 3. C4.1-02: presses that begin too early

**Confirmed,** in tests and on the emulator, for the deletion request and for signing out. The 300 ms were checked when the press **ended**.

**What React Native reports for one touch:**

| Touch | Order |
|---|---|
| Up to 130 ms | in, **press**, out |
| Longer, also a very long one | in, out, **press** |
| Slid off the button and back on | in, out, in, out, **press** |
| Taken away by the system | in, out |
| Screen reader or keyboard | **press** alone |

So remembering when "in" came would not have been enough: it comes twice after sliding, and "out" can come before or after the press.

**The correction.** [`DeliberateButton`](../../../../apps/mobile/src/ui/DeliberateButton.tsx) wraps the shared button, which is unchanged. For its first 300 ms the phone passes it over when a finger comes down. Whose touch it is is decided only at that moment, so the button never hears of such a gesture. Nothing is remembered, so a cancelled gesture can neither help nor block the next. A press without a touch waits for the same 300 ms, as before. Only these two buttons use it.

**Requests sent, in tests** (the same for both buttons; time moves only when the test moves it):

| Gesture, ms after the button appeared | Before | Now |
|---|---|---|
| 0 to 50 | 0 | 0 |
| 100 to 250 | 0 | 0 |
| **200 to 350** | **1** | 0 |
| **299 to 400** | **1** | 0 |
| **Long press, 100 to 1,500** | **1** | 0 |
| **From 200, slid off and back on, released later** | **1** | 0 |
| **From 200 to 400, after a cancelled one** | **1** | 0 |
| **From 200 to 400, page left and opened again** | **1** | 0 |
| 300 to 380, and 800 to 900 | 1 | 1 |
| Long press, 800 to 2,000 | 1 | 1 |
| Cancelled, begun before or after | 0 | 0 |
| Rapid taps before the time, then five after it | 1 | 1 |
| Screen reader at 299, then at 300 | 0, then 1 | 0, then 1 |
| Staff: *Sign out* at the first touch | 1 | 1 |

**Observed on the emulator.** Real touches, on 360 × 640 dp in Arabic with text 1.5, where both presses land on the same point. A tap and a hold begin at about the same moment; only the hold ends after the 300 ms.

| Page | Second finger comes down | Tap, before | Hold, before | Tap, now | Hold, now |
|---|---|---|---|---|---|
| Deletion request | 250 to 380 ms after the page asked the server | 0, 0 | **1, 1** | 0, 0 | 0, 0 |
| Sign out? | 130 to 225 ms after the first release | 0, 0 | **1, 1** | 0, 0, 0 | 0, 0, 0 |

In English at 411 × 914 dp the result is the same. Deliberate presses, about a second later, sent one request each. *Enter* on a keyboard signed out once.

These times count from a request or a release, not from the moment the button is drawn, which the emulator does not tell. The edge therefore moves by some tens of milliseconds between runs: a tap at 520 ms sent nothing and a hold at 509 ms sent one request. The exact edge is shown by the tests.

| Pictures | Arabic, small | English |
|---|---|---|
| Numbers and answers | [Board](evidence/comparisons/number-360x15-ar.png) | [Board](evidence/comparisons/number-411-en.png) |
| Presses | [Board](evidence/comparisons/hold-360x15-ar.png) | [Board](evidence/comparisons/hold-411-en.png) |

In the pictures *before*, the deletion request left the phone and the server's daily limit refused it, because of the many measurements. The grey wheel in some pictures belongs to Expo Go. Nothing in the look of the pages changed.

## 4. Checks

Local, on December 29, 2026. The full suites also run in CI.

| Check | Baseline | Now |
|---|---|---|
| New cases for numbers and answers, `account-access.test.ts` | 29 failed | Passed |
| New cases for touches, `component/deliberate.test.tsx` | 14 of 38 failed | 38 passed |
| All unit tests | | 4,979 passed |
| All component tests of the app | | 485 passed in 18 files |
| All integration tests of the app, built API and PostgreSQL 17 | | 130 passed in 9 files |
| Journeys `profile-p73`, `profile-p73-ar`, `smoke` | | 3 of 3 passed |
| Format, lint, types | | Clean |

All component and integration tests of the app ran because the two buttons sit on the way of many of them, and because the shared domain package has a new entry.

**Changed tests.** One fixture listed the phone as a method and had no number; the server cannot answer that, so it has a number now. In `profile`, `SignInScreen` and `first-screens` time now passes for timers too, because the wait is a timer and no longer a comparison of clocks. No assertion was weakened or removed.

**Failures on the way.** One unit run overlapped with the old source, put back for the emulator: the 29 baseline failures and one timeout under load. The next run was clean. The first timings on the emulator came before the page had loaded and were discarded; six more, marked in the table of touches, were made while the script had lost its place.

## 5. Limits

- Not observed: iPhone, physical phones, an installed build, real providers, a real screen reader. The press of a screen reader is a test and, with a keyboard, an observation.
- The message for a refused answer speaks of the connection, as for every unusable answer in the app.
- A deletion request still leaves at one deliberate press. Its confirmation and the proof of identity belong to C4.2 (C4-F01, C4-F02 and C4-F11 stay open).
- `customer-flow.ts` was not touched. Its size stays an observation for a later review.
- Every point still open in [decision 73](../decision-73/README.md#7-open) and [release readiness](../../../delivery/release-readiness.md), with OPS-DB-01.
