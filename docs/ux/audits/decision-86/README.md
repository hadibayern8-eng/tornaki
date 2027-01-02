# Decision 86 · Stage C7 closed, Customer Home assessed

**State (January 2, 2027):** C7.2-04 is corrected. Decisions 85 and 85A, Stage C7.2 and **Stage C7 are accepted and closed for development**, on two conditions the owner set: the full regression on GitHub succeeds for the delivered commit, and the independent verification confirms it. Stage C8, Customer Home, is **assessed only: not built and not authorized**. Stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

**Since then:** [decision 87](../decision-87/README.md) records that both conditions are met: [run 53218229014](https://github.com/hadibayern8-eng/tornaki/actions/runs/53218229014) on `3650f29` succeeded and the acceptance is formal. It closes C7-R11, answers C8-D01 to D11 and builds Home. What follows describes the state before that.

| Document | Answers |
|---|---|
| This page | The correction, what is closed, what stays open, the result for C8 |
| [Matrix](matrix.md) | 24 states and 18 journeys of Home; [full table](traceability-matrix.csv) |
| [Data](data.md) | What Home may say, and from which record |
| [Readiness](readiness.md) | The mark for new notices, loading, navigation, structure, order of work |
| [Findings](findings.md) | Gaps and risks |
| [Owner decisions](owner-decisions.md) | Eleven questions, C8-D01 to D11 |

## 1. C7.2-04

**Confirmed, medium; reproduced on `809ccf3`.** A report is sent, and the answer is lost. Meanwhile another report about the same reward exists, from a second phone, for another shop or in other words. *Try again* shows that one, and the app said *No new report was created, and the text you just wrote was not added*. Nobody knows that: the first sending may have been recorded and decided before.

**Now** the app says only what is known:

| What the app gets | What it says |
|---|---|
| A report created by this answer, with the shop and words sent | *Report … sent.* |
| After a lost answer: the same shop and words, older | *Your report is on file …* |
| **After a lost answer: another shop or other words** | **New:** *Another report about this reward is shown here. We couldn’t confirm the outcome of your previous request.* |
| The first answer, without any doubt: an older report | *A report about this reward already exists …* |

Arabic: [words, 11a](../decision-85/words.md#the-reports). One sentence serves open and decided reports, because the title of the page says where the report stands. Key, request, reading and the absence of automatic sending are unchanged, and so is the server.

**What stays: C7-R11, low, for the owner.** Android can repeat a request by itself after a broken connection, without telling the app ([seen before](../../../delivery/status.md)). The app then believes it has a first answer. If that answer is the customer's own report, same shop and same words, it says *already exists … was not added*, which may be untrue. Read in the code, not observed for reports; nothing is lost or doubled. It follows the table [approved in decision 85A](../decision-85/decision-85a.md#2-c72-01--an-older-report-said-to-be-sent-now), so it was not changed. **Recommended:** say *on file* whenever shop and words are the customer's own. One line.

| Check | Result |
|---|---|
| The new and corrected tests on the unchanged app | 6 of 60 failed, each with the false sentence |
| Unit: reports, recovery of operations, order of answers, texts, answers of the reports | 223 passed |
| Component: reports in both languages, recovery of operations | 44 passed. Four failed at first because the built texts were older than the source; built again, passed |
| Types, lint, format, documentation links | Successful |
| Complete suites, PostgreSQL, browser, Docker, Maestro | Not run here: only one sentence of the app changed. GitHub runs the full regression, reported to the owner |

No new pictures: the note has the look of the one it replaces.

## 2. Accepted for development

- **Decision 85A:** C7.2-01, C7.2-02, C7.2-03 and C7-R02. One shop is chosen already, of several the customer chooses, without one nothing can be sent. A report in doubt keeps its shop, words and key.
- **Text 3a**, word for word, in [both languages](../decision-85/words.md#the-reports).
- The nine visual differences and the earlier wording stay approved. The review of `customer-flow.ts` stays technical debt of stage E.
- Evidence of 85A: [run 53207984604](https://github.com/hadibayern8-eng/tornaki/actions/runs/53207984604) on `809ccf3`, nine jobs green, 7,958 tests passed (6,014 unit, 726 component, 1,044 PostgreSQL, 174 browser), 106 skipped as documented.

## 3. Stage C7, closed for development

| | Result |
|---|---|
| [States](../decision-85/matrix.md) | 58 of 62 work |
| Journeys | 19 of 19 |
| Drawn states | 13 of 16 follow Astra, directly or with approved differences |

**Four states stay deferred:** *How can we help?*, *Contact support*, *Support request saved* (outside C7), and new and read notices (C8).

**Still required before a pilot or production,** unchanged: a native reader for the Arabic · physical phones and iPhone · accessibility and screen readers · recovery of an unanswered operation after a restart (C7-R01) · real providers · the sentences of the website (C7-R05) · general help and contact (C7-D07) · the notice of an extended program (C7-D09). [Release readiness](../../../delivery/release-readiness.md) keeps the list. Acceptance for development is not release readiness.

## 4. Stage C8 in short

- **There is no Home.** Of 24 states none works on Home, 22 are missing and 2 deferred. Of 18 journeys one works, 13 work with the wallet in Home's place, 2 are missing, 2 deferred. None of the 17 drawn states has a page to compare.
- **Most of the data exists:** complete for 15 of the 24 states, in part for 2. Cards, rewards, history, notices and their pages can be used as they are.
- **Recommended:** one Home that adapts, from existing addresses, with two requests at once and one after them; a dot for new notices, kept by the account as a count of arrivals. One migration, two fields, one address, no expenditure.
- **Next:** the owner answers [C8-D01 to D10](owner-decisions.md), then one assignment in [six steps](readiness.md#5-order-of-work).

**How it was assessed:** Astra's Home in all 17 states with revision 01, the source of app, server, worker and database, and the accepted records. No tests, pictures or measurements were made for C8.
