# Matrix of Stage D

All 68 screens that Astra drew for cashiers and managers, with their 119 states, 23 states that Astra did not draw and the work needs, and 31 journeys. Back to the [record](README.md). [Full table](traceability-matrix.csv), one line for each, with roles, ways in and out, code, server, rules and tests.

**Counted once each:** not again for Arabic, a size, Android or iPhone. Function and look are judged apart. The three groups are not added up. *Works* means: held by automated tests, and by earlier emulator pictures where there are any. Nothing was seen on a real phone.

## Figures

| Function | Drawn states | | Not drawn | | Journeys | |
|---|---|---|---|---|---|---|
| Fully working | 78 of 119 | 65.5% | 16 of 23 | 69.6% | 15 of 31 | 48.4% |
| Partially working | 30 of 119 | 25.2% | 3 of 23 | 13.0% | 13 of 31 | 41.9% |
| Missing | 5 of 119 | 4.2% | 4 of 23 | 17.4% | 2 of 31 | 6.5% |
| Intentionally deferred | 2 of 119 | 1.7% | 0 of 23 | 0.0% | 1 of 31 | 3.2% |
| Superseded by an approved decision | 4 of 119 | 3.4% | 0 of 23 | 0.0% | 0 of 31 | 0.0% |
| Unverified | 0 of 119 | 0.0% | 0 of 23 | 0.0% | 0 of 31 | 0.0% |

*Unverified* is empty because the question here is the function with synthetic data. What was never seen stands under [not verified](findings.md#not-verified).

| Look, drawn states | |
|---|---|
| Follows Astra | 0 of 119 |
| Partly: structure or parts are there | 35 of 119 |
| Does not follow | 67 of 119 |
| No page in the app | 17 of 119 |

## By area

| Area | Screens | States | Fully | Partly | Missing | Deferred | Superseded | Look | Part |
|---|---|---|---|---|---|---|---|---|---|
| Joining a shop | 3 | 7 | 0 | 6 | 0 | 1 | 0 | No page in the app | None for launch |
| Shop and account | 3 | 5 | 3 | 1 | 1 | 0 | 0 | Partly follows | D1 |
| Tiles and active sales | 3 | 16 | 9 | 4 | 1 | 0 | 2 | Does not follow | D1 |
| Entering and reviewing a purchase | 13 | 20 | 10 | 10 | 0 | 0 | 0 | Does not follow | D1 |
| The purchase code | 14 | 16 | 16 | 0 | 0 | 0 | 0 | Partly follows | D1 |
| Limited offers | 6 | 7 | 4 | 1 | 1 | 0 | 1 | Does not follow | D2 |
| Parked sales | 4 | 12 | 9 | 2 | 1 | 0 | 0 | Does not follow | D2 |
| Payment, void, shift close | 10 | 16 | 12 | 3 | 0 | 1 | 0 | Does not follow | D2 |
| Outage and lost access | 4 | 4 | 0 | 3 | 1 | 0 | 0 | Does not follow | D2 |
| Handing over a reward | 8 | 16 | 15 | 0 | 0 | 0 | 1 | Partly follows | D2 |

An area names its main part; single states belong to another one, as the full table says. Invitation pages are counted as *partly*, because they work on the website only.

## Drawn states that do not work fully

Every other drawn state works. F and R: [findings](findings.md). D: [questions](owner-decisions.md). MDA: the [audit](../decision-63/findings.md).

| Astra | State | | Missing or why | See |
|---|---|---|---|---|
| 02-001 | Cashier invitation | Partly | On the website only | F18, D08 |
| 02-001 invalid | Invalid invitation | Partly | On the website only | F18, D08 |
| 02-001 expired | Invitation expired | Partly | On the website only | F18, D08 |
| 02-001 accepted | Already accepted | Partly | On the website only | F18, D08 |
| 02-001 revoked | Invitation withdrawn | Partly | On the website only | F18, D08 |
| 02-002 | Scan invitation | Deferred | No camera in the app (decisions 41 and 51); the link opens by itself | D08 |
| 02-003 | Join Cedar Cup | Partly | On the website only | F18, D08 |
| 03-005 | Hamra shift | Partly | Role and account are not shown | MDA-011 |
| 03-006 | Cashier account | Missing | The whole page | MDA-047 |
| 04-007 baseline | Programs at Gemmayzeh | Superseded | Read-only tiles of phase 03, replaced by phase 04 | — |
| 04-007 empty | No live programs | Partly | No way to enter a pickup code | F01 |
| 04-007 ended | Program ended | Partly | Tiles are not read again while the shop is open | F05 |
| 04-007 future | Program not started | Superseded | The server never offers such a tile (business flow, Cashier checkout) | — |
| 04-007 pending | Unresolved sale | Partly | Held on the sale; nothing on the tiles, nothing after a restart | F11 |
| 04-007 paymentpending | Renewal being checked | Missing | The server sends the status; the app ignores it | F13 |
| 04-008 | Active sales | Partly | Only parked sales and sales awaiting payment; no count | F11, MDA-036 |
| 04-010 missing | Sandwich count missing | Partly | An empty field means: not for this purchase. Zero is refused | R01 |
| 04-010 wrongcurrency | Currency mismatch | Partly | One general sentence; the currency stands in each label | — |
| 04-011 below | No visit at US$4.99 | Partly | Known only when the code is made | F09 |
| 04-014 required | Receipt required | Partly | The field says optional; the receipt is asked for at Confirm paid | F08 |
| 04-015 | Review purchase | Partly | Shown beside the code, not before it | F09 |
| 04-016 | Eligible programs | Partly | Shown beside the code, not before it | F09 |
| 04-017 | One visit qualifies | Partly | Shown beside the code, not before it | F09 |
| 04-018 | Four points expected | Partly | Shown beside the code, not before it | F09 |
| 04-032 | Complete without offer? | Missing | No question: one tap closes the offer | F07 |
| 04-033 | Full price due | Partly | Does not say to take the full price | R02, MDA-034 |
| 04-034 | Full price settled | Superseded | Such a sale is not settled in Tornaki: it goes on as an ordinary purchase | R02 |
| 04-035 | Suspend this bill? | Missing | No question and no reminder to suspend the bill in the till | F07 |
| 04-038 timeout | Unapproved hold ended | Partly | Does not say that the time ended without the offer | MDA-034 |
| 04-038 revoked | Shop access removed | Partly | An error; no way to another shop | F14 |
| 04-039 integrated | POS payment verified | Deferred | No connection to the till system at launch | — |
| 04-044 | Payment failed | Partly | Only as a reason inside the void question | MDA-035 |
| 04-047 | Manager review | Partly | The work is on the website; the app does not say so | F15 |
| 04-048 | Shift reconciliation | Partly | For managers; a cashier has no hand-over | F15 |
| 04-049 | Checkout offline | Partly | Only a connection error | F12 |
| 04-050 | Give the receipt | Missing | The whole guidance | F12 |
| 04-051 | Shop access removed | Partly | An error; no way to another shop | F14 |
| 05-053 program | Wrong program | Superseded | Any program tile accepts the code; the app names the program and the reward (decision 51) | R04 |
| 04-065 | Reconcile original sale | Partly | For managers; no search by reference | F15 |
| 04-066 wrongcurrency | Currency mismatch | Partly | One general sentence | — |
| 04-067 | Eligible programs | Partly | Shown beside the code, not before it | F09 |

## States that Astra did not draw

| | State | | Missing | See | Part |
|---|---|---|---|---|---|
| S01 | The person is signed in; staff or customer is not known yet | Works | — | — | D1 |
| S02 | The tiles are read again: after a return to the app, on request, after a refusal | Missing | No way to refresh, except for people with several shops | F05 | D1 |
| S03 | A purchase without an answer is held | Works | — | — | D1 |
| S04 | Leaving with typed input asks first | Works | — | — | D1 |
| S05 | Connection lost while waiting for the scan | Works | — | — | D1 |
| S06 | The code of an open purchase cannot be shown again | Works | — | — | D1 |
| S07 | The customer goes away without scanning | Partly | Only Void, with a reason that is not true | F06 | D1 |
| S08 | Purchase credited through an outage claim | Works | — | — | D2 |
| S09 | Purchase claimed by the customer | Works | — | — | D2 |
| S10 | Scanned purchase expired without a claim | Works | — | — | D2 |
| S11 | The offer is refused for this customer, or sold out | Works | — | — | D2 |
| S12 | An offer without loyalty | Partly | The app shows an expected credit that does not come | F03 | D1 |
| S13 | Manager: list of unresolved sales at shift close | Works | — | — | D2 |
| S14 | Manager: a sale opened from shift close | Works | — | — | D2 |
| S15 | A list with more pages, or a page that fails | Works | — | — | D2 |
| S16 | The reservation of a reward ended | Works | — | — | D2 |
| S17 | Collection cancelled by the cashier | Works | — | — | D2 |
| S18 | The customer left without confirming; reported to the manager | Works | — | — | D2 |
| S19 | The reward is reserved by a colleague, or under review | Works | — | — | D2 |
| S20 | A reward may still be collected, but the shop has no live program | Missing | No way to enter the code | F01 | D1 |
| S21 | The app was restarted during an open operation | Missing | Recovery across a restart | F11 | Before a pilot |
| S22 | Sign-out while a sale is open or uncertain | Partly | No question | F10 | D2 |
| S23 | The other workspace of the same person | Missing | Everything | MDA-047, D02 | D3 |

## Journeys

| | Journey | | Missing | See | Part |
|---|---|---|---|---|---|
| J01 | Sign in; the only shop opens | Works | — | — | D1 |
| J02 | Choose or change the shop | Works | — | — | D1 |
| J03 | Accept an invitation and begin to work | Partly | Website, then the app | F18 | None |
| J04 | See where I work and in which role; account | Partly | Shop and name are shown; role and account are missing | MDA-011, MDA-047 | D1, D3 |
| J05 | Change between work and my own cards | Missing | Everything | D02 | D3 |
| J06 | Ordinary purchase, one program: enter, code, scan, next customer | Partly | The app waits for Done | F02 | D1 |
| J07 | One purchase for several programs | Partly | One long form; the app waits for Done | MDA-032, F02 | D1 |
| J08 | Correct a purchase before the scan | Works | — | — | D1 |
| J09 | Code ran out; show a fresh one | Works | — | — | D1 |
| J10 | The customer does not scan; go on | Partly | Only an untrue reason | F06 | D1 |
| J11 | The answer to a new purchase is lost; recover | Works | — | — | D1 |
| J12 | Offer: customer confirms, pay, confirm paid, next customer | Partly | The app waits for Done | F02 | D2 |
| J13 | Offer that needs a receipt | Works | — | F08 | D2 |
| J14 | Offer refused or not wanted; go on without it | Partly | No question; no word about the full price | F07 | D2 |
| J15 | Park and resume my own sale | Works | — | — | D2 |
| J16 | Resume the sale of a colleague | Works | — | — | D2 |
| J17 | The parking time ends | Partly | The result does not say so | MDA-034 | D2 |
| J18 | Confirm paid without an answer; recover | Works | — | — | D2 |
| J19 | Payment failed; void | Works | — | — | D2 |
| J20 | Find an open sale after a restart | Partly | Parked and awaiting payment only | F11 | Before a pilot |
| J21 | Manager closes the shift | Works | — | — | D2 |
| J22 | Cashier hands an unresolved sale to the manager | Partly | The manager sees it; the cashier is not told how | F15 | D2 |
| J23 | Reward: code, hand over, customer confirms | Works | — | — | D2 |
| J24 | Collection QR ran out; show a fresh one | Works | — | — | D2 |
| J25 | The customer leaves without confirming; report | Works | — | — | D2 |
| J26 | Code refused: wrong, ended, collected, paused | Works | — | — | D2 |
| J27 | Collect after the program ended, where a later deadline was granted | Partly | Only while another program is live at the shop | F01 | D1 |
| J28 | Tornaki is not reachable at the till | Missing | Guidance for cashier and customer | F12 | D2 |
| J29 | My access to the shop is taken away while I work | Partly | The server refuses; the app leads nowhere | F14 | D2 |
| J30 | Return or correction: send the customer to the manager | Partly | On the website; not said in the app | F15 | D2 |
| J31 | The till system settles by itself | Deferred | No connection to a till system at launch | — | None |
