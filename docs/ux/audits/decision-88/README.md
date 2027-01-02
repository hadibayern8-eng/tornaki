# Decision 88 · Stage C closed, Stage D assessed

Stage C, the customer's app, is accepted for development. Stage D, the till for cashiers and managers, is assessed and **not begun**.

**State (January 2, 2027):** decisions 87 and 87A, Stage C8 and **Stage C (C1 to C8) are accepted and closed for development only**, on `6d71260`. Stage D is **neither built nor authorized**. OD-06 is undecided. Stages E and F, Discover, phase 06 checkpoint 4 and OPS-DB-01 are on hold. Nothing here releases a pilot or production.

**Later:** [decision 89](../decision-89/README.md) accepts this assessment, answers D01, D03, D04, D07 and D09, and builds D1. The pages here stay as they were assessed.

| Document | Answers |
|---|---|
| This page | What is accepted, Stage D in short, how it was checked |
| [Matrix](matrix.md) | 68 screens, 142 states, 31 journeys; [the full table](traceability-matrix.csv) |
| [Findings](findings.md) | Faults, gaps, risks; where Astra and the rules disagree |
| [Readiness](readiness.md) | Expected credit (OD-05), own wallet, invitations and program choice (OD-06), structure, usability |
| [Questions for the owner](owner-decisions.md) | Nine, by the time they are needed |
| [Order of work](plan.md) | Two assignments, and a small third one |
| [Index of pictures](evidence/index.csv) | Existing pictures, used again |

**Boards**, Astra above, the app below: [English](evidence/comparisons/staff-411-en.png), [Arabic](evidence/comparisons/staff-411-ar.png).

## 1. Accepted

Read from the existing [CI run 53280583049](https://github.com/hadibayern8-eng/tornaki/actions/runs/53280583049), not repeated: commit `6d71260`, first attempt, all nine mandatory jobs green in 14 min 32 s.

| Unit | Component | PostgreSQL | Browser | Together | Skipped | Integration files |
|---|---|---|---|---|---|---|
| 6,121 | 760 | 1,064 | 174 | 8,119 | 106 browser tests, as documented | 82 of 82 |

Two moderate advisories in the production audit, no secrets found.

- **C8-01, C8-02 and C8-03** are corrected and accepted.
- **Kept as approved:** the 22 texts of Home; the eleven differences from Astra, of which number 6 only until there are licensed photographs; the five drawn states left out; the two that need Discover.
- **Still required:** everything in [Stage C together](../decision-87/stage-c.md#before-a-real-retailers-pilot) and in [release readiness](../../../delivery/release-readiness.md). The older Maestro journeys that decision 87 changed stay with Stage E.

## 2. Stage D in short

**The engine is sound; the cockpit is not.** One code for one sale, keys for retries, held screens, one settlement and the customer's own confirmation exist and are tested. The screens are plain forms that do not follow Astra.

| | Counted | Work fully | Partly | Missing | Deferred | Superseded |
|---|---|---|---|---|---|---|
| States drawn by Astra | 119 | 78 (65.5%) | 30 | 5 | 2 | 4 |
| States not drawn, needed daily | 23 | 16 (69.6%) | 3 | 4 | 0 | 0 |
| Journeys | 31 | 15 (48.4%) | 13 | 2 | 1 | 0 |

**No drawn state follows Astra's look**; 35 follow it in part. [How this was counted](matrix.md).

**What matters most**

1. [F01](findings.md#f01): a customer can hold a valid reward that **nobody at the shop can enter**.
2. [F02](findings.md#f02): the approved return to the tiles after each sale is not built.
3. [F03](findings.md#f03): the app shows an expected credit for an offer that gives none.
4. [F17](findings.md#f17): a manager can correct **their own** purchase upward and earn a reward by it. No rule forbids it; the owner has to say.

**What is not needed for the recommended work:** no migration, no new address on the server, no package, no native change, no spending. The [preview of the expected credit](readiness.md#od-05) already exists on the server; the app never asked for it.

## 3. How it was checked

Read: the records, Astra's files, the app, the server, the tests and existing pictures. No emulator session: the staff screens have not changed since the pictures of decisions 65 and 65A, only small shared parts have.

| Check | Result |
|---|---|
| Temporary test against an own, empty PostgreSQL 16, outside the repository: preview beside the real sale, offers without loyalty, staff as customers, a manager's own purchase, which open sales can be found, the same receipt twice | 5 of 5 passed. First start failed on a port that Windows reserves; second run passed; third only to print what the second had hidden |
| A second one: a pickup window after the program's end | Passed, and shows F01 |
| Links, anchors, index of pictures, white space | Successful |

Not run, as decided: complete suites, Maestro, browser, builds, Docker, security scans. PostgreSQL was 16 here and is 17 in CI.

**The connection to GitHub in decision 87A.** The GitHub tool could not complete its secure connection. For single commands, `GODEBUG=tlsmlkem=0,tlssecpmlkem=0` switched off two newer, post-quantum ways of exchanging keys in that tool. **The server's certificate was checked all the time**, and no setting was kept. The same was needed here, with the first of the two.
