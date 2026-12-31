# Readiness of Stage C6

What the server offers, what is missing, how the app should be built, and in which order. **A proposal; nothing of it is authorized.** Back to the [record](README.md).

**Result:** C6 needs a **small, read-only extension of the server** and new pages in the app. No migration, package, native setting, paid service or new infrastructure. It can be built **without spending money**.

## 1. The server today

| Needed for | State |
|---|---|
| The list, page by page, own records only | Exists. Lacks the state of a purchase, the purchase of a change, the reward of a pickup, the zone and the time of an outage purchase |
| A purchase as it was | Exists at `GET /v1/me/purchases/{id}`, **not sufficient**: sales only; no zone, items, amount, receipt of the shop, changes or terms |
| A purchase after an outage | Does not exist for the customer |
| A return or correction | Stored in full; shown to managers only |
| Original terms | Stored in `program_versions`; not returned |
| Rewards and reports | Exist and are used by the app |
| Another customer's data | Refused; tested |

**One request for a page of details is enough.** Nothing is read again for each row: the list must bring what its rows show.

## 2. The ways considered

| Way | For | Against | Cost and privacy |
|---|---|---|---|
| 1. Change nothing | No work on the server | F01, F03, F06 stay; no page for changes; no terms | — |
| 2. Add fields to the list and to the existing purchase answer | One address fewer | That answer belongs to the website's scan page and knows sales only; its receipt would mix with later facts | All its readers would carry more data than they use |
| **3. Add a few fields to the list, and one new address for the details** | The website's answer stays as it is. One answer for both kinds of purchase, with changes and terms | One more address with its tests | Details are read only when opened: a fixed number of queries |
| 4. Put it off | — | An unpaid purchase goes on looking like a paid one | — |

**Recommended: the third.** It keeps to the owner's condition (OD-05, [decision 66](../decision-66/README.md), D4): customer data, read-only, compatible, no more than the stage needs.

| | Added |
|---|---|
| `GET /v1/me/history`, each record | `state` (purchases: waiting, complete, cancelled) · `purchase` {kind, id} for purchases and changes · `rewardId` for a pickup · `timeZone` · `purchasedAt` after an outage |
| New: `GET /v1/me/history/purchases/{sale or outage}/{id}` | Receipt as at the purchase · state · zone · reference, and the shop's receipt if entered · items and amount if entered · each program with its original terms · each change with number, step, balance before and after, effect on the reward · what counts now |

**Old and new together.** Only additions: the website and installed apps ignore them. The API is deployed first. A new app at an old API shows the rows as today, without opening them. The new address answers *not found* alike for a record that is missing and one that is somebody else's.

**No migration:** all of it is stored, and what a detail looks up has an index (`purchase_changes_sale_idx`, `purchase_changes_outage_idx`; keys of lines, ledger steps and versions).

## 3. Structure in the app

`customer-flow.ts` has 1,476 lines. History gets a flow of its own, as messages from shops have.

| File | Responsibility | |
|---|---|---|
| `history/history-flow.ts` | The list with its places, stale state and return to the same place; the open purchase, change or terms; dropping late answers | New |
| `history/HistoryPages.tsx` | Shows the page the flow names | New |
| `history/HistoryScreen.tsx`, `HistoryRow.tsx` | List with its lead and states; one row: symbol, words, shop, date, state, arrow | New |
| `history/PurchaseScreen.tsx`, `ChangeScreen.tsx`, `TermsScreen.tsx` | 058; 059 and 062; 091 | New |
| `history/history-text.ts` | Sentences, steps and dates of a record, without calculating | New |
| `packages/domain/src/history/answers.ts` | Checks both answers. An unknown kind is shown in a general form and does not open; a damaged record refuses the page | New |
| `packages/i18n/src/history.ts` | Texts. The website keeps its own | New |
| `customer-flow.ts` | Knows only that History is open, and where Back leads. Its own list of History goes | Smaller |
| `CustomerHome.tsx` | History leaves it | Smaller |
| `wallet/`, `ui/`, `spend.ts`, `customer-page.tsx` | Page trail, stale warning, rows, banners, money, dates, direction | Reused |
| `rewards/RewardScreen.tsx`, the page of a report | Opened from a record; Back leads to the record | Way back only |

### Protections of the list

| Protection | History now | The wallet (66A to 66C) | C6 |
|---|---|---|---|
| No record twice or missing, equal times, new ones arriving | Yes, by the server | Yes | Stays |
| A late answer after leaving or signing out | Dropped | Dropped | Stays |
| Next page fails: list stays, *Try again* | Yes | Yes | Stays |
| Repeated press on *Show more* | One request | One request | Stays |
| Refresh keeps the list, says that it may be old | **No** (F02) | Yes | Taken over |
| Refused place: begin again | **No** (F04) | Yes | Taken over |
| Place that goes in a circle | **No** (F04) | Yes | Taken over |
| Answer checked | **No** (F05) | Yes | New |
| Same place after the details | Nothing opens yet | Yes | Taken over |

**Not sufficient today,** therefore, on the app's side. The server's is.

## 4. Speed

| | |
|---|---|
| The list now | One query for the first page, two for later ones, whatever the number of records (tested). Each kind reads at most one record more than the page |
| Index | One for each kind by customer. For receipts after an outage it leads by customer but not by time: fine for the few a customer has |
| With the extension | The same number of queries. The new fields come from joins by key, inside the limit of each kind |
| Details | About six to eight queries, the same for one or many programs and changes. Lines and terms are read together, not one by one |
| The app | The list draws only what is near the screen, as now |
| **To measure in C6** | Number of queries in a test, for the list and for a purchase with many changes. The plan of the list's query with one customer of 5,000 records, once. No new index unless that shows a need |

Nothing was measured for this assessment.

## 5. Proposed assignment

**One assignment in two parts, delivered together: server first, then the app.** Two separate assignments would put an address into use that nobody calls and nobody has seen working. Dividing list and details would mean opening rows that lead nowhere, or writing the rows twice.

| Step | Content |
|---|---|
| 1 | Domain and server: checks of the answers, the fields of the list, the new address; isolation, query count, sums |
| 2 | The flow: list with its protections (F02, F04, F05), tests that fail before |
| 3 | List and rows: F01, F03, F06; rewards and reports open |
| 4 | Purchase, change, terms |
| 5 | Words in both languages, pictures, records |

**Accepted when**

1. A waiting, a complete and a cancelled purchase can be told apart in the list and on the page.
2. Every record leads to its details or, if it cannot, shows no arrow.
3. The receipt shows what was true at the purchase; changes stand below, each with number, step, balance before and after; nothing is calculated in the app or from today's settings.
4. Purchase, part return, corrected return and another purchase between them give the numbers of the ledger.
5. An amount appears only if it is stored, with its currency; never a refund total.
6. Dates follow the owner's zone and are the same on a phone in Beirut, New York and Tokyo; both changes of the clocks are tested.
7. A failed refresh keeps the list and says so; Back returns to the same place; a refused or repeated place offers to begin again.
8. An unknown kind or a damaged answer never breaks the page.
9. Another customer's purchase, change and terms are refused like missing ones; no answer has a field of class E.
10. Reading changes nothing: the same rows in every table before and after.
11. The website and the present answers work unchanged. No migration, package or native change.
12. English and Arabic beside Astra, also at 360 × 640 with text size 1.5.

**Checks (75B).** Local PostgreSQL tests of the two addresses only (customer isolation and money are reasons to run them); the flow, the pages, texts and types; two Maestro journeys, one in each language, and the existing ones that pass through History. Pictures: list, purchase, change and terms in the four usual combinations; failure once in each language. The full regression runs on GitHub.

**Not in C6:** notices (C7; only the page they will lead to), the outage form, filters, the website, the managers' pages, Home.

**Depends on:** [C6-D01 to C6-D07](owner-decisions.md#a-before-c6-is-authorized) and an authorization.
