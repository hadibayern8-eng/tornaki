# Matrix of Stage C7 after C7.1

The count after the reports: [decision 85](../decision-85/matrix.md).

The 62 states and 19 journeys of [decision 83](../decision-83/matrix.md), counted the same way. The count of decision 83 stays as it was; here both stand side by side. Back to the [record](README.md). [Full table](traceability-matrix.csv).

## C7.1, the notices

| | Decision 83 | Decision 84 |
|---|---|---|
| **States that work fully** | 6 of 23 | **23 of 23** |
| **Journeys that work** | 2 of 8 | **8 of 8** |

Two more are shared with the reports and **half done**: the time zone (S60) and going on after a failed read (J18). The notices' half works.

**Look.** One of these states is drawn by Astra, 062. Its notice now opens the page of C6, whose differences are approved. The list itself has no drawing; its [look](look.md) waits for the owner.

## C7 as a whole

| States | Decision 83 | Decision 84 | |
|---|---|---|---|
| Full | 29 | 47 | 75.8% |
| Partly | 24 | 10 | 16.1% |
| Missing | 3 | 1 | 1.6% |
| Deferred | 5 | 4 | 6.5% |
| Unverified | 1 | 0 | 0.0% |

| Journeys | Decision 83 | Decision 84 | |
|---|---|---|---|
| Full | 9 | 15 | 78.9% |
| Partly | 4 | 3 | 15.8% |
| Missing | 5 | 1 | 5.3% |
| Deferred | 1 | 0 | 0.0% |

| Look, the 16 drawn states | Decision 83 | Decision 84 |
|---|---|---|
| Follows, with approved differences | 1 | 2: 050 and 062 |
| Follows in part | 11 | 11, the form and pages of a report (C7.2) |
| No page in the app | 4 | 3: 074, 084, 085 (outside C7) |

**C7 is not complete.** The reports are C7.2.

## What changed

**Basis.** *Seen*: on the Android emulator with the local server and its database; an empty list, failures, the older server and a report that is gone were simulated by a proxy. *Tests*: automated tests only. *Seen; Tests*: the row was seen, the opening of its record is held by tests.

| No. | State or journey | Before | Now | Basis | |
|---|---|---|---|---|---|
| S12 | Your progress changed | Deferred | **Full** | Seen | The notice opens the change itself |
| S34 | A report that is gone or not the customer’s | Unverified | **Full** | Seen | *This report cannot be opened*, and the way back |
| S36 | Damaged answer about a report | Missing | **Partly** | Tests | An opened report is checked; the list of reports is not (C7.2) |
| S37 | List of notices | Partly | **Full** | Seen | Shop, program or report on every row |
| S38 | No notices | Full | **Full** | Seen | New words, accepted empty page |
| S39 | Notices load for the first time | Full | **Full** | Tests | Unchanged |
| S40 | The first read of the notices fails | Full | **Full** | Seen | Unchanged |
| S41 | Notices read again, or that read fails | Partly | **Full** | Seen | The rows stay while it is read, and when it fails; [what a refresh keeps](architecture.md#what-a-refresh-keeps) |
| S42 | More than 20 notices | Full | **Full** | Seen | A failed next page keeps the rows |
| S43 | Notices: the place in the list is refused or goes in a circle | Partly | **Full** | Tests | Given up after the second time; the rows stay |
| S44 | Damaged answer or unknown kind of notice | Missing | **Full** | Seen; Tests | Unknown kind: a plain row. Damaged: a failed read |
| S45 | Notice: a paused reward can be collected again | Full | **Full** | Seen | New words |
| S46 | Notice: a reward is available after a report | Full | **Full** | Seen | New words |
| S47 | Notice: a cashier reported a handover | Partly | **Full** | Seen | Opens the reward with the question |
| S48 | Notice: a reward was paused | Partly | **Full** | Seen; Tests | No cause supposed; opens the reward |
| S49 | Notice: a review was closed | Partly | **Full** | Seen; Tests | Right for both kinds of review; opens the reward |
| S50 | Notice: part of a purchase was returned | Partly | **Full** | Seen | Opens the return |
| S51 | Notice: a whole purchase was returned | Partly | **Full** | Seen; Tests | Says that it was the whole purchase |
| S52 | Notice: a purchase was corrected | Partly | **Full** | Seen; Tests | Says *corrected* |
| S53 | Notice: a return was corrected | Partly | **Full** | Seen | Says that a return was corrected |
| S54 | Notice: the shop answered a report | Partly | **Full** | Seen; Tests | Opens the report |
| S55 | Notice: support has the report | Partly | **Full** | Seen; Tests | Opens the report |
| S56 | Notice: the shop rejected a report | Partly | **Full** | Seen | Opens the report |
| S57 | Notice: support rejected a report | Partly | **Full** | Tests | No promise of a further step |
| S58 | Notice: the deletion request was received | Partly | **Full** | Seen | Opens the receipt of the request |
| S60 | Phone set to another time zone | Partly | **Partly** | Tests | Notices right; reports still in the phone’s time (C7.2) |
| J10 | From a notice to a reward that can be collected, and back | Full | **Full** | Tests | All six kinds about rewards |
| J11 | Several rewards from one purchase: each notice opens its own | Partly | **Full** | Seen; Tests | Rows name the program |
| J12 | From the notice of a return or correction to that change | Deferred | **Full** | Seen | Also with two rewards, and told a day later |
| J13 | From the question about a handover to the answer | Missing | **Full** | Seen |  |
| J14 | From a paused reward or a closed review to the reward | Missing | **Full** | Tests |  |
| J15 | From a notice about a report to the report | Missing | **Full** | Seen |  |
| J16 | From the notice of the deletion request to the request | Missing | **Full** | Seen |  |
| J17 | Open the notices from the bar and from Profile | Full | **Full** | Seen |  |
| J18 | Go on after a failed read, or back from the background | Partly | **Partly** | Seen | Notices work; reports not (C7.2) |

## What is still open

| No. | State or journey | Function | Where |
|---|---|---|---|
| S04 | Manager replied | Partly | C7.2 |
| S05 | Investigation ongoing | Partly | C7.2 |
| S11 | Pickup arranged | Partly | C7.2 |
| S14 | How can we help? | Deferred | Outside C7 |
| S15 | Contact support | Deferred | Outside C7 |
| S16 | Support request saved | Deferred | Outside C7 |
| S17 | Your reports | Partly | C7.2 |
| S21 | Reports read again, or that read fails | Partly | C7.2 |
| S23 | Reports: the place in the list is refused or goes in a circle | Partly | C7.2 |
| S28 | A report is already open at another shop | Missing | C7.2 |
| S31 | Very long text in the form | Partly | C7.2 |
| S33 | An open report is read again, or that read fails | Partly | C7.2 |
| S36 | Damaged answer about a report | Partly | C7.2 |
| S59 | New and read notices | Deferred | C8 |
| S60 | Phone set to another time zone | Partly | C7.1 and C7.2 |
| J03 | Come back to the same place in a long list of reports | Partly | C7.2 |
| J07 | From an upheld report to the reward | Partly | C7.2 |
| J09 | Send a report when one is open at another shop | Missing | C7.2 |
| J18 | Go on after a failed read, or back from the background | Partly | C7.1 and C7.2 |
