# Matrix of Stage C7 after C7.2

The 62 states and 19 journeys of [decision 83](../decision-83/matrix.md), counted the same way. **Stage C7 was closed with these figures** by [decision 86](../decision-86/README.md#3-stage-c7-closed-for-development). Back to the [record](README.md). [Full table](traceability-matrix.csv).

## Function

| States | Decision 83 | Decision 84 | Decision 85 | |
|---|---|---|---|---|
| Full | 29 | 47 | 58 | 93.5% |
| Partly | 24 | 10 | 0 | 0.0% |
| Missing | 3 | 1 | 0 | 0.0% |
| Deferred | 5 | 4 | 4 | 6.5% |
| Unverified | 1 | 0 | 0 | 0.0% |

| Journeys | Decision 83 | Decision 84 | Decision 85 | |
|---|---|---|---|---|
| Full | 9 | 15 | 19 | 100.0% |
| Partly | 4 | 3 | 0 | 0.0% |
| Missing | 5 | 1 | 0 | 0.0% |
| Deferred | 1 | 0 | 0 | 0.0% |
| Unverified | 0 | 0 | 0 | 0.0% |

**C7.2, the reports:** all 32 of its 32 states work, 21 before; all 10 of its 10 journeys, 6 before. Two of these states and journeys, S60 and J18, are shared with the notices.

**Not all 62 states work.** Four are deferred by the owner and were not built:

| No. | State | Where |
|---|---|---|
| S14 | How can we help? | Outside C7 |
| S15 | Contact support | Outside C7 |
| S16 | Support request saved | Outside C7 |
| S59 | New and read notices | C8 |

## Look

| The 16 drawn states | Decision 83 | Decision 84 | Decision 85 |
|---|---|---|---|
| Follows, with approved differences | 1 | 2 | 2: 050 and 062 |
| Follows, with differences [approved by decision 85A](decision-85a.md) | 0 | 0 | 11: CUS-05-063 to 068 |
| Follows in part | 11 | 11 | 0 |
| No page in the app | 4 | 3 | 3: 074, 084, 085 (outside C7) |

The differences are in [look](look.md).

## What changed

**Basis.** *Seen*: on the Android emulator with the local server and its database. *Tests*: automated tests only. Nothing was seen on an iPhone or on a physical phone.

| No. | State or journey | Before | Now | Basis | |
|---|---|---|---|---|---|
| S01 | Report refused pickup | Full | **Full** | Seen | Characters left; a text that is too long is kept and cannot be sent; no time is asked for |
| S02 | Waiting for manager | Full | **Full** | Seen | Drawn state in the title; times of the program |
| S03 | Automatically escalated | Full | **Full** | Seen | As drawn, in a neutral note |
| S04 | Manager replied | Partly | **Full** | Seen | When the shop replied, in place of the deadline that was met |
| S05 | Investigation ongoing | Partly | **Full** | Seen | One page with *Manager replied*: the same state of the server |
| S06 | Support review | Full | **Full** | Seen | As drawn |
| S07 | Investigation open | Full | **Full** | Seen | One page with *Support review*: the same state of the server |
| S08 | Report not upheld | Full | **Full** | Seen | The reason that support wrote; no further step is offered |
| S09 | Case closed | Full | **Full** | Seen | Says that the reward was collected; leads to the history |
| S10 | Support took over | Full | **Full** | Seen | As drawn, in a neutral note |
| S11 | Pickup arranged | Partly | **Full** | Seen | Leads to the reward; the date that holds now |
| S17 | Your reports | Partly | **Full** | Seen | Program, shop, reference, time and state on every row |
| S18 | No reports | Full | **Full** | Tests | New words, accepted empty page |
| S19 | Reports load for the first time | Full | **Full** | Tests | Moved to the shared list |
| S20 | The first read of the reports fails | Full | **Full** | Tests | Moved to the shared list |
| S21 | Reports read again, or that read fails | Partly | **Full** | Tests | The rows stay while it is read, and when it fails, under a warning |
| S22 | More than 20 reports | Full | **Full** | Tests | Loaded pages stay when a report is opened and after Back |
| S23 | Reports: the place in the list is refused or goes in a circle | Partly | **Full** | Tests | Given up after the second time; the rows stay |
| S24 | Report rejected by the shop | Full | **Full** | Seen | Until when support can be asked; asked first |
| S25 | The report was sent | Full | **Full** | Seen | Said only for a report created now |
| S26 | Result of sending unknown | Full | **Full** | Seen; Tests | Held as sent, the same request again; since [decision 85A](decision-85a.md) said to be on file, not sent, when nobody can tell; since [decision 86](../decision-86/README.md#1-c72-04) also when a different report comes back |
| S27 | The reward already has a report | Full | **Full** | Seen | Unchanged |
| S28 | A report is already open at another shop | Missing | **Full** | Seen | Opens the existing report and says that no new one was created |
| S29 | The server refuses a report | Full | **Full** | Tests | Unchanged |
| S30 | Leaving the form with text | Full | **Full** | Tests | Unchanged |
| S31 | Very long text in the form | Partly | **Full** | Seen | Kept whole, counted, not sent until it fits |
| S32 | A report cannot be loaded | Full | **Full** | Tests | Unchanged |
| S33 | An open report is read again, or that read fails | Partly | **Full** | Tests | The report stays, marked as possibly old when the read fails |
| S34 | A report that is gone or not the customer’s | Full | **Full** | Tests | Unchanged since C7.1 |
| S35 | Escalating a report | Full | **Full** | Seen | A question first; Cancel and Back send nothing |
| S36 | Damaged answer about a report | Partly | **Full** | Tests | The list and every opened report are checked as a whole |
| S60 | Phone set to another time zone | Partly | **Full** | Tests | Reports in the time of their program; an unknown zone is said to be the phone’s time |
| J01 | Journey: Report a refused reward from its page | Full | **Full** | Seen | Unchanged |
| J02 | Journey: Open a report from Profile and come back | Full | **Full** | Seen | Unchanged |
| J03 | Journey: Come back to the same place in a long list of reports | Partly | **Full** | Tests | Place and loaded pages stay |
| J04 | Journey: Open the report from its reward or from the history, and back | Full | **Full** | Seen | Unchanged |
| J05 | Journey: Escalate a report | Full | **Full** | Seen | With the question |
| J06 | Journey: Follow a report to its final decision | Full | **Full** | Seen; Tests | Each state seen; the steps in between by tests |
| J07 | Journey: From an upheld report to the reward | Partly | **Full** | Seen; Tests | *View reward* on every report, and Back to it |
| J08 | Journey: Send again when the result is unknown | Full | **Full** | Seen | Unchanged, for the report and for the escalation |
| J09 | Journey: Send a report when one is open at another shop | Missing | **Full** | Seen | The other shop’s report opens; the new text is said not to be added |
| J18 | Journey: Go on after a failed read, or back from the background | Partly | **Full** | Tests | The reports too |
