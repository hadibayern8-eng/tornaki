# Decision 78 · Stage C4.3.2: customers add and remove their sign-in methods

A signed-in customer can now add Google, Apple or Facebook to their account, and remove one of them again, on the pages Astra drew for it. The server part was ready since [decision 77](../decision-77/README.md) and did not change.

**State (December 31, 2026):** Stage C4.3.1 is **accepted and closed for development** at `dcc888e`. Stage C4.3.2 is **accepted and closed for development** at `b1c6d03`, and with it Stage C4 as a whole ([decision 79](../decision-79/README.md)); corrected before that by [decision 78A](#8-decision-78a-three-findings-checked-and-corrected) and [decision 78B](#9-decision-78b-confirming-again-while-a-change-is-in-doubt). It works with the local stand-ins for providers and messages only. C5 to C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was decided and built, what differs from Astra, what is open |
| [Matrix](matrix.md) | The 37 journeys and 31 screens and states, one row each |
| [Words](words.md) | Every new text in both languages, approved for development by decision 79 |
| [Coverage of C4](coverage.md) | All four parts of Stage C4 together: what works, what follows Astra, what is missing |
| [Index of pictures](evidence/index.csv) | Every picture with its state, data and what of it is simulated |
| [0005, section 10](../../../decisions/0005-identity-sessions-and-phone-verification.md) | The rules, and what the app does with the answers |

## 1. The owner's decisions

| | Decision | State |
|---|---|---|
| D1, D2 | Decisions 77, 77A and 77B accepted; C4.3.1 closed for development at `dcc888e` | Recorded, section 2 |
| D3, D4 | C4.3.2 only: Astra's pages for sign-in methods, for customers | Delivered |
| D5, D6 | Add and remove Google, Apple and Facebook through the local stand-ins; show the method in use | Delivered |
| D7, D8 | A question before every removal; a warning when it signs this phone out | Delivered |
| D9, D10 | The last usable method stays; WhatsApp neither added nor removed; accounts never merged | Kept |
| D11 | English and Arabic, right to left | Delivered; the words approved for development by decision 79 |
| D12 | The remaining timing observations of 77B: recorded, neither examined nor built | Section 2 |
| D13 | Tests and pictures in proportion (decision 75B) | Section 5 |
| D14 | Everything later on hold | Kept |

## 2. Stage C4.3.1 closed

Accepted baseline: `dcc888e4427dd413116b8dac016c17e058360d47`. Its full regression, [run 52807140550](https://github.com/hadibayern8-eng/tornaki/actions/runs/52807140550), is the evidence; no suite was repeated.

| Check of that run | Result |
|---|---|
| Jobs | Nine, all successful |
| Unit · component · integration · browser | 5,281 · 518 · 1,011 · 174 passed, together 6,984 |
| Integration files | 77 of 77, each once |
| Browser tests skipped | 106, as before |
| Dependencies | 2 moderate advisories |
| Secret scan | 341 commits, nothing found |

**Observations that remain.** None was examined or corrected here.

| Observation | Treated as |
|---|---|
| The moment at which an ordinary protected write is authorized: at the lock of its session, not after later waits | Documented limitation |
| A method removed and linked again in another provider pool within one millisecond | Documented limitation |
| A retailer's contact-email code: its time is read before a wait | Separate assessment before a pilot |
| Accepting an invitation: the same | Separate assessment before a pilot |
| Answers of real providers bound to the session and purpose that asked, with the real time of the authentication (C42-R01, C42-R03) | **Mandatory before a pilot** |

Details: [decision 77, part 6](../decision-77/README.md#6-decision-77b-equal-times-and-waits-checked-and-corrected). Every earlier requirement for a pilot and for production stays ([release readiness](../../../delivery/release-readiness.md)).

## 3. What a customer sees

1. **Account access** lists the methods with their dates and marks the one *in use now*. Each has *Remove*, or a sentence why it stays.
2. **Link a sign-in method** offers the providers that are not linked yet.
3. **Control check** shows two rows: the account, and the new method. A sign-in older than ten minutes is confirmed first, with a linked method or a WhatsApp code. Then the new method is confirmed at its provider, and only then added.
4. **Remove …?** names the method, says which devices are signed out, that cards and rewards stay, and that signing in with a removed method can open a new, empty account. If it is the method in use, a warning says that this phone is signed out too.
5. After removing the method in use, the **sign-in page** says why the customer is there and to use another method of the account.

**When an answer is lost,** the app claims nothing and sends nothing again. *Check sign-in methods* only reads. A list that shows the change settles it. A list without it does not, because the server may still be working on the request: the page says that the change could not be confirmed, and the customer may check again, cancel, or press once more, which sends the same operation with the same confirmation (corrected by [decision 78A](#8-decision-78a-three-findings-checked-and-corrected)).

### How it is built

| Part | Does |
|---|---|
| [`methods-flow.ts`](../../../../apps/mobile/src/profile/methods-flow.ts) | One change at a time, for one session. Knows what was sent and what is in doubt; never talks to a page |
| [`account-access.ts`](../../../../apps/mobile/src/profile/account-access.ts) | Reads the methods, now with their identifiers and `current`; says why one has to stay |
| [`confirmation/`](../../../../apps/mobile/src/confirmation/) | Confirming who you are, taken out of the deletion pages and shared. Each purpose keeps its own addresses, check and status |
| [`identity-answers.ts`](../../../../packages/domain/src/identity-answers.ts) | Judges every new answer whole before anything of it is used |
| `sign-in-flow.ts`, `refresh.ts` | End the session on this phone when the server has ended it, without asking the server again |

**The three open faults of the assessment:** C43-F11 (identifiers) is closed: they stay in memory, are used in the address of one request, and are neither shown, stored nor logged. C43-F12 (words) is closed, except `phone_mismatch`, which the API never answers. C43-F13 (a false warning after removing the method in use) is closed.

**Nothing else changed:** no server code, address, error, migration, package, native setting or workflow. `packages/domain` has one more entry point, `./identity`.

## 4. Beside Astra

Boards, normal size: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png). The other boards are in [comparisons](evidence/comparisons/).

Header, titles, muted lead, the two rows of *Control check* with their icons, and the place and color of the buttons follow Astra. **The owner decided on these differences with decision 78A:**

| # | Page | Astra | The app | Why | Decision 78A |
|---|---|---|---|---|---|
| 1 | 070 | No rows | A row for each method, with date, *In use now*, and *Remove* or the reason why not | Rows with dates were approved in 73A; the rest is new. Color alone never says it | **Approved** |
| 2 | 070 | *Recover access* | Left out | Recovery does not exist | **Approved temporarily**, until account recovery is implemented |
| 3 | 011 | One button, *Verify both accounts* | A button for each provider not linked yet, and *Cancel* | There is one account, and a provider has to be chosen | **Approved** |
| 4 | 011 | "Verify both identities. Previous offer redemptions must be reconciled before linking." In Arabic: prove that both accounts are yours | "Add another way to sign in to this account. First we check that it's you." | Accounts are never joined, and nothing is reconciled | **Approved** |
| 5 | 012 | *Second method pending* | "Apple not confirmed yet" | Names the method that was chosen | **Approved** |
| 6 | 012 | The account is always verified | Before that: a clock and "Current account not verified yet" | The row must be true | **Approved** |
| 7 | 012 | *Review account* | The button that confirms, and *Cancel* | There is nothing to review | **Approved** |
| 8 | 012 | "No accounts have been merged." | "Accounts are never joined." | The proposal of decision 76 | **Approved** |
| 9 | All | No provider marks | One shared icon, no logo | Official artwork stays a release blocker | **Approved temporarily**, until official artwork is available and approved |

**28 of the 31 states are not drawn,** among them everything about removing. They use approved parts of the app: the question follows *Sign out?*, the doubt follows *Check request*, the code page is that of revision 02. They are not called compliant with Astra. If one more drawing is wanted, the question before a removal gains most.

## 5. Checks

Local tests followed decision 75B: what changed, what uses it, and what could credibly break. No complete suite ran on this computer; the full regression is left to GitHub Actions.

| Check | Covers | Result |
|---|---|---|
| Unit: the new flow (47), and every file that uses the changed sign-in, transport, confirmation or deletion code | Rules, late answers, other sessions, doubt; earlier behavior kept | Passed |
| Unit: the answers (`packages/domain`), the texts (`packages/i18n`) | Whole answers only; every new Arabic text begins in Arabic | Passed |
| Component: methods, profile, deletion, sign-in, navigation, customer home | Both languages, buttons, gestures, storage, logs | Passed |
| Integration: the app's flow against the built API on a disposable PostgreSQL 16 | One account after adding, somebody else's sign-in, lost answers, two phones | Passed |
| Types, lint, format, links; production bundles for Android and iOS | | Passed |
| Maestro, `methods-p78` in English and `methods-p78-ar` in Arabic | Add, cancel, remove with two quick presses, remove the method in use, sign in again | Passed |
| Maestro, `profile-p73` in English | The older journey through the changed *Account access* page | Passed |
| Pictures | Normal size: every state listed in the index. Small screen with large text: the list, adding, the control check, the code, the question, the end of the session and the failures of a removal | Taken in both languages |

**Found by these checks and corrected:**

- An Arabic text began with "Google" and therefore ran left to right on the page. Seen in a picture; corrected, with a test for all new texts (`f991804`).
- The Arabic journey failed once because its pattern for the button also matched the title, and once because the stopped run had left the app in Arabic. Both were faults of the journey. It now ends in English, as the others do.
- Two tests against the API had wrong expectations at first; the app was right.

One picture was not planned: repeating the code page reached the server's real limit, and the app said how long to wait.

## 6. Observed, simulated, not observed

- **Observed** on the Android emulator with the real local API and PostgreSQL: both Maestro journeys and every picture, in English and Arabic.
- **Simulated:** providers and WhatsApp are the local fakes. Lost and failed answers come from a local proxy. The age of a sign-in and the methods an account starts with are set in the disposable database. The [index](evidence/index.csv) says so for each picture.
- **Shown by tests only:** two phones at once, two methods of one provider, a server that does not name the method in use, leaving in the middle of a change, a change of customer.
- **Not observed:** iPhone, physical phones, an installed build, real providers, real WhatsApp messages, screen readers.

## 7. Open

| | What | When |
|---|---|---|
| Words | Approved for development by decision 79 (D2). The Arabic still needs a final reading by a person | Before the real pilot |
| Nine differences | Section 4 | Decided by 78A; no. 2 and 9 temporarily |
| Real providers | An answer bound to session and purpose; the real time; coming back into the running session; cancelling at the provider; the wrong account chosen there | Before a pilot |
| Telling the customer about a change (decision 77, D12) | Not built | Before a pilot |
| Asking before a new account is opened (decision 77, D13) | The app warns twice; the server still opens it | A separate owner decision |
| Two methods of one provider that read alike | Neither can be removed in the app: same provider, linked in the same minute, **and** the same answer to whether it is in use. If the server names one of the two as the method in use, they can be told apart and either can be removed. The app shows no internal identifier. Only accounts from before decision 77 can have two | Known limit |
| Unanswered requests kept whole in memory, with the temporary credential (decision 79, D6) | To be assessed: keep less, clear earlier, small identifiers | Before real providers are connected |
| Refusals while an earlier change is in doubt (decision 79, D7) | Whether they have to say more clearly which attempt they speak of | Stage E |
| A restart while a change is in doubt | The doubt is not remembered, on purpose. *Account access* shows the server's list | Known limit |
| What became of a request without an answer | Section 8, *What stays open* | Known limit; a server change, not authorized |

## 8. Decision 78A: three findings, checked and corrected

The findings came from an independent reading of the source. Each was first run against `c40ecb0`, unchanged. **All three were confirmed.** No server code, address, contract, migration, package, native setting or workflow changed.

| Finding | On the baseline | Cause | Now |
|---|---|---|---|
| **C43.2-01**, a linking answer that contradicts the account | An Apple answer with the identifier of the Google method, and a failed read after it: Google disappeared from the page, Apple stood in its place, and *Apple is now linked* was said | The answer was judged by itself only, and the reader replaced whatever had its identifier | It must also agree with the methods known when it was sent and with the list on screen (`agreesWith`). Otherwise it counts as no answer, the account is read as before, and nothing is claimed. The reader never replaces a method. No request more than before |
| **C43.2-02**, a removal in doubt after the list changed | Apple had become the last method: *Remove Apple* was still offered and was sent; the server refused. Two methods had become alike: the removal was sent **and made** | Reading after a doubt asked only whether the method was still there | Every list judges the open removal by the rules of the page (`keptBecause`), and the press judges again. A removal that is no longer possible leads back to the list, which says why |
| **C43.2-03**, a change made after the app gave it up | *Apple was not added*, and after *Cancel* *Your sign-in methods were not changed*; then the server added it. The same for a removal | A list without the change was taken as proof that it had failed | The change stays **in doubt** until a list shows it or the server answers the same operation |

### What the app says, by what it knows

| Known | Said |
|---|---|
| The server's answer to this request | Linked, removed, or refused with its reason |
| A list that shows it after a doubt | Adding: the provider *is linked*, and that the app could not confirm whether this request did it. Removing: this sign-in *is no longer linked* |
| A list that does not show it | The change could not be confirmed, what is linked *right now*, and to check before trying again |
| Cancelled or left while in doubt | The change could not be confirmed. Never *not changed*. Said once more when the page is opened again, then the list speaks for itself |
| Not even a list | Nobody knows yet, as before |

- **Nothing is sent without a press, and nothing asks by itself.** A check is one read. *Try again* and *Remove* need an up-to-date list; a repeated addition carries the same confirmation, so the server cannot count it twice. *Cancel* and Back always work once a list was read; before that, Back leaves for Profile.
- **The method in use.** While its removal is in doubt, also after *Cancel*, an ended session is explained as *not known whether it was removed*.
- **Another customer** sees nothing of it, as before.

### What stays open

One read cannot tell a request that failed from one that is still on its way, and no number of reads can. The app therefore says *could not be confirmed*. A certain answer needs the server. **Smallest solution, proposed and not authorized:** the app names each change with a random key; the server records the key in the transaction of the change; a question for that key answers *made*, *refused* or *not seen*, and *not seen* closes the key, so a late request with it is refused. That needs one address and a few rows, no credential on the phone. Nothing in the present behavior is unsafe without it: the server decides every change on locked rows.

### Checks

| Check | Result |
|---|---|
| `methods-recovery.test.ts`, new: 35 cases with gates and a clock of the test. First run on the baseline, with 34 cases | 29 of 34 failed there. Some only because they name new states; what the baseline really did was printed by a separate probe, and is the table above |
| `methods-flow.test.ts`, `account-access.test.ts` | Passed. Three expectations changed on purpose: found on a list is no longer called *added* |
| Component tests: methods, 34 (8 new, in both languages); profile, 49 | Passed |
| Integration, `methods-flow.int.test.ts` on a disposable PostgreSQL 16: 9, two of them new: the transaction waits for the account's lock until the app has given up, then commits | Passed |
| Texts, evidence index, types, lint, format, links | Passed |
| Pictures: 8 new, 360 × 640 with text size 1.5. The Arabic sentence with Google, Apple and Facebook; both pages in doubt; the removal that is no longer possible | Right to left, wrapped, nothing cut off |

**Found by GitHub Actions and corrected:** the first full run failed in the integration tests. One of the two new cases ended while the app was still reading the methods in the background, and emptying the database for the next test met that read in a deadlock. A fault of the test, not of the app: each case now waits until its phones have no request on its way.

No complete local suite. No Maestro journey was repeated; the pattern of the Arabic one follows the new sentence. The four pictures `not-removed-*` and the boards that hold them show the earlier message; every other picture and board stays valid, except for the approved Arabic sentence.

## 9. Decision 78B: confirming again while a change is in doubt

**Decided by the owner:** the corrections of 78A are accepted (D1). The revised Arabic sentence, the five messages of 78A (D4) and the button *Check sign-in methods* (D5) are approved. The way [coverage](coverage.md) counts is accepted (D6). C4.3.2 and C4 stay open.

**C43.2-R04 was confirmed** on `5e8b613`, for adding and for removing, in both languages. Only the app changed.

| | On the baseline | Cause | Now |
|---|---|---|---|
| The check and the question | A request without an answer, a deliberate retry, and the server asks for a new confirmation: *Your confirmation has expired … Nothing was changed*, although nobody knew | The flow kept the doubt, but the page looked for it only while the same request could be sent again | The doubt decides, for exactly the change that is open: *… We couldn't verify the result of your previous request* |
| The WhatsApp code | *Nothing has been changed* | The sentence did not depend on anything | *We couldn't verify the result of your previous request* while in doubt |
| After the new confirmation | Nothing was said about the doubt | As the first | Said until the server answers or a list shows the change |
| **Found beside it:** another sign-in of the provider is chosen after the new confirmation, and refused | The refusal ended the doubt about the first request. *Cancel* then said *not changed*; and when the first request had been made meanwhile, *already linked. Nothing was changed* | Any refusal of the same change counted as the answer to every earlier request for it. After a new confirmation the credential is another one | A refusal answers only for the credential it was sent with. For a removal it still ends the doubt: the request is the same |

- **Ends the doubt:** the server's answer that it is added or removed, a refusal of the same request, or a list that shows the change.
- **Another method** inherits neither the warning nor *Check sign-in methods*. Without a doubt every sentence is as before.
- **Unchanged:** what is sent and when, every protection of decisions 77 to 78A, *Cancel* and Back.
- **Limit:** when another sign-in is refused while in doubt, the refusal keeps its own sentence (*… Nothing was added or changed*), which is about that attempt. The doubt about the earlier request stands below it.

| Check | Result |
|---|---|
| New cases, first on the baseline: 7 of the flow, 6 of the pages (three in each language) | 2 and 4 failed there, as described above; the others hold what already was right |
| `methods-recovery`, `methods-flow`, `account-access`, texts: 252 · component tests of the pages: 40 | Passed |
| Types, lint, format, links, evidence index | Passed |
| Maestro, `methods-p78-ar`, with the pattern changed by 78A | Passed at the first run, 3 min 3 s |
| Pictures: `expired-doubt-360x15-en` and `-ar`, 360 × 640 with text size 1.5 | Approved words, wrapped, nothing cut off; Arabic right to left |

No complete local suite, no integration test and no other journey ran on this computer. The full regression is that of GitHub Actions.
