# Matrix of Stage C6

34 pages and states and 13 journeys of History, before anything is built. Back to the [record](README.md).

The [full table](traceability-matrix.csv) has for each state the drawing, the code, the data, what is missing, the differences, what it depends on and the proposed scope. Every state is counted **once** for its function and, if Astra drew it, **once** for its look. The two never influence each other.

## Figures

| Function | Drawn by Astra | Not drawn | Together | |
|---|---|---|---|---|
| **Works fully** | 1 | 7 | **8 of 34** | 23.5% |
| **Works partly** | 7 | 11 | **18 of 34** | 52.9% |
| **Missing** | 2 | 6 | **8 of 34** | 23.5% |
| Deferred, superseded, unverified | 0 | 0 | 0 | Parts of 057 only, [below](#what-is-drawn-and-not-proposed) |

| Look, the 10 drawn states | |
|---|---|
| Exactly as drawn | 0 |
| **Follows, with approved differences** | **1 of 10**: 022, delivered and accepted with C1 |
| **Does not follow** | **1 of 10**: 057 |
| **No page in the app to compare** | **8 of 10** |

**Without 022, which is no work of C6,** nine drawn states remain: none works fully, 7 partly, 2 missing; none follows Astra.

The ten drawn states belong to six screens: 022, 057, 058, 059 (four states), 062 (two), 091. All were found under these numbers in both languages. Revision 01 replaces 057 in both languages and the Arabic of 058, 059, 062 and 091; the four special states exist only in the final design. **060 and 061** lie in the same folder, are pages of a reward and were delivered in C2: not counted here.

## State by state

**Basis:** *Seen*: on the Android emulator or in the answers of the local server. *Observed in the flow*: the unchanged code of the app, run with prepared answers. *Tests*: an automated test of the accepted regression holds it. *Source*: read in the code.

| No. | Astra | State | Function | Basis | Missing |
|---|---|---|---|---|---|
| 1 | 022 | Past programs | Full | Accepted record | Nothing |
| 2 | 057 | Your history | **Partly** | Seen | No row opens; no lead sentence, symbols or arrows |
| 3 | 058 | Purchase receipt | **Missing** | Source | The page |
| 4 | 059 | Partial return | **Partly** | Seen | How many, balance before and after, link to the purchase |
| 5 | 059 | Full return | **Partly** | Source | That it was the whole purchase; the numbers |
| 6 | 059 | Collected reward in review | **Partly** | Source | Nothing of it in History, no way from the return to the reward |
| 7 | 059 | Manager review closed | **Partly** | Source | As above |
| 8 | 062 | Adjustment recorded | **Partly** | Seen | Balance before and after |
| 9 | 062 | Your progress changed (from a notice) | **Partly** | Source | The way from the notice to the change |
| 10 | 091 | Original terms | **Missing** | Source | The page and its data |
| 11 | — | First loading | Full | Source | Nothing |
| 12 | — | No activity yet | Full | Source | Nothing |
| 13 | — | First read failed | Full | Seen | Nothing |
| 14 | — | A later read failed | **Partly** | Seen | The records seen before stay on the page (C6-F02) |
| 15 | — | Opened again, or back from the background | **Partly** | Observed in the flow | Loaded pages and the place in the list (C6-F02) |
| 16 | — | More than 20 records | Full | Observed in the flow | Nothing |
| 17 | — | The next page failed | Full | Observed in the flow | Nothing |
| 18 | — | The place in the list is refused or goes in a circle | **Partly** | Observed in the flow, simulated answer | A way on (C6-F04) |
| 19 | — | Damaged answer or unknown kind of record | **Missing** | Observed in the flow, simulated answer | Any check of the answer (C6-F05) |
| 20 | — | Purchase that waits for payment | **Partly** | Seen | Its state (C6-F01) |
| 21 | — | Cancelled purchase | **Partly** | Seen | Its state (C6-F01) |
| 22 | — | Purchase credited after an outage | **Partly** | Seen | The time of the purchase (C6-F06); its page |
| 23 | — | Return corrected | **Partly** | Seen | Which return, how many, the balance |
| 24 | — | Reward earned | **Partly** | Seen | The way to the reward; what it is |
| 25 | — | Reward collected | **Partly** | Tests of the server | The way to the reward; which program |
| 26 | — | Report filed | **Partly** | Seen | The way to the report; its state |
| 27 | — | Phone set to another time zone | **Partly** | Seen | The shop's time, or the name of the zone (C6-F03) |
| 28 | — | Arabic, small phone, large text | Full | Seen | Nothing |
| 29 | — | Session ended, sign-out, other customer | Full | Tests; observed in the flow | Nothing |
| 30 | — | Details load, or cannot be loaded | **Missing** | Source | The state |
| 31 | — | A record that is not the customer's, or is gone | **Missing** | Source | The state |
| 32 | — | Back from the details to the same place | **Missing** | Source | The way |
| 33 | — | Purchase with several changes | **Missing** | Source | The state |
| 34 | — | Purchase that counted in several programs | **Missing** | Source | The state |

## Journeys

| No. | Journey | State | Basis |
|---|---|---|---|
| 1 | Open History from the wallet, and back | Works | Opened: seen. Back: tests |
| 2 | Open History from Past programs, and back | Works | Tests |
| 3 | Open History from a collected or expired reward, and back | Works | Tests |
| 4 | Read on beyond 20 records | Works | Observed in the flow |
| 5 | Find out what a purchase earned | **Missing** | No page |
| 6 | Understand a return | **Partly**: that and why, not how many nor the balance | Seen |
| 7 | Understand a correction | **Partly**: as above | Seen |
| 8 | See whether a purchase was paid or cancelled | **Missing** | Seen: C6-F01 |
| 9 | Look up the terms that applied | **Missing** | No page |
| 10 | Go from a record to its reward or report | **Missing**; both open from elsewhere | Source |
| 11 | Go from the notice of a change to the change | **Missing** | Source |
| 12 | Go on after a failure, or back from the background | **Partly**: the list is lost or shortened | Seen: C6-F02 |
| 13 | Sign out, another customer signs in | Works | Tests |

**5 of 13 work (38.5%), 3 partly (23.1%), 5 are missing (38.5%).**

## What is drawn and not proposed

| Astra, 057 | Finding | Proposal |
|---|---|---|
| Rows *Purchase receipt* and *Purchase settled* for one purchase | Tornaki stores one purchase with a state, and one time of settlement | One row with its state ([C6-D01](owner-decisions.md#c6-d01)) |
| *Group settled* | No such event exists; the program tells what a purchase counted for | Leave out |
| *Pickup expired*, *Waiting for manager* | Not events of History. The reward's own page and Past programs show them | Leave out, later if wanted |
| *Claim outage receipt* | The form exists on the website only; the drawing of it is deferred | Leave out until the app has the form ([C6-D09](owner-decisions.md#c6-d09)) |

## Pictures

Astra beside the app: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · [the faults](evidence/comparisons/findings-411.png). Where the app has no page, only the drawing is shown.
