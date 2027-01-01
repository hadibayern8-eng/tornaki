# Decision 85A · What the app knows about a report, and a shop the customer chooses

The two findings of the independent review of Stage C7.2, made on `f7e1f16`, a more truthful text 9, and the owner's rule for the shop. Back to the [record of decision 85](README.md).

**State (January 1, 2027):** Implemented and tested. **Neither Stage C7.2 nor Stage C7 is accepted**; both wait for the independent verification and the owner. C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

**Since then:** accepted for development by [decision 86](../decision-86/README.md), conditional on the full regression of the delivered commit and the independent verification, with text 3a. C7.2-04 corrects the second row of the table in section 2: after a lost answer, a **different** report no longer proves that nothing was created.

## 1. Approved for development

- All nine differences of the [look](look.md); number 5, the shops, with the rule in section 5.
- The [texts](words.md) of the reports, except text 9 and the confirmation after sending, which are replaced here. The native Arabic review before the pilot stays (C7-D10).
- The division between `reports/` and `customer-flow.ts`, for now. That `customer-flow.ts` keeps growing is recorded as technical debt, [for a review in stage E](../decision-63/implementation-plan.md#e--final-check). Nothing of it was changed here.

## 2. C7.2-01 · An older report said to be sent now

**Confirmed, medium.** After a lost answer, *Try again* may get a report that was there before. With the same shop and words it was announced as *Report … sent*.

The server answers with the undecided report of the reward before it looks at the key of the request, and does not say which request created it. One thing it does say: a report created by this very answer carries the time of the answer (`filedAt` equals `serverTime`).

| What the app gets | What it says |
|---|---|
| Filed at the time of this answer, with the shop and words sent | *Report … sent.* |
| Another shop or other words, or an answer to a first sending with an older report | *A report about this reward already exists …* |
| After a lost answer: an older report with the same shop and words | **New:** *Your report is on file. Reference: ….* |

The third may be the customer's first sending or an earlier report. The app cannot tell, so it claims neither. No clock of the phone and no tolerance is used. Key, request, and the absence of automatic sending are unchanged.

**A test was wrong.** One expected *sent* for an older report after an unusable answer, because “the one recorded the first time is the customer's own”. Nothing in the answer shows that. It now expects *on file*.

## 3. C7.2-02 · An upheld report that stood still

**Confirmed, medium.** A refresh reads past the first known report only while one below can still change, and *upheld* counted as settled. From the second page on, such a report stayed *Report upheld* after its pickup had been arranged.

**Now** a report is settled when nothing in its row can change any more:

| Report | Settled |
|---|---|
| Closed: collected, or not upheld by support | Yes, as before |
| Upheld, reward collected | Yes: a collection is never undone |
| Upheld, reward available, paused or **expired** | No. The delivery of a pickup notice gives an expired reward a new deadline |

`paged-list.ts` is unchanged, and so are its bounds: the first 20, then pages of 50, never more than were loaded (at least four pages), no request for a single report, nothing by itself.

**Cost:** an upheld reward that expired uncollected is read again with every refresh, if its page was loaded. That is at most the pages the customer had opened.

## 4. C7.2-03 · Text 9

Replaced by the owner's [wording](words.md#the-reports): it no longer says that the report was sent.

## 5. C7-R02 · The shop

The rule stands in [screens](../../screens.md). In short: one shop is chosen already; of several none is; without one, or with a shop that is not among those of this reward, nothing can be sent. The flow checks it, not only the button. A report in doubt keeps its shop, words and key.

**New text,** approved by decision 86: 3a, for a reward without a listed shop. The server lists every shop of the program, so no customer should meet it.

## 6. Tests

| Check | Result |
|---|---|
| New and corrected tests of the flow, on the unchanged app | 16 of 57 failed, among them both findings |
| Unit: reports, and every flow that files a report or shares the list (history, notices), texts | 549 tests; one failed by a mistake in its own test data, corrected, passed |
| Component: reports, navigation, recovery of operations | 117 tests; five failed because the new checks did not expect the invisible marks around a shop's name, corrected, passed |
| First full run on GitHub, `57b5913` | One of 726 component tests failed: `CustomerOperations.test.tsx` still expected the old text 9 word for word, and was not among the files run here. Corrected, passed; no change of the app |
| Types, lint, format, documentation links | Successful |
| Selectors of the changed Maestro journeys against the real texts | All match |

**Maestro: nothing was run.** The tests above reach every changed behavior. Changed: [`reports-p85-steps.yaml`](../../../../apps/mobile/e2e/phase06/reports-p85-steps.yaml) with both its languages (the shop is chosen in all three forms; the confirmation after a lost answer) and [`customer-operations-p53.yaml`](../../../../apps/mobile/e2e/phase05/customer-operations-p53.yaml) (two texts; its program has one shop). Checked and left: `customer-handover-ar.yaml` chooses its shop already; the two of decision 54 open no form.

**No new pictures.** The form without a choice uses the same rows as before, unchecked. The pictures of [decision 85](evidence/index.csv) therefore show the earlier choice and the earlier text 9.

## 7. Limits

- Only a change of the server could say which request created a report. Without it, the neutral sentence is also shown to a customer whose first sending did arrive.
- If a report in doubt was decided, and another one was filed from a second phone before *Try again*, the app opens that other one. It was called *already exists*; since [decision 86](../decision-86/README.md#1-c72-04) the app says that the outcome of the first request is not known. The server keeps one undecided report for each reward.
- The limits of [decision 85](README.md#4-limits) stay.
