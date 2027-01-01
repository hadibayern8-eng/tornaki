# Findings of Stage C7.1

The faults of [decision 83](../decision-83/findings.md) that belong to the notices, and what was added by decision 84. Back to the [record](README.md).

## 1. Corrected

| | Before | Now | Held by |
|---|---|---|---|
| **C7-F01** | A correction was announced as a return | The server names the change; a return, a correction and a corrected return have their own sentences | PostgreSQL with the real worker; texts in both languages; seen |
| **C7-F02** | *You can still escalate it*, also after the final decision | *Your report was rejected. Open it to see the reason.* The page says what is possible | Texts; seen |
| **C7-F03** | Eight of eleven kinds opened nothing | All eleven open their record | Flow, for each kind, its one read and Back; seen for rewards, changes, a report and the deletion request |
| **C7-F04** | *Paused after a return*, also after a correction | *Pickup of a reward was paused.* No cause is supposed | Texts; seen |
| **C7-F05** | The end of a question about a handover was called a return review | *A review of your reward was closed.* | Texts; seen |
| **C7-F06**, notices | Coming back emptied the list, or cut it to 20 | The list is no longer emptied or cut to 20. [What a refresh keeps](architecture.md#what-a-refresh-keeps); a failed one marks the rows as possibly old | Flow; seen |
| **C7-F07**, notices | A refused place in the list was asked for without end | The notices stay under a warning, and the next read begins at the newest. A place that leads back a second time is given up | Flow, simulated answers |
| **C7-F08**, notices | An unknown kind or a damaged date broke the page | Every answer is checked as a whole. An unknown kind is a plain row; a damaged answer is a failed read and never replaces what is shown | Domain, flow; unknown kind seen |
| **C7-F12**, notices | Rows looked alike | Each names its shop, program or report | Component; seen |
| **C7-F13**, notices | The phone's time, without saying so | The time of the shop or program. Only where there is none, *your phone's time* | Component with other zones; seen |

F03, F06 and F07 were reproduced again on the unchanged code of `f7244fe` before this was accepted as corrected. F01, F02, F04, F05 and F12 had been seen in decision 83, and F08 tried there; they were not reproduced a second time.

## 2. Added by decision 84

| | Requirement | Solution |
|---|---|---|
| **C7-R08** | It is not always known how much was returned | `fullReturn` is true, false or null on the whole way. Null reads *A return was recorded for your purchase at …*; the app never concludes a whole or a partial return |
| **C7-R09** | The notice may come later than the change | `recordedAt` and `deliveredAt` stay apart. The change is opened by the time at which it was recorded, and the checks of the history are as strict as before. When the two fall on different days, the row shows both. Tested with a notice that came a day later |
| **C7-R10** | The journey deferred from C6 | From the notice to the change, its purchase, its terms and each reward, and back to the notices. Nothing of the history's list is loaded. Counted again in [C6](../decision-82/coverage.md) |

## 3. Found while building

| | |
|---|---|
| **Slow part of the query** | The rule for how much was returned made PostgreSQL read the change lines of **all** customers. It now reads only those of the change. The history uses the same rule and gains too. A test refuses a full read of these tables |
| **The answer about a report** was not checked when one was opened | It is now, because notices open reports. The list of reports is not, and stays with C7.2 |

The independent review found two more, C7.1-01 and C7.1-02: [decision 84A](decision-84a.md).

## 4. Left to C7.2

[Corrected by decision 85](../decision-85/findings.md).

F09 (report open at another shop), F10 (*First response due* after the answer), F11 (long text), F14 (escalation by one tap), and F06, F07, F08, F12 and F13 for the reports. Risks R01 to R05 of decision 83 stay; R06, a report that is gone, is answered: the page says so and has no *Try again*.
