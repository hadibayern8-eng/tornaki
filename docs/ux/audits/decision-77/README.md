# Decision 77 · Stage C4.3.1: the server's part of managing sign-in methods

What the server must be able to do before the app can offer *add* and *remove*. There is **no new page**: a customer still only reads the list.

**Accepted (December 30, 2026):** [decision 78](../decision-78/README.md#2-stage-c431-closed) accepts this record with both corrections, closes Stage C4.3.1 for development at `dcc888e` and authorizes the pages. What follows is the state before that.

**State (December 30, 2026):** implemented, corrected under [decision 77A](#5-decision-77a-three-findings-checked-and-corrected) and [decision 77B](#6-decision-77b-equal-times-and-waits-checked-and-corrected), awaiting independent verification, **not accepted**. The pages (C4.3.2), C5 to C8, stages D, E and F and phase 06 checkpoint 4 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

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
| The same pattern in other places | Read from the code, neither reproduced nor changed, because it is outside this assignment: `lockActive` (used by other protected writes), the renewal of tokens, the ten minutes of a WhatsApp code, and a deletion proof that waits for a used confirmation judge a time from before their wait. The window is one lock wait. Decided and corrected: [part 6](#6-decision-77b-equal-times-and-waits-checked-and-corrected) |

## 6. Decision 77B: equal times and waits, checked and corrected

Two findings of the next independent review, and the four places that part 5 had left open, on `26493ff` (December 30, 2026). Each was reproduced on unchanged sources first. **All six were confirmed.** Two more waits of the same kind were found in the same code and corrected with them. No migration, address, error code, lifetime, business rule or package changed.

| Finding | On `26493ff` | Cause | Now | Tests |
|---|---|---|---|---|
| **C43.1-04** a removal taken for a move to another user pool | **Confirmed.** A method linked and removed at one instant was its own "next row", so an unused confirmation from before the removal added it to another account. The same after a removal and a new link at one instant, with another row | A move was told by equal times only. No rule in the database keeps `linked_at` and `unlinked_at` apart | The next row must also be **of another issuer**, which every move has: signing in refuses a second identity of the same issuer. A row is never its own successor | `identity-confirmations`, 6 cases, 3 fail before |
| **C43.1-05** a proof that stood, answered after a wait | **Confirmed.** While the same confirmation was being used in another session, the proof or the session ended, and the old proof was still answered as valid. Only the answer was wrong: the change itself judges again | Only a *new* proof was judged again after the wait | One clock read after the wait decides for both. The answer is the proof as it stood, never renewed | `identity-waits`, 2 of its cases fail before |
| **4.1** protected writes (`lockActive`) | **Confirmed.** A purchase was created in a session that had reached its 30 days while it waited | The end was compared with a time sent to PostgreSQL before the wait | A clock read after the lock | `session-waits`: directly, and by a purchase |
| **4.2** renewal of tokens | **Confirmed** for the idle and the absolute end. A session whose idle week had ended came back for another week; after the absolute end it got tokens that were already dead and a success. An expired session could also be marked and audited as `refresh_reuse` | As 4.1; new times also counted from before the wait | Judged and counted after the lock. Rotation, reuse detection and the absolute end are as before | `session-waits` |
| **4.3** the ten minutes of a WhatsApp code | **Confirmed** for all four purposes, behind the code itself and behind what is locked after it (account, number, session) | The clock was read before the code's lock, and not again | Judged after the code's lock and after the last one. A code that ended meanwhile answers `challenge_expired`, and its transaction leaves nothing | `session-waits` |
| **4.4** deletion proofs | **Confirmed**, for a proof that stood **and** for a new one, which 77A had corrected only for changes of methods: a proof was noted in an ended session, or from a confirmation that was too old by then | Nothing was judged after the wait for the confirmation | As C43.1-05 | `identity-waits` |
| *Found with 4.4:* a deletion request behind one of another session that then fails | **Confirmed.** It was recorded although its proof or its session had ended | The insert can wait at the one open request per account | What allows it is asked again after the insert | `identity-waits` |
| *Found with 4.1:* giving up a number | **Confirmed**; it was in part 4 as open | The age of the sign-in was judged before the waits | Judged again after them | `session-waits` |

**Which protected writes were affected.** Every caller of `lockActive`: purchases and their settlement, claims, outage claims and their review, returns, rewards and complaints, staff and invitations, programs, retailer and shop settings, contact email, devices and preferences, platform administration, verifying and giving up a number. All ask one question, whether the session may still write, and the lock is the moment it is asked; so one correction serves them all. Starting a shift, changing methods, proofs and deletion requests use `lockActiveForChange`, correct since 77A. Only what rests on a *recent* authentication is asked again after later waits. An access token that runs out while a write waits stops nothing, as before.

**Tests.** `session-waits` is new; `identity-waits` and `identity-confirmations` grew. 107 cases, 31 of them fail on the sources of `26493ff`. The waits are real locks on PostgreSQL and the clock is set, at the limit and a millisecond beside it.

**Limits, still open:**

| What | Meaning |
|---|---|
| A write that waits **after** its session lock, for a sale or a reward | It was authorized at that lock, and the session cannot be revoked until it ends. Its 30 days may run out in that wait |
| Removed and linked again **in another pool within one millisecond**, by a provider whose clock is ahead | Cannot be told from a move. The rows hold only times; a stored link from one row to the next would need a migration. It takes two finished requests within that millisecond, and an unused confirmation of the person's own |
| Other limits of time, read in the code and **not reproduced**: a retailer's contact-email code, and accepting an invitation | They read the clock before they wait for a row. Outside this assignment, not changed. An owner decision, if wanted |
| Everything under *Limits* in part 5, except its last row | Unchanged |
