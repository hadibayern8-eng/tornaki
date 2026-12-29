# Decision 72 · Stage C3 accepted, and readiness of Stage C4 (profile, account, deletion)

The owner accepted the sign-in and language stage, and asked what profile, account and deletion still need. This page records both.

> **Continued (December 29, 2026):** accepted by [decision 73](../decision-73/README.md), which approved the [policies](../decision-73/policies.md) for C4-D01 to C4-D13 and implemented Stage C4.1. This page stays as it was written; the counts of today are in the [matrix of 73](../decision-73/traceability-matrix.csv).

**State:** Stage C3 is formally accepted and closed. Stage C4 is assessed and **awaits the owner's authorization; its implementation is not started**. C5 to C8, stages D and E and phase 06 checkpoint 4 are on hold. OD-06 is undecided. **Production readiness is not granted.**

Baseline of everything below: `e5ee5bf`. Documents and pictures only; the app, the server and their tests are unchanged.

| Document | Answers |
|---|---|
| This page | What was accepted, what stays required, where C4 stands |
| [Owner decisions](owner-decisions.md) | What only the owner can decide, and the findings |
| [Technical readiness](technical-readiness.md) | What exists, the proposed structure, plan and tests |
| [Visual comparison](visual-comparison.md) | Astra beside today's app, in both languages |
| [Traceability matrix](traceability-matrix.csv) | Every screen and state, one row each |
| [Index of pictures](evidence/index.csv) | Every picture with its device, state and origin |

## 1. Summary of the C4 assessment

- **The server can already do most of it.** Names, sign-in methods, the masked number, deletion requests and sign-out exist and are tested. The app shows only a part.
- **Two real faults for customers.** The deletion request goes out at **one tap**, without a second question. And after ten minutes the app says *sign in again* but offers no button: a dead end.
- **Of 28 states, 11 work fully (39%), 5 partly, 12 not at all. Three (11%) follow the approved design.** Most states that work are safe recoveries that Astra did not draw.
- **Some of Astra's words are not true today.** Its Arabic page says that the deletion *is being processed*. Tornaki only records a request.
- **No database change and no package are expected.** One small API addition is recommended, for proof of identity inside a session.
- **Four answers are needed before C4 can start:** [C4-D01 to C4-D04](owner-decisions.md#before-authorizing-c4).

## 2. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | Decisions 70, 71, 71A, 71B and 71C accepted in their approved development scope | [Recorded](#3-acceptance-of-stage-c3) |
| D2 | Stage C3 closed at `e5ee5bfdc50e327a3d4697b61bccfde88a6debdb` | [Recorded](#3-acceptance-of-stage-c3) |
| D3 | The documented limits of the telephone data accepted for development | [Recorded](#what-is-accepted-with-its-limits) |
| D4 | Every production blocker and pilot requirement of sign-in stays | [Checked](#4-what-stays-required) |
| D5 | The warnings of PostgreSQL and Jest are technical debt for a later investigation | [Recorded](#5-technical-debt) |
| D6 to D9 | Assess C4: against Astra, across app, website, server and database; name gaps, conflicts, risks and questions | Done: [parts 6 to 8](#6-astras-screens-and-the-app) |
| D10 | Propose order, scope, dependencies and acceptance | [Plan](technical-readiness.md#5-plan) |
| D11 | Documents and assessment only | Kept |
| D12 | C5 to C8, stages D and E, checkpoint 4 on hold | In force. OD-06 undecided |

## 3. Acceptance of Stage C3

**Accepted and closed by the owner on December 29, 2026, at `e5ee5bfdc50e327a3d4697b61bccfde88a6debdb`.**

This accepts C3 as **development**. It is not a release for a pilot or for production.

| Decision | Accepted | Record |
|---|---|---|
| 70 | Start of the app, welcome once, language chosen, detected and kept, country selection (as revised by 71A), another code, navigation and recovery of sign-in | [Record](../decision-70/README.md) |
| 71 | Astra's revision 02: one page for signing in and creating an account, the six boxes, corrected development artwork; C3-R01, the overwritten language | [Record](../decision-71/README.md) |
| 71A | Every country, search in both languages, international numbers, the outline and arrow of the field; a session counts only once Android has written it; the mark of an ended sign-in | [Record](../decision-71a/README.md) |
| 71B | SEC-04 (`node-forge`), C3-04 (honest recovery pages), Q71A-01 (the queue test), the country names of CLDR | [Record](../decision-71b/README.md) |
| 71C | C3-05: default, chosen and inferred countries told apart; no outdated flag; the number a code goes to unchanged | [Record](../decision-71c/README.md) |

**CI evidence.** [Run 52514517713](https://github.com/hadibayern8-eng/tornaki/actions/runs/52514517713) on the baseline, read in its logs: first attempt, all five jobs passed. The suites were not run again for this record.

| Check | Result |
|---|---|
| Unit | 4,878 passed, 91 files |
| Mobile components | 392 passed, 16 suites |
| API and database, PostgreSQL | 765 passed, 62 files |
| Browser | 174 passed; 106 skipped, as before |
| **Together** | **6,209 passed** |
| Dependencies | 0 critical, 0 high, 2 moderate |
| Secrets | None found |

### What is accepted with its limits

- **Telephone data** ([71C, limits](../decision-71c/README.md#6-limits)): five territories share numbers with a larger neighbour, whose flag may appear; choosing another country replaces a typed code in sight; after an ambiguous number is cleared, the last certain country returns. New number ranges need an update of the package. The number a code goes to is right in every case.
- **Development artwork** of Google, Apple and Facebook, for use with the local stand-ins only.
- **Android emulator in Expo Go only.** iPhone, physical phones, installed builds, real providers, real WhatsApp and screen readers were not observed.

## 4. What stays required

Every row was looked up in its authoritative record. **None was removed, weakened or renamed.**

| Requirement | Recorded in |
|---|---|
| Real WhatsApp sending | [Release readiness](../../../delivery/release-readiness.md), checkout and phase 05 rows |
| Real Google, Apple and Facebook sign-in | [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md); [71A, still open](../decision-71a/README.md#8-for-the-owner) |
| Official artwork of the providers | Release readiness, decision 71 |
| Terms, Privacy Policy, and how a customer agrees | Release readiness, decision 71 |
| Account recovery | Release readiness, decision 64A, D9 |
| Notices of Unicode names and flag artwork | Release readiness, decisions 71 and 71A |
| Limits of the telephone data | Release readiness: **row added**, so far only in 71C |
| Android's confirmation of a write, read again at every update | Release readiness, decision 71A |
| Storage refuses everything **and** the server is not reached | [71A, storage](../decision-71a/README.md#3-what-androids-storage-did-and-does-now) |
| Codes in Android's saved picture of the app | Release readiness, decision 68B; mandatory before a pilot |
| Recovery of unanswered operations over a restart | Release readiness: cashier (65B), returns (55), preferences (62), refunds |
| Language of messages with several phones | [Phase 06 readiness, 25](../../../delivery/phase-06-readiness.md#25-decision-70-addendum) |
| Storage and scanning of evidence files | Release readiness, verification row; [0011](../../../decisions/0011-verification-evidence-storage.md) |
| Outage handling and support staff | Release readiness, checkout and phase 05 rows |
| Installed builds, iPhone, physical phones | Release readiness, several rows |
| Deployment and operations | Release readiness, security and deployment rows |
| Two moderate advisories of `minimatch` | [71B](../decision-71b/README.md) |
| Conditional override of `react-native-svg` | Release readiness, decision 64A, D10 |

## 5. Technical debt

Observed in the CI logs. **The cause is not investigated, and nothing here is known to be a fault of the product.**

| Observation | What is known | What is not |
|---|---|---|
| PostgreSQL: *there is no transaction in progress* | Exactly ten times in the runs of [71B](https://github.com/hadibayern8-eng/tornaki/actions/runs/52486579036) and [71C](https://github.com/hadibayern8-eng/tornaki/actions/runs/52514517713), in the database's own log, after a `COMMIT`. All tests pass | Which code sends it, and whether the product can. Worth an early look, since money and stamps rest on transactions |
| Jest: *A worker process has failed to exit gracefully* | Component tests, all 392 pass | Which test leaves something open |
| Git counts 301 commits, the secret scan 300 | Same branch, no secret found | Which commit is counted differently, and why |

## 6. Astra's screens and the app

**The set.** Eleven screens belong to profile, account and deletion (CUS-01-069 to 075, CUS-05-076 to 079). Four of the sign-in group are opened from there: language (003), recovery (010), linking (011) and control check (012). Astra draws each in **one** state. Fourteen more states are needed for a safe journey: loading, failure, lost answers, refusals. An English and an Arabic picture count as one state.

**Which drawing counts:** the final design, with [revision 01](../../mobile/README.md) for the Arabic *Request received*. Revision 02 covers sign-in only; from it comes the code field of *Verify it's you*.

| Astra | Name | Principal status | Works | Look |
|---|---|---|---|---|
| 069 | Your profile | Partially implemented | Partly | No |
| 070 | Account access | Missing | No | No |
| 071 | Privacy & permissions | Missing | No | No |
| 072 | Terms of use | Missing, no text | No | No |
| 073 | Privacy policy | Missing, no text | No | No |
| 074 | How can we help? | Missing | No | No |
| 075 | Sign out? | Partially implemented | Partly | No |
| 076 | Delete account | Partially implemented | Yes | No |
| 077 | Verify it's you | Partially implemented | Partly | No |
| 078 | Submit deletion? | Partially implemented | Partly | No |
| 079 | Request received | Partially implemented | Yes | No |
| 003 | Language, from Profile | Partially implemented | Partly | Yes, accepted with C3 |
| 010 | Recover access | Intentionally deferred | — | — |
| 011 | Link a sign-in method | Missing | No | No |
| 012 | Control check | Missing | No | No |

### Totals

| | Drawn by Astra | Needed, not drawn | Together |
|---|---|---|---|
| Screens | 15 | — | 15 |
| States | 15 | 14 | **29** |
| Deferred | 1 | 0 | 1 |
| **Applicable** | **14** | **14** | **28** |
| Implemented and compliant | 0 | 0 | 0 |
| Implemented with approved differences | 0 | 2 | 2 |
| Partially implemented | 7 | 7 | 14 |
| Missing | 7 | 5 | 12 |
| Superseded, unverified | 0 | 0 | 0 |

| Measured against applicable states | Drawn by Astra | Together |
|---|---|---|
| **Works fully** | 2 of 14, 14% | **11 of 28, 39%** |
| Works partly | 5 of 14, 36% | 5 of 28, 18% |
| Does not exist | 7 of 14, 50% | 12 of 28, 43% |
| **Follows the design** | 1 of 14, 7% | **3 of 28, 11%** |

*Partly* is never counted as done. Each figure can be counted in the [matrix](traceability-matrix.csv).

**Counted elsewhere:** messages from shops and notification access (080 to 082, 086: C5), reports, contact and support (063 to 068, 084, 085: C7), the cashier's account (stage D), the website's deletion pages, and the general pages for a missing connection or maintenance.

## 7. What works today

Seen on the emulator at `e5ee5bf`:

- name, preferences, reports, notices and language, in both languages;
- a deletion request with reference, date and status; signed in and unchanged afterwards;
- a **lost answer**: *Try again* sent the request a second time, and the database held exactly one;
- a request refused because the sign-in was too old, and one refused after ten requests in a day;
- signing out, also when the server does not answer.

What exists on the server without a page in the app: the list of sign-in methods, the masked number, adding and removing methods, signing out everywhere. Details: [capabilities](technical-readiness.md#1-capabilities).

## 8. Verdict

**Stage C4 can be authorized once C4-D01 to C4-D04 are answered.** No technical obstacle was found.

Recommended: **two assignments**. First *Profile, language, signing out and deletion*, with a checkpoint before the server is touched. Then *Adding and removing sign-in methods*, with its own security review ([plan](technical-readiness.md#5-plan)).

## 9. Evidence and limits

- **Pictures:** 54 screenshots of the Android emulator, unaltered, in both languages, at 411 × 914 dp with text 1.0 and 360 × 640 dp with text 1.5. The [index](evidence/index.csv) says for each whether the state was simply observed, prepared with a fixture, or came from a simulated network fault.
- **Data:** synthetic people in a temporary PostgreSQL 16 database (the project uses 17). No real account, message or deletion request.
- **Read, not seen:** a customer without a name, two phones at once. They rest on code and existing tests.
- **Not observed:** iPhone, physical phones, installed builds, real providers, real WhatsApp, screen readers, the website (read in code).
- **The visual judgment is the implementer's.** It awaits independent review.
