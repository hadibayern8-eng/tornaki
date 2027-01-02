# Decision 87 · Stage C8: Customer Home

The app opens on **Home**: what needs the customer first, then the next reward, then the way to everything else. A dot on the bell says that there are new notices.

**State (January 2, 2027):** Decision 86, Stage C7.2 and **Stage C7 are accepted and closed for development**. [Decision 87A](#7-decision-87a-three-corrections-and-the-approvals) approved the words and the look of Stage C8 and corrected what the independent verification found. Both decisions, Stage C8 and **[Stage C](stage-c.md) are accepted and closed for development only** by [decision 88](../decision-88/README.md#1-accepted). Stages D, E and F, Discover, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was accepted, decided and built, tests, loading, limits, what the owner is asked |
| [Matrix](matrix.md) | The 24 states and 18 journeys of Home; [the full table](traceability-matrix.csv) |
| [Words](words.md) | Every new text in both languages, approved for development |
| [Look](look.md) | The differences from Astra, approved; one of them for now |
| [Stage C together](stage-c.md) | C1 to C8, closed: done, approved, deferred, unverified, before a pilot and production |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards.** Beside Astra: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · failures, loading and a paused program: [English](evidence/comparisons/more-411-en.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · [the deadline of a ready reward, before and after 87A](evidence/comparisons/deadline-411.png)

## 1. Decision 86, accepted

Evidence: [CI run 53218229014](https://github.com/hadibayern8-eng/tornaki/actions/runs/53218229014) on `3650f29`, all nine mandatory jobs green, 7,965 tests passed (6,017 unit, 730 component, 1,044 PostgreSQL, 174 browser), 106 skipped as documented. What C7 left for a pilot [stays required](../decision-86/README.md#3-stage-c7-closed-for-development).

**C7-R11 is closed.** When the report that comes back has the customer's reward, shop and words, the app always says *Your report is on file. Reference: …* (*بلاغك مسجّل. الرقم المرجعي: …*). It no longer guesses whether this very request created it, which the phone cannot know after a silent repetition. The sentence *Report … sent* is gone. A different report after a lost answer, and a report that existed before, keep their sentences. Keys, requests, the prevention of doubles and the server are unchanged.

## 2. What was decided and built

| | Decision | Built |
|---|---|---|
| D01 | One Home that adapts | One page; the situations Astra draws apart can stand on it together |
| D02 | *Your next reward* is the card nearest to its own target | Shares compared exactly, never rounded, never stamps with points. Equal: the program that ends first, then a fixed order. Without a full picture of the cards it says *Your progress* instead |
| D03 | At most three rewards | A question about a handover, ready ones by deadline, reported ones, paused ones. Expired and collected ones never. More of them: the wallet's row says so |
| D04 | No camera, no Discover | The approved sentence for an empty Home, only when the server really answered that there is no card |
| D05 | Five drawn states left out | Recorded in the [matrix](matrix.md#left-out-and-deferred) with the question for a pilot |
| D06 | A bell beside the clock | A dot without a number; its label says *You have new ones* |
| D07 | The displayed list counts as seen | Only when the list is on screen; its whole snapshot, also below the first page. A failed read or a failed report clears nothing |
| D08 | One migration, two counters | [Data and API](../../../architecture/data-api.md#notices-not-seen-yet-decision-87) |
| D09 | Home, Wallet, Profile | *Notices* left the bar as the last step, after both ways were seen working on the emulator in both languages |
| D10 | Nothing kept after a restart | Data stay while the app runs, marked with the time of the last good read; sign-out clears them |
| D11 | Before a pilot | [Release readiness](../../../delivery/release-readiness.md) |

**Structure.** [`src/home/`](../../../../apps/mobile/src/home/): `home-content.ts` decides what is shown, `home-reader.ts` when something is asked, the rest draws. [`notice-mark.ts`](../../../../apps/mobile/src/notices/notice-mark.ts) keeps the mark. The cards stay in `customer-flow.ts`, which Home and the wallet share; no ranking and no layout went in there.

**A paused program** is never advertised: the wallet's answer does not say whether a card can earn now, so Home asks the program of the one card it shows. If that fails, the progress stays and the app says that it could not check.

**Not changed:** sign-in and sessions, ledger, checkout, earning and collecting, marketing consent, existing keys, packages, native settings, workflows, website, the staff's screens.

## 3. What Home asks, and how long it takes

Cards and the mark are asked together, then the one program. Nothing is asked by a timer. Home is read again when the app comes back to the front, on *Refresh*, after something was recorded, and when a shown deadline passes.

Measured once on this computer: the app's own flow and the real services on a real PostgreSQL 17 with synthetic cards, seven runs each, **without a network**. They compare wallet sizes; they are no promise for a phone.

| Current cards | Requests | Cards first shown | Complete, median | Slowest | Data |
|---|---|---|---|---|---|
| 0 | 2 | 8 ms | 11 ms | 60 ms | 0.1 KB |
| 1 | 3 | 7 ms | 23 ms | 26 ms | 1.4 KB |
| 20 | 3 | 12 ms | 25 ms | 26 ms | 11.6 KB |
| 50 | 3 | 18 ms | 32 ms | 57 ms | 28 KB |
| 51 | 4 | 16 ms | 38 ms | 42 ms | 29 KB |
| 200 | 6 | 18 ms | 90 ms | 113 ms | 112 KB |
| 260 | 6; stops at 200 cards | 18 ms | 93 ms | 99 ms | 113 KB |

On a slow connection what counts is the number of waits one after another: two for up to 50 cards, five for 200. Rewards of the first page stand on Home after the first wait. Above 200 cards Home calls nothing *next*, claims no total and leads to the wallet, which goes on from there.

## 4. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). No complete suite ran on this computer. The full regression of the pushed commit runs on GitHub and is reported to the owner.

| Check | Result |
|---|---|
| PostgreSQL: the migration and its rules (9, new), the counters with the real worker and staged races (11, new) | Passed |
| PostgreSQL: schema lists of every earlier migration, notices, API start, identity history, phase 05 schema and races. **Broader, because the schema and a trigger on a shared table changed** | Passed |
| Unit: rules of Home and its reading (new), and every flow that starts on, or returns to, the first page | Passed |
| Component: Home (22, new), cards, navigation, Profile, notices, reports, rewards, history, recovery of operations | Passed |
| The new address over HTTP: signed out 401; missing, negative, broken, text, extra or impossible number 400; older number 200 without going back | As listed |
| Types, lint, format, documentation links | Successful |
| Emulator, new journeys: [English](../../../../apps/mobile/e2e/phase06/home-p87.yaml), [Arabic](../../../../apps/mobile/e2e/phase06/home-p87-ar.yaml) | Passed |
| Emulator, existing journeys: Back on every screen (decision 65), Profile (73), reports in English (85) | Passed |
| Emulator, by script: the report that the list was seen fails, then the list itself fails; the mark stays both times and goes after the next display | As decided |

**Older Maestro journeys.** All 41 files that name the wallet or its cards were read. The shared sign-in now opens the wallet from Home, so journeys that begin there keep their steps. 43 older files changed: most only accept Home as the first page; seven have other ways to the notices or other Back targets; three follow C7-R11. **Three of the changed journeys ran**, with the sign-in and sign-out they share; the others did not.

**Two faults found by these journeys and corrected:** coming back from the wallet, Home stood at its top and not where it was left; and a covered Home was still visible to the device's tools, so a tool could press the wrong row. **Repeated** for that reason: the component tests of cards, navigation, notices and Home, and the English journey.

**Real in the pictures and journeys:** the app, the local server with its worker's rules, and the database. **Simulated:** sign-in provider, customers, shop and purchases; failed, slow or altered answers, by a local proxy; one program's end moved to today in the test database.

## 5. Limits

- Not observed: iPhone, physical phones, installed builds, screen readers, two real phones of one customer. The mark on two devices is held by database and flow tests.
- The Arabic was not read by a native reader.
- The website shows notices and does not report them as seen: a customer who reads them there still has the dot in the app.
- Android's Back from Profile, and a choice in the bar, open an area at its top, as before.
- More than 50 and more than 200 cards are held by tests and the measurement, not by pictures.

## 6. What the owner is asked

The words and the look are [answered](#7-decision-87a-three-corrections-and-the-approvals). C8 and [Stage C](stage-c.md) are accepted for development by [decision 88](../decision-88/README.md). Nothing is open here.

## 7. Decision 87A: three corrections and the approvals

Authorized by the owner on January 2, 2027, on `ee293bb`. **Implemented; accepted for development by [decision 88](../decision-88/README.md).**

**Approved for development:** the remaining 21 [texts](words.md), so all 22, and the [differences](look.md) 5 to 11; number 6 only until there are licensed photographs, number 8 with C8-03 below. The Arabic still has to be read by a native reader before a pilot.

| | What was wrong, seen first on `ee293bb` | Now |
|---|---|---|
| C8-01 | A place to go on from that the server refused, or that led back twice, is dropped. Home took the missing place for the end of the wallet and said *Your next reward* over some of the cards. The same after a failed refresh. And a later page read under that warning took the warning away | Only a wallet read to its end, without a failure since, names the next card. Otherwise *Your progress*, and the warning stays until the cards are read from the newest one. Nothing more is asked than before |
| C8-02 | An answer without any notice that said three had arrived was shown as an empty list, and reported as seen: the mark went | The numbers are judged with their page. An answer that cannot be true is a failed read: what is shown stays, the mark stays, nothing is reported |
| C8-03 | The deadline of a ready reward was Muted on Apricot, 3.71:1 | Ink, 8.73:1; 13.69:1 while pressed; 7.45:1 on the darker surface Android draws for the focus. Rows of every other kind keep their colors |

**What C8-02 refuses.** The server reads the numbers and the page at one moment, counts every notice once and never removes one. So these cannot be:

- fewer arrived than the notices on the page, those above it, or those the app already shows;
- another page promised when all that arrived are there;
- a first page, with none after it, that does not hold all that arrived;
- one number without the other, a number that is none, or more seen than arrived.

A later page is not compared for equality: notices may have arrived since. An API without the numbers works as before. What *seen* means is unchanged: 20 of 30 on the first page count as 30.

**Where.** `home-content.ts` decides completeness; `counters.ts` in `packages/domain` holds the rule of the numbers and `answers.ts` applies it; `paged-list.ts` only says where a page stands; `ListRow.tsx` has the color. `customer-flow.ts` changed in one place, the warning under a later page. No change of the server, database, API, packages, native settings, workflows or website.

**Tests.** The new cases were run on the unchanged code first and failed there. Then, targeted: rules and reading of Home, notices, lists, cards, history, reports, rewards and navigation; their component tests in both languages; the texts of every kind of row. **On PostgreSQL, two files only,** because the new rule rests on what the real server guarantees: the app's own check accepts its pages of 1, 4, 20 and 50 notices. **On the emulator, one thing only:** the ready reward in both languages, also pressed and focused. Everything else is left to the full regression on GitHub, reported to the owner.

**For Stage E:** of the 43 older Maestro files that decision 87 changed, those that did not run then [still have to](../decision-63/implementation-plan.md#e--final-check).
