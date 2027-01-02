# Decision 87 · Stage C8: Customer Home

The app opens on **Home**: what needs the customer first, then the next reward, then the way to everything else. A dot on the bell says that there are new notices.

**State (January 2, 2027):** Decision 86, Stage C7.2 and **Stage C7 are accepted and closed for development**. Stage C8 is **implemented and not accepted**. It waits for the independent verification and the owner; Stage C stays open. Stages D, E and F, Discover, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was accepted, decided and built, tests, loading, limits, what the owner is asked |
| [Matrix](matrix.md) | The 24 states and 18 journeys of Home; [the full table](traceability-matrix.csv) |
| [Words](words.md) | Every new text in both languages, for approval |
| [Look](look.md) | The differences from Astra, for approval |
| [Stage C together](stage-c.md) | C1 to C8: done, approved, awaiting approval, deferred, unverified, before a pilot |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards.** Beside Astra: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · failures, loading and a paused program: [English](evidence/comparisons/more-411-en.png) · [small phone, large text](evidence/comparisons/small-360x15.png)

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

1. The [words](words.md) of Home.
2. The [look](look.md): eleven points.
3. Whether C8 is accepted for development, after the independent verification; then whether [Stage C](stage-c.md) is closed.
