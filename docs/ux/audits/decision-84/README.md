# Decision 84 · Stage C7.1: notices

Every notice in the app now says what was recorded and opens the record it is about. A correction is no longer called a return.

**Since then:** [decision 85](../decision-85/README.md) accepts decisions 84 and 84A and Stage C7.1 **for development**, with text 13 corrected, and delivers C7.2, reports. What follows is the state before.

**State (January 1, 2027):** Decision 83 is **accepted** as a completed assessment. C7.1 is **implemented, corrected by [decision 84A](decision-84a.md), and not accepted.** It waits for the independent verification and the owner. C7.2 (reports), C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was decided and built, tests, limits, what the owner is asked |
| [Decision 84A](decision-84a.md) | The two findings of the review, their corrections, the owner's approvals, **one question about text 13** |
| [Findings](findings.md) | Each fault and risk: before, now, and what holds it |
| [Structure and server](architecture.md) | Parts of the app, the extended answer, speed, compatibility, ways back |
| [Matrix](matrix.md) | C7.1 and C7 counted separately, next to decision 83; [the full table](traceability-matrix.csv) |
| [Words](words.md) | The texts in both languages, **approved for development by 84A** |
| [Look](look.md) | Six points, **approved for development by 84A** |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards.** The notices and what they open: [English](evidence/comparisons/journey-411-en.png), [Arabic](evidence/comparisons/journey-411-ar.png) · their states: [English](evidence/comparisons/states-411-en.png), [Arabic](evidence/comparisons/states-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · [before and after](evidence/comparisons/before-after-411.png) · [Astra 062](evidence/comparisons/astra-062-411.png)

## 1. What the owner decided

| | Decision | State |
|---|---|---|
| C7-D01 | Every supported notice opens its record, when there is one | Built |
| C7-D02 | The direction of the wording of decision 83, and a neutral sentence when it is not known how much was returned | Built; the texts approved by 84A |
| C7-D03 | `GET /v1/me/notices` extended for reading only | Built |
| C7-D04 | A deliberate confirmation before a report goes to support. The right to escalate at any time stays | **Recorded, C7.2** |
| C7-D05 | One page for a report | **Recorded, C7.2** |
| C7-D06 | Reports are text only; the server records the time; no field for the time of the refusal | **Recorded, C7.2** |
| C7-D07 | General help and contact with support: an assignment of its own before the pilot | **Recorded** |
| C7-D08 | New notices are tracked for the account, as the direction for C8. A failed read must never clear the mark; notices of one moment and several phones must be handled consistently | **Recorded, C8.** Nothing of it is built |
| C7-D09 | The missing notice when a program is extended: a requirement of its own before the pilot | **Recorded** |
| C7-D10 | Before the pilot: a native reader for the Arabic, and real devices with the whole life of a report | **Recorded** |

## 2. What a notice opens

| Kind | Opens |
|---|---|
| `reward_ready`, `reward_resumed`, `pickup_available`, `reward_paused`, `review_resolved`, `handover_reported` | Its reward, with the question to the customer if one is open |
| `return_recorded` | The exact return, correction or corrected return, on the page of Stage C6. From there its purchase, terms and each reward |
| `complaint_response`, `complaint_escalated`, `complaint_rejected` | Its report, as it is now |
| `deletion_received` | The receipt of the deletion request |
| A kind this app does not know; an older server that does not name the change | Nothing; the row has no arrow |

Opening only reads. What is gone says so and keeps the way back. Back returns to the same place in the list, from the bar and from Profile.

## 3. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). PostgreSQL ran for the suites that read notices or share the changed rule, because the change concerns whose data is read. No complete suite ran on this computer. The full regression of the pushed commit runs on GitHub and is reported to the owner.

| Check | Result |
|---|---|
| The unchanged code of `f7244fe`, tried with the new checks | F03, F06 and F07 failed as decision 83 describes |
| PostgreSQL: notices (new, 9) and the history | 24 passed |
| PostgreSQL: reports, privacy of the wallet, queues of phase 05, **unchanged** | 26 passed |
| Unit: answers of the notices (new) | 57 passed |
| Unit: flow of the notices (new) | 44 passed |
| Unit: existing files that use what was changed | 804 passed, and those of cards and customer operations |
| Component: notices (new, 16), navigation, Profile, deletion, customer pages | 134 passed |
| Types, lint, format, documentation links, index of pictures | Successful |
| Maestro on the Android emulator, new: [English](../../../../apps/mobile/e2e/phase06/notices-p84.yaml), [Arabic](../../../../apps/mobile/e2e/phase06/notices-p84-ar.yaml) | Both passed at 411 × 914. The first English run failed in the journey, not in the app: it expected a scroll where none was needed |

**Repeated:** the two PostgreSQL suites of the first row after a slow part of the query was replaced; the English journey after its correction; single component and unit files after a correction of the test itself. **Not run here:** browser tests, other Maestro journeys, production builds.

**Existing tests that expect something else now:** `reward-page`, `navigation` and `customer-recovery` read the notices from their new owner; `CustomerHome` and `rewards` use the new sentences and give the notices complete, as the server sends them.

**Real in the pictures and journeys:** the app, the local server, its worker and database. **Simulated:** the sign-in provider, customers, shops, purchases and staff; failed reads, the empty list, the older server, the unknown kind and the report that is gone, all made by a local proxy. The deletion request was written directly into the test database.

## 4. Limits

- Not observed: iPhone, physical phones, installed builds, screen readers, two phones of one customer.
- The Arabic was not read by a native reader.
- **The website keeps its own sentences.** It therefore probably still calls a correction a return ([C7-R05](../decision-83/findings.md#2-risks-not-confirmed)); it was not to be changed here.
- **The server must be deployed before the app.** With an older server the app works, but a change reads *One of your purchases was changed* and opens nothing.
- How much was returned is known only when the record says so. Otherwise the sentence is neutral.
- A notice tells of its moment, the page it opens of now: a report announced as rejected may have been upheld since.
- The deletion request has no zone. Its time is the phone's, and the row says so.
- On the pages of reports the other faults of C7.2 remain.

## 5. What the owner is asked

1. The [texts](words.md) and the [look](look.md): **answered by [84A](decision-84a.md)**, which leaves one question, the [date in text 13](decision-84a.md#open-the-date-in-text-13).
2. Whether C7.1 is accepted for development, after the independent review.
3. Whether C7.2 is authorized.
