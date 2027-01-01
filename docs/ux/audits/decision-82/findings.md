# Corrections and risks

What the [assessment](../decision-81/findings.md) found, what the app and the server do now, and what holds it. The four findings of the later review, C6-01 to C6-04, are in [decision 82A](decision-82a.md); C6-05 and C6-R10 in [decision 82B](decision-82b.md), C6-06 and C6-07 in [decision 82C](decision-82c.md). Back to the [record](README.md).

## The six faults

| | Before, shown again on the unchanged code | Now | Held by |
|---|---|---|---|
| **C6-F01** An unpaid or cancelled purchase looked complete | [Picture of decision 81](../decision-81/evidence/android/history-end-411-en.png): five equal rows for three complete, one waiting and one cancelled purchase | One row for each purchase, with *Waiting for payment*, *Completed* or *Cancelled*; the same on its page. *Payment confirmed* is said only with the time at which the shop confirmed it; an ordinary purchase is *Completed* and claims no such thing | Server, texts, component, both Maestro journeys |
| **C6-F02** Coming back emptied the list | Flow: 40 loaded records became 20; after a failed read none | The list stays while it is read again, as far as it had been loaded, in a few larger reads. If that fails, the records stay under a warning with *Try again*. Back returns to the same place | Flow (33 tests), component, [picture](evidence/android/failed-411-en.png) |
| **C6-F03** The date followed the phone | [Tokyo, decision 81](../decision-81/evidence/android/zone-tokyo-411-en.png): 1 January for a purchase of 31 December | The shop's zone, for an earned reward the program's; the page names it. Without a known zone no date is shown | Beirut, New York and Tokyo, midnight, both changes of the clocks; [phone set to Tokyo](evidence/android/tokyo-411-en.png) |
| **C6-F04** A refused or circular place was asked for again without end | Flow: six requests, still *Show more* | A refused place begins the list again. A place already used ends the paging with an error, and nothing appears twice | Flow |
| **C6-F05** No answer was checked | Flow: a record without a kind or date was accepted | [`answers.ts`](../../../../packages/domain/src/history/answers.ts) checks list and details as a whole; an answer that contradicts itself is refused, and what was known stays. A kind of the future is a plain row, *Activity recorded*, that opens nothing | Domain, flow, component |
| **C6-F06** An outage purchase carried the manager's time | Bought 20:32:22, shown 20:32:28 | The row shows when it was bought and, beside it, *Approved by the shop*. Its page tells three times apart: bought, sent, approved | Server, texts, journeys |

Six baselines of the flow (F02 twice, F04, F05, R01, R08) were run on the unchanged code of `e03d3d3` in a temporary test that is not in the repository: all six failed there.

## Two more, found while building

| | What | Correction |
|---|---|---|
| **R08** Two records of one moment and one number | The list was continued after *time and number* only. With equal numbers under different kinds, **only 10 of 28 prepared records were reached** at one record a page. Real numbers are random, so this was never seen in use | A fixed order of the sources decides last. All 28 are reached at every page size. The places (cursors) themselves are unchanged |
| **Partial or full return** | The first version called every return *partial* unless the shop had chosen *the whole purchase*. The test data on the emulator showed a return of the only cup under *Partial return* | *Full* only by the shop's word; *partial* only if something of the purchase still counts; otherwise simply *Return recorded* |

## Additional requirements

| | Result |
|---|---|
| **R07** Times | Bought, added to the account, payment confirmed, cancelled, receipt sent, approved and recorded are separate, each from its own field. A purchase bought before midnight and added after it keeps its date; the shop's business day is named when it is another day |
| **R08** Identity | *Kind and number* everywhere: list, order, places, opening, going back |
| **R09** What was true then | [Historical data](data.md#4-what-was-true-then-and-what-is-not-kept) |

## The six risks of the assessment

| | Disposition |
|---|---|
| **C6-R01** A page opened while *Show more* runs | **Corrected.** The answer still joins the list; the list never stays *loading*. Tested |
| **C6-R02** Order of a purchase and the reward it earned | **Accepted as it is.** Same moment, stable order by number; both rows name what they are. Any other order would invent one |
| **C6-R03** Names of today and of then | **Decided by D11, built.** Today's name in the list, the name of then on the receipt with *Now called …* |
| **C6-R04** Long and Arabic reasons, changes of the clocks | **Tested:** 300 characters, Arabic reasons in English and the reverse, both changes of the clocks |
| **C6-R05** Negative amounts | **Does not arise.** An amount has no sign; the sign stands before it as text. Tested |
| **C6-R06** Cost of the wider query | **Measured:** [speed](data.md#6-speed) |

## What did not change

Checkout, scanning, payment, returns and corrections as the shop records them, rewards, pickup, complaints, balances and terms. The history only reads: the test compares every table before and after. No migration, dependency, native setting or workflow. The website is unchanged and reads the same answers.
