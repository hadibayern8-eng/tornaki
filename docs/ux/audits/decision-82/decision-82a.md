# Decision 82A · Four findings corrected, the history's integrity

The final corrective pass of Stage C6, after the independent review of `01ced1f`. Back to the [record of decision 82](README.md).

**State (January 1, 2027):** the four corrections and texts 75 and 76 are **accepted for development by [decision 82B](decision-82b.md)**, and Stage C6 as a whole by [decision 83](../decision-83/README.md). The implementation of C7, C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

**C6-01 to C6-04** are the findings of this review. They are not C6-F01 to C6-F06, the [faults of decision 81](../decision-81/findings.md#1-confirmed-faults).

## 1. What the owner approved

For development only. This is not the acceptance of C6.

| | Approved |
|---|---|
| A | All [eleven visual differences](astra.md#approved-by-decision-82a) |
| B | The [74 texts](words.md) of decision 82, with texts 34 and 55 replaced (section 4) |
| C | The [limits of the historical data](data.md#4-what-was-true-then-and-what-is-not-kept), as long as the app never presents as certain what is not available |
| D | The way from a notice to its change stays in C7 |
| E | The stable order of records of one moment, as long as every record can be reached |

## 2. The findings

Each was first asked for in a test on the unchanged source of `01ced1f`. **All four were confirmed.**

| | What happened | Cause |
|---|---|---|
| **C6-01**, high | A page asked for before the list said *Cancelled* arrived late and showed *Waiting for payment* again. *Completed* and *Cancelled* replaced each other without a word | Only the list remembered a final state, and only against *waiting*. The page did not ask that memory, and nobody compared the two final states |
| **C6-02**, high | *Your balance did not change* stood where the balance was merely missing. Quantities that do not follow each other, a wrong *Counts now*, and one program twice in a change were accepted | The sentence was the last resort of the text for every case without numbers. The check looked at each line alone, never at the chain |
| **C6-03**, medium | Payment or cancellation before the purchase, a return before the claim, and a review closed before its return were accepted. A return in the list opened a page that called the same number a correction | The check compared only some of the times. The page was matched with its row by number alone |
| **C6-04**, medium | After the history had been cleared, an answer asked for earlier filled it again | Clearing did not end the reads on their way |

**C6-04 could be reached in the complete app.** The access token runs out while two reads are on their way; its renewal fails for a passing reason, twice, so the customer stays signed in; the history clears itself; the other answer then brings the records back. They were always the **same** customer's. When the session had ended or the customer had signed out, the protection of decisions 70 to 78B already held, before this correction too.

## 3. The corrections

In the app and its checks only: [`answers.ts`](../../../../packages/domain/src/history/answers.ts), [`history-flow.ts`](../../../../apps/mobile/src/history/history-flow.ts) and [`history-text.ts`](../../../../apps/mobile/src/history/history-text.ts).

| | Now |
|---|---|
| **C6-01** | One rule, `standingOf`, for the list and the page, and one memory of final states. Waiting may become completed or cancelled; neither ever changes again. A page older than the list is asked for **once** more, and then is a failed read with *Try again*. An answer with the other final state is a failed read, and nothing of it is kept. An old page is never given a new label. No timer and no repeated asking |
| **C6-02** | *Your balance did not change* only when the server says so. Otherwise the app says what it knows, or that the balance is not available. The changes of a program must lead from what the purchase first counted to what it counts now; a program stands once in a change; a movement and its result must agree. An answer that contradicts itself is refused as a whole |
| **C6-03** | The order of times follows what the server can record. A page must agree with the row it was opened from: number and kind of the purchase and of the change, its time, and whether a return was full, where the row says so. A newer answer must keep what nobody can change. Otherwise: failed read, *Try again*; what was shown stays, with its warning |
| **C6-04** | Clearing ends every read on its way: list, next page and page of a purchase, its failure included. A new read starts from nothing |

**Still accepted, and tested:** corrections of corrections, ended programs, negative balances, balances moved in between by other purchases, balances that are not recorded, changed names, a review that closes, new changes, and answers of an older server without the newer fields.

**Two limits of the checks, on purpose**

- **Up to 60 seconds. Withdrawn by [decision 82B](decision-82b.md#3-c6-r10--the-60-seconds): the reason given here was wrong.** The server dates a payment or cancellation when it arrives, and it may then wait for the claim being written. So either may be dated up to 60 seconds before the claim. Before the *purchase* neither ever can be.
- **One moment.** Nobody recorded the order of two changes of one moment; they are accepted if any order fits.

**Architecture.** Nothing moved: `history-flow.ts` stays the only owner of the history, and sign-in stays the only owner of the session. No server code, address, contract, migration, package, native setting, workflow or website change, and no change of ledger or checkout.

## 4. Texts

Replaced exactly as decided:

| No. | | Before | Now |
|---|---|---|---|
| 34 `record.time.businessDay` | English | Counted by the shop for: {date} | Shop business date: {date} |
| | Arabic | احتسبه المتجر ليوم: {date} | تاريخ يوم العمل لدى المتجر: {date} |
| 55 `record.affected.return_correction.spend` | English | Returned spend corrected by: {delta} | Adjustment to returned eligible spend: {delta} |
| | Arabic | تصحيح الإنفاق المُرجع: {delta} | التعديل على قيمة الإنفاق المؤهّل المُرجع: {delta} |

**Two new texts, for the owner's review.** C6-02 needs them: no approved text says that something is not known.

| No. | English | Arabic | When |
|---|---|---|---|
| 75 `record.balance.plain` | Your balance moved from {before} to {after}. | انتقل رصيدك من {before} إلى {after}. | The balances are known, the terms that name the unit are not |
| 76 `record.balance.unknown` | The balance after this change is not available. | الرصيد بعد هذا التعديل غير متوفّر. | The balance was not recorded, or is not in the answer |

## 5. Coverage, counted again

**Eleven states rest on automated tests alone, not eight:** 11, 12, 13, 17, 18, 19, 24, 26, 29, 30 and 31. State 15 was seen and tested. Nothing in the [table of states](coverage.md#state-by-state) was wrong; the number given in the report was.

| Basis, of 34 states | States | Number |
|---|---|---|
| Seen on the Android emulator | 2 to 8, 10, 14 to 16, 20 to 23, 25, 27, 28, 32 to 34 | 21 |
| Automated tests only | the eleven above; in 18 and 19 the answer is made by the test | 11 |
| Accepted earlier record | 1 | 1 |
| Deferred to C7 | 9 | 1 |

*Seen* means synthetic data, a local server and a simulated sign-in provider. **Not verified in any state:** iPhone, physical phones, installed builds, screen readers, real purchases.

The states of this correction (a contradiction, an old answer, an unknown balance) were made by tests. Our server was not seen to produce one.

## 6. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). Every late answer is held and released by the test, never by waiting.

| | Failed on `01ced1f` | Now |
|---|---|---|
| C6-01 | 8 | Pass |
| C6-02 | 11 | Pass |
| C6-03 | 16 | Pass |
| C6-04, one of them through the real sign-in flow and renewal | 6 | Pass |
| Texts 34 and 55, in place, both languages | 3 | Pass |

The other new tests passed before too: they hold what had to stay.

| Check | Result |
|---|---|
| Unit: answers, flow, texts, translations | 262 passed |
| Component: the history | 18 passed |
| PostgreSQL, own disposable container: [`customer-history.int.test.ts`](../../../../apps/api/test/customer-history.int.test.ts) alone. The checks are stricter, so the real answers of the server had to pass them | 14 passed |
| Types, lint, format, documentation links | Successful |
| Maestro on the Android emulator | The four journeys below passed in their final form, on a disposable database. `navigation-p65` needed four starts: the first was stopped while Expo Go had dropped its link, the second met the helper left by that stop, the third failed in the journey, not in the app (below), and the fourth passed |

**Existing expectations that changed:** the two replaced texts, and test data whose times or quantities contradicted each other and would now rightly be refused. No check was weakened.

**Journeys.** Decision 82 had changed these three in one line each, had not run them, and had dropped the name of the shop.

| Journey | Now |
|---|---|
| [`customer.yaml`](../../../../apps/mobile/e2e/phase05/customer.yaml), Arabic | Finds *Harbor Pages · Shop 1* in the list, opens that receipt, and finds shop, state and program on it |
| [`customer-operations-p53.yaml`](../../../../apps/mobile/e2e/phase05/customer-operations-p53.yaml), [`navigation-p65.yaml`](../../../../apps/mobile/e2e/phase06/navigation-p65.yaml) | The same shop and state in the list, at every place that had lost them. `navigation-p65` also expected the title of the wallet on the screen after Back; the wallet rightly returns to where it was left (decision 66), so the journey now scrolls up to the title |
| [`history-p82.yaml`](../../../../apps/mobile/e2e/phase06/history-p82.yaml), English, unchanged, at 411 × 914 | Passed once more: waiting, cancelled, returned, corrected and outage purchases of the real local server all pass the stricter checks in the app |

**No new picture.** The forty of decision 82 were not made again; none shows one of the four texts. Those are held by tests of the texts and, for 34 and 55, of the page.

**Not run on this computer:** complete suites, browser and Docker tests, and the Arabic and small-screen forms of decision 82's journeys, whose pages did not change. The full regression of the pushed commit runs on GitHub and is reported to the owner.

## 7. Limits

- Those of [decision 82](README.md#5-limits) stay.
- When the renewal of a session fails for a passing reason, the history still clears itself and offers *Try again*. Nobody is signed out. This is how it was.
- A server that contradicted itself would leave a receipt unreadable, with *Try again*. That is the careful side: the app shows no receipt rather than a wrong one.

## 8. For the owner

1. Is Stage C6 accepted for development, after independent verification?
2. Are the new texts 75 and 76 approved for development?
