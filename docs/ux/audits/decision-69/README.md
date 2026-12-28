# Decision 69 · Stage C2 accepted, and readiness of Stage C3 (sign-in and language)

The owner accepted the reward pages and pickup codes, and asked what the sign-in and language stage still needs. This page records both.

**State: Stage C2 is formally accepted and closed. Stage C3 is assessed, not started and not authorized.** C4 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

Baseline of everything below: `d245ba8`.

**Since then:** the owner accepted this record and answered [C3-D01 to C3-D08](#11-decisions-for-the-owner) with [decision 70](../decision-70/README.md), which implements Stage C3. The text below is the assessment as it was, with one marked correction.

| Part | Content |
|---|---|
| 1 | [Summary](#1-summary) |
| 2 | [Owner decisions](#2-owner-decisions-december-28-2026) |
| 3 | [Acceptance of C2](#3-acceptance-of-stage-c2) |
| 4 | [Astra's screens and where the app stands](#4-astras-screens-and-the-app) |
| 5 | [First opening, step by step](#5-first-opening-and-the-start-of-the-app) |
| 6 | [Language](#6-language) |
| 7 | [Arabic and accessibility](#7-arabic-and-accessibility) |
| 8 | [Sign-in and session safety](#8-sign-in-and-session-safety) |
| 9 | [Conflicts between records](#9-conflicts-between-records) |
| 10 | [Proposed structure](#10-proposed-structure) |
| 11 | [Decisions for the owner](#11-decisions-for-the-owner) |
| 12 | [Order of work](#12-order-of-work) |
| 13 | [Tests for the implementation](#13-tests-for-the-implementation) |
| 14 | [Evidence and limits](#14-evidence-and-limits) |
| 15 | [Verdict](#15-verdict) |

Parts 4 to 15 are an assessment. Nothing in them is a requirement until the owner approves it.

## 1. Summary

- **Sign-in itself needs no rebuild.** Its pages, session protection and recovery are accepted and stay.
- **The largest gap is the language.** The app always starts in English. It ignores the phone's language and forgets the customer's choice when it closes. An Arabic-speaking customer must switch again at every start.
- **Two pages are missing:** the welcome page and the language page.
- **A code that has ended is a dead end.** The page says *Request a new one*, but no button does it.
- **A signed-in customer can see the sign-in title at a slow start**, before their wallet appears.
- C3 needs **no change to the API or the database, and no new package**. No technical obstacle was found.
- Four owner answers are needed before C3 can start: [D01 to D04](#11-decisions-for-the-owner). Three more are needed before single parts of it.

## 2. Owner decisions (December 28, 2026)

| # | Decision | State |
|---|---|---|
| D1 | Decisions 68, 68A and 68B formally accepted | [Recorded](#3-acceptance-of-stage-c2) |
| D2 | Stage C2 formally closed at `d245ba8` | [Recorded](#3-acceptance-of-stage-c2) |
| D3 | The independently reviewed reward designs and the approved differences from Astra accepted | Recorded |
| D4 | The replacement button of a pickup code is improved in stage E | [Recorded](#deferred-to-stage-e-the-replacement-button), not implemented |
| D5 | Protection of codes in Android's saved picture stays mandatory before the pilot | [Kept](#before-the-pilot-codes-in-saved-pictures), not started |
| D6 | Every release blocker and deferred test stays | Kept |
| D7 | A focused assessment of C3: sign-in and language | Parts 4 to 15 |
| D8 | Compare the app with Astra and name exactly what remains | [Part 4](#4-astras-screens-and-the-app) |
| D9 | OD-04 stays: the first sign-in creates the account; no registration page | Kept |
| D10 | No change to production code | None made |
| D11 | C4 to C8, stage D and checkpoint 4 on hold; OD-06 undecided | In force |
| D12 | No expense; existing technology limits stay | In force |

## 3. Acceptance of Stage C2

**Accepted and closed by the owner on December 28, 2026, at `d245ba80fe5d45da5c8e2d115861add9b52e3747`**, after ChatGPT's independent verification.

| Accepted | Record |
|---|---|
| All nine Astra reference states: tickets and pickup codes; ready, expired, paused and honored rewards; individual pickup deadlines; a notice that opens its reward | [Decision 68](../decision-68/README.md) |
| C2-01: a countdown that a changed clock or a sleep cannot lengthen | [Decision 68A](../decision-68a/README.md#2-c2-01-how-long-a-code-is-shown) |
| C2-02: a replacement without an answer is shown as uncertain and repeated with the same key | [Decision 68A](../decision-68a/README.md#3-c2-02-a-replacement-without-an-answer) |
| C2-03: after the background, a code only once the server was asked again | [Decision 68B](../decision-68b/README.md#3-the-rule) |
| Ownership of rewards, separation of accounts, late answers, recovery | Decisions 68 to 68B |
| English, and Arabic from right to left | [Pictures](../decision-68/visual-comparison.md) |
| The approved differences from Astra | [Register](../decision-68/visual-comparison.md#differences) |
| Android emulator evidence | [68](../decision-68/testing.md), [68A](../decision-68a/testing.md), [68B](../decision-68b/testing.md) |

**CI evidence.** [Run 52270635329](https://github.com/hadibayern8-eng/tornaki/actions/runs/52270635329) on the baseline, first attempt, all five jobs passed:

| Check | Result |
|---|---|
| Unit | 3,587 passed |
| Component | 318 passed |
| PostgreSQL integration | 732 passed |
| Browser | 174 passed, 106 documented skips |
| **Total passed** | **4,811** |
| Secret scan | No secrets found |
| Dependency audit | Two moderate advisories, known |

The component tests still end with Jest's warning that a worker process *has failed to exit gracefully*. No test failed. This and the [other observations](../decision-68b/testing.md) stay recorded. The accepted suites were not run again for this record.

**What acceptance does not mean.** It accepts the development of C2, not readiness for production or a pilot. Every row of [release readiness](../../../delivery/release-readiness.md#production-release-blockers) stays open. So do iOS, physical phones, a real sleep of the phone, and an installed build.

### Deferred to stage E: the replacement button

Does not block C2, and is **not implemented**. While an existing code is checked after a return, *Show a new code* is the main button today. A quick tap could replace a code that is still good. Wanted in the final design review:

| State | Buttons |
|---|---|
| The code is being checked | Replacement not available for that moment |
| The code is confirmed | Replacement is a secondary button |
| The check failed | *Try again* is the main button; replacement secondary, where permitted |
| The code has expired | Replacement is the main button |
| A replacement has no answer | As today: the same request is repeated with its key |

It is listed under [stage E](../decision-63/implementation-plan.md#e--final-check).

### Before the pilot: codes in saved pictures

Unchanged: **mandatory before a real retailer pilot**, not started, no option chosen, nothing native added. One [assessment](../decision-68b/README.md#6-before-the-pilot-the-mobile-privacy-assessment) covers customer pickup codes, cashier QR codes, reward collection QR codes, verification-code pages and any other sensitive page. It weighs what Android and iOS offer for recent-app pictures, screenshots and recording, compatibility, and good reasons to take a screenshot. The blocker is in [release readiness](../../../delivery/release-readiness.md).

## 4. Astra's screens and the app

Astra has 12 sign-in and language screens with **24 states**. The [traceability matrix](traceability-matrix.csv) gives each one its English and Arabic picture, its journey, the present code, evidence, decisions, differences and proposed treatment. Revision 01 replaces none of them.

| Status | States | Which |
|---|---|---|
| 1 Implemented and compliant | 0 | Every built page has at least one recorded difference |
| 2 Implemented with an approved difference | 2 | Wrong code, delivery not confirmed |
| 3 Implemented with a temporary approved difference | 3 | Sign-in, mobile number, code |
| 4 Partially implemented | 8 | Launch (3 states), provider error, code expired, not sent, unavailable, locked |
| 5 Missing | 2 | **Welcome, language** |
| 6 Deferred intentionally | 6 | Country, *Send again?*, provider hand-over, recover access, link a method, control check |
| 7 Superseded by an owner decision | 2 | Create account, account exists (OD-04) |
| 8 Unverified | 1 | Sign-in canceled: needs a real provider |
| **Total** | **24** | Each state counted once |

**How much of C3 exists.** Six states are outside C3: the two superseded ones, and the four that wait for Cognito, C4 or the recovery decision. Of the **18 that apply**, 5 are implemented (**28 %**), 8 partially (44 %), 4 not at all (22 %) and 1 cannot be checked yet (6 %).

The 28 % understates what works. In five of the eight partial states the function is complete and only the look differs. The others are the launch, which waits longer than it must, and the two ended codes.

### What remains

| Kind | States |
|---|---|
| **Missing pages** | Welcome 002, language 003, and, if the owner wants it, country 008 |
| **Behaviour** | Language kept and taken from the phone; a new code from the code page (ready, expired, locked); a start that does not wait for the sign-in settings |
| **Look only** | Launch picture; one notice instead of two pages for an ended session; messages instead of pages for *not sent*, *unavailable* and *provider error* |
| **Stays as it is** | Provider list, number, code, wrong code, delivery not confirmed, sign-out, every safeguard |

### The approved differences, looked at again

| Difference | Finding | Proposal |
|---|---|---|
| No *Recover access* (64A, 1) | Condition unchanged: a recovery process has to be decided before production | Leave. Not C3 |
| Language link instead of the icon (64A, 2) | **The approval rests on a misreading** ([part 9](#9-conflicts-between-records)) | [D04](#c3-d04) |
| No country choice (64A, 3) | Approved for the pilot; needs its own authorization | [D06](#c3-d06) |
| No *Resend code* (64A, 4) | Deferred, and this is the next sign-in work. Ended codes make it more useful than assumed then | [D05](#c3-d05) |
| Wrong code keeps title and button (64A, 5; 64B) | Settled | None |
| Longer Arabic label, Arabic one point larger, centred labels, the phone's font (64A, 6 to 9) | Settled, no new evidence | None |
| Delivery not confirmed, blue notice (64B) | Settled. One sentence says to go back for another code and must change if D05 is approved | With D05 |
| Never share your code | Done in 64A | None |
| Still open: the start picture | Observed at a slow start | [D07](#c3-d07) |
| Still open: link button without a box; field 82 high with text 19 (proposal 80 and 18) | Seen again, no problem found | [D08](#c3-d08) |
| Keyboard on small phones | Corrected and accepted in 64B; those files did not change since | None |

## 5. First opening, and the start of the app

What the app does today. **Seen** means on the Android emulator for this decision.

| # | Situation | Today | Basis | Proposed |
|---|---|---|---|---|
| 1 | First opening | Straight to *Sign in to Tornaki*, English | Seen | Welcome page |
| 2 | Phone in English | English | Seen | The same |
| 3 | Phone in Arabic | **English** | Seen | Arabic |
| 4 | Phone in another language | English (French tried) | Seen | English |
| 5 | Customer picks a language | The page changes at once, no restart | Seen | The same, and it is kept |
| 6 | App closed and opened | **English again** | Seen | The chosen language |
| 7 | Session restored | The wallet, **in English** even after Arabic | Seen | The wallet, in the chosen language, without a welcome page |
| 8 | Session ended | Sign-in page with a notice, both languages | Seen | The same, never the welcome page |
| 9 | Sign-out | Sign-in page, language stays while the app runs | Seen | The same, also after a restart |
| 10 | Another customer signs in | Sees the language used last | Seen with a staff member after a customer | See [D02](#c3-d02) |
| 11 | Staff signs in | Same entry, same language; their workspace opens | Seen | The same |
| 12 | Start without a connection | No session: a message and *Try again*. Session kept: message, *Try again*, *Sign out* | Seen | The same. Welcome and language pages work without a connection |

There is no welcome page and no language page today, so nothing is skipped, repeated or remembered.

**Does the language or layout visibly jump at the start?** Not today, because every start is English. Once a choice is kept, the app must read it **before** the first page is drawn. Otherwise English would flash before Arabic.

[First opening beside Astra: English](evidence/comparisons/first-launch-en.png) · [Arabic](evidence/comparisons/first-launch-ar.png)

## 6. Language

### How it works today

| Question | Answer | Basis |
|---|---|---|
| Where is it chosen? | A link in the header of every page. It names the other language | Seen |
| Where is it kept? | In the memory of the running app only ([SignInScreen.tsx](../../../../apps/mobile/src/SignInScreen.tsx#L37)) | Code |
| After a restart? | Lost: English | Seen |
| Is the phone's language used? | No, although the app can read it without a new package | Seen |
| Does it belong to the phone or the account? | To the running app. Nothing is tied to an account | Seen |
| Is it stored for the account? | A customer's app **reports** it with the device; the server keeps it in the [messaging profile](../../../decisions/0022-discovery-campaigns-and-reporting.md). The app never reads it back. Staff report nothing | Seen, request log |
| Notifications | Nothing is sent yet. Later messages may use that stored language | Code |
| WhatsApp code | Sent in the language shown when it is asked for | Code, tests |
| Typed text, a running verification, purchase or reward | Stay as they are; switching sends nothing | Tests |
| Is a restart needed for Arabic? | No. Each page sets its own direction | Seen |
| Is the direction right when phone and app differ? | Yes: English on an Arabic phone and Arabic on an English phone | Seen |

[A restart after choosing Arabic, before and after sign-in](evidence/comparisons/language-restart.png)

**Two consequences that are easy to miss:**

1. **The restart also changes the customer's record.** The app reported Arabic, then English after the restart, and the server replaced *ar* with *en*. No message uses it yet. Left uncorrected, a customer who chose Arabic could later get English messages. Keeping the choice on the phone removes this cause.
2. **Changing the text or display size in Android's settings also returned the app to English**, because Android restarted it. Seen in Expo Go. An installed app probably does the same (from its settings, not seen). It affects customers who need large text most.

### Which language should win?

**No rule is established here.** Five sources exist: a choice made in the app, that choice kept on the phone, the account's language, the phone's language, and English as the last resort. Three possible orders:

| | A · The phone (recommended) | B · The account | C · Ask at the first opening |
|---|---|---|---|
| Order | Kept choice → phone's language, if supported → English | Account's language after sign-in → as A | Must choose first, then as A |
| For | Simple, works without a connection, never changes by surprise | Follows the customer to a new phone | No guessing |
| Against | A new phone starts in its own language | The app may change language right after sign-in; needs a new read from the server and a rule for conflicts; today's stored values are unreliable (point 1) | One more step for everybody |
| Cost | Small, in the app only | API addition | Small, in the app only |

### Examples

| Story | Today | With A |
|---|---|---|
| English phone. The customer selects Arabic, closes the app and opens it later | English again | **Arabic** |
| Arabic phone, first opening | English | Arabic |
| French phone, first opening | English | English |
| Arabic phone, the customer selects English | English, by chance | English, kept |
| The customer never chose, and later changes the phone from English to Arabic | English | Arabic: without a choice the app follows the phone |
| Chose Arabic, signs out; a colleague signs in on that phone | Arabic until the app closes | Arabic, until somebody changes it |
| Chose Arabic, buys a new English phone | English | English until chosen once. **B** would show Arabic after sign-in |
| Switches while a code is awaited | The code page stays, only the words change | The same |

### Keeping it: where

| Option | New package | Assessment |
|---|---|---|
| **The secure storage already in the app, under its own key (recommended)** | No | Not a secret, but it is the only storage the app has. Must stay apart from the session: signing out never deletes it, and a failed read never touches the session |
| A plain settings store (`async-storage`) | Yes | The usual tool; not worth a package for one word |
| The server | No | Needs a sign-in and a connection; not available on the first page |

If the choice cannot be read, the app uses the phone's language. If it cannot be saved, the language still changes for this run.

On iPhone, secure storage usually survives deleting the app, so an old choice could return after a new installation. That is harmless for a language. **Not observed.**

**Reading the phone's language:** the engine already gives it (`Intl`; *ar-LB* and *fr-FR* seen on Android, iPhone not checked). It gives only the first language. A phone set to French first and Arabic second would start in English, while the website would choose Arabic. `expo-localization` reads the whole list and is free, but is a new package. Start without it.

### More languages later

Not part of C3. A list page takes a third language without a new design; today's link, which only swaps two, does not. To be widened later: the list of languages, the direction rule, plural forms, about ten places that choose a number format, and the values the API and database accept (`en`, `ar`). For C3 it is enough that the new parts read the list of languages instead of assuming two.

## 7. Arabic and accessibility

| Topic | State |
|---|---|
| Layout, back arrow, chevrons, icons | Mirrored correctly. Seen |
| Phone numbers, `+961`, masked number, codes | Read from left to right inside Arabic. Seen, enlarged |
| Title and text type | As approved: the phone's font for working text, one point larger in Arabic |
| Number keyboard; Arabic digits accepted | Unchanged since 64B; tests |
| Safe areas, keyboard over the page | 64B, both languages, two sizes |
| 360 × 640 with text 1.5, Arabic | Everything fits, nothing cut. Seen: [picture](evidence/android/start-360x15-ar.png) |
| Labels for screen readers | In the code and component tests. TalkBack and VoiceOver not run |

**For the new pages:** each language is written in its own script (*English*, *العربية*), never translated. The chosen row is marked by a check and announced as selected, not by colour alone. The language control needs a label that a reader of either language understands. Astra puts a person icon on the language not chosen and a pin on the country not chosen; both suggest something else. The app's existing row without an icon is clearer. No new colour, type or icon is needed.

## 8. Sign-in and session safety

C3 can stay in the app's pages and its existing state. **No change to the domain rules, contracts, API or database is needed.** What must not break:

| Risk | Protection |
|---|---|
| The language is stored beside the session | Its own key and its own small file. [refresh.ts](../../../../apps/mobile/src/refresh.ts) stays the only owner of the tokens (ST-01 to ST-06) |
| The session is checked without waiting for the sign-in settings | Change only the order in `start()`. An unfinished sign-out is still settled first; nothing signed-in shows before the check |
| A late answer after a sign-out or a new number | The existing `epoch` and *one action at a time* rules cover the new actions too |
| **A new code whose answer is lost** | The server may already have replaced the old code, while the app still holds the old one. Then the newest WhatsApp code is refused. The page must say so and offer another code after the wait. Exists today through *Back* as well |
| The countdown for a new code uses the phone's clock | Never longer than 60 seconds, as on the website. The server decides (1 a minute, 5 an hour, 10 a day) |
| The welcome page hides a session or a notice | Shown only when no session exists and nothing is left to say |
| Switching the language in the middle of something | It is display only: no request is sent, repeated or changed |
| Number and code left for the next person | Cleared as today (64A, 64B). Only the language and *welcome seen* are kept |

**Recovery limits that remain:** no account recovery; a typed number and an open code page are lost when the app restarts, by design (nothing of them is stored).

## 9. Conflicts between records

| Found | Treatment |
|---|---|
| **The icon on Astra's sign-in and welcome pages opens the language page, not Discover.** It is drawn as a compass, but its touch area is named *Language* in the original and revision 01 (`Screen-Specifications.json`, CUS-01-002 and 004). Decisions 64 and 64A recorded that it *opens Discover without an account*, and approved the link until Discover and its rules for guests exist | The mistake was the implementer's. Notes added to both records; their text is kept. The end of that approval needs a new answer: [D04](#c3-d04) |
| Astra's welcome page has *Create an account* | Already decided: OD-04. Left out |
| Astra's welcome page has a café photograph | Already decided: OD-07. Brand artwork instead |
| Astra's launch page has *Continue* for a signed-in customer | The app goes on by itself, which is one tap less. Part of [D07](#c3-d07) |
| MDA-018 expects six boxes for the code | Astra's pictures show one field, as the app does. No work |
| The signed-in link ends when Profile holds the language (65A, D4) | Unchanged. Profile is C4 and on hold, so the link stays in C3 |
| Status, handover and phase 06 rows described decided matters as waiting | [Corrected](../../../delivery/handover.md) |

## 10. Proposed structure

| Part | Proposal |
|---|---|
| Language state | New `apps/mobile/src/language.ts`, without React: read the choice, else the phone, else English; set and keep it. One place replaces the line in `SignInScreen.tsx` |
| Storage | Two values under their own keys in the existing secure storage: the chosen language, and *welcome seen* |
| Start | The first page waits for the kept language, for a short limited time, like the fonts already do |
| Welcome page | New `sign-in/WelcomeStep.tsx`: logo artwork, title, sentence, *Sign in*, language control |
| Language page | New `LanguageScreen.tsx`: a list and *Save*. Opened from welcome and sign-in, later also from Profile |
| Launch | `SignInScreen.tsx` shows the logo while a session is checked |
| Session check | `sign-in-flow.ts`, `start()`: settings and session side by side |
| New code | `sign-in-flow.ts` gets one action on the existing address; `CodeStep.tsx` shows the wait, then *Resend code*; for an ended code it is the main button |
| Country (if D06) | `PhoneStep.tsx` and new `sign-in/CountryStep.tsx`; the list is part of the app |
| Reused | Frame, header, Back, buttons, rows with a check, fields, banners, texts for sending again |
| Texts | `packages/i18n`: welcome, language, new code, countries |
| Device report | `DeviceReporter` unchanged. It then reports the right language after a restart |

| Question | Answer |
|---|---|
| Navigation | No library. Welcome and language are steps before sign-in, with the existing Back. The language page is not opened from the number or code page, so nothing typed is left behind |
| API or migration | None |
| Package | None |
| Compatibility | An installed app without a kept choice follows the phone's language after the update. Sessions are untouched |
| Regression risk | Medium only in `start()`. Low elsewhere |

**The alternative**, a settings framework with an account-wide language and a navigation library, solves nothing C3 needs. It would add packages and an API change.

## 11. Decisions for the owner

Recommendations are not approvals. OD-04 is not reopened.

| ID | Question | Recommended | Needed |
|---|---|---|---|
| [C3-D01](#c3-d01) | Which language does the app start in, and does it remember a choice? | Kept choice, then the phone, then English | **Before C3** |
| [C3-D02](#c3-d02) | Does the language belong to the phone or to the person? | The phone | **Before C3** |
| [C3-D03](#c3-d03) | Is there a welcome page, and when? | Yes, once, never when signed in | **Before C3** |
| [C3-D04](#c3-d04) | How is the language reached? | The visible link opens the language page before sign-in | **Before C3** |
| [C3-D05](#c3-d05) | Can the customer ask for a new code on the code page? | Yes | Before that part |
| [C3-D06](#c3-d06) | Is there a country choice for the number? | Yes, short: Lebanon, UAE, other | Before that part |
| [C3-D07](#c3-d07) | What does the start of the app look like? | Logo, then straight on; one notice for an ended session | Before that part |
| [C3-D08](#c3-d08) | Are messages on the page enough where Astra draws whole error pages? | Yes | Can wait until C3 is reviewed |

Already open elsewhere and not needed for C3: account recovery (before production) and the look with real sign-in providers.

### C3-D01

**Which language does the app start in, and does it remember a choice?**

- **Today:** always English; a choice is forgotten.
- **Astra:** *Use this language throughout Tornaki*, with *Save*.
- **Fixed already:** English and Arabic; switching never disturbs work in progress (decision 30).
- **Options:** **A** kept choice → phone → English. **C** ask everybody at the first opening. (B is in D02.)
- **For A:** no question for most people, and right for most. **Against:** a wrong guess needs one tap. **For C:** nothing guessed. **Against:** one more page before anything useful.
- **Recommended: A.** *Example:* Rana's phone is in English. She selects Arabic, closes the app and opens it next week: Arabic.
- **Technical:** app only; existing storage. **Blocks C3:** yes, it is its core.

### C3-D02

**Does the language belong to the phone or to the person?**

- **Today:** neither, only to the running app. The account's stored language follows the last report.
- **Astra:** does not say. Its Profile page has a language row as well.
- **Options:** **the phone:** same language for whoever uses it, also after sign-out. **The person:** the language comes with the sign-in.
- **The phone:** works before sign-in and without a connection; staff and customers alike. On a shared phone the next person may have to switch. **The person:** follows to a new phone, but the page can change after sign-in, and needs an API addition and a rule for conflicts.
- **Recommended: the phone.** The account's language stays a report for later messages and never changes the app. *Example:* a till phone stays Arabic for every cashier.
- **Technical:** none beyond D01. **Later:** with two phones in two languages, messages would follow the last report; to decide with the message engine (checkpoint 5), not now. *Corrected by [decision 70](../decision-70/README.md#6-p06-d24-corrected), D12: this sentence first named P06-D24, which is another question.* **Blocks C3:** yes.

### C3-D03

**Is there a welcome page, and when?**

- **Today:** none.
- **Astra:** *One wallet, many shops*, a photograph, *Sign in*, *Create an account*.
- **Fixed already:** no *Create an account* (OD-04), no unlicensed photograph (OD-07).
- **Options:** **A** once per installation, until *Sign in* is tapped. **B** at every start without a session. **C** no welcome page.
- **A:** explains Tornaki once and is then out of the way. **B:** closest to Astra, but one more tap after each sign-out. **C:** fastest; a new customer sees only a sign-in form.
- **Recommended: A**, with the logo artwork, one button and the language control. Never for a signed-in customer, after a sign-out or over a notice. *Example:* Karim installs the app at a shop, sees what it is, taps *Sign in*. He never sees the page again on that phone.
- **Consequence:** a cashier sees it once too; the app cannot know who is holding it. **Technical:** one page, one stored mark. **Blocks C3:** yes.

### C3-D04

**How is the language reached?**

- **Today:** a link with the other language's name, on every page. One tap switches.
- **Astra:** an icon (compass) that opens the language page, on welcome and sign-in only.
- **Fixed already:** signed in, the link stays until Profile holds the language (65A, D4).
- **Options:** **A** the visible link opens the language page before sign-in. **B** Astra's icon opens it. **C** the link keeps switching at once, and there is no language page.
- **A:** the word *العربية* is found by a person who cannot read English; costs two more taps than today. **B:** as drawn, but a compass does not say *language*. **C:** the fastest with two languages; fails with three, and leaves 003 missing.
- **Recommended: A** on welcome and sign-in, as a **permanent** difference in place of the approval that waited for Discover. On the number and code pages, and signed in, the link keeps switching at once, so nobody leaves a running step. *Example:* a customer opens an English page, sees *العربية*, taps it, sees Arabic selected, taps *حفظ* (Save).
- **Depends on:** D01. **Blocks C3:** yes.

### C3-D05

**Can the customer ask for a new code on the code page?**

- **Today:** only through *Use a different number* or Back, then *Send code* again. After an ended code the main button checks the dead code once more ([pictures](evidence/comparisons/code-ended-en.png)).
- **Astra:** a countdown, then *Resend code*. For an ended code: *Mobile number*, back to the number.
- **Fixed already:** the server's limits. Resend was deferred (64A, 4).
- **Options:** **A** resend on the page, and for an ended or locked code *Resend code* as the main button. **B** Astra's way for ended codes, back to the number. **C** as today.
- **A:** one tap, same number; slightly different from Astra for ended codes. **B:** as drawn, one step more. **C:** no work, but MDA-016 (High) stays open.
- **Recommended: A.** *Example:* the message comes after eleven minutes; the page says the code expired; one tap sends a new one.
- **Technical:** existing address, existing texts. **Blocks:** only this part.

### C3-D06

**Is there a country choice for the number?**

- **Today:** one field; the customer types `+961…`; a hint shows how.
- **Astra:** a country field with Lebanon chosen, and a page with Lebanon and the UAE.
- **Options:** **A** Lebanon chosen, the UAE, and *Another country*, where the full number is typed as today. **B** a complete list of all countries. **C** as today.
- **A:** short and shuts nobody out. **B:** complete, but a long list with a search and names in two languages to maintain. **C:** free, but typing the code is where first-time customers fail (MDA-018).
- **Recommended: A.** *Example:* a customer in Beirut types `3 123 456` and nothing else.
- **Technical:** the API already accepts a country. A number typed with `+` always counts as typed. **Can wait:** yes; it can be left out of C3 without harm.

### C3-D07

**What does the start of the app look like?**

- **Today:** the sign-in title over grey shapes, also for a signed-in customer if the connection is slow ([pictures](evidence/comparisons/session-en.png)). An ended session: the sign-in page with a blue notice.
- **Astra:** a logo page with *Continue*; two separate pages for expired and ended sessions.
- **Options:** **A** the logo while the app checks, then straight on without a button; one notice for ended sessions. **B** everything as drawn. **C** as today.
- **A:** no wrong impression, no extra tap. **B:** as drawn, one tap more at every start; the app would need to tell the two endings apart. **C:** no work; customers may think they were signed out.
- **Recommended: A.** *Example:* on a weak connection the customer sees the logo, then the wallet.
- **Technical:** the session check no longer waits for the sign-in settings. The picture inside the app is meant, not the phone's own splash screen, which needs an installed build (decision 35). **Blocks:** only this part.

### C3-D08

**Are messages on the page enough where Astra draws whole error pages?**

- **States:** code not sent, codes unavailable, provider error ([pictures](evidence/comparisons/not-sent-en.png)). Also two small open looks: the link without a box, and the code and number fields at 82 with text 19.
- **Today:** the message stands over the number, which can be corrected at once.
- **Astra:** separate pages with one button, which lead back.
- **Recommended:** approve all as permanent. The provider error is looked at again with real providers.
- **Can wait:** yes, until the visual review of C3.

## 12. Order of work

**One assignment** is enough. The parts share the same few files, and splitting them would mean testing the start of the app several times.

| Step | Content | Needs | Done when | Size | Main files |
|---|---|---|---|---|---|
| 1 | Language: read, follow, keep | D01, D02 | Arabic survives a restart; no English flash; sign-out keeps it; a storage fault harms nothing | M | `language.ts`, `App.tsx`, `SignInScreen.tsx` |
| 2 | Start: logo, session check | D07, step 1 | A signed-in customer never sees the sign-in title; every session test unchanged | M | `sign-in-flow.ts`, `SignInScreen.tsx` |
| 3 | Welcome and language pages | D03, D04, steps 1 and 2 | Shown exactly as decided; both languages beside Astra | M | `WelcomeStep.tsx`, `LanguageScreen.tsx`, `SignInFrame.tsx` |
| 4 | New code, ended code | D05 | Wait, limit, lost answer and late answer behave; no dead end | M | `sign-in-flow.ts`, `CodeStep.tsx` |
| 5 | Country | D06 | Lebanon needs no prefix; a full number still works | S to M | `PhoneStep.tsx`, `CountryStep.tsx` |
| 6 | Evidence, records | Steps 1 to 5 | Boards in both languages, CI green | S | `docs/` |

Steps 4 and 5 do not depend on 1 to 3. If the owner leaves out D06, step 5 falls away.

**Existing tests stay unchanged** unless they check exactly what a decision changes, for example that the app starts in English; each such change is reported.

**Outside C3:** Profile, linking methods, recovery, real providers, more languages, message language, the phone's own splash screen, iPhone and physical phones.

## 13. Tests for the implementation

Not written now. Planned, on unit, component and emulator level:

| Area | Cases |
|---|---|
| Start and language | Clean first opening; kept language after a restart; phone in English, Arabic and French; no choice and the phone changes; storage cannot be read or written; no flash of the other language; start without a connection |
| Switching | English to Arabic and back on every page; with a running code, an open purchase and an open reward: nothing sent, nothing lost; Android restarting the app after a text-size change |
| Session | Restored, ended, ended elsewhere, unfinished sign-out, slow settings, slow session check; sign-out keeps the language; another customer; a cashier |
| Device report | The right language after a restart; nothing for staff |
| Welcome | Once; not with a session, after a sign-out or over a notice |
| New code | The wait; the limits of the server; expired; locked; an answer that is lost; a late answer after Back, a new number or a sign-out; real API and PostgreSQL |
| Layout | Keyboard; 360 × 640; text 1.5; left-to-right numbers and codes in Arabic; labels |
| Must not change | Transaction recovery, purchase and collection guards, C1 wallet and C2 reward navigation: existing suites and a short emulator pass |

Evidence: Android emulator at 411 × 914 and 360 × 640, text 1.0 and 1.5, both languages, beside Astra.

## 14. Evidence and limits

**New pictures** for this decision: [index](evidence/index.csv), [folder](evidence/android/). They are whole emulator screenshots, unaltered.

| Board, Astra beside the app | English | Arabic |
|---|---|---|
| First opening | [EN](evidence/comparisons/first-launch-en.png) | [AR](evidence/comparisons/first-launch-ar.png) |
| Start and ended session | [EN](evidence/comparisons/session-en.png) | [AR](evidence/comparisons/session-ar.png) |
| Number and country | [EN](evidence/comparisons/number-en.png) | [AR](evidence/comparisons/number-ar.png) |
| Ended codes | [EN](evidence/comparisons/code-ended-en.png) | [AR](evidence/comparisons/code-ended-ar.png) |
| Not sent, unavailable, provider error | [EN](evidence/comparisons/not-sent-en.png) | [AR](evidence/comparisons/not-sent-ar.png) |
| Language after a restart (app only) | [Both](evidence/comparisons/language-restart.png) | |

**Reused:** the accepted sign-in pictures of decisions [64](../decision-64/visual-comparison.md), [64A](../decision-64a/visual-comparison.md) and [64B](../decision-64b/visual-comparison.md). The files of the sign-in pages did not change since; shared parts did (decisions 65 to 68), so they are evidence for the pages and not a new measurement.

| | |
|---|---|
| **Seen** | Android emulator (Android 16, Expo Go 58.0.7) with the real local API and synthetic data. Three answers were made or held by a local proxy: provider error, ended codes, slow settings |
| **Read in the code or its tests** | Switching during a verification, purchase or reward; labels for screen readers; how an installed app restarts |
| **Not verified** | iPhone, physical phones, an installed build, TalkBack and VoiceOver, real sign-in providers, real WhatsApp messages, and secure storage after a new installation |

The full test suites were not run locally: no code changed. The temporary server, database and emulator were stopped afterwards.

## 15. Verdict

**Ready to be authorized as one assignment, once C3-D01 to C3-D04 are answered.** D05 to D07 are needed before their own steps; answering all together avoids an interruption. Nothing technical stands in the way, and nothing costs money.

C3 is **not authorized** by this page. Next: ChatGPT's independent verification, then the owner's decision.
