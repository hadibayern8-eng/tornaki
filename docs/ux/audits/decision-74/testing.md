# Tests and acceptance for Stage C4.2

**PROPOSED AND NOT AUTHORIZED.** No test was added or changed by decision 74. Back to the [record](README.md).

## 1. Tests

| Kind | Exists | To add |
|---|---|---|
| Domain, unit | The check of a recorded request ([`rewards-answers.test.ts`](../../../../packages/domain/test/rewards-answers.test.ts)) | Whole answers of status and proof, each part missing or wrong; plural forms in both languages |
| App, state | One key, lost answer, order of late answers ([`customer-operations.test.ts`](../../../../apps/mobile/test/customer-operations.test.ts), [`customer-state-order.test.ts`](../../../../apps/mobile/test/customer-state-order.test.ts)) | Status before repetition; restart; the proof's states; another customer; leaving at every moment |
| App, components | The page and the button that waits ([`profile.test.tsx`](../../../../apps/mobile/test/component/profile.test.tsx), [`deliberate.test.tsx`](../../../../apps/mobile/test/component/deliberate.test.tsx)) | The four pages in both languages; requests counted: none except by *Submit request*; double press |
| API over HTTP | Not for this address | Every refusal, web and mobile sessions, an older app's request |
| PostgreSQL, transactions | One joint test ([`wallet-privacy.int.test.ts`](../../../../apps/api/test/wallet-privacy.int.test.ts)) | P01 to P04 and P10 as lasting tests; proof used once; taken back when recording fails; session ended or method removed in between; removal and request at the same time; the rules of `0019`; the previous release on `0019` |
| Purpose | — | **With a fresh proof, linking, removing and releasing stay refused.** A code of one purpose never serves another; a contact number never counts |
| Regression | Sign-in, session and methods | All of them again, unchanged |
| Emulator, Maestro | `phase05/customer`, `phase06/profile-p73` and its Arabic twin | The journey with WhatsApp and with a provider, both languages; lost answer; expired proof |
| Pictures | Boards of this record | Every state at 411 × 914 dp, and 360 × 640 dp with text 1.5, both languages, beside Astra |

**Later, each with its own authorization:** an installed build; iOS simulator; physical phones with VoiceOver and TalkBack; real WhatsApp, Google, Apple and Facebook.

## 2. Acceptance

C4.2 can be offered for acceptance when all of this is shown:

1. A customer whose sign-in is older than ten minutes can ask for deletion without signing out, with each kind of linked method.
2. Only *Submit request* sends. Opening, going back, checking and confirming send nothing.
3. A proof opens nothing else, works once, for one session, for ten minutes.
4. A recorded request is always shown as recorded: after a lost answer, a restart, on another device, at the limit, after ten minutes.
5. No new account, session or link comes from confirming. The refusal of a foreign method says nothing about the other account.
6. No sentence says that data was deleted or that processing has begun, in either language.
7. The four pages follow Astra except for the approved differences, at both sizes.
8. The older app and the website work unchanged with the new server and database.
9. Every existing test passes; the five CI jobs are green.

Not part of the acceptance, and said so: iPhone, physical phones, real providers.
