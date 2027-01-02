# Matrix of Stage C8 after decision 87

The 24 states and 18 journeys of [decision 86](../decision-86/matrix.md), counted the same way. That count stays as it was. Back to the [record](README.md). [Full table](traceability-matrix.csv).

Function and look are counted apart. Neither says anything about the other.

## Figures

| Function | Decision 86 | Decision 87 |
|---|---|---|
| States that work | 0 of 24 | **17 of 24** |
| Drawn states left out by the owner (C8-D05) | | 5 of 24 |
| Deferred with Discover | 2 of 24 | 2 of 24 |
| Journeys that work | 1 of 18 | **16 of 18** |
| Journeys deferred | 2 of 18 | 2 of 18 |

**How it is known.** Of the 17 states, 11 were seen on the Android emulator, four of them with an answer altered, delayed or failed on purpose; 6 are held by tests only. Of the 16 journeys, 12 were seen on the emulator, some with their last step held by tests; 4 are held by tests only.

| Look, the 17 drawn states | |
|---|---|
| Exactly as drawn | 0 |
| On Home, with [approved differences](look.md), one of them for now | 10 |
| No page in the app: left out or deferred | 7 |

## States that work

| No. | State | Function | Evidence | Now |
|---|---|---|---|---|
| S01 | Hello, Maya | Works | Seen on the emulator [picture](evidence/android/main-411-en.png) | Greeting, attention, next reward, wallet |
| S02 | Find your first card | Works | Seen on the emulator [picture](evidence/android/empty-411-en.png) | The approved sentence; no button |
| S03 | One active card | Works | Tests only | The same page as S06, seen there with three cards |
| S06 | One coffee away | Works | Seen on the emulator [picture](evidence/android/near-411-en.png) | The card with the note One stamp left |
| S07 | Two rewards ready | Works | Seen on the emulator [picture](evidence/android/main-411-en.png) | A row for each, earliest deadline first |
| S08 | Pickup ends today | Works | Seen on the emulator [picture](evidence/android/main-411-en.png) | Said on the row, by the day where the program is |
| S13 | Earning paused | Works | Seen on the emulator, answer simulated [picture](evidence/android/paused-411-en.png) | Progress without an invitation, blue note |
| S15 | Last updated at 10:15 | Works | Seen on the emulator, answer simulated [picture](evidence/android/stale-411-en.png) | Data stay, with the time of the last good read; since [87A](README.md#7-decision-87a-three-corrections-and-the-approvals) nothing is called next meanwhile, which tests hold and the picture does not show yet; gone after a restart |
| S16 | Loading your progress | Works | Seen on the emulator, answer simulated [picture](evidence/android/loading-411-en.png) | Neither empty nor new meanwhile |
| S17 | Refresh unavailable | Works | Seen on the emulator, answer simulated [picture](evidence/android/failed-411-en.png) | An error with Try again |
| S18 | New notices (not drawn) | Works | Seen on the emulator [picture](evidence/android/main-411-en.png) | A dot on the bell, said in words |
| S19 | A question about a handover (not drawn) | Works | Seen on the emulator [picture](evidence/android/main-411-en.png) | First of all; opens the page with the question |
| S20 | A paused reward (not drawn) | Works | Tests only | After ready and reported rewards, with its state |
| S21 | More cards than one page (not drawn) | Works | Tests only | Up to four pages of 50; beyond that nothing is called next. Requests and time measured |
| S22 | The notices could not be read (not drawn) | Works | Tests only | The cards stay; the mark keeps what it knew and claims nothing. The same for the list itself: seen |
| S23 | No name known (not drawn) | Works | Tests only | Hello |
| S24 | A deadline passes while Home is open (not drawn) | Works | Tests only | Asked once when it passes; the reward goes |

## Left out and deferred

| No. | State | | Why | Where the customer finds it |
|---|---|---|---|---|
| S09 | One pending claim | Left out | The app does not know it | Nowhere in the app: **to be assessed before a pilot** |
| S10 | Payment pending | Left out | The same | Nowhere in the app: **to be assessed before a pilot** |
| S11 | Three stamps added | Left out | One more request at every start | The card, and the history |
| S12 | No eligible card | Left out | Only the browser that scanned knows it | On the website: **to be assessed before a pilot** |
| S14 | One card ended | Left out | One more request; nobody knows whether it was seen | *Past programs* in the wallet |
| S04, S05 | Cards available, No offers nearby | Deferred | They need Discover | Checkpoint 4 |

## Journeys

| No. | Journey | Status | Evidence |
|---|---|---|---|
| J01 | First sign-in of a new customer | Works | Seen on the emulator |
| J02 | Returning customer signs in | Works | Seen on the emulator |
| J03 | The app starts again with a stored session | Works | Seen on the emulator |
| J04 | Back from the background | Works | Tests only |
| J05 | Home, a card, Back | Works | Seen on the emulator |
| J06 | Home, a ready reward, its code, Back | Works | Seen on the emulator up to the reward; its code by tests |
| J07 | Home, history, Back | Works | Seen on the emulator |
| J08 | Home, new notices, Back; the mark is gone | Works | Seen on the emulator |
| J09 | Wallet or Profile, Back to the first page, Back leaves the app | Works | Seen on the emulator; leaving the app by tests |
| J10 | Profile, notices, what one opens, Back | Works | Seen on the emulator |
| J11 | The language is changed | Works | Seen on the emulator |
| J12 | The session ends by itself, sign in again | Works | Tests only |
| J13 | Sign out; another customer signs in | Works | Seen on the emulator; that nothing stays by tests |
| J14 | An unanswered operation, then another page | Works | Tests only |
| J15 | A refresh fails, then succeeds | Works | Seen on the emulator for the failure; the recovery by tests |
| J16 | Home, Discover | Deferred | Not built |
| J17 | Home, Scan purchase | Deferred | Not built |
| J18 | Notices read on another device; the mark goes here too | Works | Tests only, on PostgreSQL and in the flow |
