# Findings of Stage C6

What is wrong in History today, what is only a risk, and what the drawings and the rules say differently. **Nothing was corrected here;** [decision 82](../decision-82/findings.md) corrects F01 to F06. Back to the [record](README.md).

Code read and observed at `8af57f0`. *Seen*: on the emulator, or in answers of the local server. *Flow*: the unchanged code of the app, run once with prepared answers in a temporary script that is not in the repository.

## 1. Confirmed faults

| | Weight | What happens | Evidence | Cause |
|---|---|---|---|---|
| **C6-F01** | High | **An unpaid and a cancelled purchase look like a completed one.** Of five purchases three were complete, one waited for payment, one had been cancelled at the till. All five say *Purchase at Harbor Pages · Shop 1* and nothing more | [Seen](evidence/android/history-end-411-en.png); the server answered `awaiting_payment` and `voided` for the two | `history()` reads claims without the state of the sale and does not return it. The app could not say it |
| **C6-F02** | Medium | **Coming back from the background empties the list.** It is cleared before the new read. If that read fails, nothing is left but the failure. If it succeeds, 20 of 60 loaded records remain. Leaving and opening again does the same | [Seen](evidence/android/refresh-failed-411-en.png); flow: 60, then 0, then 20 | The general page reader of `customer-flow.ts`. The wallet got its own protections in decisions 66A to 66C; History did not |
| **C6-F03** | Medium | **The date depends on the phone, and the page does not say so.** The same purchase in Beirut reads 31 Dec 2026, 22:32 in Beirut, 15:32 in New York and **1 Jan 2027, 05:32** in Tokyo | Seen: [New York](evidence/android/zone-new-york-411-en.png), [Tokyo](evidence/android/zone-tokyo-411-en.png) | `ui.date(item.at)` without a zone. The server does not return the shop's |
| **C6-F04** | Low | **A place in the list that is refused is asked for again without end.** Each *Try again* sent the same refused place: 5 of 5. A server that repeats a place is followed in a circle: 6 requests, still 20 records, still *Show more* | Flow, with **simulated** answers. Our server was not seen giving such answers | No `placeRefused` and no page trail, as the wallet has |
| **C6-F05** | Medium | **No answer is checked.** A record of an unknown kind is accepted, and making its text throws `TypeError`; an unreadable date throws `RangeError`. Either would break the page. A record without kind and date is accepted too | Flow, **simulated**; the broken page itself was not seen | No validator. A later server that adds a kind would meet installed apps without protection |
| **C6-F06** | Low | **A purchase credited after an outage carries the time of the manager's decision** as if it were the purchase. Seen six seconds apart; in real life hours or days | Seen in the server's answer: bought 20:32:22, shown 20:32:28 (UTC) | `history()` returns `decided_at` only |

C6-F01, F03 and F06 need the server. F02, F04 and F05 are work in the app.

## 2. Missing, but not a fault

- **Nothing opens.** In the whole page only *Back* can be pressed (seen).
- **The answer about a purchase knows nothing of later changes.** Purchase SH49N4TU was returned in part, and the return corrected; the answer still gives the first balance, 4, and no hint. The first receipt must stay as it was, but the customer cannot tell original from present.
- For a cancelled purchase the receipt inside that answer still says *provisional*; only the state beside it says *cancelled*. A page must use the state beside it.
- The wallet opens at its top after History, recorded in [decision 66](../decision-66/remaining-differences.md) as work of C6.

## 3. Risks: not confirmed

| | Risk | When it would matter |
|---|---|---|
| C6-R01 | If a page is opened over the list while *Show more* runs, the answer is dropped and the list keeps saying that it loads (flow, by a jump that the page does not offer today) | As soon as rows open: must be handled in C6 |
| C6-R02 | With two records at the same moment, as a purchase and the reward it earned, their order follows their numbers. It is stable, but the reward may stand under its purchase | Look only |
| C6-R03 | Shop and program names in the list are today's, those in the receipt are from the purchase. After a renaming both appear | [C6-D11](owner-decisions.md#c6-d11) |
| C6-R04 | Long reasons (up to 300 characters), Arabic reasons in the English app, and records around a change of the clocks were not observed, and no test of History covers them | To be tested in C6 |
| C6-R05 | The money formatter was never used with a negative amount | Only if one is ever shown; the proposal shows none |
| C6-R06 | The cost of the wider query was not measured | [Measured in C6](readiness.md#4-speed) |

**Checked and in order:** another customer's purchase is refused like one that does not exist (seen; tests); pages neither skip nor repeat records, also at equal times and while new ones arrive (tests of the server); a page that arrives after signing out is dropped (flow); Arabic with Latin names and references reads correctly (seen).

## 4. Astra and the rules

| Astra | Rule or fact | Proposal |
|---|---|---|
| Four kinds of row that Tornaki does not record | [What is drawn and not proposed](matrix.md#what-is-drawn-and-not-proposed) | Leave out |
| *3 coffees · US$9.00* | The number of coffees is stored. The amount of a stamp purchase is stored only if a visit card needed it | [C6-D03](owner-decisions.md#c6-d03). Never calculate it |
| *CC-1042 / G-042*: Tornaki's reference and the shop's receipt | Both stored, if the cashier entered the second | Show each only if it is there |
| *14 Dec 2026 · 10:20 Beirut* | The shop's zone is stored | As drawn ([C6-D04](owner-decisions.md#c6-d04)) |
| *Your balance moved from 10 to 9* | Stored for every change that moved the balance | As drawn. A program that had already ended has no such number: say so |
| Pages 058 to 062 in red boxes with a bell | Colors: red is for errors | A neutral note, as in C2; a difference to approve with the pictures |
| No state for loading, failure, an empty list, several programs or several changes | They occur | Built from the shared parts |

## 5. Outside C6, not examined further

- **A correction is announced as a return.** The server announces returns, corrections and corrected returns under one name, and the notice reads *A return was recorded on one of your purchases.* Read in the code (`returns.service.ts`, `rewards.ts` of the worker), not observed. Notices are C7.
- **The website's History** uses the same answer, so C6-F01, F03 and F06 probably show there too. Not observed.
- `parse5` stays in its own assignment before the pilot.
