# Decision 71 · Sign-in after revision 02, and the language fault C3-R01

The sign-in and code pages have the look of [revision 02](../../mobile/revisions/02/source-README.md). A language the phone could not keep is no longer replaced on the server after a restart.

**State: implemented, tested, and accepted with the closure of Stage C3 by [decision 72](../decision-72/README.md) (December 29, 2026).** When it was delivered it waited for independent verification, and Stage C3 was open. C4 to C8, stage D and phase 06 checkpoint 4 stay on hold. OD-06 stays undecided.

**Since then:** [decision 71A](../decision-71a/README.md) gives the number field its outline ([question 3](#8-for-the-owner)), replaces the three countries by all, and closes the limit of the stored session ([question 7](#8-for-the-owner)).

Baseline: `2d088e7`, the functions of [decision 70](../decision-70/README.md). Design against rules, page by page: [mapping](design-mapping.md). Pictures: [visual comparison](visual-comparison.md). Artwork and licenses: [artwork](artwork.md). Checks: [testing](testing.md).

| Part | Content |
|---|---|
| 1 | [Owner decisions](#1-owner-decisions-december-28-2026) |
| 2 | [C3-R01: the language that was overwritten](#2-c3-r01-the-language-that-was-overwritten) |
| 3 | [What was built](#3-what-was-built) |
| 4 | [Faults found on the way](#4-faults-found-on-the-way) |
| 5 | [Every function kept](#5-every-function-kept) |
| 6 | [What did not change](#6-what-did-not-change) |
| 7 | [Limits](#7-limits) |
| 8 | [For the owner](#8-for-the-owner) |

## 1. Owner decisions (December 28, 2026)

| Subject | Decision | State |
|---|---|---|
| Decision 70 | Its functions are the baseline. Stage C3 is not formally accepted. Its evidence stays | Recorded |
| C3-R01 | Reproduce, correct with the smallest reliable change, do not redefine D11 | [Done](#2-c3-r01-the-language-that-was-overwritten) |
| Revision 02 | Governs the look before sign-in. The business rules govern the behaviour: no password, no new provider, no new account rule, no new required data | [Done](design-mapping.md) |
| Artwork | Correct the blank files, check all, invent no logo, check the rights | [Done](artwork.md), with a condition before a release |
| Languages and sizes | English and Arabic, 360 and 411 dp, text 1.0 and 1.5, keyboard open and closed | [Shown](visual-comparison.md) |
| Maestro | Every affected journey run, no check weakened | [Results](testing.md#maestro) |
| Scope | No expense, package, migration, contract or native change; iOS deferred; other stages on hold | Kept |

## 2. C3-R01: the language that was overwritten

**Confirmed** on the unchanged baseline, with the real API and PostgreSQL, in both forms.

| Step | Before | Now |
|---|---|---|
| Phone in English. The customer chooses Arabic; saving fails | Arabic shown, Arabic reported | Arabic shown. **Nothing reported** |
| Restart, storage empty | English counts as certain and **replaces Arabic on the server** | English shown and reported. The server never had Arabic |
| Restart, storage still holds an older choice | The older choice replaces Arabic | The older choice, which is what the server has |
| The phone can save again | Not tried | Tried at every later registration, and reported once kept |

**The rule.** What is reported is what a restart will read. A choice counts only when the write is confirmed; an empty read proves nothing about an earlier write. This refines how D11 is carried out, not D11 itself: a guess still never replaces a choice.

**Android hides the failure.** `expo-secure-store` 58.0.4 says that a value was saved even when Android could not write the file, and reads it back until the app's process ends. A first correction trusted that answer; refusing the write for real on the emulator showed Arabic still being reported. A delete does pass Android's answer on, and first writes what is still waiting. So, before a language is reported, the app now deletes a key that never exists ([`session.ts`](../../../../apps/mobile/src/session.ts)). It changes nothing stored. After this correction the emulator showed: refused, not reported; allowed again, kept and reported at the next return to the app, three times out of three.

**What stays:** the page changes language at once; a choice survives restarts and sign-outs; it belongs to the phone; failed, late and damaged reads never delete it. No contract, table or package changed.

**What the phone alone cannot solve**

| Case | Result today |
|---|---|
| Storage refuses for good | The choice lasts until the app closes; messages keep the server's earlier language |
| Storage loses a choice it had confirmed | A restart finds nothing, and the phone's language is reported |

The second case would need the server to know whether a language was chosen or only read from the phone: one more field in the request and one column. That is a new contract and a migration, so it is **not built** and is put [to the owner](#8-for-the-owner).

## 3. What was built

| Work | Where |
|---|---|
| One page *Sign in*: number with flag and prefix, *Continue*, the providers as tiles | [`EntryStep.tsx`](../../../../apps/mobile/src/sign-in/EntryStep.tsx), [`PhoneField.tsx`](../../../../apps/mobile/src/sign-in/PhoneField.tsx), [`ProviderButtons.tsx`](../../../../apps/mobile/src/sign-in/ProviderButtons.tsx) |
| *Verify your number*: six boxes over **one** real field, so the system can fill the code in, a paste brings all digits, and a screen reader meets one field | [`CodeField.tsx`](../../../../apps/mobile/src/sign-in/CodeField.tsx), [`CodeStep.tsx`](../../../../apps/mobile/src/sign-in/CodeStep.tsx) |
| The same frame for welcome, language, country, ended codes and errors | [`EntryHeader.tsx`](../../../../apps/mobile/src/sign-in/EntryHeader.tsx), [`SignInFrame.tsx`](../../../../apps/mobile/src/sign-in/SignInFrame.tsx) |
| Flags in the country rows | [`Flag.tsx`](../../../../apps/mobile/src/sign-in/Flag.tsx) |
| The wait in seconds, with Arabic's four plural forms | [`packages/i18n`](../../../../packages/i18n/src/index.ts) |
| Measurements as shared tokens | [`mobile.ts`](../../../../packages/tokens/src/mobile.ts) |

Everything is drawn with native components. No reference picture is in the app. The signed-in pages look as before.

## 4. Faults found on the way

| Fault | Found | Corrected |
|---|---|---|
| The keyboard sometimes did not open on the code page: the page came a moment before the request had ended, and Android refuses a disabled field | Emulator | Yes, with a test that failed before |
| The provider tiles changed their order in Arabic, unlike the drawing | Emulator | Yes |
| The digits of the hidden field shone through in the first box | Emulator | Yes |
| After *Resend code* the field had to be touched again before typing | Emulator | Yes. The keyboard opened 10 times out of 10, before 5 out of 6 |
| At 360 dp with text 1.5 a number with its own country code lost half of its “+” | Emulator | Yes |

## 5. Every function kept

“Tests” names the files in [`apps/mobile/test`](../../../../apps/mobile/test); `c/` is its folder `component`.

| Function of decision 70 | Now | Tests | Emulator |
|---|---|---|---|
| Session restored; a returning customer never sees sign-in | Same | `sign-in-start`, `c/first-screens` | Yes |
| Logo at the start; welcome once on each phone | Same; welcome in the new frame | `device-language`, `c/first-screens` | Yes |
| Language found, chosen, kept; device-level; survives sign-out | Same, with C3-R01 corrected | `device-language`, `messaging-language.int` | Yes |
| Customer and staff journeys after sign-in | Same | `c/navigation`, `c/SignInScreen` | Yes, Maestro |
| Providers shown only when available | Tiles; not available with its reason | `c/SignInScreen` | Available only |
| Lebanon, United Arab Emirates, another country; `+` and `00` | Same, flags added | `resend`, `sign-in-resend.int`, `c/first-screens` | Yes |
| Arabic and Persian digits | Same | `resend`, `c/first-screens` | Tests only |
| WhatsApp code; sent only when the customer asks; resend from the page | Same. Nothing is sent or repeated by itself | `resend`, `sign-in-resend.int` | Yes |
| Countdown | Seconds, then *Resend code* in the same place | `resend`, `c/first-screens` | Yes, once really waited in each language |
| Expired, locked, wrong codes | Same | `resend`, `sign-in-resend.int`, `c/first-screens` | Yes |
| Replacement not sent (V2) or not confirmed (V1) | Same pages and rules | `resend`, `sign-in-resend.int`, `c/first-screens` | Yes |
| Server limits with the server's wait (V5) | Same | `resend`, `sign-in-resend.int` | Yes |
| Offline start, no answer at the start | Same | `sign-in-start`, `c/SignInScreen` | Yes |
| Notice after an ended session | Same | `c/first-screens` | Yes |
| Sign-out and deletion of the session | Same | sign-out and session suites, also `.int` | Yes |
| Back | The number shares the first page: Back clears it, then leaves | `c/navigation` | Yes, Maestro |
| Number, code and challenge never stored | Same | `resend`, `c/first-screens` | — |

The other differences of decision 70: V3 (*Resend code* first on ended codes), V4 (the wait is text), V6 (*The code goes to…*) and V7 (third country row) keep their purpose in the new look. V8 (tinted welcome panel) is unchanged. V9 (no country symbols) is replaced by flags.

## 6. What did not change

- `refresh.ts` is still the only owner of the tokens and was not touched.
- The API, its contracts, the database, packages, native settings and CI.
- The business rules. OD-04 stays: the first sign-in creates the account, so there is no separate sign-up page.
- Astra's files. Revision 02 lies in the repository as supplied.

## 7. Limits

- **The same silence of Android's storage also concerns the stored session,** which this work may not change. If a renewed session cannot be written and the app then closes, the next start uses the earlier one; the server may take that for misuse and end the session. The customer signs in again; nobody gains access. Found, not corrected.

- **Android emulator in Expo Go only.** iPhone, physical phones, an installed build, real sign-in providers and real WhatsApp are not observed.
- The provider marks are good enough for local development only ([before a release](artwork.md#before-a-release)).
- Text uses the phone's own fonts. The drawings use others, so line breaks differ.
- The limits of [decision 70](../decision-70/README.md#8-limits) stay.

## 8. For the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | **Agreement sentence.** Revision 02 shows “By continuing, you agree to our Terms of Service and Privacy Policy”. The texts do not exist | Leave it out until legal advisers have delivered them. Needed before a release |
| 2 | **Official artwork** of Google, Apple and Meta. Meta's terms must be accepted by the owner | Before the real providers are connected |
| 3 | **Number field without an outline,** as drawn. The project's rule asks for a visible edge of controls | Confirm the drawing; or add the thin outline of the other fields |
| 4 | **Should the server know whether a language was chosen?** It closes the [last gap](#2-c3-r01-the-language-that-was-overwritten), for one field and one migration | Decide together with the next question, before checkpoint 5 |
| 5 | Which language a message uses [with several phones](../../../delivery/phase-06-readiness.md#25-decision-70-addendum) | Before checkpoint 5, as before |
| 6 | Account recovery | Before production, as before |
| 7 | **Should the stored session be checked the same way** ([limits](#7-limits))? It touches the sign-in protections | A small separate assignment before the pilot |
| 8 | Formal acceptance of Stage C3 with this work | After independent verification |
