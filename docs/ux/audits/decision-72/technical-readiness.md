# Technical readiness of Stage C4

What exists for Profile, account and deletion, what is missing, and how it should be built. Read in the code at `e5ee5bf`. Nothing was changed. Back to the [record](README.md).

| Part | Content |
|---|---|
| 1 | [Capabilities](#1-capabilities) |
| 2 | [The six subjects](#2-the-six-subjects) |
| 3 | [The one API addition](#3-the-one-api-addition) |
| 4 | [Proposed structure](#4-proposed-structure) |
| 5 | [Plan](#5-plan) |
| 6 | [Risks and safeguards](#6-risks-and-safeguards) |
| 7 | [Tests and acceptance](#7-tests-and-acceptance) |

## 1. Capabilities

**Class:** A works and can be reused · B only the app is missing · C the API exists, the app does not use it · D the API or its contract must grow · E database change · F owner's decision · G waits for production services · H outside C4.

All addresses need a signed-in customer and act on that customer only. *Recent* means a sign-in proof of at most ten minutes. Contracts are in `packages/contracts`, described in [data and API](../../../architecture/data-api.md).

| Capability | App today | Website today | API | Contract | Database | Permission | Missing | Layer | Owner | Later stage | Class |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Name of the customer | *Signed in as …* | Yes | `GET /v1/me`, sign-in answer | Yes | `users` | Signed in | Look | App | — | — | A |
| Profile page with rows | *Account* | Sections | — | — | — | Signed in | Page | App | D03 | C5, C7 | B |
| List of sign-in methods and masked number | No | Number only, on the claim and contact pages | `GET /v1/me` | Yes | `linked_identities`, `verified_phones` | Signed in | Reader, page | App | D02 | — | C |
| Add Google, Apple or Facebook | No | No | `POST /v1/me/identities` | Yes | Yes | Recent | Page, words | App | D02, D07 | Real providers | C, G |
| Remove a method | No | No | `DELETE /v1/me/identities/{id}` | Yes | Yes | Recent; never the last | Page, question, words | App | D02, D08 | — | C |
| Verify, change, remove the contact number | No | Verify | `/v1/me/phone…` | Yes | Yes | Signed in; removal recent | — | App | D09 | Real WhatsApp | C, G |
| WhatsApp as an **added** sign-in method | No | No | **No** | No | Table allows it | — | Rules, API | API | D09 | Recovery | D, F |
| Joining two accounts | No | No | **Refused on purpose** | — | — | — | Rules | All | D07 | — | H |
| Account recovery | No | No | No | No | No | — | Everything | All | 64A, D9 | Production | F, H |
| Proof of identity inside a session | Text only | Sign-in and return | **No** | No | Session holds the time | Signed in | [Address](#3-the-one-api-addition), page | API, app | D01 | — | D |
| Read the deletion status | Yes | Yes | `GET /v1/me/deletion-request` | Yes | `deletion_requests` | Signed in | Look | App | D04 | — | A |
| Send the deletion request | Yes, one tap | Yes | `POST` on the same | Yes | One open request each | Recent | Question before sending | App | D04, D05 | — | A, B |
| Take a request back | No | No | No | No | State exists, unused | — | Rules | All | D13 | Production | F, H |
| Carry out a deletion | No | No | No | No | No | — | Legal rules | All | Legal | Production | G, H |
| Sign out | Yes | Yes | `DELETE /v1/session` | Yes | Yes | Signed in | Question | App | D06 | — | A, B |
| Sign out everywhere | No | No | `POST /v1/me/sessions/revoke-all` | Yes | Yes | Signed in | Row | App | D10 | — | C, F |
| List of devices | No | No | No | No | Partly | — | Everything | All | — | — | H |
| Language | Link in the header; page before sign-in | Yes | Device report | Yes | Yes | — | Row in Profile | App | — | — | A, B |
| Messages from shops | *Preferences* | Yes | Yes | Yes | Yes | Signed in | Look only | App | — | C5 | A |
| Phone's notification settings | Button in Preferences | — | — | — | — | — | Row | App | D03 | C5 | A |
| Notices | Bar | Yes | `GET /v1/me/notices` | Yes | Yes; **no read mark** | Signed in | Row | App | D03 | C7, C8 | A, B |
| *Your reports* | List in Account | Yes | Yes | Yes | Yes | Signed in | Row and own page | App | D03 | C7 | A |
| Terms, privacy policy | No | Placeholder pages | — | — | — | — | Approved texts | Legal, app | — | Production | G |
| Help, contact support | No | Placeholder pages | No | No | No | — | Rules, people | All | D11 | C7 | F, H |
| Change of name, email, photo | No | No | No | No | No email or photo stored | — | — | — | D12 | — | H |
| Cashier workspace | Staff see only the till | — | — | — | Roles | — | Switch | App | OD-06 | D | H |

**Nothing in the recommended scope needs a database change, a migration or a new package.**

## 2. The six subjects

### Customer information

| | Astra draws | Business flow asks | Stored | API gives | App shows | Can be edited |
|---|---|---|---|---|---|---|
| Name | *Maya* | — | Yes, from the provider; empty for WhatsApp only | Yes | Yes | No ([D12](owner-decisions.md#c4-d12)) |
| Kind of account | *Personal account* | — | Roles only | Roles | No | No |
| WhatsApp number | *WhatsApp verified* | Verified number | Yes | **Masked** | No | By the API |
| Sign-in methods | *Other methods* | Yes | Yes | Yes, with date | No | By the API |
| Language | Row | English and Arabic | On the phone; last report on the server | No reading | Yes | Yes |
| Email, photo, birthday, address | No | No | **No** | No | No | — |
| Account number | No | No | Internal only | Yes, technical | No | — |

**C4 asks the customer for nothing new.** The masked number stays masked. The internal account number is not shown.

### Sign-in methods and linking

- **The existing server rules can be reused as they are:** proof of both sides, no automatic joining, refusal of the last method, safe repetition, protection against two phones at once. They have tests against a real database (`apps/api/test/identity.int.test.ts`).
- **The app must not use the sign-in flow for linking.** `POST /v1/auth/sessions` always opens a session and may create an account. Linking sends a credential to `/v1/me/identities` and keeps the session.
- **Real Google, Apple and Facebook cannot be linked today.** They need Cognito and are a production dependency. The local stand-ins show the whole flow.

### Language and preferences

| Belongs to C4 | Belongs to C5 |
|---|---|
| Row *Language*, opening the page of C3 from Profile; the header link goes for customers (65A) | The look of *Messages from shops*, brand and mute pages |
| Row *Messages from shops*, opening today's Preferences | Astra 080, 081, 082, 086 |
| Row *Notification access*, opening the phone's settings, as Preferences does | Any change of consent, wording or mutes: **not touched in C4** |

A change of language sends nothing and loses nothing: the rules of C3 stay.

### Notices and navigation

| Question | Answer |
|---|---|
| Does Profile replace Account? | Yes, at once and in the same place of the bar: same parent, same Back. Astra names it *Profile*, in Arabic *حسابي* |
| Are Notices always reachable? | Yes. The bar keeps them, and Profile gains a row. A notice still opens its reward |
| When does the place in the bar go? | After Home exists **and** its mark for new notices works and is verified (OD-08). Not in C4, and not before C8 |
| What stays temporary? | The bar *Wallet · Notices · Profile*; Preferences and reports in their old look behind their rows |
| Back | Profile → wallet. A page of Profile → Profile. *Verify* and *Submit* → *Delete account* |
| Restart | The app opens on the wallet, as today. No page of Profile is stored |

### Signing out and sessions

What works stays word for word (ST-01 to ST-06): the phone lets go of the session first; an unconfirmed end is said openly ([picture](evidence/android/signed-out-unconfirmed-411-en.png)); a refusing storage leads to the recovery page. The question *Sign out?* stands **before** all this and calls the same function once. *Cancel* does nothing.

### Deletion

**The request is recorded. Nothing is deleted.** Neither the existing code nor this plan removes, hides or changes an account, stamps, rewards or records.

| Step | Astra | Today | In C4 |
|---|---|---|---|
| 1 Entry | 071 | Section on Account | Row in *Privacy & permissions* |
| 2 Explanation | 076 | Text and pending counts | Own page, the same words |
| 3 Proof needed? | 077 | Server says *recent* or not | Page only when needed ([D05](owner-decisions.md#c4-d05)) |
| 4 Proof | 077 | **Dead end** | Code or provider, in the session ([D01](owner-decisions.md#c4-d01)) |
| 5 Question | 078 | **Missing** | *Submit deletion?*, red button, *Cancel* |
| 6 Sending | — | Button locked, one key | The same |
| 7 Receipt | 079 | Reference, date, status | Own page with the reference card |
| 8 Later | 079 | Status on Account | *Delete account* opens the receipt |

| Case | What happens | Source |
|---|---|---|
| Two taps, two phones | One open request per customer; the second receives the first | Database rule, tests |
| Answer lost | *We could not confirm the answer*; *Try again* sends the same request with the same key: one record | Observed ([picture](evidence/android/deletion-unconfirmed-411-en.png), [after](evidence/android/deletion-received-411-en.png)) |
| Proof too old when sending | The server refuses; the app asks to sign in again | Observed ([picture](evidence/android/deletion-refused-411-en.png)) |
| Answer lost **and** repeated after ten minutes | Refused, although recorded; the status shows it at the next reading ([C4-F11](owner-decisions.md#findings-that-need-no-decision)) | Code; not observed |
| Session ended meanwhile | Renewed once and repeated with the same key, or sign-in | Tests |
| Another account signs in | Nothing of the first is shown: the signed-in area is rebuilt | Tests |
| Page left while sending | The request stays remembered under its key; the true status is read on return | Code, tests |
| App closed before the answer | Not stored; the next opening reads the true status from the server | Code |
| More than ten requests a day | Refused with a waiting time in seconds, about ten hours in one case ([C4-F12](owner-decisions.md#findings-that-need-no-decision)). Repeats count as well | Observed ([picture](evidence/android/deletion-limited-411-en.png)) |
| After the request | Signed in, wallet, rewards and reports unchanged | Observed |

The [durable recovery](../../../delivery/release-readiness.md) of other operations stays a pilot requirement. For deletion the server's status already closes the gap.

## 3. The one API addition

**Only if the owner chooses [D01, option A](owner-decisions.md#c4-d01). Not approved, not designed in detail.**

| | |
|---|---|
| Need | Renew *recently proven* for the **running** session |
| Why today's API is not enough | The time of the proof is set only when a session is created. Every sign-in creates a session, and may create an account |
| Smallest form | Ask for a code to the account's own number (the app never sends a number); answer with the code. Or: send a provider credential that must already belong to this account. Success renews the time on this session. Nothing else |
| Must refuse | Another person's method, an unknown method, an old or used code, a session that has ended |
| Compatibility | New addresses only. Older apps and the website are unaffected |
| Database | None expected: sessions hold the time, and codes can already belong to a customer. To confirm in the design: a code sent to **verify a contact number** must never count as this proof. If that needs its own kind of code, it is one small migration, and the owner is told first |
| Privacy | The masked number only. The existing limits on codes apply. Each success and refusal is written to the audit record |
| Review | Security review and an addition to [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md) before code |
| Alternatives | [D01, B and C](owner-decisions.md#c4-d01) |
| Can it wait? | Yes, if option C is chosen: the journey is then complete but interrupted |

## 4. Proposed structure

A proposal. No file was created.

```text
apps/mobile/src/
  profile/
    ProfileScreen.tsx         rows, name, Sign out
    AccountAccessScreen.tsx   sign-in methods, masked number
    PrivacyScreen.tsx         phone settings, Delete account
    ReportsScreen.tsx         today's list "Your reports"; look in C7
    SignOutQuestion.tsx       Sign out?
    account-access.ts         reads /v1/me; no React
  deletion/
    DeleteAccountScreen.tsx   explanation, pending counts
    VerifyScreen.tsx          proof: code or provider
    SubmitScreen.tsx          Submit deletion?
    ReceivedScreen.tsx        reference and status
    proof.ts                  state of the proof; no React
```

| File | Is responsible for | Is **not** |
|---|---|---|
| `customer-flow.ts` | Pages, Back, the deletion request with its key, late answers: **as today** | Proof, methods |
| `account-access.ts` | Reading and, in the second assignment, adding and removing methods | Sessions, tokens |
| `proof.ts` | Sending and checking the proof | Creating a session |
| `refresh.ts` | **The only owner of the tokens. Not touched** | — |
| `sign-in/CodeField.tsx`, `resend-wait.ts` | Reused for the code | — |
| `LanguageScreen.tsx`, `PreferencesScreen.tsx`, `NoticesScreen.tsx` | Reused | — |
| `CustomerHome.tsx` | Chooses the page. Its report form, report and history leave in C6 and C7 | Drawing Account |
| `ui/*` | Rows, buttons, cards, banners, dialog: enough for every page | — |

**Kept on purpose:** the deletion request stays in `customer-flow.ts`, although the file is long. Its order of answers and its key share one mechanism with the other operations; moving it would risk what works for the sake of a shorter file.

## 5. Plan

**Two assignments are recommended.** The first gives customers the whole Profile and a deletion journey without a dead end. The second changes who can enter an account; it deserves its own review and depends on the proof built in the first.

### Assignment 1 · Profile, language, signing out, deletion

| Step | Content | Needs | Done when | Size |
|---|---|---|---|---|
| 1 | Move Account out of `CustomerHome.tsx`. No visible change | — | Every test passes unchanged | S |
| 2 | Profile page and its rows; language from Profile; header link gone for customers; reports on their own page; Privacy | D03 | Boards beside 069, 071, 003; Notices reachable from the bar and Profile | M |
| 3 | *Account access*, reading only | D02 | Methods and masked number; loading and failure | S |
| 4 | *Sign out?* | D06 | One tap sends one sign-out; *Cancel* none; ST tests unchanged | S |
| 5 | Proof inside the session: API, contract, tests, record | D01 | Another account's method is refused; no session or account appears | M |
| 6 | Deletion pages | D04, D05, step 5 | Every case of the [table](#deletion) | M |
| 7 | Evidence and records | 1 to 6 | Boards in both languages and sizes; CI green | S |

**Checkpoint after step 4:** the owner can look at Profile before the API is touched.

### Assignment 2 · Adding and removing sign-in methods

| Step | Content | Needs | Size |
|---|---|---|---|
| 1 | Words for the server's six answers | D07 | S |
| 2 | Add Google, Apple or Facebook, after a fresh proof (Astra 011, 012) | D02, assignment 1 | M |
| 3 | Remove a method, with its question | D08 | S |
| 4 | Security review, evidence, records | — | S |

**One assignment instead?** Possible, but the visible pages would then wait for the slower security review of linking.

### What later stages need from C4

| Stage | |
|---|---|
| C5 | Redraws *Messages from shops* and *Notification access* behind the rows |
| C6 | History: its place in the header of Profile, as Astra draws it |
| C7 | Reports, notices, help and support |
| C8 | Home, the mark for new notices (needs a *read* state in API and database), and the end of the Notices place in the bar |
| D | OD-06, the cashier's sign-out and language |

## 6. Risks and safeguards

| Risk | Safeguard |
|---|---|
| A proof signs in or creates another account | Own address that can do neither; test with a stranger's method |
| The session is replaced and unanswered operations are lost | The session identity never changes; `refresh.ts` is not touched |
| Something of the previous customer remains | The signed-in area is rebuilt for each session; new state lives inside it. Test with two customers |
| Deletion sent twice or by accident | Question page, one key, one open request per customer |
| Words promise a deletion | Approved words only ([D04](owner-decisions.md#c4-d04)); a test compares both languages |
| Notices or a report become unreachable | Bar stays; navigation test for every row |
| Staff lose language or sign-out | Staff frame unchanged; test |
| The masked number is revealed | The app never receives more than the mask |

## 7. Tests and acceptance

**Existing tests pass unchanged** unless they check exactly what a decision changes, for example the label *Account*. Each change is reported.

| Level | New |
|---|---|
| Unit | Proof: right, wrong, old, foreign, repeated, answer lost, session ended. Account access: loading, failure, another customer |
| Component | Each page in both languages; *Cancel* sends nothing; two taps send once; Back |
| API with PostgreSQL | The proof: only own methods, no new session or account, limits, two at once, audit |
| Maestro | English and Arabic: Profile and every row; deletion with fresh and old proof; lost answer; sign-out with *Cancel*; notice → reward → Back |

**Visual acceptance:** the [standard](../decision-63/visual-acceptance-standard.md): Android emulator, English and Arabic, 411 × 914 dp with text 1.0 and 360 × 640 dp with text 1.5, beside Astra, every remaining difference listed. At text 1.5 no button may cover text, and *Cancel* must be reachable without guessing that the page scrolls.

**Stays unobserved:** iPhone, physical phones, installed builds, real providers, real WhatsApp, screen readers.
