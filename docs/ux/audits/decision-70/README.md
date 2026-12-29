# Decision 70 · Stage C3: sign-in, welcome and language

The app now starts with its logo, greets a new customer once, speaks the language of the phone or the one chosen, and can send another WhatsApp code.

**State: implemented, tested, and accepted with the closure of Stage C3 by [decision 72](../decision-72/README.md) (December 29, 2026).** [Decision 71](../decision-71/README.md) keeps its functions as the baseline, corrects one language fault (C3-R01) and gives these pages a new look. This record and its pictures stay as they were. C4 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

Baseline: `1e3089a`. Pictures: [visual comparison](visual-comparison.md). Checks: [testing](testing.md). Every Astra state: [traceability matrix](traceability-matrix.csv).

| Part | Content |
|---|---|
| 1 | [Owner decisions](#1-owner-decisions-december-28-2026) |
| 2 | [What was built](#2-what-was-built) |
| 3 | [Language](#3-language) |
| 4 | [Another code, and a lost answer](#4-another-code-and-a-lost-answer) |
| 5 | [Astra's 24 states, before and after](#5-astras-24-states-before-and-after) |
| 6 | [P06-D24 corrected](#6-p06-d24-corrected) |
| 7 | [What stayed as it was](#7-what-stayed-as-it-was) |
| 8 | [Limits](#8-limits) |
| 9 | [Still open](#9-still-open) |

## 1. Owner decisions (December 28, 2026)

| # | Decision | State |
|---|---|---|
| D1 | Decision 69 accepted, subject to D12 | Recorded |
| D2 | Stage C3 authorized as one assignment | Implemented |
| D3 | Language: the kept choice, then the phone's first language if supported, then English | [Implemented](#3-language) |
| D4 | The language belongs to the phone | [Implemented](#3-language) |
| D5 | A welcome page at the first use, with authorized artwork and one *Sign in* | Implemented |
| D6 | A visible language link, and a language page | Implemented |
| D7 | Another code from the code page; the server's protections stay; an uncertain outcome is said | [Implemented](#4-another-code-and-a-lost-answer) |
| D8 | Lebanon, United Arab Emirates, another country | Implemented |
| D9 | The logo while the app starts, no button; one notice for an ended session | Implemented |
| D10 | Errors on the page, and the visual differences of decision 69, approved | Recorded |
| D11 | The start or a storage fault never overwrites the language kept for messages | [Implemented](#what-the-server-is-told) |
| D12 | The reference to P06-D24 corrected | [Done](#6-p06-d24-corrected) |
| D13 | OD-04, OD-07, the sign-in architecture and decisions 64 to 69 stay | Kept |
| D14 | Android pictures beside Astra in both languages, targeted tests, lifecycle | [Delivered](testing.md) |
| D15 | No new package, migration, infrastructure, paid service or native setting | None added |
| D16 | C4 to C8, stage D, checkpoint 4 on hold; OD-06 undecided | In force |

## 2. What was built

| Work | Result | Where |
|---|---|---|
| C3-01 Language found and kept | Read before the first page is drawn; kept beside, never inside, the session | [`language.ts`](../../../../apps/mobile/src/language.ts), [`device-settings.ts`](../../../../apps/mobile/src/device-settings.ts) |
| C3-02 Language for messages | A guess is never reported | [`DeviceReporter.tsx`](../../../../apps/mobile/src/DeviceReporter.tsx) |
| C3-03 Start | Logo; the session no longer waits for the sign-in settings; no wait is without end | [`sign-in-flow.ts`](../../../../apps/mobile/src/sign-in-flow.ts), [`home-flow.ts`](../../../../apps/mobile/src/home-flow.ts), [`LaunchStep.tsx`](../../../../apps/mobile/src/sign-in/LaunchStep.tsx) |
| C3-04 Welcome | Once on each phone, until *Sign in* is pressed. Never with a session, after a sign-out or over a notice | [`welcome.ts`](../../../../apps/mobile/src/welcome.ts), [`WelcomeStep.tsx`](../../../../apps/mobile/src/sign-in/WelcomeStep.tsx) |
| C3-05 Language page | From welcome and sign-in; the other language is marked first and the page is drawn in it | [`LanguageScreen.tsx`](../../../../apps/mobile/src/LanguageScreen.tsx) |
| C3-06 Country and number | The page shows the whole number the code goes to. A number typed with `+` or `00` keeps its own country | [`countries.ts`](../../../../apps/mobile/src/sign-in/countries.ts), [`CountryStep.tsx`](../../../../apps/mobile/src/sign-in/CountryStep.tsx) |
| C3-07 Another code | Countdown, *Resend code*, ended codes, lost answers | [`challenge.ts`](../../../../apps/mobile/src/sign-in/challenge.ts), [`resend-wait.ts`](../../../../apps/mobile/src/sign-in/resend-wait.ts), [`CodeStep.tsx`](../../../../apps/mobile/src/sign-in/CodeStep.tsx) |
| C3-08 Errors | On the page, beside what they are about; a refused number names the country | [`PhoneStep.tsx`](https://github.com/hadibayern8-eng/tornaki/blob/2d088e7/apps/mobile/src/sign-in/PhoneStep.tsx) |
| C3-09 Arabic | Every new page from right to left; numbers and codes from left to right | [Pictures](visual-comparison.md) |
| C3-10 Sign-in protections | Unchanged; every earlier session test passes | [Part 7](#7-what-stayed-as-it-was) |

**Two faults found on the emulator and corrected.** A start without a connection, with a session, could load for ever: the first request of the signed-in area had no time limit, an older fault. After 15 seconds it now offers *Try again* and *Sign out*. And *Resend code* jumped to the side when the wait ended.

The rules are in the contracts: [sign-in and sessions](../../../decisions/0005-identity-sessions-and-phone-verification.md), [mobile navigation](../../../architecture/mobile-navigation.md#sign-in), [screens](../../screens.md).

## 3. Language

| Situation | The app opens in |
|---|---|
| New phone in English, Arabic (any country), another language | English, Arabic, English |
| Somebody chose a language | That one, whatever the phone is set to, also after a restart, a sign-out, another customer or a cashier |
| Nobody chose, and the phone's language changes | The phone's new language |
| The kept choice cannot be read, or is damaged | The phone's language, for now. The choice is not deleted. If it arrives late, it is shown then |
| The choice cannot be kept | The choice, until the app closes |

### What the server is told

A customer's app reports a language with its device registration, and the server keeps it for later messages. Before this decision a restart reported English and replaced Arabic.

| The app shows | Reported |
|---|---|
| A choice, read from the phone or just made | Yes |
| The phone's language, when storage says for certain that nothing was chosen | Yes |
| The phone's language, because storage failed, was silent or is damaged | **No.** The server keeps what it has |
| English, because the phone speaks neither language | **No** |

A choice made while signed in reaches the server with the next registration: at the next start or the next return to the app. Staff report nothing.

## 4. Another code, and a lost answer

The server's limits stay: one code a minute, five an hour, ten a day for a number. The count on the page only waits; the server decides. Nothing is ever sent without the customer pressing.

**The question asked: a replacement is created, and its answer is lost.** Reproduced against the real API and PostgreSQL, and on the emulator:

| Step | Server | App |
|---|---|---|
| The customer asks for another code | Ends the first code, opens a second, WhatsApp sends it | Waits |
| The answer is lost | — | Still knows only the first code |
| The message arrives | The second code is good | *New code not confirmed*. No code can be entered |
| What would happen without this page | The right code, checked against the first challenge, is refused as expired | — |
| After the wait the customer presses *Resend code* | Ends the second, opens a third | The third code can be entered, and signs in |

**So a lost answer costs the customer one more code.** To use the code that did arrive, the server would have to accept an operation key with the request and answer the same key with the same challenge. That is the smallest extra decision: one optional request header on `POST /v1/auth/phone/challenges` and one stored value for a few minutes. It is **not approved, not built and not needed** for a safe recovery.

Even when the request never reached the server, the page gives the first code up: the app cannot tell the two apart.

## 5. Astra's 24 states, before and after

| Status | Decision 69 | Now | Moved |
|---|---|---|---|
| Implemented and compliant | 0 | 0 | — |
| Implemented with an approved difference | 2 | 16 | The former partial and missing states, number, code, country, *Send again?* |
| Implemented with a temporary approved difference | 3 | 1 | Sign-in: no *Recover access* until its process is decided |
| Partially implemented | 8 | 0 | |
| Missing | 2 | 0 | |
| Intentionally deferred | 6 | 4 | Provider hand-over, recover access, link a method, control check |
| Superseded | 2 | 2 | Create account, account exists (OD-04) |
| Unverified | 1 | 1 | Sign-in canceled: needs a real provider |
| **Total** | **24** | **24** | |

Of the 18 states that apply to C3, 17 are implemented and one cannot be seen without a real provider. *Compliant* stays 0 because every page has at least one recorded difference, if only the phone's own font.

## 6. P06-D24 corrected

Decision 69 named P06-D24 for the question of two phones in two languages. That was the implementer's mistake.

- **P06-D24** is the question which languages a retailer's campaign and offer copy needs ([register](../../../delivery/phase-06-readiness.md), [0022](../../../decisions/0022-discovery-campaigns-and-reporting.md)). Unchanged, before checkpoint 7.
- **Which language a message uses when a customer has several phones** is a separate open matter for the message engine ([record](../../../delivery/phase-06-readiness.md#25-decision-70-addendum)). Not decided here.

## 7. What stayed as it was

- `refresh.ts` is still the only owner of the tokens, and was not changed. ST-01 to ST-09 stand.
- The API, its contracts, the database, limits, packages, native settings and CI are unchanged.
- One action at a time; a late answer never revives an ended session; number and code end with the sign-in.
- Wallet, rewards and checkout are unchanged. Their tests pass unchanged.
- Astra's files are unchanged.

## 8. Limits

- **Android emulator in Expo Go only.** iPhone, physical phones, an installed build, real sign-in providers and real WhatsApp are not observed.
- The phone names only its first language to the app. A phone set to French, then Arabic, starts in English.
- If the phone cannot keep the mark, the welcome page returns after a restart.
- If the stored choice arrives after 1.5 seconds, the page changes language once.
- On an iPhone, stored settings may survive deleting the app.
- A phone whose storage never answers shows the logo for up to 15 seconds, then *Try again*.
- The cashier's own requests still have no time limit. That is older and belongs to stage D.
- A typed number and an open code page are lost when the app restarts, by design.

## 9. Still open

| Matter | Who |
|---|---|
| Independent verification, then formal acceptance of C3 | ChatGPT, owner |
| [New differences from Astra](visual-comparison.md#new-and-waiting-for-the-owner) | Owner |
| Account recovery before production; the look with real providers | Owner, as before |
| The language of messages with several phones | Owner, before checkpoint 5 |
