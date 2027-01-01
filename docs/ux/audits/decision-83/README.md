# Decision 83 · Stage C6 closed, Stage C7 assessed

The owner accepts Stage C6, the customer's history, for development. Stage C7, reports and notices, is examined against Astra's design, the approved rules and the running app. **Nothing was built or corrected.**

**State (January 1, 2027):** Decisions 82, 82A, 82B and 82C and Stage C6 are **accepted and closed for development** at `5f6baba`. C7 is **assessed.** C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

**Since then:** [decision 84](../decision-84/README.md) accepts this assessment, answers C7-D01 to C7-D10, and authorizes C7.1, notices. [Decision 85](../decision-85/README.md) accepts C7.1 for development and delivers C7.2, reports, which is not accepted yet. What follows is the state before C7.1 and stays as it was written.

| Document | Answers |
|---|---|
| This page | What was accepted, the result of the assessment, its evidence and limits |
| [Matrix](matrix.md) | 62 pages and states and 19 journeys, with the figures; [the full table](traceability-matrix.csv) |
| [Reports, notices and their data](data.md) | Every kind of notice and where it should lead; what the server stores and returns; fourteen questions |
| [Findings](findings.md) | Fourteen faults, seven risks, Astra and the rules |
| [Readiness](readiness.md) | The extension of the server, the structure of the app, two proposed assignments |
| [Decisions for the owner](owner-decisions.md) | C7-D01 to C7-D10; seven are needed before C7 |
| [Index of pictures](evidence/index.csv) | Every picture with its state, data and origin |

**Boards.** Astra beside the app: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [reports and form](evidence/comparisons/reports-411.png) · [the faults](evidence/comparisons/findings-411.png) · [small phone, large text](evidence/comparisons/small-360x15.png)

## 1. Stage C6 accepted

On [run 53107208833](https://github.com/hadibayern8-eng/tornaki/actions/runs/53107208833) at `5f6baba19468acbb5294bffb96bd37edc191ce6f`: all nine jobs successful; 5,805 unit, 645 component, 1,035 integration and 174 browser tests passed, 106 browser tests skipped, 7,659 passed together. The figures were read again in the logs of the jobs. The run was not repeated.

| | Decision |
|---|---|
| D1 | [Decision 82C](../decision-82/decision-82c.md) is accepted, with C6-06 and C6-07 |
| D2 | [Visual difference 12](../decision-82/astra.md#approved-by-decision-83) is approved for good, for development: when one change touched several rewards, each program has its own *Review reward* |
| D3 | Decisions 82, 82A, 82B and 82C are accepted, and **Stage C6 is closed for development** |
| D4 | All 76 [texts](../decision-82/words.md) in both languages and all twelve [visual differences](../decision-82/astra.md) stay as approved |
| D5 | The way from a notice to its change stays deferred; it is examined here |
| D6 | Every requirement before a pilot or production stays |
| D7 | Stage C7 is to be assessed |
| D8 | The implementation of C7 and every later stage are not authorized |
| D9 | No expenditure; tests by decision 75B |

**Final [coverage](../decision-82/coverage.md) of C6:** 33 of 34 states and 12 of 13 journeys work. The one state and the one journey left are the way from a notice to its change, put off to C7 on purpose.

**Still required before a pilot:** a native reader for the Arabic; physical phones; ten real purchases compared with their paper receipts; the API deployed before the app; and [everything set earlier](../../../delivery/release-readiness.md). This is acceptance for development, not readiness for a pilot or production.

## 2. Result of the assessment of C7

| | |
|---|---|
| **Today** | Both subjects were built in phase 05 and work in their core: sending, following and escalating a report, and a list of notices |
| **Function** | 29 of 62 states work fully (46.8%), 24 partly (38.7%), 3 are missing (4.8%), 5 are deferred (8.1%), 1 is unverified (1.6%) |
| **Journeys** | 9 of 19 work, 4 partly, 5 are missing, 1 is deferred |
| **Look** | Of 16 drawn states 1 follows Astra with approved differences, 11 follow in part, 4 have no page |
| **Most serious** | [C7-F01](findings.md#1-confirmed-faults): a corrected purchase is announced as a return. [C7-F03](findings.md#1-confirmed-faults): eight of eleven kinds of notice open nothing, one of them a question to the customer |
| **The pages of C6** | Can be used as they are for the changes; they only need a way in and back |
| **Server** | A small, read-only extension of one answer |
| **Not needed** | Migration, package, native change, paid service, push provider |
| **Recommended** | Two assignments: [notices first, then reports](readiness.md#5-proposed-assignments), after seven answers of the owner |

**The four subjects the owner named:**

| | Answer |
|---|---|
| **A. From a notice to its change** | Possible without a migration. The change is stored with each notice, but not returned. [How](readiness.md#2-the-server) |
| **B. Does a correction say "return"?** | **Confirmed**, in the code and with the real server: of six changes two were corrections and one a corrected return, and all six said *A return was recorded*. [Which kinds](data.md#1-the-kinds-of-notice) |
| **C. OD-08** | Notices open from Profile and from the bar. The place in the bar must stay until Home and its mark for new notices work, in C8. [What C8 needs](readiness.md#4-c8-and-the-place-in-the-bar) |
| **D. Ways to a reward** | Intact. Twelve rewards gave twelve notices, each with its own reward. But the rows do not name it ([C7-F12](findings.md#1-confirmed-faults)) |

## 3. Evidence

| Check | Result |
|---|---|
| Repository and CI | `main` and GitHub at `5f6baba`, no later change; the nine jobs successful, their test figures read in the logs |
| Local server and worker, own disposable database | One synthetic customer: 12 rewards, 6 changes, 7 reports in every state but two, and 31 notices of 10 kinds; a second report and another customer's report tried |
| Flow of the app | A temporary script with prepared answers; not in the repository |
| Android emulator | 32 pictures in both languages and two sizes. Four kinds of notice were touched: nothing opened |
| Documents | Links and anchors, index of pictures, format, `git diff --check` |

No complete suite, component, PostgreSQL, browser or Maestro regression was run, and no production build. Maestro only signed in.

**Real in the pictures:** the app, the local server, its worker and database. **Simulated:** the sign-in provider, customers, shops and staff; the failures, made by a local proxy. For the escalation after 24 hours, the times of one report were moved back in the test database; the worker then escalated it by itself.

## 4. Limits

- Not seen running: a takeover after the end of a subscription, a report closed by collecting, the notice of a deletion request. The first is held by a test of the server.
- 18 of the 62 states were only read in the code, and are marked so.
- C7-F06 to F09 were shown with prepared answers in the unchanged code of the app. For F06 the failed read was also seen on the emulator.
- Not observed: iPhone, physical phones, installed builds, screen readers, two phones of one customer, a customer with hundreds of notices.
- The Arabic was not read by a native reader.
