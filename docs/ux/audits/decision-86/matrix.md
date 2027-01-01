# Matrix of Stage C8, Customer Home

17 states drawn by Astra, 7 that Astra did not draw and customers will meet, and 18 journeys, **before anything is built**. Back to the [record](README.md). [Full table](traceability-matrix.csv).

Function, look and what can be reused are counted apart. None says anything about the others.

## Figures

| Function on Home | 24 states | | 18 journeys | |
|---|---|---|---|---|
| Fully | 0 | 0.0% | 1 | 5.6% |
| Partially | 0 | 0.0% | 13 | 72.2% |
| Missing | 22 | 91.7% | 2 | 11.1% |
| Intentionally deferred | 2 | 8.3% | 2 | 11.1% |
| Unverified | 0 | 0.0% | 0 | 0.0% |
| Superseded | 0 | 0.0% | 0 | 0.0% |

*Partially*, for journeys: everything works, with the wallet where Home should be.

| Look, the 17 drawn states | |
|---|---|
| Exact, or with approved differences | 0 (0.0%) |
| No page in the app | 17 (100.0%) |

| Data for the 24 states today | | |
|---|---|---|
| Available | 15 | 62.5% |
| In part | 2 | 8.3% |
| Not available | 7 | 29.2% |

**If the [recommendations](owner-decisions.md) are approved,** C8 builds 17 of the 24 states (10 of the 17 drawn ones) and 15 journeys; one works already. 5 drawn states are left out on purpose, 2 states and 2 journeys wait for later work.

**Basis.** There is no Home to look at: every state is read in the source. Journeys called *partially* rest on the accepted records and tests of the stages that built them. Nothing was run again. Comparison of decision 63, Home beside the first page of the app at that time: [English](../decision-63/evidence/comparisons/home-home-en.png), [Arabic](../decision-63/evidence/comparisons/home-home-ar.png). The wallet as it is now: [decision 66](../decision-66/README.md).

## States

| No. | State | On Home | Data today | Where it is today | Missing | In C8 |
|---|---|---|---|---|---|---|
| S01 | Hello, Maya | Missing | Available | The wallet shows the cards and rewards | The page; the rule for the next reward; photograph, Discover and Scan purchase have no source | Built |
| S02 | Find your first card | Missing | Available | Empty page of the wallet | The page; its button leads to Discover | Built, without the button |
| S03 | One active card | Missing | Available | The same card in the wallet | The page | Built |
| S04 | Cards available | Intentionally deferred | Not available | No offers in the app | Discover | Deferred |
| S05 | No offers nearby | Intentionally deferred | Not available | No offers in the app | Discover | Deferred |
| S06 | One coffee away | Missing | Available | Said on the page of the program | The page | Built |
| S07 | Two rewards ready | Missing | Available | Rewards listed in the wallet | The page; every page of the wallet has to be read | Built |
| S08 | Pickup ends today | Missing | Available | Deadline on the reward and in the wallet | The page; order by deadline | Built |
| S09 | One pending claim | Missing | Not available | Only in the browser that scanned it | No list of a customer’s open claims | Left out, if approved |
| S10 | Payment pending | Missing | Not available | Only in the browser that scanned it | The same | Left out, if approved |
| S11 | Three stamps added | Missing | Available | History, one touch away | One more request at every start; a rule for how long it stays | Left out, if approved |
| S12 | No eligible card | Missing | Not available | Only on the website, after scanning | The app does not learn of it | Left out, if approved |
| S13 | Earning paused | Missing | In part | Said on the page of the program | Not in the wallet’s answer | Built for the card shown |
| S14 | One card ended | Missing | Available | Past programs | One more request; nothing says whether the customer saw it | Left out, if approved |
| S15 | Last updated at 10:15 | Missing | In part | The wallet keeps its cards under a warning | After a restart nothing is there | Built, while the app runs |
| S16 | Loading your progress | Missing | Available | The wallet has it | The page | Built |
| S17 | Refresh unavailable | Missing | Available | The wallet has it | The page | Built |
| S18 | New notices (not drawn) | Missing | Not available | None | Migration, two fields, one address, the mark | Built |
| S19 | A question about a handover (not drawn) | Missing | Available | On the reward and in the wallet | Its place on Home | Built |
| S20 | A paused reward (not drawn) | Missing | Available | On the reward and in the wallet | Its place on Home | Built |
| S21 | More cards than one page (not drawn) | Missing | Available | The wallet loads 20 and offers more | Reading on to the end | Built |
| S22 | The notices could not be read (not drawn) | Missing | Not available | None | Part of the mark | Built |
| S23 | No name known (not drawn) | Missing | Available | Profile leaves the name out | The greeting | Built |
| S24 | A deadline passes while Home is open (not drawn) | Missing | Available | Checked by the page of a reward and its code | Home reads again when it comes to the front and at the deadline | Built |

## Journeys

| No. | Journey | Today | Status | Missing |
|---|---|---|---|---|
| J01 | First sign-in of a new customer | Lands on the empty wallet | Partially | Home as first page |
| J02 | Returning customer signs in | Lands on the wallet | Partially | Home as first page |
| J03 | The app starts again with a stored session | Lands on the wallet | Partially | Home as first page |
| J04 | Back from the background | The page in front is read again | Partially | Home in the same rule |
| J05 | Home, a card, Back | Works from the wallet; Back returns to its place | Partially | Home as origin |
| J06 | Home, a ready reward, its code, Back | Works from the wallet | Partially | Home as origin |
| J07 | Home, history, Back | Works from the wallet and Profile | Partially | Home as origin |
| J08 | Home, new notices, Back; the mark is gone | None | Missing | All of it |
| J09 | Wallet or Profile, Back to the first page, Back leaves the app | The first page is the wallet | Partially | Home as first page |
| J10 | Profile, notices, what one opens, Back | Works | Fully | Nothing |
| J11 | The language is changed | Texts change, nothing is lost or sent | Partially | Home in the same rule |
| J12 | The session ends by itself, sign in again | The reason is said; then the wallet | Partially | Home as first page |
| J13 | Sign out; another customer signs in | Nothing of the first is kept | Partially | Home and the mark in the same rule |
| J14 | An unanswered operation, then another page | Kept for its reward or report until settled | Partially | Checked from Home too |
| J15 | A refresh fails, then succeeds | The wallet keeps its cards under a warning | Partially | Home in the same rule; each part on its own |
| J16 | Home, Discover | No Discover | Intentionally deferred | Checkpoint 4 |
| J17 | Home, Scan purchase | The phone’s own camera and the website | Intentionally deferred | In-app scanning (decisions 41 and 51) |
| J18 | Notices read on another device; the mark goes here too | None | Missing | All of it |
