# Decision 76 · Stage C4.2 accepted and closed, Stage C4.3 assessed

The account deletion request is accepted for development. The next step, adding and removing sign-in methods, is examined here and **not** built.

**Accepted by [decision 77](../decision-77/README.md), which authorized its first part, C4.3.1.** What follows is the record as it was.

**State (December 30, 2026):** Stage C4.2 is **accepted and closed for development** at `5645b8f`. Stage C4.3 is assessed: documents only. **Everything written here about C4.3 is PROPOSED AND NOT AUTHORIZED.** C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was accepted, what stays open, the answer for C4.3 in short |
| [Readiness](readiness.md) | How it works today, faults and risks, ways to confirm identity, Astra, providers, plan |
| [Matrix](matrix.md) | 37 journeys and 31 screens and states, one row each |
| [Decisions for the owner](owner-decisions.md) | Six questions, four of them before any work |

## 1. Stage C4.2 closed

Decisions [75](../decision-75/README.md) and [75C](../decision-75/README.md#8-corrections-decision-75c) are accepted. Accepted baseline: `5645b8fb1121b61ddcf844dee54a05113dcf1f72`. Its full regression, [run 52760651987](https://github.com/hadibayern8-eng/tornaki/actions/runs/52760651987), was read again for this record; no suite was repeated.

| Check of that run | Result |
|---|---|
| Jobs | Nine, all successful |
| Unit · component · integration · browser | 5,265 · 518 · 827 · 174 passed, together 6,784 |
| Integration files | 68 of 68; no test was left out |
| Browser tests skipped | 106, as before |
| Dependencies | 2 moderate advisories, none high or critical |
| Secret scan | 328 commits, nothing found |

**Resolved:** C4-F01, C4-F02, C4-F11 and C4-F13; C4.2-01 and C4.2-02 within the scope of development.

**Accepted for development:** the four pages (*Delete account*, *Verify it's you*, *Submit deletion request?*, *Request received*) and their supporting states.

**What these pages do, unchanged by the acceptance.** They record a request and nothing else. Nothing is deleted or anonymized, no account is disabled, nobody is signed out and access stays. Processing and withdrawing a request are deferred, and how long records must be kept by law is not settled.

**Not covered by the acceptance:** iPhone, physical phones, an installed build, real providers and messages, screen readers.

## 2. The eight visual differences

Each is described [beside Astra in decision 75](../decision-75/README.md#4-beside-astra).

| # | Difference | Decision |
|---|---|---|
| 1 | The page explains what a request means and what stays usable | **Approved** |
| 2 | Rewards and matters still open are shown | **Approved** |
| 3 | *Continue* after a recent sign-in | **Approved** |
| 4 | A choice of linked methods; six boxes of revision 02 with masked number, resend and *Cancel* | **Approved** |
| 5 | Words that say a request is recorded | **Approved** |
| 6 | Nothing was deleted, no completion date | **Approved** |
| 7 | *Back to Profile* instead of *View privacy policy* | **Approved temporarily**, until a privacy policy and its page are approved |
| 8 | Date with year and time in the phone's own zone | **Approved** |

## 3. Observations kept for later

None was corrected. The numbers begin with `C42-R`; they are **not** the safeguards C4.2-R01 to C4.2-R03 of decision 75, which are delivered.

| ID | Observation | When |
|---|---|---|
| <a id="c42-r01"></a>C42-R01 | **An answer of a real provider must be bound to the session that asked for it.** Refusing a repeated confirmation does not replace this | Before a pilot |
| <a id="c42-r02"></a>C42-R02 | **Records of used confirmations are kept without an end**, in `idempotency_records`. A period needs a decision. Any cleaning must keep the protection against a repeated confirmation | Before production |
| <a id="c42-r03"></a>C42-R03 | **Two authentications in the same second.** Provider times count whole seconds, so a real second one may look like the first | With the provider integration |
| <a id="c42-r04"></a>C42-R04 | **The website does not check the answers about a deletion request** as the app does | Before production |
| <a id="c42-r05"></a>C42-R05 | **Buttons on a small screen with large text** (360 dp, text 1.5) may lie below the visible part | Stage E |

The first four are rows of [release readiness](../../../delivery/release-readiness.md#phase-06-production-requirements-owner-decision-59); the fifth is in the [implementation plan](../decision-63/implementation-plan.md#e--final-check). Every earlier requirement for a pilot and for production stays, as do CI-01 to CI-03 ([status](../../../delivery/status.md#stage-c42-corrective-pass--december-30-2026)) and OPS-DB-01.

## 4. C4.3 in short

| Question | Answer |
|---|---|
| Can it be built? | **Technically yes**, once the owner has answered [four questions](owner-decisions.md) |
| Size | 6 pages, 31 screens and states |
| Works in the app today | 5 of 31 (16%), all of them reading. Nothing can be added or removed |
| Follows Astra | None of the 3 drawn pages fully: one partly, two are missing. 28 states are not drawn |
| The server | Adding and removing exist and are tested. **They are not enough**: see the next two rows |
| The main gap | Ten minutes after signing in, a customer can neither add nor remove a method, and the app has no way to confirm |
| Other faults | [13 findings](readiness.md#3-confirmed-faults), five of them in rules of the server. The app has no button that leads to them; only the end of a session (C43-F02) can occur today, and rarely |
| Recommended | A confirmation that counts for **one named change** of sign-in methods, in the running session, separate from the one for deletion |
| Database and API | One small additive migration, four addresses, one new field |
| Packages, native changes, cost | None for development |
| Next assignment | [C4.3.1](readiness.md#8-plan): the server part and the end of a session, after the owner's answers |

## 5. Checks

Only documents changed. No test, build, container, emulator or picture was run or made: the code was read, and existing evidence was used. The links and anchors of all documents were checked. CI of the pushed commits is reported to the owner.
