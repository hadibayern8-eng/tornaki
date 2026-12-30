# Decision 77 · Stage C4.3.1: the server's part of managing sign-in methods

What the server must be able to do before the app can offer *add* and *remove*. There is **no new page**: a customer still only reads the list.

**State (December 30, 2026):** implemented, awaiting independent verification, **not accepted**. The pages (C4.3.2), C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

The rules themselves are in [0005, section 10](../../../decisions/0005-identity-sessions-and-phone-verification.md); addresses and errors in [data and API](../../../architecture/data-api.md#identity-and-session-api).

## 1. The owner's decisions

| | Decision |
|---|---|
| D1 | [Decision 76](../decision-76/README.md) is accepted: Stage C4.2 closed, C4.3 assessed. Accepting the assessment does not say that each of its findings was reproduced |
| D2 | C4.3.1 only: the server, and how the app notices the end of a session. No page |
| D3 | A confirmation counts for one named change (answers [C43-D01](../decision-76/owner-decisions.md#c43-d01)) |
| D4 | Migration `0020` and the additions to the API |
| D5 | WhatsApp cannot be removed for now, and still not added (C43-D02) |
| D6 | The API says which method this session was opened with (C43-D03) |
| D7 | A new method only from a provider the account does not have yet, **enforced by the server** (C43-D04, stricter than recommended). Accounts that already have two keep both |
| D8 | C43-F01 to F07 and F10 corrected; F08 is closed off by D5 |
| D9, D10 | One usable method always stays. The deletion proof and every earlier protection stay as they are |
| D11 | Tests of transactions, concurrency and recovery that decide the order themselves |
| D12 | Telling the customer about a change (C43-D05): later, **required before a real pilot** |
| D13 | Signing in with a removed method stays as it is. Asking before a new account is opened is a separate future decision (C43-D06) |
| D14, D15 | Testing by decision 75B. C4.3.2 and everything later on hold |

## 2. Findings, before and after

*Reproduced* means observed by running a test against unchanged code of `3b95a07`: the real services on PostgreSQL, or the app's own flow.

| Finding | On `3b95a07` | Now |
|---|---|---|
| **C43-F01** no confirmation for an older sign-in | Reproduced: refused, with no way on | A proof for one change |
| **C43-F02** the app does not notice an ended session | Reproduced: it stays on the signed-in pages with unusable tokens | One renewal is tried; if that is refused, sign-in with *Sign in again* |
| **C43-F03** a sign-in during a removal | Reproduced: a live session of the removed method | The sign-in waits and is judged anew |
| **C43-F04** a used confirmation adds again | Reproduced | Refused; a confirmation counts once, and none from before a removal counts |
| **C43-F05** age judged before waiting | Reproduced, adding and removing | Judged after all waiting |
| **C43-F06** no limit on attempts | Read from the code: neither address had one | [Limits](../../../decisions/0008-abuse-rate-limits.md) |
| **C43-F07** WhatsApp could be added with a user pool | Reproduced with a stand-in for the provider | Refused |
| **C43-F08** a removed WhatsApp has no way back | Reproduced: it could be removed | Cannot be removed |
| **C43-F10** the method in use is not named | Reproduced | `current` |
| Several of one provider (D7) | Reproduced: accepted | Refused for new ones |

**Two more were found while testing, and corrected:**

- *Sessions from before a rebuilt user pool.* When a method moves to the subject of a new pool, its open sessions kept naming the old row. Removing the method later did not end them. They move with it now.
- *A deadlock* between *sign out everywhere* and a removal, which locked the same sessions in different orders. Both take them by identifier now.

## 3. What a customer would notice

Nothing on any page, except: if a session was ended elsewhere, the app leads to sign-in at its next request instead of showing *Sign in again to continue* without a way to do it. No picture was taken, because no page, word or layout changed.

## 4. Open

| What | When |
|---|---|
| Real providers: a new authentication with its real time, and an answer **bound to the session and the purpose** that asked (C42-R01, C42-R03) | Before a pilot |
| *Usable* knows what this server offers, not whether a provider works right now | Watch before a pilot |
| A notice after every change of methods (D12) | Before a real pilot |
| Asking before a new account is opened (D13) | A future owner decision |
| How long used confirmations are kept (C42-R02) | Before production |
| A phone number's release still judges the age of the sign-in before it waits | With the pages of the number |

**C4.3.2 needs:** this stage accepted; the words in both languages approved (C4-F04, C43-F12); identifiers of methods in the app's memory (C43-F11); what the app says after the method in use was removed (C43-F13); what happens when an answer to a change is lost. The server's side of the last one is ready: adding the same method again succeeds and changes nothing, and a removed one answers `identity_not_found`.
