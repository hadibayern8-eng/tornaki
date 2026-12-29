# Architecture of the deletion request

How it works today, and a proposal for C4.2. **Parts 3 to 8 are PROPOSED AND NOT AUTHORIZED.** Back to the [record](README.md).

## 1. What a deletion request is

| Step | Exists | Part of C4.2 |
|---|---|---|
| **Recording** the customer's request | Yes | **Yes, only this** |
| Approving and processing it | No | No |
| Deleting or anonymizing data | No | No |
| Keeping what the law requires | No approved periods | No |

## 2. Today

`GET` and `POST /v1/me/deletion-request`, in [`deletion.service.ts`](../../../../apps/api/src/privacy/deletion.service.ts) and the table `deletion_requests` (migration `0013`).

| Topic | Behaviour | Source |
|---|---|---|
| Reading the status | Needs a session, no recent sign-in and no limit | Code, P01, P04 |
| Sending | At most ten a day, repeats included; then a sign-in of the last ten minutes, by the server's clock; then the record | Code, P04, P10 |
| One request | At most one open request for an account; a second one receives the first | Database rule, P02 |
| Same request twice | One key, one record, the same answer, **while the sign-in is recent** | Tests, P01 |
| Session ended | Nothing is recorded; everything is taken back | P03 |
| In one transaction | Key, session check, request, notice in the outbox, audit record | Code, P02 |
| Pending rewards, reports, outage claims | Counted, shown, stored with the request. They never block it | Code, tests |
| Afterwards | Signed in, everything usable. A notice arrives. Nothing is deleted | Observed |
| State | *received*. *withdrawn* exists in the table, and nothing sets it | Code |
| Renewed session | Keeps its sign-in time: a renewal is not a proof | P05 |

**Tests today:** one joint test on the server, several of the app's state and pages, two Maestro journeys. Missing: simultaneous requests, a session that ends in between, a known key after ten minutes. The checks P01 to P03 filled this once, by hand; they are not in the suite.

**One noted difference, no change proposed:** too old a sign-in answers 403 here and 401 for methods and numbers (C4-F03).

## 3. The proposed proof

> A customer who is signed in confirms with a method **already linked to this account**. The server notes on the running session: confirmed for the deletion request, when, with which method. Within ten minutes the deletion request may use this note once.

```mermaid
flowchart TD
  A[Delete account] --> B{Request recorded?}
  B -- yes --> R[Request received]
  B -- no --> C{Signed in or confirmed<br/>in the last ten minutes?}
  C -- no --> V[Verify it's you]
  V -- confirmed --> S[Submit deletion request?]
  C -- yes --> S
  S -- Submit request --> D{Server checks again}
  D -- too old --> V
  D -- recorded --> R
  D -- no answer --> Q[Read the status]
  Q --> B
```

### Security rules

| Topic | Proposed rule |
|---|---|
| Customer | The proof belongs to the session's own account. WhatsApp: the server looks up the linked sign-in number and shows it masked; the app sends no number. Provider: the credential must be one of the account's active methods, by issuer and subject, never by email address |
| Session | Kept on the session row. Another device needs its own proof |
| Purpose | Its own two values, read by the deletion request only. The sign-in time is never touched, so linking, removing and releasing stay closed |
| Expiry | Ten minutes, by the server's clock. For a provider the time counts from the moment **it** authenticated the customer, so presenting an old credential again never extends it |
| Used once | Cleared in the same transaction that records the request |
| Something fails | The transaction is taken back as a whole; the proof stands until it expires |
| Repeated or simultaneous | The first one records; later ones receive the same request. The rule of one open request stays the last guard |
| Renewed session | The same session: the proof stays, and is not extended |
| Sign-out, ended session, other account | The proof is gone with the session |
| Method removed meanwhile | The proof no longer counts: the request checks that the method is still linked. If it was the session's own method, the session ends too, as today |
| Interrupted | An unused code expires after ten minutes. The app keeps no code |
| Codes | The rules of [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md): six digits, ten minutes, five attempts, another code after 60 seconds, a keyed digest instead of the code. Tied to purpose, account and session |
| Limits | The limits of [0008](../../../decisions/0008-abuse-rate-limits.md) for sending and trying; one more for provider proofs of an account. Their numbers are set in 0008 when built |
| Wrong account | One answer, whether the other account exists or not. Nothing is opened or created |
| Audit | Proof given, proof refused, and with the request which kind of proof was used. Never a code, a credential or a full number |
| Least data | Two values: when, and which linked method. No new personal data |

**Is ten minutes still enough?** Yes. It counts when the request is sent, not when the page is opened. If it ends on the way, the server refuses, the app reads the status, and only when nothing is recorded leads to *Verify it's you* again. The customer then presses *Submit request* again; nothing is sent by itself.

**Order of locks,** as in [0017](../../../decisions/0017-checkout-transactions.md): the key of the operation, the linked method (shared), the session (for change), the deletion request. Removing a method takes the methods before the session as well, so the two cannot block each other.

**A side effect to know.** Codes to one number share one limit with signing in. A stranger who keeps asking for sign-in codes for that number can delay the proof by WhatsApp. This risk exists today for signing in. Another linked method is not affected.

## 4. The lost answer (C4-F11)

The request is recorded, the answer is lost, and ten minutes pass.

| | **A · The app reads the status first (recommended)** | B · The server answers a known key without a recent sign-in |
|---|---|---|
| App still open | Solved | Solved |
| App restarted, key forgotten | Solved | Not solved |
| Recorded from another device | Solved | Not solved |
| Daily limit reached | Solved: reading has no limit | Not solved, unless the order changes too |
| Change on the server | None | The order of a security check |
| Weaker for a new request | No | No, if done exactly right |

**Why A:** reading is already allowed to every session, and it answers the customer's real question, *was it recorded?* B covers one case of four. It can be added later as a second safety, and is not needed.

**The rule for the app:** after a lost answer, or a refusal for age or limit, read the status. If a request exists, show the receipt and forget the doubt. If none exists, offer the proof or the button again. If the status cannot be read either, keep the doubt and offer *Check request*, which only reads.

Opening a page, going back, reading again and proving identity never send a request.

**C4-F01** is solved by *Submit deletion?* with its own button. **C4-F02** by the proof. **C4-F13** by checking the whole status answer before showing it, as decision 54 (P05-20) requires.

## 5. API

| Address | Today | Proposed |
|---|---|---|
| `GET /v1/me/deletion-request` | Status, pending, recent or not | One more field: which kinds of method can confirm, and until when a proof counts. After a lost answer the app learns here that the proof stands |
| `POST /v1/me/deletion-request` | Records | Accepts a recent sign-in **or** the proof. Same body, same answer |
| `POST /v1/me/deletion-request/proof/phone` | — | Sends a code to the account's linked number. Answers with the masked number, expiry, and when another code may be sent |
| `POST /v1/me/deletion-request/proof/phone/verify` | — | Checks the code, notes the proof |
| `POST /v1/me/deletion-request/proof` | — | Checks a provider credential, notes the proof |

| Topic | |
|---|---|
| Who | The signed-in customer, for the own account; web sessions with their CSRF token as everywhere |
| Refusals, existing | Wrong, expired or locked code; too many; service unavailable; too old |
| Refusals, new | The method does not belong to this account; the account has no such method |
| Repeating | A new code replaces the open one. A repeated proof only sets the same note again. The request keeps its key |
| Older apps and the website | Unaffected: new addresses, one added field |
| Not reused | `POST /v1/auth/sessions` (opens sessions, creates accounts), `/v1/me/phone/challenges` (contact numbers), `/v1/me/identities` (linking) |

## 6. Database

**A migration is needed.** A code for this purpose cannot be stored: the table allows two purposes, and allows an account only with one of them (P09). Bending an existing purpose would let a contact number count as proof. The proof itself also needs a place.

Next free number: **`0019`**. No file was written.

| Table | Change | Purpose |
|---|---|---|
| `sessions` | Two empty values: when confirmed, and with which linked method | The proof. Both or none |
| `phone_challenges` | A third purpose; the session, set only for it | A code tied to purpose, account and session |

| Topic | |
|---|---|
| Rules in the database | The three purposes; the account set for two of them; the session set for the new one; the proof complete or absent |
| Keeping and cleaning | Nothing new: codes go after one day, ended sessions after 30 days ([`housekeeping.ts`](../../../../apps/worker/src/housekeeping.ts)). A code goes with its session |
| Existing data | Untouched. No filling in, no waiting on large tables: the table of codes holds about one day |
| Previous release on `0019` | Keeps working: it never writes the new purpose, and finds no such code as its own |
| Going back | Migrations only go forward ([0003](../../../decisions/0003-database-access-and-migrations.md)). The previous release is put back; the new values stay unused |
| Order | Migration, then the API, then the app |

## 7. Where the code would go

| Part | Place | Holds |
|---|---|---|
| Pages | `apps/mobile/src/deletion/` | One file for each of the four pages |
| Proof in the app | The same folder, without React | Method, code, waiting, refusals. Its state ends with the page |
| Sending and status | `customer-flow.ts` | What it holds today, with the rule of part 4. The proof is **not** added to it |
| Reading the answers | `packages/domain` | Two checks of whole answers |
| Proof on the server | `apps/api/src/identity/` | The only place that knows methods and codes |
| Recording | `apps/api/src/privacy/deletion.service.ts` | Asks for a valid proof and uses it up |
| Contracts and words | `packages/contracts`, `packages/i18n` | As usual |

`customer-flow.ts` has 1,427 lines. No other refactoring is part of this. **No new package, framework, service or infrastructure.**

## 8. Risks

| Risk | Answer |
|---|---|
| A later change lets the proof open something else | A test that every other sensitive action stays closed with a fresh proof |
| Real WhatsApp proof: Tornaki's own sender or Cognito's | Open until the Cognito proof of concept. The pages and the rule stay the same |
| Real providers confirm silently, or do not say when they last asked | [C42-D05](owner-decisions.md#c42-d05); refused when the time is missing or old |
| The second purpose of its kind arrives with C4.3 | Then a table of proofs may be better than more values on the session. Not built in advance |
| The proof is as strong as the phone | [Said openly](verification-options.md#7-what-a-proof-is-not) |

**Noted for C4.3, not investigated:** linking a method (`POST /v1/me/identities`) has no limit of its own on attempts.
