# Decision 82 · Stage C6: the customer's history

Every purchase, return, correction, reward and report in the app now opens and says what was recorded, in the words, numbers and terms of its time. The six faults of the [assessment](../decision-81/README.md) are corrected.

**State (January 1, 2027):** Decision 81 is **accepted.** Stage C6 is implemented, corrected by decisions [82A](decision-82a.md), [82B](decision-82b.md) and [82C](decision-82c.md), and **accepted and closed for development by [decision 83](../decision-83/README.md) at `5f6baba`.** C7 is assessed there, its implementation not authorized. C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was decided and built, tests, limits, what the owner is asked |
| [Decision 82A](decision-82a.md) | The four findings of the review, their corrections, the owner's approvals, the coverage counted again. Accepted by 82B |
| [Decision 82B](decision-82b.md) | Changes, rewards and reviews that contradict themselves; why a payment is never dated before its claim; the last approvals. Accepted by 82C |
| [Decision 82C](decision-82c.md) | Several rewards touched by one change, each opened from its own program; no reward under two programs. Accepted by 83 |
| [Corrections and risks](findings.md) | F01 to F06 and R01 to R09: before, now, and what holds them |
| [Records, server and data](data.md) | The eight kinds, the two addresses, what was true then, what is not kept, speed |
| [Coverage](coverage.md) | 34 states and 13 journeys, before and now; [the full table](traceability-matrix.csv) |
| [Words](words.md) | 76 texts in both languages, **approved for development by 82A and 82B** |
| [Astra](astra.md) | Every difference; **all twelve approved for development: eleven by 82A, one by 83** |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards.** Astra and the app: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · [before and after the corrections](evidence/comparisons/findings-411.png) · [several rewards (82C)](evidence/comparisons/several-rewards.png)

## 1. What the owner decided

| | Decision | Built |
|---|---|---|
| D01 | One row for each purchase: waiting for payment, completed or cancelled | Yes |
| D02 | All eight kinds open; the existing pages of rewards and reports are used; Back returns to the same place | Yes |
| D03 | *Amount entered by the shop*, only if it was entered | Yes |
| D04 | The shop's time; for an earned reward the program's; the zone is named | Yes |
| D05 | Return or correction: part or whole, number, balance, reason, time, purchase, earlier return, reward | Yes |
| D06 | The original terms on a page of their own | Yes |
| D07 | The server extended for reading only; no migration, dependency or native change | Yes |
| D08 | *Your history* · سجلّك; all texts submitted | Yes; approved for development by 82A |
| D09 | A clock on Profile, which completes decision 73; no *Claim outage receipt* | Yes |
| D10 | The page of a change now; **the way from a notice, and the notice that calls a correction a return, in C7** | Its part of C6 |
| D11 | Today's shop name in the list, the earlier one on the receipt | Yes |
| D12 | **Before a pilot:** a native reader for the Arabic, real devices, and ten real purchases compared with their paper receipts | Recorded, not done |

Decision 81 is accepted with its assessment and the closure of C5. Every earlier requirement before a pilot or production stays.

## 2. How it is built

| Part | Responsibility |
|---|---|
| [`apps/mobile/src/history/`](../../../../apps/mobile/src/history/HistoryPages.tsx) | [`history-flow.ts`](../../../../apps/mobile/src/history/history-flow.ts) alone owns the list, the open purchase and the pages before it. [`history-text.ts`](../../../../apps/mobile/src/history/history-text.ts) makes the words. The screens show and ask |
| [`packages/domain/src/history/`](../../../../packages/domain/src/history/answers.ts) | Checks both answers of the server before the app believes them |
| [`purchase-record.ts`](../../../../apps/api/src/wallet/purchase-record.ts) | Reads one purchase; `wallet.service.ts` the list |
| `customer-flow.ts`, `CustomerHome.tsx` | The history was taken out of both; they keep where the customer came from |
| `customer-ui.ts` | Words and formats of a customer's page, moved out of `customer-page.tsx` so that they can be tested without the phone's parts |

- **A late answer changes nothing** if the page, the visit or the person is no longer the same. Signing out and an ended session clear everything.
- **The app calculates no balance.** It shows the server's numbers, or none.
- An open purchase whose reading fails stays, with a warning that it may be old.

## 3. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). No complete suite ran on this computer. PostgreSQL ran for the two history suites only, because the change concerns whose data is read and the ledger's numbers. The full regression of the pushed commit runs on GitHub and is reported to the owner.

| Check | Result |
|---|---|
| The six faults and risks on the **unchanged** code | Six of six checks of the flow failed; on the server 10 of 28 records were reached |
| PostgreSQL, own disposable containers: the new suite, and the existing one of the histories **unchanged** | 14 and 18 passed |
| Unit: answers, flow, texts (new); 13 existing files that use what was moved | 123 and 990 passed |
| Component: the history (new), Profile, navigation, rewards, cards | 221 passed |
| Types, lint, format, documentation links, index of pictures | Successful |
| Maestro on the Android emulator, new: [English](../../../../apps/mobile/e2e/phase06/history-p82.yaml), [Arabic](../../../../apps/mobile/e2e/phase06/history-p82-ar.yaml) | Both passed at 411 × 914 with normal text and at 360 × 640 with text size 1.5: 12 steps with a picture each. The first attempts failed in the journey, not in the app: it expected fewer steps back than there are, and touched a row of a page underneath. Three of its checks were made exact after the runs at 411 × 914, which were not repeated |

**Existing tests that expect something else now**

| Test | Before | Now | Why |
|---|---|---|---|
| `navigation.test.tsx`, `rewards.test.tsx` | The page is called *History* | *Your history* | D08 |
| `profile.test.tsx` | The first button is *Account access* | The clock | D09 |
| Three Maestro journeys of phases 05 and 06 | *Purchase at …* | *Purchase receipt* | D08. Changed in one line each and not run again then. [Decision 82A](decision-82a.md#6-tests) gave them back the name of the shop and ran them |

**Real in the pictures and journeys:** the app, the local server and its database. **Simulated:** the sign-in provider, customers, shops and purchases, and the failed read, made by a local proxy.

## 4. Seen while testing

The API process ended when its database was removed from under it (`terminating connection due to administrator command`, not caught). This is how it was before this stage and outside it. It belongs to the preparation of operations.

## 5. Limits

- Not observed: iPhone, physical phones, installed builds, screen readers.
- The earlier time zone of a shop, and its name at an outage purchase, are not stored ([data](data.md#4-what-was-true-then-and-what-is-not-kept)).
- Purchases, returns and corrections of all test data are synthetic. No real receipt was compared.
- In a row *Purchase receipt* is the title also of a waiting or cancelled purchase; its state stands below.
- A manager's reason is shown as written, in the manager's language.

## 6. Kept for later

| Subject | Where |
|---|---|
| The way from a notice to its change; the wording of the notice of a correction | C7 (D10) |
| The form for a receipt after an outage; rows that wait for the manager | Not planned here (D09) |
| The website's history | Not in this stage. It receives the new fields and does not show them |
| Search, filter, sharing, printing | Not authorized |

## 7. Questions for the owner

Decision 82A approved the [74 texts](words.md), two of them replaced, and the [eleven visual differences](astra.md#approved-by-decision-82a) for development. Decision 82B approved the two texts added since. [Decision 83](../decision-83/README.md) approved the [visual difference 12](astra.md#approved-by-decision-83) and **accepted Stage C6 for development. Nothing is open here.** The Arabic still needs a native reader before a pilot.
