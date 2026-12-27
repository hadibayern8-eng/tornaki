# Testing

## Before the correction

Run on the code of `379c6de`, the commit under review, before anything was changed.

| Finding | Result on the old code |
|---|---|
| C1-04 | A reward's page naming another program was believed in every state tried (available, paused, collected, expired). A collected one took the unrelated card out of the wallet. The same through a program page, the wallet, a next page and *Past programs* |
| C1-05 | `wallet-currentX`, a cursor without a separator, one that is no UUID and one with more than a UUID were accepted. The next page then failed, and every *Try again* sent the same refused place. A page that repeats itself could go on for ever. The cursor of an older API was sent to a route that refuses it |
| C1-R02 | `Asia/Beirut` broken after its slash in Arabic at 411 × 914 with text size 1.5, so that the slash looked misplaced |

The two new test files for the app gave 41 failures and 45 passes of 86. **Five of the 41 were a mistake in the tests:** the "UUID in capitals" they sent held digits only, so it was valid. The value was corrected afterwards. The other 36 show the findings.

## Automated, after the correction

| Check | Result |
|---|---|
| Unit tests of the shared rules, texts, API and app | 2,583 passed, 56 files |
| Mobile component tests: cards, navigation and all customer screens | Pass; the cards suite again after its last edit, 63 passed |
| PostgreSQL and the real API: program details, history, wallet privacy, corrections, queues, flags, reward integrity, preferences | 109 passed, 8 files |
| PostgreSQL: the app's flows with spoiled answers | 23 passed |
| Type check of the server packages, the app and the tests; lint and format of every changed file | Clean |

The whole local suite was not run, as the decision asks; the full suite runs in CI.

| Case | Where |
|---|---|
| A reward under another program: every state, both lists, next page, program page, opened from a program; duplicate rewards; nothing changes and *Try again* recovers | `reward-identity.test.ts` |
| A reward really collected: only its own card leaves | Same |
| A late contradictory answer after leaving; what one account knows never judges another's answers | Same |
| Every malformed cursor on a first and a later page, for the wallet, *Past programs* and the shops; circles; three pages to the end; a refused place; an older API | `card-paging.test.ts` |
| The app keeps a cursor exactly when the API accepts it; the API's own cursors are read back | `list-cursors.test.ts` |
| The real API continues an older cursor without `view`, and its pages pass the checks | `program-detail.int.test.ts` |
| Time zones: short, long, hyphens, both languages | `i18n.test.ts`, `component/cards.test.tsx` |
| *Try again* directly under the warning, both languages (difference 22) | `component/cards.test.tsx` |

### Existing tests that changed

No test or assertion was removed and no time limit raised.

| Test | Change | Why |
|---|---|---|
| `card-consistency.test.ts`, `cards-flow.test.ts`, `program-detail.test.ts` | Their made-up cursors, such as `wallet-current.visits`, now hold a UUID | The API never writes such a cursor, and the app now refuses it. 39 tests failed for this reason alone until the data was corrected |

## On the emulator

The real app, the local API, a temporary database, and a proxy that alters chosen answers. Emulator started read-only.

| Run | Languages and sizes | Result |
|---|---|---|
| Program terms with `Asia/Beirut` and `America/Argentina/Buenos_Aires` | EN, AR; 411 × 914 and 360 × 640, text 1.0 and 1.5 | Whole, in order, inside the page |
| A reward's page names the other program, as collected | EN, AR; 411 × 914, and 360 × 640 with text 1.5 | Refused; both cards and the reward stay; *Try again* shows it correctly |
| *Show more* brings a malformed place | Same | Refused; *Try again* asks for the same page again and gets it |
| The real API refuses a place | Same | Sent **once**; warning with *Try again* under it, which reads the first page |
| A first page of an older API | Same | The next page is asked for without `view`, and arrives |
| *Refresh* at the end of the wallet, no answer (difference 22) | Same | Warning and *Try again* on screen; the warning goes after *Try again* |

The same scenes on the code of `379c6de`, for the before-pictures (411 × 914, both languages): the unrelated card left the wallet, and `wallet-currentX` was sent again at each *Try again* and refused each time. In that run the wallet's next read was delayed, because it puts the card back.

At 360 × 640 with text 1.5, the message after a failed *Show more* can start below the edge of the screen, so the customer scrolls a little to see it. It was so before; it is not the warning over old information, and was not changed.

**Repeated runs.** The *refused place* scene failed twice, and two *older API* results were discarded, because the script altered only one of the app's two or three first reads. Two scenes overlapped once and spoiled one result. One scene looked for a button below the edge. The scripts were corrected and the runs repeated; the app was not changed.

## Not verified

- iPhone, physical phones, and screen readers on a device (deferred by the owner).
- An installed build: Expo Go was used.
- The Maestro journeys were not run again; one was used to sign in.
- Independent verification: outstanding.
