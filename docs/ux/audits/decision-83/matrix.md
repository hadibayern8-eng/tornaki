# Matrix of Stage C7

This is the baseline. The count after C7.1 stands [beside it](../decision-84/matrix.md).

62 pages and states and 19 journeys of reports and notices, before anything is built. Back to the [record](README.md).

The [full table](traceability-matrix.csv) has for each state the drawing, the entry, what is expected, the code, the address of the server, both languages, the evidence, the decision it needs and the proposed stage. Every state is counted **once** for its function and, if Astra drew it, **once** for its look. The two never influence each other.

## Figures

| Function | Drawn by Astra | Not drawn | Together | |
|---|---|---|---|---|
| **Works fully** | 9 | 20 | **29 of 62** | 46.8% |
| **Works partly** | 3 | 21 | **24 of 62** | 38.7% |
| **Missing** | 0 | 3 | **3 of 62** | 4.8% |
| **Deferred on purpose** | 4 | 1 | **5 of 62** | 8.1% |
| **Unverified** | 0 | 1 | **1 of 62** | 1.6% |

| Look, the 16 drawn states | | |
|---|---|---|
| Exactly as drawn | 0 | 0.0% |
| **Follows, with approved differences** | **1 of 16**: 050 from a notice, accepted with C2 | 6.2% |
| **Follows in part** | **11 of 16**: the form and the pages of a report | 68.8% |
| Temporary approved difference; clearly against the design | 0 | 0.0% |
| **No page in the app** | **4 of 16**: 062 from a notice, 074, 084, 085 | 25.0% |

*In part:* colors, title, buttons and the arrow back agree with Astra. The lead sentence, the rows with a symbol, the state in the title and the colored note are missing, and sizes come from older local styles. Nobody has approved these differences.

| How each state is known | | |
|---|---|---|
| *Seen*: on the Android emulator, or read on its page there | **30 of 62** | 48.4% |
| *Accepted record*: seen and accepted in stage C2 | **1 of 62** | 1.6% |
| *Trial*: the unchanged code of the app, run once with prepared answers | **10 of 62** | 16.1% |
| *Tests*: automated tests of the accepted regression only | **3 of 62** | 4.8% |
| *Source*: read in the code only, **not verified as running** | **18 of 62** | 29.0% |

## State by state

| No. | Astra | State | Function | Look | Basis | Missing |
|---|---|---|---|---|---|---|
| S01 | 063 | Report refused pickup | Full | In part | Seen | Nothing; no field for the time of the refusal |
| S02 | 064 | Waiting for manager | Full | In part | Seen | Nothing |
| S03 | 064 | Automatically escalated | Full | In part | Seen | Nothing |
| S04 | 065 | Manager replied | **Partly** | In part | Seen | Still says that the first answer is due (F10) |
| S05 | 065 | Investigation ongoing | **Partly** | In part | Seen | As above |
| S06 | 066 | Support review | Full | In part | Seen | Nothing |
| S07 | 066 | Investigation open | Full | In part | Source | Nothing |
| S08 | 066 | Report not upheld | Full | In part | Seen | Nothing |
| S09 | 066 | Case closed | Full | In part | Source | Nothing |
| S10 | 067 | Support took over | Full | In part | Tests | Nothing |
| S11 | 068 | Pickup arranged | **Partly** | In part | Seen | The way to the reward and its deadline |
| S12 | 062 | Your progress changed | **Deferred** | No page | Seen | The way from the notice (decision 82, D10) |
| S13 | 050 | Your reward is ready | Full | Follows | Accepted record | Nothing |
| S14 | 074 | How can we help? | **Deferred** | No page | Source | The page |
| S15 | 084 | Contact support | **Deferred** | No page | Source | The page and everything behind it |
| S16 | 085 | Support request saved | **Deferred** | No page | Source | As above |
| S17 | — | Your reports | **Partly** | Not drawn | Seen | Reward, shop and date on the row; the server sends them (F12) |
| S18 | — | No reports | Full | Not drawn | Source | Nothing |
| S19 | — | Reports load for the first time | Full | Not drawn | Source | Nothing |
| S20 | — | The first read of the reports fails | Full | Not drawn | Source | Nothing |
| S21 | — | Reports read again, or that read fails | **Partly** | Not drawn | Trial | The reports and the place in the list (F06) |
| S22 | — | More than 20 reports | Full | Not drawn | Trial | Nothing |
| S23 | — | Reports: the place in the list is refused or goes in a circle | **Partly** | Not drawn | Trial | A way on (F07) |
| S24 | — | Report rejected by the shop | Full | Not drawn | Seen | Nothing |
| S25 | — | The report was sent | Full | Not drawn | Source | Nothing |
| S26 | — | Result of sending unknown | Full | Not drawn | Tests | Nothing; after the app was closed see R01 |
| S27 | — | The reward already has a report | Full | Not drawn | Source | Nothing |
| S28 | — | A report is already open at another shop | **Missing** | Not drawn | Trial | An end: every attempt fails (F09) |
| S29 | — | The server refuses a report | Full | Not drawn | Source | Nothing |
| S30 | — | Leaving the form with text | Full | Not drawn | Seen | Nothing |
| S31 | — | Very long text in the form | **Partly** | Not drawn | Source | A sign of the limit (F11) |
| S32 | — | A report cannot be loaded | Full | Not drawn | Seen | Nothing |
| S33 | — | An open report is read again, or that read fails | **Partly** | Not drawn | Trial | The report seen before (F06) |
| S34 | — | A report that is gone or not the customer’s | **Unverified** | Not drawn | Source | Not seen how the page says it |
| S35 | — | Escalating a report | Full | Not drawn | Seen | Nothing; no question before (F14) |
| S36 | — | Damaged answer about a report | **Missing** | Not drawn | Trial | Any check of the answer (F08) |
| S37 | — | List of notices | **Partly** | Not drawn | Seen | Name of the card and of the shop (F12) |
| S38 | — | No notices | Full | Not drawn | Source | Nothing |
| S39 | — | Notices load for the first time | Full | Not drawn | Source | Nothing |
| S40 | — | The first read of the notices fails | Full | Not drawn | Seen | Nothing |
| S41 | — | Notices read again, or that read fails | **Partly** | Not drawn | Trial | The notices and the place in the list (F06) |
| S42 | — | More than 20 notices | Full | Not drawn | Trial | Nothing |
| S43 | — | Notices: the place in the list is refused or goes in a circle | **Partly** | Not drawn | Trial | A way on (F07) |
| S44 | — | Damaged answer or unknown kind of notice | **Missing** | Not drawn | Trial | Any check of the answer (F08) |
| S45 | — | Notice: a paused reward can be collected again | Full | Not drawn | Seen | Nothing |
| S46 | — | Notice: a reward is available after a report | Full | Not drawn | Seen | Nothing |
| S47 | — | Notice: a cashier reported a handover | **Partly** | Not drawn | Seen | The way to the question (F03) |
| S48 | — | Notice: a reward was paused | **Partly** | Not drawn | Seen | Right words after a correction (F04); the way (F03) |
| S49 | — | Notice: a review was closed | **Partly** | Not drawn | Seen | Right words after a handover (F05); the way (F03) |
| S50 | — | Notice: part of a purchase was returned | **Partly** | Not drawn | Seen | The way to the return (F03) |
| S51 | — | Notice: a whole purchase was returned | **Partly** | Not drawn | Seen | That it was the whole purchase; the way (F03) |
| S52 | — | Notice: a purchase was corrected | **Partly** | Not drawn | Seen | Right words (F01); the way (F03) |
| S53 | — | Notice: a return was corrected | **Partly** | Not drawn | Seen | Right words (F01); the way (F03) |
| S54 | — | Notice: the shop answered a report | **Partly** | Not drawn | Seen | The way to the report (F03) |
| S55 | — | Notice: support has the report | **Partly** | Not drawn | Seen | The way to the report (F03) |
| S56 | — | Notice: the shop rejected a report | **Partly** | Not drawn | Seen | The way to the report (F03) |
| S57 | — | Notice: support rejected a report | **Partly** | Not drawn | Seen | Right words (F02); the way (F03) |
| S58 | — | Notice: the deletion request was received | **Partly** | Not drawn | Source | The way to the request (F03) |
| S59 | — | New and read notices | **Deferred** | Not drawn | Source | Everything |
| S60 | — | Phone set to another time zone | **Partly** | Not drawn | Source | The zone (F13) |
| S61 | — | Session ended, sign-out, another customer | Full | Not drawn | Tests | Nothing |
| S62 | — | Small phone with large text | Full | Not drawn | Seen | Nothing |

## Journeys

| No. | Journey | State | Basis | |
|---|---|---|---|---|
| J01 | Report a refused reward from its page | Works | Seen |  |
| J02 | Open a report from Profile and come back | Works | Seen |  |
| J03 | Come back to the same place in a long list of reports | **Partly** | Source | The list begins at its top (F06) |
| J04 | Open the report from its reward or from the history, and back | Works | Tests | Tests of stages C2 and C6 |
| J05 | Escalate a report | Works | Seen | Without a question (F14) |
| J06 | Follow a report to its final decision | Works | Seen |  |
| J07 | From an upheld report to the reward | **Partly** | Seen | Works from the notice, not from the report |
| J08 | Send again when the result is unknown | Works | Tests | While the app runs (R01) |
| J09 | Send a report when one is open at another shop | **Missing** | Trial | No end (F09) |
| J10 | From a notice to a reward that can be collected, and back | Works | Accepted record | Three kinds of notice |
| J11 | Several rewards from one purchase: each notice opens its own | **Partly** | Seen | Each carries its own reward; the rows look alike (F12) |
| J12 | From the notice of a return or correction to that change | **Deferred** | Seen | Decision 82, D10 (F03) |
| J13 | From the question about a handover to the answer | **Missing** | Seen | F03 |
| J14 | From a paused reward or a closed review to the reward | **Missing** | Seen | F03 |
| J15 | From a notice about a report to the report | **Missing** | Seen | F03 |
| J16 | From the notice of the deletion request to the request | **Missing** | Source | F03 |
| J17 | Open the notices from the bar and from Profile | Works | Tests | From the bar seen; from Profile tests of C4 |
| J18 | Go on after a failed read, or back from the background | **Partly** | Trial | F06 |
| J19 | Sign out; another customer signs in | Works | Tests |  |

**9 of 19 work (47.4%), 4 partly (21.1%), 5 are missing (26.3%), 1 is deferred (5.3%).**

## What belongs to C7

| Candidate | Where it stands | Proposal |
|---|---|---|
| Form, list and page of a report | Built in phase 05 from the rules; drawn by Astra (the list is not) | **C7:** redraw, correct |
| List of notices, their words, the way to each record | Built in phase 05; required by the rules; **not drawn: Astra has no list of notices** | **C7:** correct, complete |
| Kinds or reasons of a report to choose from | Neither in the rules (*text only*) nor drawn | Outside |
| Pictures or files with a report | The rules say text only | Outside |
| New and read | Nothing stored, planned for C8 | [C7-D08](owner-decisions.md#c7-d08) |
| *How can we help?*, contact, request number | Drawn; no rule, no people, nothing on the server | [C7-D07](owner-decisions.md#c7-d07) |
| A notice when a program is extended | Required by the rules, built nowhere | [C7-D09](owner-decisions.md#c7-d09) |
| Notices on the locked phone (push), messages from shops | Another subject with its own consent; no provider | Outside |
| Report of a receipt after an outage | The form exists on the website only | Outside |

## What Astra did not draw

46 of the 62 states: both lists, empty, loading, failure, old data, the question before text is lost, a rejection by the shop, and every notice except 050 and 062. They can be built from the parts accepted in C2, C4 and C6.

## Pictures

Astra beside the app: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [reports, form and keyboard](evidence/comparisons/reports-411.png) · [the faults](evidence/comparisons/findings-411.png) · [small phone, large text](evidence/comparisons/small-360x15.png). Where a drawing stands alone, no picture of the app was taken or none exists.
