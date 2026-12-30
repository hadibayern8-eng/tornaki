# Decision 77 · Stage C4.3.1: the server's part of managing sign-in methods

What the server must be able to do before the app can offer *add* and *remove*. There is **no new page**: a customer still only reads the list.

**State (December 30, 2026):** implemented, corrected under [decision 77A](#5-decision-77a-three-findings-checked-and-corrected), awaiting independent verification, **not accepted**. The pages (C4.3.2), C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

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

- *Sessions from before a rebuilt user pool.* When a method moves to the subject of a new pool, its open sessions kept naming the old row. Removing the method later did not end them. They move with it now. This did not reach sessions left behind before the upgrade: part 5, C43.1-01.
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

## 5. Decision 77A: three findings, checked and corrected

An independent reading of the source named three possible faults. The owner asked to reproduce or disprove each on `95d8a17` before changing anything (December 30, 2026). **All three were confirmed**, the third in part. No migration, address, error code, business rule, page or package changed.

| Finding | On `95d8a17` | Cause | Now |
|---|---|---|---|
| **C43.1-01** sessions from before the upgrade | Confirmed, with sign-ins made by the real code of `3b95a07` on schema 0019 and then upgraded. A method that this release had moved to a rebuilt user pool left its sessions under the earlier row: the method in use was not named, and removing it left them open and renewable | Decision 77 moves sessions only at the moment a method moves, and 0020 changes no row | The rows a method has had in the account are found by the social account behind it. Removing ends the sessions of all of them; `current`, and the order of the methods offered to confirm, use the same rule |
| **C43.1-02** the session's absolute end during a wait | Confirmed for a proof by a provider or a code, for adding, for removing behind a change of the account, and for a deletion request. Not for a removal that waits behind its own session: that wait came before the clock was read | The end was compared with a time sent to PostgreSQL before the wait; later waits did not ask again | Judged by a clock read after the lock, and again after the last wait |
| **C43.1-03** confirmations when an identity changes accounts | **Confirmed in part.** A confirmation used in one account counted again in the next: for adding, if the provider's clock ran ahead or, at the local stand-in, always; and as a proof there. An unused one from before the removal proved a change or a deletion in the next account. One dated exactly at the removal, and one overtaken by a removal while it waited, were accepted | A use was recorded and looked up per account; only adding looked at removals, once, before its last wait | A use by any account that had the identity counts, nothing dated up to a removal counts, and both are read after the last wait. The rule is in one place and holds for adding, for proofs of a change and for deletion proofs |

**Found correct and kept, now with tests:** a new confirmation works in the next account and in the first; only one of several accounts gets an identity; purposes, sessions and accounts stay apart; signing in with a removed method opens an account of its own and merges nothing; an access token that runs out or is renewed during a wait stops no change; a renewal never moves the absolute end; the ages of the sign-in, of the proof and of the new confirmation are each judged on their own.

**What a request leaves when its session ended while it waited:** nothing. The tests compare the methods, proofs, used confirmations, codes, sessions and audit events before and after. Other refusals are audited as before. A confirmation that became too old while it waited is refused and stays recorded as used; it could count for nothing any more.

**Tests.** `identity-history`, `identity-waits` and `identity-confirmations` in `apps/api/test`, 54 cases. On the sources of `95d8a17`, 29 fail; two of them only because an earlier one leaves a lock behind. All pass now. One existing test in `identity.int` linked a confirmation that had already been used in another account, which is C43.1-03 itself: it presents new ones now, and expects the same as before.

**Limits, still open:**

| What | Meaning |
|---|---|
| A method moved **and then removed** by the 0019 release | Sessions of its earlier row have no method left whose removal could end them. They end by signing out, *sign out everywhere*, or after 30 days at the latest. Nothing is deployed, so none exist outside tests. If the 0019 release ever serves customers, one reviewed clean-up would be needed, with the owner's approval |
| A provider whose clock is ahead, by at most the 30 seconds that are allowed | An **unused** confirmation from just before a removal cannot be told from a new one. It needs the person's own credential. Binding the answer to session and purpose closes it (C42-R01, C42-R03), before a pilot |
| Real providers | The signed times are synthetic. That a real one states the time of the authentication truthfully is not shown |
| The same pattern in other places | Read from the code, neither reproduced nor changed, because it is outside this assignment: `lockActive` (used by other protected writes), the renewal of tokens, the ten minutes of a WhatsApp code, and a deletion proof that waits for a used confirmation judge a time from before their wait. The window is one lock wait. An owner decision, if wanted |
