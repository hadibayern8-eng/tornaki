# Coverage of Stage C6

The 34 states and 13 journeys of the [assessment](../decision-81/matrix.md), counted the same way after decision 82. **Accepted as final by [decision 83](../decision-83/README.md).** State 9 and journey 11 are left to C7 on purpose, and [examined there](../decision-83/data.md). Back to the [record](README.md). The [full table](traceability-matrix.csv) adds the drawing, code and address of each.

**Since [decision 84](../decision-84/README.md) (Stage C7.1, not accepted yet):** state 9 and journey 11 work, seen on the emulator in both languages. Counted again, that is **34 of 34 states and 13 of 13 journeys**, and all 10 drawn states have their page. The tables below stay as decision 83 accepted them.

**Function and look are separate.** That a page works does not say that its look is approved.

| Function | Decision 81 | Decision 82 |
|---|---|---|
| **Works fully** | 8 of 34, 23.5% | **33 of 34, 97.1%** |
| Works partly | 18 | 0 |
| Missing | 8 | 0 |
| Deferred by the owner | 0 | 1: state 9, the way from a notice (D10, stage C7) |

| Look, the 10 drawn states | Decision 81 | Decision 82 |
|---|---|---|
| Exactly as drawn | 0 | 0 |
| **Follows, with [approved differences](astra.md#approved-by-decision-82a)** | 1: 022 | **9: 022, 057, 058, 059 (four), 062, 091** |
| Does not follow | 1 | 0 |
| No page of its own | 8 | 1: 062 from a notice (C7) |

## State by state

**Basis.** *Seen*: on the Android emulator with the local server and its database. *Tests*: held by automated tests only. *Simulated answer*: made by the test, never seen from our server. Nothing was seen on an iPhone, a physical phone or an installed build.

**Counted:** 21 states seen on the emulator, **11 by automated tests only** (11, 12, 13, 17, 18, 19, 24, 26, 29, 30, 31), 1 from an accepted earlier record, 1 deferred. The report of decision 82 said eight by tests only; that number was wrong ([decision 82A](decision-82a.md#5-coverage-counted-again)).

| No. | Astra | State | Before | Now | Basis | What changed |
|---|---|---|---|---|---|---|
| 1 | 022 | Past programs | Full | **Full** | Accepted record | Unchanged; its way to the history was used |
| 2 | 057 | Your history | Partly | **Full** | Seen | Every record opens; lead, symbol, arrow, state |
| 3 | 058 | Purchase receipt | Missing | **Full** | Seen | New page |
| 4 | 059 | Partial return | Partly | **Full** | Seen | Number, balance before and after, reason, link to the purchase |
| 5 | 059 | Full return | Partly | **Full** | Seen | Named only by the shop’s word; its numbers |
| 6 | 059 | Collected reward in review | Partly | **Full** | Seen | The review on the page of the return, and the way to the reward; with several rewards, to each one from its own program ([82C](decision-82c.md)) |
| 7 | 059 | Manager review closed | Partly | **Full** | Seen | The shop’s result and reason |
| 8 | 062 | Adjustment recorded | Partly | **Full** | Seen | Number, balance before and after, reason |
| 9 | 062 | Your progress changed (from a notice) | Partly | **Deferred** | D10 | The page exists (state 8); the way from the notice is stage C7 |
| 10 | 091 | Original terms | Missing | **Full** | Seen | New page |
| 11 | Not drawn | First loading | Full | **Full** | Tests | Unchanged |
| 12 | Not drawn | No activity yet | Full | **Full** | Tests | New words |
| 13 | Not drawn | First read failed | Full | **Full** | Tests | Unchanged; the same when the session is over |
| 14 | Not drawn | A later read failed | Partly | **Full** | Seen | The records stay, with a warning (F02) |
| 15 | Not drawn | Opened again, or back from the background | Partly | **Full** | Seen; Tests | Loaded pages and place stay (F02) |
| 16 | Not drawn | More than 20 records | Full | **Full** | Seen | Unchanged |
| 17 | Not drawn | The next page failed | Full | **Full** | Tests | Unchanged |
| 18 | Not drawn | The place in the list is refused or goes in a circle | Partly | **Full** | Tests, simulated answer | Begins again, or ends (F04) |
| 19 | Not drawn | Damaged answer or unknown kind of record | Missing | **Full** | Tests, simulated answer | Every answer is checked; unknown kinds are plain rows (F05) |
| 20 | Not drawn | Purchase that waits for payment | Partly | **Full** | Seen | Waiting for payment (F01) |
| 21 | Not drawn | Cancelled purchase | Partly | **Full** | Seen | Cancelled (F01) |
| 22 | Not drawn | Purchase credited after an outage | Partly | **Full** | Seen | Three times apart; its page (F06) |
| 23 | Not drawn | Return corrected | Partly | **Full** | Seen | Which return, how many, the balance |
| 24 | Not drawn | Reward earned | Partly | **Full** | Tests | Opens the reward |
| 25 | Not drawn | Reward collected | Partly | **Full** | Seen | Program, and opens the reward |
| 26 | Not drawn | Report filed | Partly | **Full** | Tests | Opens the report |
| 27 | Not drawn | Phone set to another time zone | Partly | **Full** | Seen | The shop’s time, zone named (F03) |
| 28 | Not drawn | Arabic, small phone, large text | Full | **Full** | Seen | The new pages as well |
| 29 | Not drawn | Session ended, sign-out, other customer | Full | **Full** | Tests | All pages of the history end with the session |
| 30 | Not drawn | Details load, or cannot be loaded | Missing | **Full** | Tests | Loading; failure with *Try again*; old data named |
| 31 | Not drawn | A record that is not the customer's, or is gone | Missing | **Full** | Tests | *This purchase cannot be shown* |
| 32 | Not drawn | Back from the details to the same place | Missing | **Full** | Seen | One page at a time, to the same place |
| 33 | Not drawn | Purchase with several changes | Missing | **Full** | Seen | A list of the changes, oldest first |
| 34 | Not drawn | Purchase that counted in several programs | Missing | **Full** | Seen | A field for each program, terms for each |

## Journeys

| No. | Journey | Before | Now | Basis |
|---|---|---|---|---|
| 1 | Open the history from the wallet, and back | Works | Works | Seen |
| 2 | From *Past programs*, and back | Works | Works | Tests |
| 3 | From a collected or expired reward, and back | Works | Works | Tests |
| 4 | Read on beyond 20 records | Works | Works | Seen |
| 5 | Find out what a purchase earned | Missing | **Works** | Seen |
| 6 | Understand a return | Partly | **Works** | Seen |
| 7 | Understand a correction | Partly | **Works** | Seen |
| 8 | See whether a purchase was paid or cancelled | Missing | **Works** | Seen |
| 9 | Look up the terms that applied | Missing | **Works** | Seen |
| 10 | Go from a record to its reward or report | Missing | **Works** | Reward: seen, since 82C also each of several. Report: tests |
| 11 | Go from the notice of a change to the change | Missing | **Deferred to C7** (D10) | — |
| 12 | Go on after a failure, or back from the background | Partly | **Works** | Seen |
| 13 | Sign out, another customer signs in | Works | Works | Tests |

**12 of 13 work (92.3%); one is deferred.** New beside them: the clock on Profile, which completes decision 73 (seen).
