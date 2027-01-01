# Findings of Stage C7

The faults of the notices are [corrected by decision 84](../decision-84/findings.md), those of the reports [by decision 85](../decision-85/findings.md); what follows is the state before.

What is wrong in reports and notices today, what is only a risk, and what the drawings and the rules say differently. **Nothing was corrected.** Back to the [record](README.md).

Code read and observed at `5f6baba`. *Seen*: on the emulator, or in answers of the local server. *Trial*: the unchanged code of the app, run with prepared answers in a temporary script that is not in the repository.

## 1. Confirmed faults

| | Weight | What happens, and what should | Evidence | Cause | Proposed correction | Server? |
|---|---|---|---|---|---|---|
| **C7-F01** | **High** | **A correction is announced as a return.** Nour's cashier had typed one coffee too many; the manager corrects it. Nour reads *A return was recorded on one of your purchases* and returned nothing. The same for a corrected return. Both languages | [Seen](evidence/android/notices-3-411-en.png); in the database: 3 returns, 2 corrections, 1 corrected return, six equal notices | `returns.service.ts` sends the topic `loyalty.return_recorded` for every kind of change; the answer does not name the kind | The answer names the kind; the app has a sentence for each | **Yes**, reading only |
| **C7-F02** | Medium | **A final decision is announced as open.** Support rejects a report: *You can still escalate it.* One cannot; [the page of the report](evidence/android/report-cake-411-en.png) says so rightly. Also wrong once the shop's rejection is too old | [Seen](evidence/android/notices-1-411-en.png), twice for the same report | `complaints.service.ts` sends `loyalty.complaint_rejected` for both; one text | A neutral sentence; the report says what is possible now | No |
| **C7-F03** | **High** | **Eight of eleven kinds open nothing.** *Please confirm whether you received it* asks for an answer and gives no way to it. Returns, corrections, pauses, reviews, reports and deletion neither | [Seen](evidence/android/notices-2-411-en.png): four touched, nothing opened | `READY_NOTICES` in `customer-flow.ts` allows three kinds (C2-D06); the change is not in the answer | Every notice opens its record | For changes only |
| **C7-F04** | Medium | **A pause after a correction says *after a return*** | [Seen](evidence/android/notices-3-411-en.png): the wrap card was only corrected | `reward-state.ts` sends one topic for both | *A reward was paused.* The reward and the change give the reason | No |
| **C7-F05** | Medium | **The end of a question about a handover says *return review*.** Nothing had been returned | [Seen](evidence/android/notices-1-411-en.png), second row | `cases.service.ts` and `reward-state.ts` send one topic for both kinds of review | *The shop closed a review of your reward.* | No |
| **C7-F06** | Medium | **Coming back to the app empties the page.** Notices and reports are cleared before the new read; if it fails, nothing is left. After success 20 of 40 remain. An open report disappears too | Trial: 40, then 0, then 20; [failure seen](evidence/android/notices-failed-411-en.png) | The general page reader and `openComplaint` in `customer-flow.ts`. Wallet and history have their own protections | As in the history: keep, mark as old | No |
| **C7-F07** | Low | **A refused place in the list is asked for without end;** a place that repeats is followed in a circle | Trial, **simulated** answers: 5 of 5; 6 requests, still 20 rows | No page trail | As in the history | No |
| **C7-F08** | Medium | **No answer is checked when reading.** An unknown kind of notice breaks its text (`TypeError`), an unreadable date the page (`RangeError`). A report with another number, or with nothing in it, is shown | Trial, **simulated** | No check for notices; for reports one exists and is used only after sending | Check all; a general row for unknown kinds | No |
| **C7-F09** | Medium | **Report already open at another shop: no way out.** Rami reported at shop A on one phone; an old page on another offers the form, he chooses shop B. The server gives back the first report; the app takes that for an unclear result, and every *Try again* does the same. The text cannot be changed any more | Trial with the answer that the code of the server gives: 4 of 4 failed; with the same shop it opens at once | `file()` returns the open report whatever the shop; the app demands the chosen shop | Accept the customer's own report for this reward, open it, say that it existed | No |
| **C7-F10** | Low | **The shop has answered, and the page still says *First response due*** | [Seen](evidence/android/report-muffin-411-en.png) | `CustomerHome.tsx` shows the due date as long as the shop has the report; a right text exists unused | Show when the shop answered | No |
| **C7-F11** | Low | **Long text is cut at 1,000 characters without a word** | Source: `CustomerHome.tsx`, `slice(0, 1000)` | No counter | Show the limit when it is near | No |
| **C7-F12** | Medium | **Rows that look alike.** *Your report was rejected* stands three times; *A reward is ready* twelve times. Which card, which report? The list of reports shows a number and *Open* | [Notices](evidence/android/notices-1-411-en.png), [reports](evidence/android/reports-411-en.png), seen | The server sends the names; the app does not show them | Show card or reference; on a report reward, shop, date | For the shop of a change |
| **C7-F13** | Medium | **Times follow the phone, not the shop, and do not say so** | Source: `ui.date(…)` without a zone, in notices and reports. The effect of the same call was seen in the history ([C6-F03](../decision-81/findings.md#1-confirmed-faults)) | As there | The shop's or program's time with its zone | For changes only |
| **C7-F14** | Medium | **One accidental tap sends a report to support for good.** *Escalate to Tornaki support* appears exactly where *Send report* was, without a question | Seen by accident: a stray tap of the test script sent a report, the next one escalated it 34 seconds later. It cannot be undone | The same place, no question | [C7-D04](owner-decisions.md#c7-d04) | No |

**Reproducing them:** F01, F04: as manager correct a purchase, once without and once with a reward. F02: reject as manager, escalate, reject as support. F05: report a handover as cashier, close it as manager. F06: load 40, return to the app without a connection. F09: open the reward on two phones.

**No fault of money or loyalty was found.** Balances, rewards, reports and their deadlines are right; what is wrong is how they are told and reached.

## 2. Risks: not confirmed

| | Risk | When it would matter |
|---|---|---|
| C7-R01 | An unclear result is kept in memory only. If the app is closed, the customer does not learn whether the report arrived. Nothing is doubled; it stands under *Your reports* | Poor connection. The general requirement of recovery across a restart stands before a pilot |
| C7-R02 | The first shop is chosen beforehand. With several shops the wrong one may be reported | Retailers with several shops; test data had one |
| C7-R03 | A second report on the same reward opens the first, and the new text is lost without a word. Seen in the server's answer; the app normally does not offer the form then | Two phones |
| C7-R04 | The rules ask that participants be told when a program is extended. Nothing is sent | As soon as a shop extends. [C7-D09](owner-decisions.md#c7-d09) |
| C7-R05 | The website shows the same sentences and so probably F01, F02, F04 and F05. Read in the code, not observed | [Outside C7](readiness.md#6-not-in-c7) |
| C7-R06 | A report that no longer exists probably ends in *Try again* without an end | Rare. To be tested in C7 |
| C7-R07 | Speed of the wider query, screen readers, and Arabic reasons were not examined | To be tested in C7 |

**Checked and in order:** each notice of a reward carries its own reward, also when one purchase earned four; no second report arises; another customer's report is refused; text in the form is not lost without a question; on the small phone with large text everything can be reached; Arabic runs from right to left, with Latin names inside it.

## 3. Improvements, not faults

- The page of an upheld report could lead to the reward. Today only its notice does.
- The state could be in the title, as Astra draws it: *Waiting for manager*, *Support review*.
- *Open* in the list could say who has the report.

## 4. Astra and the rules

| Astra | Rule or fact | Proposal |
|---|---|---|
| A field *Local time · Beirut* for the refusal | A report is text only; the server records when it was sent | Leave out, [C7-D06](owner-decisions.md#c7-d06) |
| A red box with a bell for *Automatically escalated*, *Your progress changed*, *Report not upheld* | In the app red means an error | A neutral note, as approved in C2, C5 and C6 |
| *View case* and *View support case* lead from one page to another | There is one page with everything | One page, [C7-D05](owner-decisions.md#c7-d05) |
| *Try again* on *Your progress changed* | Nothing failed | *Review the change*, the page of C6 |
| *CASE-027* | Real references are like *4D69X9YJ* | As recorded |
| *Your history* on a rejected report | Exists since C6 | Possible; the report stands there too |
| No list of notices, no list of reports | Both needed by the rules, and by [OD-08](../decision-65/README.md) | Built from the accepted parts |
| *First response due within 24 elapsed hours, including weekends* | Agrees with the rules | As drawn |
