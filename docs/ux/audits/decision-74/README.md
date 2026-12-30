# Decision 74 · Stage C4.1 accepted and closed, Stage C4.2 assessed

Profile and account access are accepted for development. The next step, proving who you are and asking for the deletion of an account, is examined here and **not** built.

> **Accepted (December 29, 2026):** [decision 75](../decision-75/README.md) accepts this record and authorizes Stage C4.2, which is implemented there. The text below is the state before that.

**State:** Stage C4.1 is **accepted and closed for development** at `d81361d`. Stage C4.2 is assessed: documents and pictures only. **Everything written here about C4.2 is PROPOSED AND NOT AUTHORIZED.** C4.3, C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided. Production readiness is not granted.

| Document | Answers |
|---|---|
| This page | What was decided, what C4.1 delivers, the answer for C4.2 in short |
| [Readiness of the pages](readiness.md) | What works, what follows Astra, what is missing |
| [Traceability matrix](traceability-matrix.csv) | Every screen and state of C4.2, one row each |
| [Architecture](architecture.md) | How deletion requests work today; the proposed security, database, API and code |
| [Ways to prove identity](verification-options.md) | Three ways compared, and the one recommended |
| [Journeys and words](journeys.md) | Eighteen cases, and the words in both languages |
| [Decisions for the owner](owner-decisions.md) | Six questions, the first two before any work |
| [Plan](plan.md) | Proposed steps, their results and risks |
| [Tests and acceptance](testing.md) | What exists, what must be added |
| [References and evidence](references.md) | Which picture of Astra counts, what was observed, simulated or not seen |

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | Decisions [73](../decision-73/README.md) and [73A](../decision-73a/README.md) accepted at `d81361d` | Recorded |
| D2 | Stage C4.1 formally closed for development | [Recorded](#2-stage-c41-closed) |
| D3 | Every requirement for a pilot and for production stays | Kept, [release readiness](../../../delivery/release-readiness.md) |
| D4 | The general message when account information cannot be loaded: a better sentence in Stage E | [Recorded as a proposal](#a-sentence-for-stage-e). Nothing changed |
| D5 | Assess C4.2, technically and visually. No implementation | Delivered |
| D6 | Compare with Astra's whole deletion journey, in both languages, with revisions | [Pages](readiness.md) |
| D7 | Propose a proof of identity for one purpose | [Architecture](architecture.md), [options](verification-options.md) |
| D8 | Find out whether API and database changes are really needed | Both are needed, [small and additive](architecture.md#6-database) |
| D9 | Building C4.2 needs its own authorization | In force |
| D10 | C4.3, C5 to C8, D, E, F and checkpoint 4 on hold; OD-06 undecided | In force |
| D11 | No expense; the repository stays public; iOS simulator and physical devices deferred | Kept |

## 2. Stage C4.1 closed

Accepted baseline: `d81361dd75784725f84a123c064e27908ad697b2`. Its [CI run](https://github.com/hadibayern8-eng/tornaki/actions/runs/52597221197) was read again for this record; no suite was repeated.

| Check of that run | Result |
|---|---|
| Five mandatory jobs | All green |
| Unit · component · integration · browser | 4,981 · 485 · 772 · 174 passed, together 6,412 |
| Browser tests skipped | 106 |
| Dependencies | 2 moderate advisories, none high or critical |
| Secret scan | 312 commits, nothing found |

**Accepted for development:**

- Profile instead of Account; *Account access*, reading only: the linked methods and the masked, verified number; a number for contact is told apart from one that signs in.
- The language, privacy and permissions, *Your reports*, preferences and notices.
- The question before a customer signs out.
- Separate accounts, and protection against late answers of another customer.
- The corrections of 73A: unusable answers (C4.1-01) and presses that begin too early (C4.1-02).
- The existing deletion request, kept as it is until C4.2.

**Visual approvals of 73A stay as given:**

| Approval | For |
|---|---|
| A fitting icon for each row, the bell for notification access, the sentence on *Account access*, the date of each method | Current scope |
| One shared icon for all sign-in methods | **Temporarily**, until official artwork is approved |

**What the acceptance does not say.** It is an acceptance for development with local stand-ins. It is not a release for a pilot or for production. Not observed: iPhone, physical phones, an installed build, real providers, real screen readers. OPS-DB-01 stays a separate investigation and was not touched.

**Not closed with C4.1:** C4-F01, C4-F02 and C4-F11. They belong to C4.2 ([part 3](#3-c42-in-short)).

### A sentence for Stage E

When account information cannot be loaded, the app speaks of the connection, whatever the reason. Recorded for Stage E, as a proposal that changes nothing now:

> *We couldn't load your account information. Please try again.*

The Arabic sentence is written and approved together with it in Stage E.

## 3. C4.2 in short

| Question | Answer |
|---|---|
| Can it be built? | **Technically yes**, once the owner has answered [two questions](owner-decisions.md) |
| Size | 4 screens of Astra and 20 supporting states |
| Works today | 8 of 24 (33%) fully, 4 (17%) partly, 12 (50%) not |
| Follows Astra | 0 of 4 drawn screens. Header, arrow, wordmark, letters and colours already do |
| The main gap | After ten minutes a customer cannot ask for deletion without signing out and in again, and nothing says so |
| Recommended proof | A short confirmation that counts **only** for the deletion request, in the running session |
| Database | One small, additive migration, `0019` |
| API | Three new addresses, one added field in an existing answer; nothing existing changes |
| New packages, services, cost | None for development |

### The open findings

| Finding | Now | Proposal |
|---|---|---|
| C4-F01, one press sends the request | Confirmed | Astra's page *Submit deletion?*, with *Cancel* |
| C4-F02, the repeated proof is a dead end | Confirmed on the emulator | The proof above |
| C4-F11, a recorded request is refused after ten minutes | **Observed for the first time**, in the app and on the server. It is worse than written: the refusal repeats for ever, and after reopening the page a receipt and *We could not confirm* stand together | The app reads the status first ([why](architecture.md#4-the-lost-answer-c4-f11)) |
| **C4-F13, new:** one incomplete answer to the status stops the whole app | Observed with a simulated answer. The page shows the answer without checking it | A check of the whole answer, as on other pages |
| C4-F05, C4-F12: plural forms, a wait told in seconds | Unchanged | With the new pages |

None of them loses data or records a request twice. None was corrected: this assignment allows no change of code.
