# Decision 75 · Stage C4.2: the deletion request and the proof behind it

A customer can now ask for the deletion of their account on four pages. If they signed in more than ten minutes ago, they confirm with a sign-in method they already use, without signing out. Only the last button sends the request.

> **Accepted (December 30, 2026):** [decision 76](../decision-76/README.md) accepts this record with its corrections, closes Stage C4.2 for development at `5645b8f` and decides the eight visual differences. Sections 1 to 8 are the state before that, except the column *Decision 76* in section 4.

**State:** Stage C4.2 is **implemented, corrected by decision 75C ([section 8](#8-corrections-decision-75c)), accepted and closed for development**. Nothing is deleted, anonymized, disabled or signed out by a request, and nobody processes one yet. C4.3, C5 to C8, stages D, E and F and phase 06 checkpoint 4 stay on hold; OD-06 is undecided.

Baseline: `1c19f6c`. Assessment behind it: [decision 74](../decision-74/README.md).

| Document | Answers |
|---|---|
| This page | What changed, how each finding was closed, what differs from Astra, what is open |
| [Traceability matrix](traceability-matrix.csv) | The 24 screens and states of C4.2, one row each, and the states found on the way |
| [Index of pictures](evidence/index.csv) | Every picture with its device, state, data and what of it is simulated |
| [0005, section 9](../../../decisions/0005-identity-sessions-and-phone-verification.md) | The rules of the proof |
| [Data and API](../../../architecture/data-api.md) | Addresses, answers, errors, migration `0019` |
| [Release readiness](../../../delivery/release-readiness.md) | Deployment order, and what a pilot still needs |

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | [Decision 74](../decision-74/README.md) accepted | Recorded |
| D2 | Stage C4.2 only | Kept |
| D3 | A proof for this purpose, bound to the session, used once, ten minutes by the server's time | Delivered |
| D4 | The app and the server it needs; the website stays compatible | Delivered; the website is unchanged |
| D5 | Any linked method; never a number kept only as a contact | Delivered |
| D6, D7 | Astra's four pages with truthful words in both languages; no button for a privacy policy | Delivered, differences in section 4 |
| D8 | New addresses and the additive migration `0019` | Delivered |
| D9 to D11 | C4-F01, C4-F02, C4-F11, C4-F13; safeguards R01 and R02; the query of R03 | Delivered, section 3 |
| D12 | A fresh sign-in at the real providers is a condition of the pilot | Recorded as a requirement |
| D13 | Processing, anonymizing, retention and withdrawal | Deferred, untouched |
| D14 | Tests, emulator, comparison with Astra, CI | Section 5 |
| D15 | No expense, public repository, no iOS simulator or physical phones | Kept |
| D16 | C4.3 and later | On hold |

## 2. What a customer sees

1. **Delete account** says what a request means, what stays usable and what is still to collect or follow. It sends nothing.
2. **Verify it's you** offers the sign-in methods of this account, the one in use first. After a recent sign-in this page is skipped.
3. **Submit deletion request?** is the question. *Submit request* is the only button that sends.
4. **Request received** shows the reference and the time. It appears for a request from any device, and again after a restart.

If the answer to a request is lost, the app no longer offers to send again. *Check request* asks the server, which either shows the receipt or says that no request was recorded.

## 3. Findings

"Before" was reproduced on `1c19f6c` by running the new expectation against the old code.

| | Before | Cause | Now | Tests |
|---|---|---|---|---|
| **C4-F01** One page, one button that sent | Pictures of [decision 74](../decision-74/evidence/index.csv) | The page explained, asked and sent at once | Four pages; the last button sends, and ignores a press that began before it appeared | `component/deletion.test.tsx`: requests counted at every step |
| **C4-F02** An older sign-in was a dead end | "Sign in again", without a way to do it | The server knew only the time of the sign-in | The proof of [0005, section 9](../../../decisions/0005-identity-sessions-and-phone-verification.md) | `deletion-proof.int.test.ts`, `deletion-verification.test.ts` |
| **C4-F11** A recorded request with a lost answer was never found once ten minutes had passed | The receipt never appeared | *Try again* sent the request again and was refused as too old | *Check request* reads; the receipt needs no proof | `deletion-request.test.ts`; emulator |
| **C4-F13** An incomplete status stopped the app | Five unusable answers crashed the page | The answer was used unchecked | The whole answer is checked; a bad one is a failed read | `packages/domain/test/deletion.test.ts`, `component/deletion.test.tsx`; emulator |
| **C4.2-R01** Requests at the same moment | Safe before; to be kept with the proof | — | One lock order; the proof is used up in the transaction that records | Two sessions, eight sessions, sign-out, removal of the method, renewal and an end while waiting, each with a real lock |
| **C4.2-R02** Doubt after sending | The key was kept, but a repeat was the only way out | — | The status decides: found, not recorded, or still unknown | Answers lost, late, out of order, after a restart and after sign-out |
| **C4.2-R03** One query for every reward | 4, 5, 104 and 504 statements for 0, 1, 100 and 500 rewards | Each reward was judged by its own query | 4 statements at every size, with the same totals | `deletion-pending.int.test.ts` counts statements |

**R03 in numbers.** For 500 rewards the pending counts took 321 ms before and 7 ms after (local PostgreSQL 16, median, for orientation only; the test asserts statements, not time). The totals were 0, 1, 75 and 375 before and after. PostgreSQL uses the existing index `program_rewards_customer_idx`, so no index was added. The whole status answer needs two more statements for the methods and the proof, three with a provider's own phone sign-in, also independent of the size.

**One changed answer.** If a request is already open, `POST` answers with its receipt even when the sign-in is old. Before it answered `403 reauthentication_required`. It records nothing new.

## 4. Beside Astra

Boards: normal size [English](evidence/comparisons/journey-411-en.png), [Arabic](evidence/comparisons/journey-411-ar.png); small screen with large text [English](evidence/comparisons/journey-360x15-en.png), [Arabic](evidence/comparisons/journey-360x15-ar.png). Every other board is in [comparisons](evidence/comparisons/).

Header, title, muted lead, blue box, receipt card, emblem, and the place and color of the buttons follow Astra on all four pages. The owner decided on these differences with [decision 76](../decision-76/README.md#2-the-eight-visual-differences):

| # | Page | Astra | The app | Why | Decision 76 |
|---|---|---|---|---|---|
| 1 | 076 | "Some records may need to be retained. See the privacy policy." | What a request means, and what stays usable | No policy or retention rule is approved (D7, D13) | Approved |
| 2 | 076 | Nothing about open matters | A blue box: "You still have 2 rewards to collect." | Business flow R23 asks for it | Approved |
| 3 | 076 | Always *Verify identity* | *Continue* after a recent sign-in | There is nothing to verify | Approved |
| 4 | 077 | One code field, drawn as one box | A choice of methods first; the code in six boxes as in revision 02, with the masked number, resend and *Cancel* | Astra drew only the WhatsApp case | Approved |
| 5 | 078 | "Submit deletion?" and "requests account and associated data deletion" | "Submit deletion request?" and "We will record your request to delete your account. Nothing is deleted now." | What the button really does | Approved |
| 6 | 079 | "Deletion is pending"; in Arabic also another title for the same meaning | "Nothing has been deleted yet, and no completion date has been set." | Processing is not approved | Approved |
| 7 | 079 | *View privacy policy* | *Back to Profile* | D7 | **Approved temporarily**, until a privacy policy and its page are approved |
| 8 | 079 | "14 Dec · 10:30 Beirut" | Date with year and time in the phone's own zone | The app shows every time so | Approved |

**Only four of the 24 states are drawn by Astra.** The other 20 use the approved parts of the app and are not called compliant with a drawing. One of them, the list of synthetic people, exists only in development: a real provider shows its own page there.

## 5. Checks

Local, on December 30, 2026. CI of the pushed commit is reported to the owner.

| Check | Result |
|---|---|
| Unit tests | 5,097 passed |
| React Native component tests | 515 passed |
| Integration tests with PostgreSQL 16, in four parts | 817 passed in 67 files |
| Browser tests of the website (unchanged) | 174 passed, 106 skipped as before |
| Previous release (`1c19f6c`) on the database of `0019` | 59 passed: identity, deletion, housekeeping, API |
| Types, lint, formatting, website and server builds | Clean |
| Maestro on the Android emulator | Five journeys passed: `deletion-p75` with an older sign-in, `deletion-p75-ar`, `profile-p73`, `profile-p73-ar`, `phase05/customer` |

A first run beside the emulator and the browser tests had three failures, all of them five-second limits passed on a busy computer (`exposure-days`, and one wallet test in both languages). They passed alone and in the complete run on a quiet one. No limit was changed.

**Expectations that changed in existing tests, and why**

| Test | Change |
|---|---|
| `api.int.test.ts` and six schema tests | The list of migrations ends with `0019` |
| `phase06-consent-schema`, `phase06-token-schema` | They compare rows after migrating to `0018` only, because `0019` adds columns to `sessions` |
| `rewards-answers.test.ts` | The check of a deletion answer moved to `deletion.test.ts`, with more cases |
| `customer-operations.test.ts` | *Try again* no longer resends a deletion request; it reads. The same key is still used when the customer deliberately sends again |
| `customer-state-order.test.ts` | Nothing can be requested until the status is known |
| `component/deliberate.test.tsx` | The protected button is *Submit request*, reached through *Continue* |
| `component/profile.test.tsx` | The block "the deletion request, as before" is replaced by `component/deletion.test.tsx` |
| Maestro `phase05/customer.yaml`, `phase06/profile-p73*.yaml` | The new pages and their buttons |

**Journeys with every request counted** ([journeys.tsv](evidence/journeys.tsv), emulator, real API and PostgreSQL): five quick presses on *Submit request* sent one request; confirming, going back and cancelling sent none; a lost answer was found later without sending again; a request from another device replaced the open question; an answer that came after signing out showed nothing to the next customer; an account whose number is only a contact was offered Apple and no WhatsApp code.

## 6. Observed, simulated, not observed

- **Observed** on the Android emulator with the real local API and PostgreSQL: every journey above, in both languages.
- **Simulated:** lost, slow and unusable answers come from a local proxy; the age of a sign-in or code and full counters are set in the disposable database. The [index](evidence/index.csv) says so for each picture. Providers and WhatsApp are the local fakes.
- **Not observed:** iPhone, physical phones, an installed build, real providers, real WhatsApp messages, screen readers.

## 7. Open

| | What | When |
|---|---|---|
| Real providers | Each must prove a new sign-in with its real time ([release readiness](../../../delivery/release-readiness.md)) | Before a pilot |
| Real requests | A responsible person and a written procedure | Before a pilot |
| Processing, anonymizing, retention, withdrawal | Not approved (D13) | Before production |
| Website | It still asks for a recent sign-in and reads the status unchecked, as before | An owner decision |
| Eight visual differences | Section 4 | Decided by decision 76; no. 7 temporarily |
| Five observations, C42-R01 to C42-R05 | [Decision 76](../decision-76/README.md#3-observations-kept-for-later) | As stated there |

## 8. Corrections (decision 75C)

December 30, 2026, on `8511a13`. No page, word, layout or migration changed, so the pictures above stay valid.

### C4.2-01: a confirmation presented again

**Cause.** The server told a new authentication from a repeated one only by its time, compared with the newest one *this session* had accepted.

- The local fake gives the time of presentation, so the same credential was new every time.
- A provider that signs its time was safe within one session, but the same answer gave another proof in every other session of the account.

| The same confirmation again | On `8511a13`: fake | On `8511a13`: signed time | Now, both |
|---|---|---|---|
| While its proof stands | The end moved, another audit record | Nothing changed | Nothing changes, same answer |
| After the end, or after the request used it | A new proof | Refused | Refused |
| Twice at once | Two proofs noted, if time passed in between | One | One |
| After a newer one | Replaced the newer one | Nothing changed | Nothing changes |
| In another session of the account | A proof there too | **A proof there too** | Refused |
| After its method was removed and linked again | A new proof | Refused | Refused |

**Correction.** The provider adapter says which authentication a credential stands for, and the first that gives a proof is recorded for the account in the same transaction ([0005, section 9](../../../decisions/0005-identity-sessions-and-phone-verification.md)). The app names every confirmation at the local provider, and presents the same one again only while the server has not judged it. WhatsApp codes were single-use already and are unchanged.

### C4.2-02: answers taken without a full check

**Cause.** The checks asked for *a text* where the server has one exact form, and nobody compared an answer with what had been asked.

| Taken on `8511a13` | Now |
|---|---|
| Any text as a reference: a receipt with `x` was shown as *Request received* | Eight characters of the server's alphabet, the rule of the database since the first request |
| Any text as the state of processing, such as `deleted` | `awaiting_retention_rules`, the only state there has ever been |
| `***` as the number a code goes to | The mask of a real number |
| A code checked, answered with a proof by Google | A proof by WhatsApp only |
| A provider's proof by a method the account does not have | The provider asked, or a method of the account whose proof already stood |
| A code sent to another number than the one offered | Not used; the status is read again |
| Local people without a name, with an impossible identifier, or twice | A failed list |

An answer that fails is a failed read, or for a submission an unknown outcome: the status is read before anything can be sent again. An answer without `verification`, from an API before decision 75, is still accepted.

**One expectation changed in an existing test:** the played API of `customer-operations.test.ts` answered `processing: 'x'`, which no server ever said; it now answers as the server does.

### What stays open

- Real providers: section 7. In addition an answer must be bound to the session that asked for it.
- The local fake cannot show that a confirmation was made earlier and arrived late; a provider with a signed time can, and that is tested with a stand-in.
- An app from before 75C names no confirmation, so against this server it can confirm once per person with the local fake. Real providers are not affected.
- The website reads the status unchecked, as before (section 7).
