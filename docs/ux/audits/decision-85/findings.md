# Findings of Stage C7.2

The faults of [decision 83](../decision-83/findings.md) that belong to the reports. Those of the notices were [corrected by decision 84](../decision-84/findings.md). Back to the [record](README.md).

## 1. Corrected

Nine trials with the unchanged flow of `9844730` and prepared answers showed F06, F07, F08, F09 and F14 again: all nine failed. F10 to F13 were visible in its source and in the pictures of decision 83.

| | Before | Now | Held by |
|---|---|---|---|
| **C7-F06** | Reading again emptied the list or the report; a failed read left nothing; 20 of 40 rows remained | What is shown stays while it is read, and is marked as possibly old when that fails. Loaded pages and the place stay, also after a report was opened | Flow, component |
| **C7-F07** | A refused place in the list was asked for without end, a repeating one followed in a circle | The list of reports uses `paged-list.ts` like history and notices: given up after the second time, the rows stay | Flow |
| **C7-F08** | The list was not checked; a damaged row was shown | `readReport` and `readReportsPage` check every answer as a whole: another number, an unknown state, or facts that contradict each other are a failed read and never replace what is shown | Domain, flow |
| **C7-F09** | A report open at another shop: *Try again* without end | The existing report opens and says so: *No new report was created, and the text you just wrote was not added* | Flow, component; seen |
| **C7-F10** | *First response due* after the shop had replied | When the shop replied, in its place | Component; seen |
| **C7-F11** | Text cut at 1,000 characters without a word | The characters left are counted. A longer text stays as written, says how much is too much, and cannot be sent before it fits | Component; seen |
| **C7-F12** | Rows with a number and *Open* | Program, shop, reference, time and state | Component; seen |
| **C7-F13** | The phone's time, without saying so | The time of the program, with its zone named on the page. Only for a zone the phone does not know: *your phone's time*, said | Component with other zones; seen |
| **C7-F14** | One accidental tap escalated for good | A page of its own asks first. Its button ignores a press that began before the page was there. Cancel and Back send nothing | Flow, component; seen |

## 2. Found while building

| | |
|---|---|
| **An old report said to be sent** | When the reward already had a report at the **same** shop, the app said *Report … sent*. Now only a report the server has just created is said to be sent. At first also one whose first sending had no answer: [corrected by decision 85A](decision-85a.md#2-c72-01--an-older-report-said-to-be-sent-now) |
| **A different report after a lost answer** (C7.2-04) | It was said that no new report had been created and the text was not added, which nobody knew. [Corrected by decision 86](../decision-86/README.md#1-c72-04): the outcome of the first request is said to be unknown |
| **A doubt that could not end** | A report whose sending was never confirmed stayed in doubt even when a later read of the reward showed the report. That read now ends the doubt |
| **A state below the first page** | After a refresh, the first 20 rows were new and older ones kept the state they had. The refresh now goes on while a row below can still change, up to the pages that were loaded. Upheld reports were left out at first: [corrected by decision 85A](decision-85a.md#3-c72-02--an-upheld-report-that-stood-still) |

## 3. Tried before the push

| Case | What happens | Held by |
|---|---|---|
| The report was opened or escalated on another phone | The next read shows it; the question closes when nothing can be escalated any more | Flow |
| Answer after leaving the page, signing out, or another customer signing in | Shown nowhere; the operation stays with its customer and ends with the session | Flow, existing tests |
| Lost answer of a report or an escalation | Neither success nor failure is said. *Try again* sends the same request with the same key; nothing is sent by itself | Flow, component; seen |
| Two quick presses on *Send report* or *Yes, escalate* | One request | Flow, component |
| Language changed meanwhile | The texts change, the request does not | Component |
| The shop replied after the deadline | Support has the case; the reply stays in the steps | Domain, component |
| No reason, no shop name, no zone | What is missing is left out, never invented | Domain, component |
| A report that is rejected and can, or cannot, still be escalated | Follows the server alone | Domain, component |

## 4. Risks that stay

| | Risk | |
|---|---|---|
| C7-R01 | An unanswered report is remembered only while the app runs | **Requirement before the pilot**, as decided |
| C7-R02 | The first shop is chosen beforehand, as before. With several shops the wrong one may be reported | **Closed by [decision 85A](decision-85a.md#5-c7-r02--the-shop):** with several shops the customer chooses |
| C7-R11 | Android may repeat a request by itself. The app then may say *already exists* of the customer’s own new report | Low; [for the owner](../decision-86/README.md#1-c72-04) |
| C7-R05 | The website shows its own texts of reports and notices | Outside C7 |
| C7-R07 | Screen readers and real devices | Before the pilot |
