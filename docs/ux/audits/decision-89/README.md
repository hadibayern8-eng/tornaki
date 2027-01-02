# Decision 89 · Stage D1, from the shop to the purchase QR

The cashier's pages up to the purchase QR: shop, programs, entry, review, QR, and what happens when the customer does not scan.

**State (January 2, 2027): implemented, not accepted.** It waits for the independent verification and the owner. D2, D3, stages E and F, Discover, phase 06 checkpoint 4 and OPS-DB-01 are on hold. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was decided, corrected, protected, tested, and what remains |
| [Matrix](matrix.md) | 71 states and journeys, before and now; [the full table](traceability-matrix.csv) |
| [Words](words.md) | 44 new texts, English and Arabic, **for approval** |
| [Look](look.md) | 15 differences from Astra, ten of them **for approval** |
| [Index of pictures](evidence/index.csv) | Emulator pictures; the codes in them are covered |

## 1. Decided

| | The owner's answer | In D1 |
|---|---|---|
| Decision 88 | Accepted as the assessment of Stage D | — |
| D01 | The review may show what a purchase can earn, from the existing read-only address; the server decides | Built |
| D03 | The cashier may go on when the customer does not scan, without an untrue reason | Built |
| D04 | The seven adaptations R01 to R07 | R01 and R04; R03 as far as the review goes: it shows the offer, never a total of the till. R02, R05, R06 and R07 belong to D2 |
| D09 | No page *Select a program* | Built |
| D07 | A manager never decides about their own purchase or reward | **Policy only** ([business flow](../../../product/business-flow.md), revision R35). A server-side assignment of its own, before D3 and before a pilot |

## 2. Corrected

| | Before | Now | Shown by |
|---|---|---|---|
| F01 | *Verify reward* only on a program's tile | One for the shop, always in view | [Below](#f01) |
| F02 | The cashier tapped *Done* after every sale | The till returns by itself once the server confirms the scan, and names the sale | [`till-flow.test.ts`](../../../../apps/mobile/test/till-flow.test.ts), emulator |
| F03 | *Earns 2* beside an offer that gives nothing | The review and the QR say that it earns nothing | Both kinds of offer on PostgreSQL: credit 2 and none |
| F05 | Programs were read once | Read again on return to the app, on request and after a refusal, never during a sale | [`cashier-flow.test.ts`](../../../../apps/mobile/test/cashier-flow.test.ts) |
| F06 | Only *Void*, with an untrue reason | *Customer won't scan* and *Next customer* | [Below](#f06) |
| F08 | The receipt was always called optional | Optional, *needed before you confirm the payment*, or *may be needed* for a kind of offer the app does not know. No new duty | `till.test.tsx` |
| F09 | The expected credit stood beside the QR only | A review before it, with reasons and the customer's choice | [`till.int.test.ts`](../../../../apps/mobile/test/till.int.test.ts) |
| F13 | *Renewal being checked* was ignored | Said above the programs; what can be sold follows the server | `till.test.tsx` |
| F19 | QR of 185 dp | **259 dp** at 411 × 914 dp, 315 dp with its white edge, measured in the picture. On the small phone with large text 222 dp, wholly in view | Emulator |
| F20, in part | `CheckoutScreen.tsx`: 694 lines | 419; the new pages in [`till/`](../../../../apps/mobile/src/till/), the largest 268 | — |
| MDA-011, 031, 032, 033 | Plain forms | Bar with shop and role, compact tiles, one program first, review | [Matrix](matrix.md) |

### F01

Written as a failing test first, then corrected. On PostgreSQL:

- **No program at the shop:** every program is over, the server sends no tile, and a reward with a later deadline is verified, handed over and confirmed by the customer.
- **Paused plan:** no program can be used, and the reward is still collected.
- The app names no program when it sends a code, and never assumed one. Without a common time zone of the programs, a deadline is shown in the phone's zone **with its name**, not silently in UTC. The zone of the reward's own program remains F04 (D2).

### F06

**What the server records after *Customer won't scan*:** the sale's status is `editing`, without a void reason. Its audit trail is `sale.created`, `sale.edited`. There is no payment, no credit and no offer use. The old QR is refused.

| Question | Answer, from PostgreSQL |
|---|---|
| Can the receipt be used again? | Yes, the same bill can be entered for a customer who scans |
| Is it in the manager's shift close? | No. Nothing is open about it |
| Can it be opened again? | Yes, with *Open sale*, until the next one ends. It then gets a fresh QR and is credited once |
| The customer scans at the same moment? | Exactly one wins, decided by the server; six rounds. The app says which |
| The answer is lost? | The page is held. The same request is sent again with the same key: one edit |

The app first asks the server to end the QR and leaves only after the answer. The phone's own countdown is never enough.

## 3. What a preview may do

It asks `POST /v1/shops/{shopId}/program-selection`, which existed, and writes nothing: six tables were counted before and after. It is shown only when it answers exactly what was entered. Programs that were not entered, credits that do not fit their inputs, or the same program as credited and excluded make it unusable. A late answer for older details is dropped. **Without a preview the QR can still be generated.**

Before the QR it always says *can earn*.

## 4. What still protects a sale

| | Kept by |
|---|---|
| One sale for one *Generate QR*, also when pressed twice or when its answer is lost | The same key until a definite answer; the page is held |
| Edit ends the QR before anything can be changed | Server; the app shows the form only after its answer |
| No automatic return with an offer, an open payment, an unanswered command, a sale from a list or from shift close | `till-flow.test.ts` |
| Answers of another shop, person or older request | Dropped; one checkout for each shop shown |
| Payment, void, parking, collection, settlement, ledger, rights | **No change.** No server code, migration, contract, dependency or workflow was touched |

The recovery tests of decisions 65A to 65D ran before the first change and after the last. Where they changed, they follow the new pages (the review between entry and QR, the return by itself); what they demand is the same or more.

## 5. Tests

Targeted, as [decision 75B](../../../testing/test-strategy.md#local-testing-policy) asks. The change touches the sale, so the recovery tests of decisions 65A to 65D ran too. One complete suite ran on this computer: all 781 component tests, because the staff frame is shared and the first CI run had stopped before them. GitHub Actions runs the full regression on the pushed commit, and its result is in the completion report, not here.

| Kind | What ran | Result |
|---|---|---|
| Unit | The readers of a preview and of the tiles, the sale and the till in the app, wording in both languages | Passed |
| Component | The new pages, `CheckoutScreen`, `CashierTiles`, navigation, recovery of unanswered commands, sign-in and shared parts | Passed |
| PostgreSQL, the app against the real API | The till (11), recovery and unusable answers of decisions 65A to 65D | Passed |
| Android emulator, new journeys | `till-p89` in English and Arabic, each at 411 × 914 and at 360 × 640 with text 1.5 | 4 of 4 passed |
| Android emulator, older journeys | 65A in English and Arabic, 65B in English, *Back on every inner screen*, the collection of phase 05 | 5 of 5 passed |
| Types, lint, format | Only what changed and its readers | Passed |

**Older journey files.** 40 follow the new names of the till, most of them only in the shared line that recognises the first page. Eight of them ran in the five journeys above. **The other 32 did not run**; among them three use the till itself: `recovery-p65b-ar`, `cashier-confirmed`, `cashier-expiry-ar`.

**Expectations changed on purpose.** Eight checks of decision 65D waited for *Done* after a scan. They now expect the return by itself, with the same protection: an older answer never brings the sale back.

**Runs that failed first.**

| | Cause | Correction |
|---|---|---|
| English journey, once | *Review purchase* far down with six programs | **The app:** the next step stays in view |
| Arabic journey, twice | The test typed `7.50` (Arabic takes `7,50`); the app was restarted in Arabic | The test |
| Small phone, three times | Fields below the screen | The test scrolls |
| Small phone, the QR's lower edge below the screen | Large text pushed it down | **The app:** smaller QR, reference under it |
| 65A, once | Android resends a request by itself when a used connection is reset, so the lost answer was never lost. One sale was recorded | The test proxy gives every request its own connection |
| First CI run, one unit check | `sign-in-flow.test.ts` lists the effects of `CashierTiles.tsx`; two changed on purpose, so that a refresh never ends a sale. This check was missed in the local selection | The list; its rule, no effect depends on the language, is unchanged |

**Pictures:** 84, in both languages and sizes ([index](evidence/index.csv)). Answers were delayed, failed or altered by a local proxy, or a state was set in the local database, where the index says so. The payload of every QR is covered.

**Not verified:** a real camera. The emulator cannot scan; `scan-proxy.mjs` opens the link in the customer's place.

## 6. What remains

| | |
|---|---|
| **Before a pilot** | Recovery of open sales after a restart (F11). An unscanned sale that was left is in no list, by design of today's server: after the next sale, or a restart, the app cannot open it. It earns nothing |
| | The rule on a manager's own purchases, on the server (D07) |
| | A real camera reading the QR on real phones, iPhone, TalkBack and VoiceOver, a native reader of the Arabic |
| D2 | Payment, offers, parking, void, shift close, collection keep their earlier look; F04, F07, F10, F12, F14, F15, F16; R02, R05, R06, R07 |
| D3 | Account page, own cards |
| Small | Arabic amounts are typed with a comma (`7,50`), as decided in decision 32. A point is refused, and the sentence speaks of digits, not of the comma |
| | The preview does not know offers. With an offer that gives loyalty it shows the ordinary credit |
| | The status of a program can change between the review and the QR: then the server refuses, and the programs are read again |
