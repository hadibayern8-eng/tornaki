# Testing

## Before the correction

Run on `a79cc01`, the commit under review, before anything was changed.

| Finding | Result on the old code |
|---|---|
| C1-01 | Program page: reward *available*, 10 stamps. Wallet after Back: 0 rewards, no request sent |
| C1-02 | The same collected program in the wallet **and** in *Past programs* |
| C1-03, impossible date | Accepted, then `RangeError: Invalid time value` while drawing |
| C1-03, unknown time zone | Accepted, then `RangeError: Invalid time zone specified` |
| C1-03, reward of another program | Accepted |
| C1-03, 999 stamps on the card and 10 in its rule | Accepted |

## Automated, after the correction

| Check | Result |
|---|---|
| Unit tests: shared rules, app and website | 3,110 passed, 66 files |
| Mobile component tests, complete suite | 243 passed |
| PostgreSQL: program details, wallet pages and privacy, history, reward collection and integrity, complaints, response integrity, recovery | 132 passed, 10 files |
| Type check of the whole repository, lint of every tracked file, format | Clean |
| Android bundle; website | Built |

| Required case | Where |
|---|---|
| Earned, updated, paused, on a page not loaded yet, repeated visits, both orders of arrival | `card-consistency.test.ts` |
| Leaving the screen, session end or another account while an answer is on its way | `cards-flow.test.ts`, `card-consistency.test.ts` |
| Collected, ended, extended for one customer, handover open and answered, paging, the card a page ends with leaves, 500 programs | `card-consistency.test.ts`, `program-detail.int.test.ts` |
| Every refused and accepted field, contradictions, paging, duplicates | `program-detail.test.ts` (shared rules) |
| Failed first read, refresh and next page, each followed by a recovery | `card-consistency.test.ts` |
| What is drawn, in English and Arabic, and that the warning is brought into view | `component/cards.test.tsx` |
| The API's real answers pass the checks; the app's rule for *past* equals the server's | `program-detail.int.test.ts` |

### Existing tests that changed

No test was removed and no time limit raised.

| Test | Change | Why |
|---|---|---|
| Test data of 11 files | Completed | They sent rewards without their program, or half a record, which the server never does |
| `cards-flow.test.ts`, one expectation | An unusable answer is a general failure, not *network* | The message blamed a connection that worked |
| `component/navigation.test.tsx`, 200 rewards | Counts drawn programs instead of drawn rewards | The completed data puts programs before rewards. The limit on drawn rows is the same |

## On the emulator

The real app, the local API, a temporary database, and a proxy that delays, fails or alters chosen answers. Emulator started read-only.

| Run | Languages | Result |
|---|---|---|
| Last stamp added while the wallet is open; program; Back | EN, AR | The reward is on the card and under *Ready to collect*. **No** wallet request |
| Reward collected; program; Back; *Past programs* | EN, AR | Gone from the wallet, present in *Past programs* |
| *Refresh* at the end of the wallet, working | EN, AR | Every element at the same position |
| The same, no answer or server error | EN, AR; 411 × 914, 360 × 640, and 360 × 640 with text 1.5 | Warning and *Try again* on screen without scrolling |
| *Try again* | Same | The warning goes |
| Unusable answer: refresh, first read, program | EN, AR | Warning or failure message; *Try again* recovers |
| Failed read of an open program and of *Past programs* on return to the app | EN, AR | Old information kept under the warning; *Try again* recovers |
| Existing journeys: `navigation-p65.yaml`, `customer-recovery-p52.yaml` | EN | Passed |
| Existing journey: `customer-pause-review-p52-ar.yaml` | AR | Passed |

Captures were taken at `3f957fb`. The other Maestro flows were not run again.

## Found and corrected on the way

| Found | Correction |
|---|---|
| Emulator: a program that starts on 30 February was accepted | The shared check of an instant asks whether the day exists; unit tests |
| Reading the code: reading a reward removed the warning from the program under it | The warning stays; unit test |

## Not verified

- iPhone, physical phones, and screen readers on a device.
- An installed build: Expo Go was used.
- The four icons and the plural forms: later work.
- Independent verification: outstanding.
