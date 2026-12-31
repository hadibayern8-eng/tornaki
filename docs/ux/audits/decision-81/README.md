# Decision 81 · Stage C5 closed, Stage C6 assessed

The owner accepts Stage C5 for development. Stage C6, History with purchases, returns and corrections, is examined against Astra's design, the approved rules and the running app. **Nothing was built or corrected.**

**State (December 31, 2026):** Decisions 80 and 80A and Stage C5 are **accepted and closed for development** at `8af57f0`. C6 is **assessed; its implementation is not authorized.** C7, C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

**Since then:** [decision 82](../decision-82/README.md) accepts this assessment and the closure of C5, answers C6-D01 to D12 and authorizes Stage C6. What follows describes the state before that.

| Document | Answers |
|---|---|
| This page | What was accepted, the result of the assessment, its evidence and limits |
| [Matrix](matrix.md) | 34 pages and states and 13 journeys, with the figures; [the full table](traceability-matrix.csv) |
| [Records and data](transaction-data.md) | The eight kinds of record, every piece of data, money and loyalty, times, privacy |
| [Findings](findings.md) | Six faults, six risks, Astra and the rules |
| [Readiness](readiness.md) | What the server offers and lacks, the structure of the app, speed, one proposed assignment |
| [Decisions for the owner](owner-decisions.md) | C6-D01 to C6-D12; seven are needed before C6 |
| [Index of pictures](evidence/index.csv) | Every picture with its state, data and origin |

**Boards:** Astra beside the app: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · [the faults](evidence/comparisons/findings-411.png)

## 1. Stage C5 accepted

On [run 53022434010](https://github.com/hadibayern8-eng/tornaki/actions/runs/53022434010) at `8af57f0856e64b379294ad51f2dd06f4c7f00a8a`: all nine jobs successful; 5,534 unit, 609 component, 1,020 integration and 174 browser tests passed, 106 browser tests skipped, 7,337 passed together, and all 78 integration files covered exactly once (39 in each of the two jobs). The figures were read again in the logs of the jobs.

| | Decision |
|---|---|
| D1 | The four corrections of [80A](../decision-80/decision-80a.md), C5-01 to C5-04, are accepted |
| D2 | All 29 [texts](../decision-80/words.md) in both languages, the new text 24 included, are accepted for development |
| D3 | The five [visual differences](../decision-80/astra.md#approved-by-decision-80a) are accepted; what could not be verified stays so |
| D4 | A newer confirmed success may stay on the page when an older read fails, if it is right and the failed read is said |
| D5 | After a failed read of the list, *Check* alone does not make consent possible again; the list must be read successfully |
| D6 | The limit on reading brands again is accepted for now, [as described](../decision-80/decision-80a.md#5-c5-r01-how-many-brands-are-read-again), with its exception for an open brand |
| D7 | Every protection and every requirement put off stays: legally approved consent wording; the Arabic read by a person; notification permission on real phones; recovery of an unconfirmed change across a restart; real providers; `parse5`; everything set earlier before a pilot or production |

**Final [coverage](../decision-80/coverage.md) of C5:** 27 of 30 states work fully; one is deferred and two unverified. 10 of 12 journeys work, one partly, one deferred. 5 of 6 drawn states follow Astra with approved differences; one is unverified. This is acceptance for development, not readiness for production.

## 2. Result of the assessment of C6

| | |
|---|---|
| **History today** | One list of eight kinds of record, from all shops, not redrawn yet. **No record can be opened** |
| **Function** | 8 of 34 states work fully, 18 partly, 8 are missing |
| **Journeys** | 5 of 13 work, 3 partly, 5 are missing |
| **Look** | 1 of 10 drawn states follows Astra: Past programs, accepted with C1. One does not, eight have no page |
| **Most serious** | [C6-F01](findings.md#1-confirmed-faults): an unpaid and a cancelled purchase look like a completed one |
| **Data** | Nearly everything Astra draws is stored exactly, balance after each step included, but not returned to the customer. Not always known: the amount paid |
| **Server** | The present answers are **not sufficient**. A few more fields and one new read-only address are |
| **Not needed** | Migration, package, native change, paid service |
| **Recommended** | One assignment, server and app together, after seven answers of the owner |

**How History is reached:** from the clock in the wallet, from *Past programs*, and from the page of a collected or expired reward. It is always the whole list; Back leads to where the customer came from. The language is changed in Profile, so History is opened anew afterwards. Signing out ends it.

## 3. Evidence

| Check | Result |
|---|---|
| Repository and CI | `main` and GitHub at `8af57f0`, no later change; the nine jobs of run 53022434010 successful, their test figures read in the logs |
| Local server, own disposable database | 11 records of one synthetic customer: ordinary, unpaid, cancelled and outage purchases, return, corrected return, correction, reward, report. Every number tried at the purchase address; another customer refused |
| Flow of the app | A temporary script, run once, with eight groups of prepared answers; not in the repository |
| Android emulator | 9 pictures: the list in both languages and sizes, a refresh that failed, two other time zones |
| Earlier pictures | [Decision 65](../decision-65/README.md) and [66](../decision-66/visual-comparison.md) for the entry pages |
| Documents | Links and anchors, index of pictures, format, `git diff --check` |

No complete suite, component, PostgreSQL, browser or Maestro regression was run, and no production build. Maestro only signed in and changed the language.

**Real in the pictures:** the app, the local server and its database. **Simulated:** the sign-in provider, customers, shops, and the failure, made by a local proxy.

## 4. Limits

- No picture exists of a page that the app does not have. The boards show the drawing alone there.
- *Reward collected* was not among the records seen; what is said of it comes from the code and the server's tests.
- Faults F04 and F05 were made with answers that our server was not seen giving.
- Not observed: iPhone, physical phones, installed builds, screen readers, long and Arabic reasons, days on which the clocks change, a customer with thousands of records.
- The Arabic was not read by a native reader.
