# Decision 78 · Stage C4.3.2: customers add and remove their sign-in methods

A signed-in customer can now add Google, Apple or Facebook to their account, and remove one of them again, on the pages Astra drew for it. The server part was ready since [decision 77](../decision-77/README.md) and did not change.

**State (December 30, 2026):** Stage C4.3.1 is **accepted and closed for development** at `dcc888e`. Stage C4.3.2 is **implemented, awaiting independent verification, not accepted**. It works with the local stand-ins for providers and messages only. C5 to C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

| Document | Answers |
|---|---|
| This page | What was decided and built, what differs from Astra, what is open |
| [Matrix](matrix.md) | The 37 journeys and 31 screens and states, one row each |
| [Words](words.md) | Every new text in both languages, for approval |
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
| D11 | English and Arabic, right to left | Delivered; the words need approval |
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

**When an answer is lost,** the app claims nothing and sends nothing again. *Check sign-in methods* only reads. The list then shows whether the change was made. If it was not, the next press sends the same operation with the same confirmation.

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

Header, titles, muted lead, the two rows of *Control check* with their icons, and the place and color of the buttons follow Astra. **These differences need the owner's approval:**

| # | Page | Astra | The app | Why |
|---|---|---|---|---|
| 1 | 070 | No rows | A row for each method, with date, *In use now*, and *Remove* or the reason why not | Rows with dates were approved in 73A; the rest is new. Color alone never says it |
| 2 | 070 | *Recover access* | Left out | Recovery does not exist |
| 3 | 011 | One button, *Verify both accounts* | A button for each provider not linked yet, and *Cancel* | There is one account, and a provider has to be chosen |
| 4 | 011 | "Verify both identities. Previous offer redemptions must be reconciled before linking." In Arabic: prove that both accounts are yours | "Add another way to sign in to this account. First we check that it's you." | Accounts are never joined, and nothing is reconciled |
| 5 | 012 | *Second method pending* | "Apple not confirmed yet" | Names the method that was chosen |
| 6 | 012 | The account is always verified | Before that: a clock and "Current account not verified yet" | The row must be true |
| 7 | 012 | *Review account* | The button that confirms, and *Cancel* | There is nothing to review |
| 8 | 012 | "No accounts have been merged." | "Accounts are never joined." | The proposal of decision 76 |
| 9 | All | No provider marks | One shared icon, no logo | Official artwork stays a release blocker |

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
| Words | All of [words](words.md); the Arabic by a reader | Before acceptance |
| Nine differences | Section 4 | Owner decision |
| Real providers | An answer bound to session and purpose; the real time; coming back into the running session; cancelling at the provider; the wrong account chosen there | Before a pilot |
| Telling the customer about a change (decision 77, D12) | Not built | Before a pilot |
| Asking before a new account is opened (decision 77, D13) | The app warns twice; the server still opens it | A separate owner decision |
| Two methods of one provider, linked in the same minute | Neither can be removed in the app, because nobody could tell which one it is. Only accounts from before decision 77 can have two | Known limit |
| A restart while a change is in doubt | The doubt is not remembered, on purpose. *Account access* shows the server's list | Known limit |
