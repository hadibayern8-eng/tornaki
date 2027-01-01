# Decision 85 · Stage C7.1 closed, Stage C7.2: reports

A customer whose reward was refused can report it, follow the report through every state on one page, and escalate it only on purpose.

**State (January 1, 2027):** Decisions 84 and 84A and Stage C7.1, notices, are **accepted and closed for development**. C7.2 is **implemented and not accepted.** It waits for the independent verification and the owner; Stage C7 stays open. C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

**Since then:** [decision 86](../decision-86/README.md) accepts and closes C7.2 and Stage C7 for development, conditional on the full regression of the delivered commit and the independent verification, and corrects C7.2-04. [Decision 85A](decision-85a.md) approves the look and the words for development, corrects two findings of the independent review and text 9, and lets the customer choose the shop. What follows is the state before, except where it links there.

| Document | Answers |
|---|---|
| This page | What was decided and built, tests, limits, what the owner is asked |
| [Findings](findings.md) | Each fault and risk: before, now, and what holds it |
| [Matrix](matrix.md) | The 62 states and 19 journeys of C7; [the full table](traceability-matrix.csv) |
| [Decision 85A](decision-85a.md) | The corrections after the independent review |
| [Words](words.md) | Text 13 as corrected, and the texts of the reports |
| [Look](look.md) | Nine differences from Astra |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards.** Beside Astra: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · states Astra does not draw: [English](evidence/comparisons/more-411-en.png), [Arabic](evidence/comparisons/more-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png)

## 1. Stage C7.1, closed

- Accepted at `9844730`, [CI run 53170654411](https://github.com/hadibayern8-eng/tornaki/actions/runs/53170654411): nine jobs green, 7,795 tests passed, 106 browser tests skipped as documented.
- All 27 [texts](../decision-84/words.md) with their short forms, and all six points of the [look](../decision-84/look.md), are accepted for development.
- **Text 13 is corrected** to the [approved wording](words.md#the-notices). The server sends the deadline that holds now; the sentence no longer says when it was set. Nothing else about the date changed.
- The native Arabic review stays a requirement before the pilot.

## 2. What was decided and built for the reports

| | Decision | Built |
|---|---|---|
| C7-D04 | A deliberate confirmation before escalation; the right to escalate unchanged | A page that asks first. Only its button sends |
| C7-D05 | One page for a report | One page whose title, text and buttons follow the answer of the server |
| C7-D06 | Text only, the server records the time | No field for a time, no attachment |
| C7-F06 to F14 | To be corrected | [All nine](findings.md#1-corrected) |

**Structure.** The pages and the list live in [`apps/mobile/src/reports/`](../../../../apps/mobile/src/reports/); what an answer may say is checked in [`packages/domain/src/reports/`](../../../../packages/domain/src/reports/). Sending, escalating and trying again stay in `customer-flow.ts`, with their keys, as before. The list uses the same `paged-list.ts` as the history and the notices. `CustomerHome.tsx` no longer holds any page of a report.

**Ways.** To a report: from its reward, the form, Profile, the history and a notice. From it: the reward, the history. [Back](../../../architecture/mobile-navigation.md#every-screen) leads to where it was opened, with the loaded pages in place. Opening only reads.

**Not changed:** server, database, answers of the API, packages, sign-in and sessions, loyalty rules, native settings, workflows, website, cashier, consent, and Astra's files.

## 3. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). No complete suite and no PostgreSQL suite ran on this computer, because nothing of the server changed. The full regression of the pushed commit runs on GitHub and is reported to the owner.

| Check | Result |
|---|---|
| The unchanged flow of `9844730`, tried with nine new checks | All nine failed, as decision 83 describes |
| Unit: answers and flow of the reports (new), and the flows that share what was changed | 564 tests; two failed first and expected the old behavior (one escalation without the question, one text); corrected, passed |
| Component: reports (new, 40), presses on a button that just appeared (54, of them 18 new for the escalation), notices and the customer pages (30) | 124 passed |
| Component: navigation, Profile, recovery of operations, rewards, history | 228 passed |
| Types, lint, format, documentation links, index of pictures | Successful |
| Maestro on the Android emulator, new: [English](../../../../apps/mobile/e2e/phase06/reports-p85.yaml), [Arabic](../../../../apps/mobile/e2e/phase06/reports-p85-ar.yaml) | Both passed in full, 4 min 48 s and 5 min 38 s, at 411 × 914 |

**Repeated:** the unit files of the two failed tests after their correction; the component suites of navigation, Profile and recovery once more after the last change of the form; the journeys after corrections of the journey itself: time to scroll, the daily limit of reports used up by the test data, a button below the edge of the screen, and invisible direction marks around the name of a shop. None of these was a fault of the app.

**Existing tests that expect something else now:** the older tests of reports use the new sentences and the question before an escalation. Four older Maestro journeys (two of decision 54, one of 53, one of phase 05) were adapted to them; they were **not run again**, because the new journeys cover the same steps.

**Real in the pictures and journeys:** the app, the local server, its worker's rules and database. **Simulated:** the sign-in provider, customers, shops, purchases and staff; lost answers and the page of a reward read before the report was filed on another phone, by a local proxy. The passage of hours was written directly into the test database.

## 4. Limits

- Not observed: iPhone, physical phones, installed builds, screen readers, two real phones of one customer.
- The Arabic was not read by a native reader.
- An unanswered report or escalation is remembered only while the app runs. Nothing is doubled; recovery across a restart stays **required before the pilot**.
- The website keeps its own pages and sentences of reports.
- Four states of C7 are deferred and not built: [matrix](matrix.md#function).

## 5. What the owner is asked

All answered: points 1 to 3 [by decision 85A](decision-85a.md), point 4 [by decision 86](../decision-86/README.md#2-accepted-for-development).

1. The [words](words.md) of the reports.
2. The nine points of the [look](look.md).
3. Whether the first shop stays chosen beforehand in the form. Recommended: with several shops, the customer chooses ([C7-R02](findings.md#4-risks-that-stay)).
4. Whether C7.2 is accepted for development, after the independent verification.
