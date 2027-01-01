# Readiness of Stage C7

What the server offers, what is missing, how the app should be built, and in which order. **A proposal; nothing of it is authorized.** Back to the [record](README.md).

**Result:** C7 needs a **small, read-only extension of one answer** and two new parts of the app. It can be built **without spending money**.

| Needed? | |
|---|---|
| New address | No |
| More fields in `GET /v1/me/notices` | **Yes** |
| Migration | **No**, unless read and unread is wanted now ([C7-D08](owner-decisions.md#c7-d08)) |
| Package, native setting, external service, push provider | No |
| Change of the worker, of a topic or of a stored notice | No |
| New modules in the app | Yes, two |

## 1. What is used as it is

| Part | For |
|---|---|
| Pages of the history (C6): change and purchase, with its check, the page *This purchase cannot be shown*, and a failed read | From a notice to its change |
| Page of a reward (C2), with the question about a handover | Rewards, pauses, reviews, handovers |
| Page of the deletion request (C4) | Its notice |
| Sending and repeating a report with one key; the question before text is lost | Unchanged |
| `isComplaintView` in `packages/domain` | The check of reports already exists |
| `ListRow`, `ListFooter`, `Banner`, `Failed`, `Page` | Look |

## 2. The server

**The ways considered:**

| Way | For | Against |
|---|---|---|
| 1. App only | No work on the server | F01 stays; a change cannot be opened |
| 2. New kinds of notice, *correction recorded* and others | Clear names | Notices already stored stay wrong. **Installed apps break on an unknown kind** (F08). Migration of the allowed kinds; change of the worker |
| **3. More fields beside the unchanged kind** | Corrects notices already stored as well; old apps and the website ignore the fields; no migration | The app must read one field more |
| 4. The app asks for each change separately | Smaller answer | Twenty requests for a page; no address takes the number of a change alone |

**Recommended: the third.** Only `GET /v1/me/notices` changes, and only for reading:

| Field | Content | Why it is needed |
|---|---|---|
| `change` | Number; return, correction or corrected return; whole purchase or not; the purchase {kind, number} | F01, F03. The page of C6 is opened with exactly these |
| `shop` | Name of the shop, for changes | F12 |
| `timeZone` | For changes the shop's; otherwise the program's as today | F13 |

F02, F04 and F05 need nothing from the server, if the sentence does not claim what the notice does not know. The exact cause stands on the page that opens.

**Old and new together.** The API goes first. A new app at an old API shows a neutral sentence, *One of your purchases was changed*, without an arrow. The website stays as it is.

**To be tested:** every kind of change with its number; another customer's data never; pages at equal times; the same number of queries whatever the number of rows. All keys used have an index already; the plan is to be looked at once.

## 3. The app

`customer-flow.ts` has 1,505 lines and owns both subjects, `CustomerHome.tsx` the two pages of reports. Both parts leave them, as the history did.

| File | Responsibility | |
|---|---|---|
| `notices/notices-flow.ts` | The list with its places and protections; where a notice leads | New |
| `notices/NoticesScreen.tsx`, `notice-text.ts` | Rows; sentence, name and time of a notice | Moved, redrawn |
| `packages/domain/src/notices/answers.ts` | Checks the answer. Unknown kinds become a general row that does not open; damaged answers are refused | New |
| `reports/reports-flow.ts` | List, open report, form | New |
| `reports/ReportsScreen.tsx`, `ReportScreen.tsx`, `ReportForm.tsx`, `report-text.ts` | Pages and words | Moved, redrawn |
| `paged-list.ts` | One reader of pages for both: keeps what is shown, marks it as old, ends at a refused or circular place, drops late answers | New, small |
| `history/history-flow.ts` | Opens one change without the list; Back goes to the notices | One way in |
| `customer-flow.ts`, `CustomerHome.tsx` | Know only what is open and where Back leads | Smaller |
| `packages/i18n` | New sentences for the app; those of the website stay | More texts |

**The list reader:** wallet and history each have their own, both accepted. Using a shared one only for the two new lists leaves accepted code alone. Rebuilding all four on one part would be tidier and is not worth the risk now.

**One command stays where it is:** sending, escalating and repeating remain with the operations of `customer-flow.ts`, which also serve codes and handovers and are well tested.

**Back.** Every page opened from a notice returns to the same place among the notices, whether they were opened from the bar or from Profile. A record that is gone says so and keeps the way back.

## 4. C8 and the place in the bar

[OD-08](../decision-63/owner-decisions.md#od-08): notices stand in Profile, and Home shows a mark for new ones. Until both work, the place in the bar stays.

| C8 needs | State | From C7 |
|---|---|---|
| Notices reached from Profile | Works since C4 | Kept |
| A list that can be opened from Home, with Back to Home | Opens over the tab it came from | `notices-flow` takes the origin as a value |
| To know whether something is new | **Nothing is stored** | The [decision](owner-decisions.md#c7-d08); work in C8 |
| Home itself | C8 | — |

**C7 can be finished without C8. C8 cannot remove the place in the bar without an answer to C7-D08.** C7 therefore removes nothing.

## 5. Proposed assignments

Two, one after the other. The first corrects what is untrue and gives the ways; the second redraws the pages of reports. Together they would change the server, two lists, the pages of reports and most of their texts in one review.

| | **C7.1 · Notices** (proposed as decision 84) | **C7.2 · Reports** |
|---|---|---|
| Scope | The extension of the answer; the list with names, times and true sentences; the way from each of the eleven kinds; Back | Form, list and page of a report after Astra; F06 to F14 as far as they concern reports |
| Corrects | F01 to F05; F06, F07, F08, F12, F13 for notices | F06, F07, F08, F12, F13 for reports; F09, F10, F11, F14 |
| Depends on | C6, closed. C7-D01, D02, D03 | C7.1, for the list reader. C7-D04, D05, D06 |
| Areas | `wallet.service.ts` (notices only), `packages/domain/src/notices`, `packages/i18n`, `apps/mobile/src/notices`, `paged-list.ts`, a way into `history-flow.ts` | `apps/mobile/src/reports`, `packages/i18n` |
| Accepted when | Return, whole return, correction and corrected return each have their own true sentence and open their own change. Every kind opens its record, and Back returns to the same place. No unknown kind breaks the page. An old API works. Notices are still reached from the bar and Profile | Each state of a report has its title and sentence. A report open elsewhere is opened. No tap escalates by accident. A failed read takes nothing away |
| Targeted tests | Domain: the check. Flow: places, late answers, failures. Component: every kind in both languages. PostgreSQL: the file of the wallet's answers only, because the query changes. Maestro: one journey in each language | Flow and component as left; the existing tests of sending and repeating; one Maestro journey in each language. PostgreSQL: none, as the server does not change |
| Evidence | Pictures at 411 × 914 and at 360 × 640 with text size 1.5, both languages; boards beside Astra; one full CI run on the exact commit | The same |
| Not included | Mark for new notices, push, website, new kinds of notice, C8 | Help and contact, kinds of reports, pictures, website |

**Next after decision 83:** C7.1, if the owner answers C7-D01 to D03, D07 and D08. It has not been started.

One single assignment is possible and saves one review; it is larger, and untrue sentences would stay longer.

## 6. Not in C7

- **The website's notices and reports.** They use the same answer and sentences. A small assignment of its own.
- A notice when a program is extended ([C7-D09](owner-decisions.md#c7-d09)).
- Recovery of an unclear result after the app was closed: a general requirement before a pilot.
