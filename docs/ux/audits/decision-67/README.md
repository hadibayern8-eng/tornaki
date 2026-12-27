# Decision 67 · Stage C1 accepted, and readiness of Stage C2 (rewards and codes)

The owner accepted the redesigned wallet, asked for one unreliable test to be corrected, and asked what the next checkpoint needs. This page records all three.

**State: C1 is formally accepted. The test is corrected. C2 is assessed, not started.** C2 to C8 are not authorized. Stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

**Since then:** [decision 68](../decision-68/README.md) accepts this decision, answers C2-D01 to C2-D07, corrects Q67-02 and authorizes C2. Gap G3 below is partly wrong: a customer's request for a code is never refused because of a reservation ([correction](../decision-68/README.md#reservation-a-correction-to-decision-67)). The rest of this page is the record as it was.

Baseline of everything below: `fa2d2ad`.

| Part | Content |
|---|---|
| 1 | [Owner decisions](#1-owner-decisions-december-27-2026) |
| 2 | [Acceptance of C1](#2-acceptance-of-stage-c1) |
| 3 | [The corrected test](#3-the-corrected-checkout-test-q67-01) |
| 4 | [Screens of C2](#4-screens-of-c2) |
| 5 | [Comparison with Astra](#5-comparison-with-astra) |
| 6 | [What the app does today](#6-what-the-app-does-today) |
| 7 | [Data](#7-api-and-data) |
| 8 | [Transactions and recovery](#8-transactions-and-recovery) |
| 9 | [Proposed structure](#9-proposed-structure), with shared parts and QR readiness |
| 10 | [Decisions for the owner](#10-decisions-for-the-owner) |
| 11 | [Order of work](#11-order-of-work) |
| 12 | [Tests and evidence](#12-tests-and-visual-evidence) |
| 13 | [Verdict](#13-verdict) |

Parts 4 to 13 are an assessment. Nothing in them is a requirement until the owner approves it.

## 1. Owner decisions (December 27, 2026)

| # | Decision | State |
|---|---|---|
| D1 | Decisions 66, 66A, 66B and 66C formally accepted | [Recorded](#2-acceptance-of-stage-c1) |
| D2 | Stage C1 formally accepted at `fa2d2ad` | [Recorded](#2-acceptance-of-stage-c1) |
| D3 | The isolated correction of the checkout test's timing is authorized | [Done](#3-the-corrected-checkout-test-q67-01) |
| D4 | Every assertion and financial check of that test stays | Kept |
| D5 | The order of events is controlled; no sleeps, longer timeouts or retries that hide a failure | Done |
| D6 | Closure records updated; every production and pilot blocker stays | Done |
| D7 | A read-only assessment of C2 | Parts 4 to 13 |
| D8 | Independent verification of the test correction and of this assessment | **Pending** |
| D9 | Implementation of C2, C3 to C8, stage D and checkpoint 4 on hold | In force |
| D10 | No spending; the restrictions on device testing stay | In force |

## 2. Acceptance of Stage C1

**Accepted by the owner on December 27, 2026, at `fa2d2ada75f8b285779f974766086427389a2a26`.**

| Accepted | Record |
|---|---|
| Customer wallet, loyalty cards, program details, participating shops, current and past programs | [Decision 66](../decision-66/README.md) |
| Reward synchronization, whole-answer checks, the warning over old information | [Decision 66A](../decision-66a/README.md) |
| Reward ownership, page validation and recovery, the time zone in Arabic | [Decision 66B](../decision-66b/README.md) |
| Ownership after answers without the reward; pages that go in a circle, also for filtered lists | [Decision 66C](../decision-66c/README.md) |
| Separation of accounts, protection against late answers | Decisions 66 to 66C |
| English and Arabic presentation, and Astra alignment within the approved differences, including 22 | [Differences](../decision-66/remaining-differences.md) |

**CI evidence.** [Run 52084702147](https://github.com/hadibayern8-eng/tornaki/actions/runs/52084702147) on the baseline:

| Attempt | Result |
|---|---|
| 1 | Four jobs passed. The PostgreSQL integration job **failed**: 727 of 728 tests passed, one failed (`response-integrity.int.test.ts`, *and is finished: one credit, one offer use*). The browser tests of that job did not run |
| 2 (rerun of the same commit) | All five jobs passed: unit 3,428, component 249, integration 728, browser 174 (106 documented skips). In total 4,579 passed |

The failure was in the test, not in the app. [Part 3](#3-the-corrected-checkout-test-q67-01) explains it.

**What acceptance does not mean.** It accepts the development of C1. It does not certify production readiness. These stay open exactly as before:

- iOS simulator and physical-device checks
- recovery of an unanswered cashier operation across a restart, [mandatory before a real retailer pilot](../../../delivery/release-readiness.md)
- the approved temporary differences (6, 10 and 15), and [four emblems without an icon](../decision-66/remaining-differences.md#open)
- every other row of [release readiness](../../../delivery/release-readiness.md)

## 3. The corrected checkout test (Q67-01)

**What the test does.** A cashier confirms a payment. The server records it, but the answer arrives broken, and so does the first check afterwards. The app must then say "uncertain" and keep the cashier on the sale.

**Cause.** In that state the app also asks the server for the sale's status, about once a moment. The test did not control that question. While the test was reading the database, the true answer sometimes arrived. The app correctly showed the sale as settled, and the test still expected "uncertain". Source: the poll starts in [`checkout-flow.ts`](../../../../apps/mobile/src/checkout-flow.ts).

**No financial error.** In the failing order the payment was recorded once, with one credit and one offer use. A cancellation sent afterwards is refused by the server (`sale_final`).

| | Before | After |
|---|---|---|
| Status answer | Arrives at any moment | Held by the test until the uncertain state is checked |
| Uncertain state | Checked only if the timing was lucky | Always checked |
| Settled by the status answer alone | Not tested | Has its own test |

**Change.** [`recovery-api.ts`](../../../../apps/mobile/test/support/recovery-api.ts) gained `hold`: the request still goes to the real API and PostgreSQL, and only the delivery of its real answer waits for the test. Every hold is released after each test, also after a failure. [`response-integrity.int.test.ts`](../../../../apps/mobile/test/response-integrity.int.test.ts) uses it, and has one new test for the second state.

**Evidence, on a disposable database:**

| Check | Result |
|---|---|
| Original test, with the unlucky order forced | Fails with the exact CI error |
| Corrected tests, with the same order held 1.5 s longer | Pass |
| Both tests, 20 runs in a row, no retry | 20 of 20 passed |
| Whole file | 24 of 24 |
| Neighbours (`transaction-recovery.int`, `response-consistency.int`) | 17 of 17, twice |
| A deliberate failure while an answer is held | Only that test fails; the other 23 pass |

Every earlier assertion is kept, in the same order: one settlement, one credit, one offer use, one request with one key, no void, no edit. No production file, polling interval, timeout, retry setting or workflow changed. The integration suite grows from 728 to 729 tests.

**Q67-02, found and not changed.** `response-consistency.int.test.ts`, *stays unconfirmed through every answer of that shop, and is settled once*, has the same weakness. It fails when the same order is forced. It has not been seen to fail in CI. It was outside this assignment; the same `hold` would correct it.

## 4. Screens of C2

The [traceability matrix](../decision-63/traceability-matrix.csv) gives C2 the findings [MDA-023](../decision-63/findings.md#mda-023--the-reward-is-not-presented-as-a-reward) and [MDA-024](../decision-63/findings.md#mda-024--short-code-form-differs-from-the-design). They cover **7 screens in 9 states**. With two languages and two platforms that is 36 pictures.

Below are the Android references. The iOS ones have `ios` in the name. Arabic comes from [revision 01](../../mobile/revisions/01/README.md) where that revision has the screen.

| Astra ID and state | Name | English | Arabic |
|---|---|---|---|
| CUS-05-050 | You earned a coffee | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-050-earned-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-050-earned-android-ar.png) |
| CUS-05-050 expired | Pickup expired | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-050-earned-expired-android-en.png) | [AR](../../mobile/final-design/03-Customer/rewards/CUS-05-050-earned-expired-android-ar.png) |
| CUS-05-050 notice | Your reward is ready | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-050-earned-notice-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-050-earned-notice-android-ar.png) |
| CUS-05-051 | Show this code | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-051-short-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-051-short-android-ar.png) |
| CUS-05-055 | Pickup only | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-055-special-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-055-special-android-ar.png) |
| CUS-05-056 | Personal pickup code | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-056-specialcode-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-056-specialcode-android-ar.png) |
| CUS-05-060 | Pickup paused | [EN](../../mobile/final-design/03-Customer/history/CUS-05-060-paused-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/history/CUS-05-060-paused-android-ar.png) |
| CUS-05-061 | Reward honored | [EN](../../mobile/final-design/03-Customer/history/CUS-05-061-honored-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/history/CUS-05-061-honored-android-ar.png) |
| CUS-05-087 | Your free bookmark | [EN](../../mobile/final-design/03-Customer/rewards/CUS-05-087-bookmark-android-en.png) | [AR](../../mobile/revisions/01/files/03-Customer/rewards/CUS-05-087-bookmark-android-ar.png) |

All nine live today in the `Reward` and `ShortCode` parts of [`CustomerHome.tsx`](../../../../apps/mobile/src/CustomerHome.tsx#L79). The visual status is the one in the matrix; it was not measured again.

| ID and state | Function | Visual | Class | Required changes |
|---|---|---|---|---|
| 050 | Implemented | Non-compliant | Reusable; needs visual redesign; two facts missing in the answer | Display heading, Apricot ticket, pickup row, actions at the bottom |
| 050 expired | Implemented | Unverified | Reusable; needs visual redesign | Banner, link to History |
| 050 notice | Partly: the notice is text and opens nothing | Partly compliant | Missing mobile function; [C2-D06](#c2-d06) | A touch on the notice opens the reward |
| 051 | Implemented | Non-compliant | Reusable; needs visual redesign | The code inside the ticket, with its countdown |
| 055 | Implemented as a sentence | Unverified | Reusable; needs visual redesign | Ticket with the personal deadline |
| 056 | Implemented, same code as 051 | Unverified | Reusable; needs visual redesign | The 051 ticket with the personal deadline |
| 060 | Implemented as a sentence | Unverified (Arabic partly compliant) | Needs visual redesign; progress missing in the answer | Banner with the missing steps, link to the terms |
| 061 | Collectable, but not named or explained | Unverified | Missing mobile function and read-only data; [C2-D01](#c2-d01) | Explain that the return does not take the reward away |
| 087 | Implemented, same screen as 051 | Unverified | Reusable; needs visual redesign | None of its own: 051 with another brand |

| ID and state | Depends on | Owner decisions that apply | Accepted when |
|---|---|---|---|
| 050 | Brand and progress in the answer | 63 (visual standard), 66 D4 and D5 | Ticket, pickup row and actions match in both languages; the deadline names its zone |
| 050 expired | None | 51, 66 | No code can be asked for; History opens; Back returns to the same place |
| 050 notice | C2-D06 | 52 (P05-10) | The notice opens its own reward, and a failed read offers *Try again* |
| 051 | None | 51 D7, 52 (P05-11), MDA-024 | Six characters in one line at 320 points and at text size 2.0; countdown; new code; screen reader spells it |
| 055, 056 | None | 52 (P05-10) | The personal deadline is shown, never the program's earlier end |
| 060 | Progress in the answer | 51 (I2) | No code button; the missing steps are right; the terms open |
| 061 | Return policy and progress in the answer; C2-D01 | 51 (I2) | Shown only when the policy honors the reward and the balance is below the target |
| 087 | 051 | as 051 | A second brand and a second reward text fit |

**States the app has and Astra did not draw:** the handover question, an answer that is being confirmed, a code that ran out, a recovered request, a return reviewed after collection, loading, error and uncertain. See [C2-D05](#c2-d05).

**Related screens that are not C2:**

| Screens | Where |
|---|---|
| 052, 053 and its interrupted state, 090 (scan and confirm in the app) | Deferred: the customer confirms on the website |
| 054, 089 (collected) | The website's page. 054 is the model for the app's collected state |
| 057 to 059, 062, 091 | C6, history |
| 063 to 068, the notices list | C7, reports and notices |
| CSH-05-052 to 059 | Stage D, cashier, on hold |

## 5. Comparison with Astra

Visual gaps that need no decision, because the design and the rules agree:

| Gap | Today | C2 |
|---|---|---|
| Heading | Plain bold text | Display style where Astra uses it |
| Reward | A sentence | Apricot ticket: gift, brand, reward, dashed line, state, deadline |
| Code | Loose text of 40 points with wide spacing | In the ticket |
| Pickup shops | All names in one sentence | One white row that opens the list |
| Paused, extended, expired | Local styles | Shared banner |
| Actions | Between the texts | At the bottom, main action first |
| Deadline | Without its zone | With its zone, as in C1 |

Conflicts between a picture and an approved rule. **The rule wins in each**; the picture is not changed.

| # | Astra | App today | Approved rule | Effect on the customer | Options | Recommendation | New approval? |
|---|---|---|---|---|---|---|---|
| 1 | Four digits | Six characters, with a countdown | Decision 51 D7 | None; safer | Keep, or weaken | Keep six | No, answered |
| 2 | *I received it · Scan* opens a scanner | The phone's camera opens the website | Decision 51 D14: confirm on the website | One step outside the app | Leave the button out, or add a camera | Leave it out and explain the step | No for the button; [C2-D04](#c2-d04) for the text |
| 3 | *Completed · 10/10* after a return | No count | The return lowers the balance, so the true count is 9/10 | Two screens would disagree | [C2-D01](#c2-d01) | *Completed*, without a count | **Yes** |
| 4 | 055 names the arrival of the notice and "seven calendar days" | The extended deadline | Decision 52 (P05-10): the effective deadline counts | None: the deadline is what matters | Add the arrival date to the answer, or show the deadline only | Deadline only | With [C2-D05](#c2-d05) |
| 5 | 060 shows no reward and no deadline | Says until when to qualify again | Business flow: within the program dates | The customer must know the date | Leave out, or keep | Keep the date in the banner | With C2-D05 |
| 6 | *Report refusal* missing on 055, 056, 060, 061 | Offered while available or paused | Business flow, *Refused reward and support* | Without it a refused customer has no way to report | Hide, or keep | Keep | No |
| 7 | 050 notice: main button *Try again* | — | — | Unclear on a page without an error | Copy, or *Show pickup code* | Open the reward itself | With [C2-D06](#c2-d06) |
| 8 | A photograph in some references | None | OD-07 | None | — | Gift icon | No, answered |

## 6. What the app does today

*Placement* says who changes the look. The rules do not change anywhere.

| Function | Today | Customer and cashier agree? | Placement |
|---|---|---|---|
| Available reward | Reward page from the wallet, a card or a program | Yes, one server state | C2 |
| Details, terms | Name, program, state; terms only on the program page | Yes | C2 adds the link |
| Eligibility | Decided by the server at each step | Yes | No change |
| Participating shops | All shops of the program | Yes; another shop is refused | C2 |
| Pickup code | Six characters, 10 minutes or until the deadline; a new one replaces the old | Yes | C2 |
| Collection QR | On the **cashier's** phone, 5 minutes, used once | Yes | Stage D |
| Code expired or reissued | "Show a new one" | An old code is refused | C2 |
| Customer confirmation | On the website, signed in | The cashier sees it by polling | Website, no change |
| Cashier handover | *Hand over and show QR* | Yes | Stage D |
| Unconfirmed handover | The cashier reports; the customer answers yes or no in the app | Yes, one review | C2 for the question |
| Collected | Date and shop | Yes | C2, after 054 |
| Expired | Sentence | Yes | C2 |
| Paused after a return | Sentence with the date | A code cannot be issued | C2 |
| Return after collection | Outcome and reason on the reward | Manager's review | C2 for the text; manager in stage D |
| Corrections of a purchase | Seen as progress | Yes | C6 |
| Extended deadline | Shown only when later than the program's end | Yes | C2 |
| Report and escalation | Form, status, 24 hours, support | Yes | C7; C2 keeps the entry |
| Loading, error, uncertain | Present, old look; no offline text of its own | — | C2 |

## 7. API and data

Everything C2 reads comes from `GET /v1/me/rewards/{id}` ([`wallet.service.ts`](../../../../apps/api/src/wallet/wallet.service.ts), checked in [`program-detail.ts`](../../../../packages/domain/src/rewards/program-detail.ts)) and `POST /v1/me/rewards/{id}/code` ([`collection.service.ts`](../../../../apps/api/src/rewards/collection.service.ts)). The server is the source; the app only formats.

| Shown | Field | Source | Available | App formats |
|---|---|---|---|---|
| Program | `programName` | `programs` | Yes | Isolated name, up to 60 characters |
| Reward | `description`, `kind`, `percent`, `amountMinor`, `currency` | Published terms | Yes | `rewardLine`: money by currency and language |
| **Brand** | — | `brands` | **Missing here**; on `GET /v1/me/programs/{id}` | Isolated name |
| **Progress** | — | Loyalty progress | **Missing here**; `balance`, `threshold`, `earning` on the program | Plural words of C1 |
| **Return policy** | — | Published terms | **Missing here**; `returnPolicy` on the program | Sentence |
| State | `state` | Server clock | Yes | Text and banner |
| Deadline | `deadline`, `timeZone` | Later of program end and personal window | Yes | Date, time and zone |
| Extension | `extendedUntil`, `individualDeadline` | Reward | Yes | Date |
| Arrival of the notice | — | `customer_notices` | Only in `GET /v1/me/notices` | Not needed (conflict 4) |
| Shops | `shops` | Program version | Yes, all of them | First names, then the list |
| Code | `code`, `expiresAt`, `serverTime`, `recovered` | Shown once; only its digest is stored | Yes | Left to right, countdown corrected for the phone's clock |
| Collected | `collectedAt`, `collectedShop` | Reward | Yes | Date and name |
| Handover | `handover` with review, time, shop | Review | Yes | Question |
| Return review | `cases` | Reviews | Yes | Outcome and reason |
| Report | `complaint` | Complaint | Yes | Reference |
| Notice to reward | `rewardId` | Notices answer | Yes, ignored by the app | — |
| A cashier is using the code | — | Collection attempt | **Missing** | [C2-D07](#c2-d07) |

**Proposal, not a change.** Add `brand`, `returnPolicy` and the progress facts to the reward answer as optional fields. The server's query already reads them for the wallet. OD-05 (decision 66, D4) already allows such read-only additions for the customer, as far as a checkpoint needs them, so this is not a new question. The authorization of C2 should name these fields. An older API without them must leave the ticket complete, only without the brand and the count. The other way, a second read of the program, needs no server change but adds a request and a second moment in time.

**Needs a write, a business rule, a migration or another architecture: nothing in C2.** Showing that a cashier is using the code (C2-D07) would need one more read-only fact and repeated reading.

## 8. Transactions and recovery

| Subject | How it is guaranteed today | Gap for C2 |
|---|---|---|
| One reward per customer and program | `program_rewards_once_key`, [migration 0006](../../../../db/migrations/0006_programs_ledger.sql) | None |
| Ownership | A reward of another account is "not found" | None |
| Accounts on one phone | Stores end at sign-out; late answers are dropped | None |
| Eligibility and deadlines | Server clock, read after the locks ([ADR 0021](../../../decisions/0021-returns-rewards-complaints.md#4-lock-order-and-transaction-boundaries)) | None |
| Times | Stored in UTC, shown in the program's IANA zone | The page does not name the zone |
| Code and QR expiry | 10 and 5 minutes, never past the deadline | None |
| Single use | Unique indexes on live code, active attempt, used QR and confirmed attempt ([migration 0013](../../../../db/migrations/0013_returns_rewards_complaints.sql)) | None |
| Repeated requests | One key per deliberate press | None |
| Two cashiers at once | The second gets `reward_reserved` | The customer sees nothing: G3 |
| Uncertain outcome | The same request is sent again; "recovered" when the code cannot be shown again | None |
| Late answers | Compared with the time of the newest read | None |
| Background and return | The reward is read again | **G1** |
| Back, then open again | The code is forgotten | G2 |
| After collection | Collected state; the wallet is read again | None |
| Sign-out | Code and answers are cleared | None |
| App ended by the phone | The code is lost; a new one is free | None for the customer |

**Gaps, in order of effect.** G1 and G2 were reproduced with the app's own store at the baseline; G3 to G5 come from reading the code.

| # | Gap | Effect on the customer | Blocks C2? |
|---|---|---|---|
| G1 | When the app returns from the background and that one read fails, an error page replaces the reward **and its valid code** (`openReward` in [`customer-flow.ts`](../../../../apps/mobile/src/customer-flow.ts#L749)). *Try again* brings both back | At the till, on a weak network, the code disappears. Leaving the app is normal here: the camera is outside it | No. [C2-D03](#c2-d03) |
| G2 | Back and reopening forgets the code | One more touch; at most 30 codes in 10 minutes | No |
| G3 | The app does not show that a cashier has already accepted the code. The countdown goes on, and a new code is refused with `reward_reserved` for up to 10 minutes | Confusion if the cashier stops halfway | No. [C2-D07](#c2-d07) |
| G4 | Someone signed in to the app still has to sign in on the website, within the life of the QR | Surprise at the till; the cashier may have to show a new QR | No. [C2-D04](#c2-d04) |
| G5 | The page learns of the collection only when the app comes back to the front | None in practice: the camera has just been used | No |

**Required later, unchanged by this page:** a real phone camera on a collection QR (never tested), the cashier's recovery across a restart before a pilot, and the production web address in the QR links. See [release readiness](../../../delivery/release-readiness.md).

## 9. Proposed structure

A new folder `apps/mobile/src/rewards/`, next to `wallet/`:

| File | Task | State |
|---|---|---|
| `RewardScreen.tsx` | Chooses the state; reads nothing itself | Moved out of `CustomerHome.tsx` |
| `RewardTicket.tsx` | The Apricot ticket, ready and collected | New |
| `CodeTicket.tsx` | The code, its countdown, a new code | Moved, new look |
| `HandoverQuestion.tsx` | The question and a held answer | Moved, new look |
| `reward-text.ts` | Which sentence belongs to which state; no React | New |

**Reused unchanged:** the commands, keys, order protection and recovery of `customer-flow.ts`; `card-lists.ts`; the domain checks (extended by optional fields only). Reports, History, Notices and Account stay in `CustomerHome.tsx` for C6, C7 and C4.

**Small changes to accepted C1 parts:** the shop list must also open from a reward, and Back must return there. This touches the screen route only.

**Cashier and website:** no change. The website uses the same `reward.*` texts, so C2 adds its own keys and does not reword the shared ones.

**Risks.** Hiding a recovery message to match a picture. Changing a shared text and with it the website. An older API without the new fields. Each has a test in [part 12](#12-tests-and-visual-evidence).

### Shared parts

| Part | Available | Missing |
|---|---|---|
| Page, header, Back, bottom bar | `Page`, `Screen`, `ScreenHeader`, `BottomBar` | — |
| Fonts and text | `AppText`: `display`, body, `code` | A larger size for the code (Astra's is about 24; today 40) |
| Colours | `reward.earned.background`, `reward.earned.text`, `reward.detail.background` | — |
| Spacing, corners | Tokens; ticket: 16 inside, 12 corner | The notches and the dashed line |
| Buttons, rows, banners | `Button`, `ListRow`, `Banner`, `StaleWarning` | — |
| Icons | Gift, pin, clock, bell | None that C2 needs |
| QR | `QrCode`, for the cashier | Not needed for the customer |
| Right to left | Logical directions, isolated names, codes and numbers | Notches must be the same on both sides |
| Small screens, large text | Rules and tests of C1 | The code at 320 points and text size 2.0 is **untested** and may not fit |
| Long names | 60 characters for a program, 80 for a reward | Test on the ticket |
| Money, dates, zones | `rewardLine`, `moment`, `day`, `zone` | — |

### QR and collection readiness

1. The **customer's app** shows the short code. The cashier types it, on any phone.
2. The cashier hands over the reward. The **cashier's app** shows a QR.
3. The customer scans it with the **phone's own camera**. The website opens, and the customer signs in and confirms.
4. If that fails, the cashier reports it, and the customer answers in the app.

| Question | Answer |
|---|---|
| Camera or native extension needed in the app? | No |
| Works in Expo Go? | Yes, everything in C2 |
| Testable on the emulator? | Everything except the camera; the link can be opened by hand |
| Physical device needed for? | The camera reading the QR from another screen, brightness, real app switching. Deferred |
| Deferred | A scanner in the app, links that open the app, confirmation inside the app |

## 10. Decisions for the owner

Already answered, and not asked again: six characters, no scanner, only the customer confirms, no photographs, read-only additions (OD-05).

| ID | Question | Recommendation | When | Cost |
|---|---|---|---|---|
| [C2-D01](#c2-d01) | Which count does a kept reward show after a return? | *Completed*, without a count | Before the honored state | None |
| [C2-D02](#c2-d02) | Do ready rewards stay listed under the wallet cards? | Yes, until Home exists | Before the wallet list is touched | None |
| [C2-D03](#c2-d03) | Does the code stay when a refresh fails? | Yes, with the warning of C1 | Before the code screen | None |
| [C2-D04](#c2-d04) | Does the app say that the website may ask for sign-in? | Yes, one sentence | Before the code screen | None |
| [C2-D05](#c2-d05) | May states that Astra did not draw be built from approved parts? | Yes | Before those states | None |
| [C2-D06](#c2-d06) | Does a touch on "Your reward is ready" open the reward now? | Yes, in C2 | Before the notice state | None |
| [C2-D07](#c2-d07) | Does the customer see that a cashier is using the code? | Not now | Can wait | None |

None has to be answered before C2 is authorized. Answering D01 to D06 together with the authorization avoids stops. No new question has to be answered before production; the known production requirements stay as they are.

### C2-D01

**After a return, the shop's rule may keep the reward. Which count does its ticket show?** Example: Rana collected 10 stamps, then returned one coffee. The wallet card says 9 of 10. Astra's ticket says *Completed · 10/10*.

| Option | For | Against |
|---|---|---|
| A. *Completed*, no count, and a sentence about the return (recommended) | True, and no contradiction | Differs slightly from the picture |
| B. *Completed · 10/10* | As drawn | Contradicts the card |
| C. *9/10* | Exact | Looks as if the reward were lost |

Technical effect: one text choice; needs the read-only return policy and progress. Blocks: 061 only.

### C2-D02

**Do ready and paused rewards stay listed under the cards in the wallet?** This is approved difference 10, kept until the review of C2. Example: Rana has eight cards and one free coffee. The list lets her see the coffee without searching the cards.

| Option | For | Against |
|---|---|---|
| A. Keep the list; ready rewards as small Apricot tickets, until Home (C8) shows them (recommended) | One touch away | Not on Astra's wallet; the reward appears twice |
| B. Remove it | As drawn | Harder to find before Home exists |

Technical effect: small, in `WalletScreen.tsx`. Blocks: the wallet part of C2.

### C2-D03

**When a refresh fails, does the reward with its code stay on the screen?** Example: Rana shows the code, opens the camera and returns. The network is weak. Today an error page replaces the code.

| Option | For | Against |
|---|---|---|
| A. Keep both, with "may be out of date" and *Try again* (recommended) | The code stays usable; the same behavior as the wallet | For a moment the page may be old. The server still refuses an invalid code, and the countdown goes on |
| B. As today | Never shows old information | The code disappears at the till |

Technical effect: a change in how one read is shown, in `customer-flow.ts`. If the server clearly says that the reward is gone, the page follows it. Blocks: gap G1.

### C2-D04

**Does the code page say that the website may ask the customer to sign in?** Example: Rana is signed in to the app. The QR opens the browser, which does not know her.

| Option | For | Against |
|---|---|---|
| A. One sentence under the code (recommended) | Honest, prepares the customer | One more line |
| B. Nothing | Shorter | Surprise at the till |
| C. A scanner or links that open the app | Best experience | Native work and its own authorization; not possible in C2 |

Technical effect: one text in two languages. The pilot should observe how often a QR runs out during sign-in. Blocks: nothing else.

### C2-D05

**May the states without a picture be built from approved parts?** Example: "Did you receive this reward?" has no picture for this app.

| Option | For | Against |
|---|---|---|
| A. Ticket, banner, card and buttons as approved; collected after 054; conflicts 4 and 5 as recommended; pictures for your review (recommended) | No delay | You approve them from screenshots |
| B. Ask Astra for pictures first | Drawn by the designer | Delay, perhaps cost |

Blocks: the visual acceptance of those states.

### C2-D06

**Does a touch on "Your reward is ready" open that reward in C2?** Astra drew it as a state of the reward. The list of notices itself belongs to C7. Example: Rana reads the notice and today has to look for the coffee in the wallet.

| Option | For | Against |
|---|---|---|
| A. In C2, for notices that name a reward; the list keeps its look until C7 (recommended) | Useful, and the data is there | Touches a screen of C7 |
| B. In C7 | One change to the list | The notice state stays open in C2 |

Technical effect: small; Back must return to the notices. Blocks: the notice state only.

### C2-D07

**Should the customer see "A cashier is checking your code"?** Example: the cashier types the code and is called away. Rana asks for a new code, which another cashier cannot use for up to 10 minutes.

| Option | For | Against |
|---|---|---|
| A. Leave it, and observe the pilot (recommended) | Simple; the server is already safe | Rare confusion |
| B. Add the fact to the answer and read it repeatedly | Clear | More requests on every open code page |

Blocks: nothing.

## 11. Order of work

Only after a separate authorization. Effort is relative (S, M, L).

| # | Step | Effort | Needs |
|---|---|---|---|
| 1 | Optional read-only fields in the reward answer, their check, API tests, [data and API](../../../architecture/data-api.md) | S | Authorization that names them |
| 2 | Move the reward out of `CustomerHome.tsx`, with no visible change; all tests stay green | S | — |
| 3 | Ticket and reward page: 050, 055, expired, collected | M | C2-D05 for collected |
| 4 | Code: 051, 056, 087; the failed refresh | M | C2-D03, C2-D04 |
| 5 | Paused and honored; terms and shops from the reward | M | Step 1, C2-D01 |
| 6 | Handover question, held answer, reviews, uncertain states | S | C2-D05 |
| 7 | Wallet list and notice | S | C2-D02, C2-D06 |
| 8 | Emulator pictures and boards in both languages, documents, CI | M | — |

Each step is its own commit and leaves the app working.

## 12. Tests and visual evidence

**Reused, all must stay green:**

| Kind | Files |
|---|---|
| Unit | `rewards-flows`, `customer-operations`, `customer-recovery`, `customer-state-order`, `reward-identity`, `navigation` in [`apps/mobile/test/`](../../../../apps/mobile/test/) |
| Component | `CustomerHome`, `CustomerHandover`, `CustomerOperations`, `CustomerComplaintAnswers`, `cards`, `navigation` |
| API with PostgreSQL | `rewards-collection`, `rewards-integrity`, `phase05-races`, `phase05-queues`, `wallet-privacy`, `program-detail` in [`apps/api/test/`](../../../../apps/api/test/) |
| Emulator | Flows in [`apps/mobile/e2e/phase05/`](../../../../apps/mobile/e2e/phase05/) |
| Browser | The existing collection journeys |

**New:**

| Test | For |
|---|---|
| New fields present, absent and wrong | Older API, whole-answer check |
| Which state shows which page, for every state | `reward-text.ts` |
| Honored only with the right policy and balance; not after an upheld report | 061 |
| Failed refresh with a valid code, an expired code, a reward that is gone | G1 |
| Shops from a reward and Back; notice to reward and Back | Navigation |
| Code at 320 points and text size 2.0, both languages | Size |
| Website texts unchanged | Shared keys |

**Pictures.** Nine states beside Astra, English and Arabic, on the Android emulator at 411 points; the code, ready and paused states also at 360 and 320 points and with large text; the states without a reference on their own. Synthetic data only, and no picture with a code that still works.

**Deferred:** iOS, physical devices, the camera, real screen readers.

## 13. Verdict

**C2 is technically ready to be authorized.**

| Question | Answer |
|---|---|
| Business rules | All approved. The open questions are about presentation |
| Server | Optional read-only fields only; no write, migration or new rule |
| Dependencies, infrastructure, cost | None, none, zero |
| Blockers | None technical. The owner's authorization is missing |
| Largest risk | Losing a recovery message or the code while the look changes |

**Limits of this assessment.** It is based on the source, the design files, earlier evidence and two store checks (G1, G2). No new emulator pictures were taken, and the visual status of 055, 056, 060, 061 and 087 is still unverified.
