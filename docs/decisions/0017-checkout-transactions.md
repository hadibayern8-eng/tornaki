# 0017 · Checkout transactions, claims, settlement and outage receipts

- **Status:** Accepted; sections 4, 5 and 8 amended by [0018](0018-checkout-corrections.md) (December 20, 2026): competing outage claims, the receipt lock, submission recovery, paged lists, and POS parking set by the shop instead of the cashier
- **Date:** December 16, 2026
- **Decider:** Technical lead (implementation phase 04), within owner decision 41 (D1 to D5)
- **Context:** Phase 04 ([brief](../delivery/phases/04-checkout.md)) delivers the first transactional checkout: cashier purchase QR, shopper claim on mobile web, capped-offer checkout, park and resume, Confirm paid, void, finish without offer, long polling, receipt deduplication and outage receipt claims. The rules are in the [business flow](../product/business-flow.md#cashier-checkout) (*Cashier checkout*, *Customer signup and checkout*, *Promotional sale settlement*, *Platform outage at the till*) and the [checkout rules](../product/checkout-rules.md). The [readiness review](../delivery/phase-04-readiness.md#delegated-to-claude-settle-by-adr-in-phase-04-within-the-contracts) delegated these technical choices to this record and asked it to reconcile two contract wordings.

## Decision

### 1. Sale state machine

One row per purchase in `sales` (migration `0009_checkout`). `packages/domain/src/checkout/state.ts` decides transitions; the trigger `sales_progression_guard` enforces the same set in PostgreSQL.

| Status | Meaning | Allowed next |
|---|---|---|
| `issued` | A live purchase QR waits for its first scan (five minutes) | `editing`, `qr_expired`, `scanned`, `voided`, `issued` (a fresh QR replacing one whose issuing response was lost) |
| `editing` | **Edit** invalidated the QR; the entered values are kept | `issued`, `voided` |
| `qr_expired` | The first-scan window ended unscanned | `issued` (fresh QR from the stored details), `editing`, `voided` |
| `scanned` | First scan registered; a private pending claim is open | `parked`, `approved`, `claimed`, `expired`, `voided` |
| `parked` | A promotional sale set aside while the shopper signs in (the shop's POS can suspend the bill) | `scanned` (resume, or finish without offer), `approved`, `expired`, `voided` |
| `approved` | **Offer approved · awaiting payment**: slot held, credit provisional | `settled`, `voided` |
| `claimed` | Final: an ordinary claim recorded credit | — |
| `settled` | Final: Confirm paid settled a promotional sale; credit is usable | — |
| `voided` | Final: cancelled before settlement (payment failed or bill cancelled) | — |
| `expired` | Final: the pending claim's deadline passed, or an unapproved parked attempt ended | — |

Every update raises `version` by exactly one (the database refuses anything else) and a final sale never changes. The sale's identity, shop, cashier, creation key and purchase instant are immutable. **Closed without offer** is the offer outcome `offer_status = 'closed_without_offer'` on a sale that continues on the ordinary path, not a status. **Settlement pending** is a client state while a Confirm paid outcome is unknown; the server holds committed states only. Server time decides every deadline, not the sweep: a reader sees `qr_expired` or `expired` as soon as it passes (`effectiveStatus`), and a claim, resume or finish on a lapsed parked sale is refused even before the sweep writes it.

Commands (`commandOutcome`): Edit from `issued` or `qr_expired`; issue a QR from `editing`, `qr_expired` or `issued`; park only from `scanned` with an open offer and `pos_can_park`; resume from `parked`; Confirm paid only from `approved`; void from any non-final status; finish without offer while the offer is open and not approved. The cashier returns to the tiles (`releasesCashier`) after an ordinary first scan, when a sale is parked, and at any final state; a promotional sale keeps the cashier until it settles, is parked or is finished without the offer.

### 2. Data relationships

| Table | Holds | Key constraints |
|---|---|---|
| `sales` | Transaction ID, short reference, shop, issuing cashier, creation key, purchase instant and shop-local business date, validated `PurchaseInputs`, selection preview, offer and its outcome, receipt and till, parking, settlement and void facts | `(retailer_id, id)`; unique `(retailer_id, reference)`; unique `(issued_by, create_key)` (permanent); composite shop and offer keys |
| `qr_tokens` | SHA-256 digest of each issued token, first-scan deadline, scan or invalidation | unique digest; one live token per sale; one scanned token per sale |
| `pending_claims` | Private claim opened by the first scan (its own token digest), deadline, completion | one per sale and per token; unique digest |
| `claims` | The immutable shopper receipt | one per sale, per pending claim, per token; update and delete refused |
| `sale_credits` | The actual credited selection per program: version, quantity, inputs; `provisional`, `credited` (with its ledger entry and balance) or `cancelled` | primary key `(sale_id, program_id)`; one sale credit per ledger entry |
| `offers`, `offer_branch_allocations`, `offer_recipients` | Synthetic offers (D1): kind, value and currency, earns-loyalty flag, once-per-number, window, global ceiling and remainder, cashier limit; per-shop allocation; customer-specific recipients | remainders never negative or above allocation |
| `redemptions` | One per sale; the verified number (E.164) as `per_number_key` for once-per-number offers | one per sale; one approved or settled per offer and number |
| `receipt_groups`, `receipt_credits` | Credited receipt identities across online sales and outage claims | see section 8 |
| `outage_claims`, `outage_evidence` | Customer outage submissions, manager decisions, private proof | one live claim per customer and receipt identity; permanent `(customer_id, submit_key)` |
| `service_outages` | Recorded outage windows and restorations | see section 10 |
| `customer_notices` | Transactional in-app reward-ready notices | one per outbox event and per reward |

`ledger_entries.source_kind` gains `outage_claim` (an approved outage claim is its own originating transaction). No existing row changes.

### 3. Transaction boundaries

Each command is one PostgreSQL transaction that also writes its audit event and its operation record. No provider call runs inside any of them.

| Command | Commits together |
|---|---|
| Create sale (`POST /v1/shops/{shopId}/sales`) | Sale, first QR token digest, audit, operation. The shop must be the session's selected shift shop; `newPurchaseQr` entitlement and shop coverage are checked; the selection is computed now |
| Issue QR, Edit | Old live token invalidated, new token (issue) and sale update, in one transaction |
| First scan (`POST /v1/claims/scan`, anonymous) | Token scanned, pending claim, sale `scanned` |
| Ordinary claim | Receipt identity credit (when the sale has one), ledger entries per credited program at the purchase instant (enrollment, progress, reward once), `sale_credits` credited, sale `claimed`, pending claim completed, immutable claim, operation |
| Promotional approval | Offer eligibility from locked rows, global then branch decrements, redemption, provisional `sale_credits`, sale `approved`, pending claim completed, claim, operation. A refusal rolls everything back; the refusal code is then recorded on the sale for the cashier in a separate short transaction |
| Confirm paid | Receipt identity credit, redemption settled, ledger entries for each provisional credit at the purchase instant, credits `credited`, sale `settled` |
| Void | Live token invalidated, pending claim closed, slot released once, provisional credits cancelled, sale `voided` |
| Park, resume, finish without offer | Sale update |
| Outage submission | Claim and evidence row (bytes stored first; deleted again if the transaction fails) |
| Outage decision | Receipt identity credit, ledger entries at the purchase instant with the reviewing manager as actor, claim decided, evidence retention date |
| Sweeps (worker) | One sale per transaction: token invalidated or pending claim or parked attempt expired |

### 4. Lock order

The order extends [0006](0006-tenant-isolation.md) and the ST-07 corrections, and every checkout path takes locks in this order (skipping what it does not need):

1. The actor's role assignments, `FOR SHARE` (`AuthorizationService.requireShop` with the transaction).
2. The operation record (insert claim; its foreign key holds the user `FOR KEY SHARE`).
3. The session `FOR SHARE` and its user `FOR SHARE` (`lockActive`). No checkout command updates its session, so none needs `lockActiveForChange`; nothing holding a session waits for a stronger-than-share user lock.
4. The sale, `FOR UPDATE` (looked up first without a lock, to authorize).
5. The sale's QR token and pending claim, `FOR UPDATE`.
6. The offer row (global ceiling) `FOR UPDATE`, then the shop's allocation row `FOR UPDATE`.
7. The receipt group row (`receipt_credits_till_guard` trigger, `FOR UPDATE`).
8. The ledger: program `FOR SHARE`, then the customer's progress row ([0015](0015-historical-entitlement-and-ledger-integrity.md)).

Customers have no assignment rows, so a claim starts at step 2. A manager's outage decision takes the outage claim at step 4 instead of a sale. Worker sweeps take the sale with `FOR UPDATE SKIP LOCKED` first, then step 5, and never steps 6 to 8. Shared locks are never upgraded: every row a command will update is taken `FOR UPDATE` the first time. Session revocation and assignment revocation keep their order (assignment, then session), so they either commit first (the command is refused with 401 or 403) or wait for it.

### 5. Claim-first idempotency and replay

Every mutating checkout command carries an `Idempotency-Key` (8 to 128 of `A-Z a-z 0-9 - _`), stored in `idempotency_records` under `(actor, command, key)`, with a request hash binding the target (sale, pending claim or outage claim) and the body. Commands are named `checkout.*` (`apps/api/src/checkout/operations.ts`). The record is claimed (insert, `ON CONFLICT DO NOTHING`) before any effect and commits with the effects. The billing `withIdempotency` helper is not used and not changed.

**Reconciled wording (readiness review, section 4).**
- **Same key while the first request runs: wait, never "409 in progress".** The second request waits on the record's primary key until the first transaction ends, then replays it or claims the key (if the first rolled back). Checkout transactions are short and hold no network call, so the wait is bounded; one rule for every command keeps clients simple. This corrects [data and API: idempotent retries](../architecture/data-api.md#idempotent-retries-and-receipts).
- **What a replay returns depends on who asks.** Authorization (cashier and manager commands) and the session (all commands) are rechecked first, inside the transaction, so a replay never answers someone who may no longer act. Then:
  - *Cashier and manager commands* (create, Edit, issue QR, park, resume, finish without offer, Confirm paid, void, outage decision) return the **live committed state** of the sale or claim, read now. The cashier recovers what is true, not a stale copy. A replayed creation or QR issue never repeats the token (section 7).
  - *The shopper's claim* returns the **immutable receipt** stored in `claims`: the same transaction ID, programs, quantities and the balance each credit recorded when it committed (QR-04). The receipt is what the claim produced; it carries no authorization.
- **Same key, different request:** `idempotency_key_reused` (409), nothing changes.
- **A stale version** (`expectedVersion` ≠ the sale's) is `sale_version_conflict` (409) with the current committed sale. When Confirm paid and Void race, the sale lock serializes them and the second sees the new version: exactly one final outcome.

### 6. Replay retention and permanent uniqueness

Checkout replay records (`checkout.*`) are deleted by the worker's housekeeping **30 days** after creation. That covers the 24-hour pending claim, shift-close reconciliation and the 48-hour outage window with a wide margin. The records are not the only guard: a retry after deletion still cannot repeat an effect, because

- sale creation keeps its key permanently on the sale (`sales_create_key`): a late retry finds the purchase and replays it;
- outage submission keeps its key on the claim (`outage_claims_submit_key`);
- a claim is unique per sale, pending claim and token, and its customer always gets the stored receipt back;
- every other command needs the sale's current version, so a late retry is a version conflict;
- tokens, redemptions, receipt credits and ledger earnings carry their own unique keys.

**Shift-start and billing records are not deleted.** A shift start has no such permanent guard: deleting its record would let a delayed retry become a new `shift.started`. They stay kept, as before, until the owner sets a lifecycle policy for them (handover).

### 7. QR and pending-claim tokens and private links

- Tokens are 32 bytes from `crypto.randomBytes`, base64url, prefixed `tq_` (purchase QR) or `tp_` (pending claim). Operation keys are never tokens. Only SHA-256 digests are stored.
- A plaintext token exists in the response that issued it and on the holder's device. It is never written to an audit event, an idempotency record, an outbox payload or a log, and never appears in a URL path or query. Tests assert the audit and idempotency tables never contain a token.
- The QR encodes `https://<web>/c/#t=<token>`. The fragment is never sent to a server or in a `Referer`. The static `/c/` page picks the shopper's language and forwards to `/{locale}/claim/` keeping the fragment; the claim page posts the token in a JSON body, then removes the fragment from the address bar and history (`history.replaceState`). Claim pages send `Referrer-Policy: no-referrer` (meta) and load no third-party script; the site has no analytics.
- The pending token is kept in the scanning browser's `localStorage` (one entry, removed on completion or expiry), so the shopper can sign in or sign up and return without rescanning, as the business flow requires. This is the only storage of a checkout secret on the web; session tokens stay in HttpOnly cookies.
- **Lost issuing response.** A replayed creation or QR issue returns the sale without a token. The cashier app then issues a fresh QR on the same sale (`POST /v1/sales/{id}/qr`), which invalidates the unseen token in the same transaction and starts a new five-minute window. No token is stored to make a replay convenient.
- A second scan of a scanned QR answers `already_processed` unless the same browser presents the matching pending token (it reopens its own claim). A camera re-read by the signed-in claimant (`POST /v1/claims/lookup`) returns their receipt; anyone else gets the same `already_processed` body as a stranger.

### 8. Receipt identity and the optional till (D3, D5)

Identity: retailer, shop, the shop's local business date of the purchase, till (optional), receipt reference. References and tills are identifiers (`normalizeReceiptReference`, `normalizeTillId`): surrounding spaces ignored, Arabic-Indic and Extended Arabic-Indic digits mapped to 0-9 (one digit set per value), Latin letters upper-cased; leading zeros and separators kept; anything else refused, never stripped.

PostgreSQL treats NULLs as distinct in a plain unique index, so a nullable till could defeat uniqueness. Two mechanisms close it:
- `receipt_credits_identity_key` is `UNIQUE NULLS NOT DISTINCT (retailer, shop, date, reference, till)`: the same till, or two credits without a till, collide.
- The `receipt_credits_till_guard` trigger locks one `receipt_groups` row per (retailer, shop, date, reference) before every insert and refuses a credit without a till where one with a till exists, and the reverse (`receipt_credits_till_ambiguous`). Different tills with the same reference are both accepted.

An online sale credits its receipt at the claim (ordinary) or at Confirm paid (promotional); a duplicate or ambiguous receipt refuses the operation (`receipt_conflict`, `receipt_already_credited`, `receipt_till_ambiguous`) so the cashier can correct it or the manager reviews it. An outage approval with a duplicate is refused (the manager rejects the claim); an ambiguous till sends the claim to support (`needs_support`) with nothing credited. Pending competing outage claims are allowed; only one can be credited. Receipts are required (D5) for every capped offer, any other offer of US$25 or more, and every LBP offer (`receiptRequired`); no currency is converted.

### 9. Provisional credit

The ledger records usable progress and creates a reward in the same call (`recordEarning`). Calling it at approval would release credit before payment. So a promotional approval writes **`sale_credits` rows with status `provisional`** (program, version, quantity, inputs) and no ledger entry, progress or reward. **Confirm paid** calls `recordEarning` for each, with `occurredAt` = the original purchase instant, and marks them `credited` with the entry and balance. **Void** marks them `cancelled`; nothing needs reversing because nothing reached the ledger. An offer whose `earns_loyalty` is false credits nothing. This is the smallest change compatible with the accepted ledger: the ledger is unchanged apart from the `outage_claim` source kind, and the contract sentence "provisional ledger entries reversed" now reads "provisional credits cancelled" ([data and API](../architecture/data-api.md#checkout-transactions)). If the ledger refuses at Confirm paid (an unexpected historical refusal), the confirmation is refused with `credit_refused` and the sale stays approved for the manager's shift-close reconciliation.

### 10. Pending-claim deadlines, historical evaluation and outages

- **Pending claim deadline** (`pendingClaimDeadline`): the earlier of 24 hours after the first scan and the program end. With several programs, the claim stays open until the latest program end within the 24 hours, and a program whose end has passed is not credited by a claim completed after it. This applies the business rule per program; no eligibility rule is added.
- Every claim, Confirm paid and outage approval selects programs with `purchaseSelection` **at the original purchase instant**: the version then in force, historical entitlement then (`loadHistoricalEntitlement`), each program's own inputs. An `unresolved` history is never guessed: a claim is refused (`entitlement_unresolved`), an outage approval goes to support.
- **Outage window: gap and resolution.** The business flow measures the 48 hours from service restoration, but the repository had no record of outages. Phase 04 adds `service_outages` (start, restoration) and accepts a claim only for a purchase inside a recorded window, submitted after the restoration and before restoration + 48 hours (`outageSubmissionDeadline`). It is never measured from the purchase. Rows are created only by local fixtures in phase 04: **who declares an outage and its restoration in production (and whether per market) is an owner decision** recorded in the handover. No production endpoint creates them.
- **Post-expiry reward.** When an outage approval completes a program after it ended, the ledger creates the reward once. The worker turns its `loyalty.reward_earned` outbox event into one in-app `reward_ready` notice; the notice's commit is the confirmed delivery, and only then is `program_rewards.individual_collect_until` set to the same local time seven calendar days later in the program's zone (`postExpiryCollectionDeadline`). Phase 05 builds the collection journey that reads it.

### 11. Outage evidence (D4)

Proof of purchase reuses [0011](0011-verification-evidence-storage.md): the declared type must match the file signature (PDF, JPEG, PNG), 5 MB at most, opaque server key `outage/<retailer>/<uuid>`, quarantined, scanned by the configured scanner (local fake), a rejected file deleted from storage. It lives in its own table (`outage_evidence`), not in verification cases, so **platform verification reviewers never reach customer receipts**. Only a manager holding `outage_claim.review` at the claim's shop reads it (downloaded, `Content-Security-Policy: sandbox`, never cached), and each read is audited with identifiers only. `retain_until` is set 90 days after the claim closes (provisional); nothing deletes it, and claims sent to support are not closed. Audit, ledger and claim records stay separate from the raw file.

### 12. Notifications and long polling

The `sales_notify` trigger runs `pg_notify('sale_status', '<id>:<version>')` on every insert and update of `sales`, so the event is delivered only when the writing transaction commits and never on rollback, and no writer can forget it. Each API process holds **one dedicated listener connection** outside its bounded pool (`createListenerClient`; it counts against the connection budget of [0003](0003-database-access-and-migrations.md)). `GET /v1/sales/{id}/status?since=v` authorizes and reads; if the version passed `v` it answers at once; otherwise it subscribes, re-reads the committed version (closing the race), then waits up to **25 seconds** for a notification, a listener reconnect (all waiters are woken to re-read), the client closing the request, or the timeout. Every answer rechecks the session and the assignment and re-reads committed state. Waiting holds no pool connection and no transaction. At most 5,000 waiters per process; beyond that the poll answers at once and the client backs off. The payload carries no private data.

### 13. Rate limits (pilot defaults, [0008](0008-abuse-rate-limits.md))

| Rule | Limit |
|---|---|
| First scan and pending-claim read, per client address (resolved through the configured trusted proxies only) | 60 per 10 minutes |
| The same token digest | 20 per 10 minutes |
| Signed-in claim attempts per customer | 30 per 10 minutes and 200 per day |
| Outage submissions per customer | 10 per day |

The sign-in and verification limits are unchanged.

### 14. Worker

`apps/worker/src/checkout.ts`, every 5 seconds (`CHECKOUT_INTERVAL_MS`): QR expiry, pending-claim expiry, parking expiry and reward-ready notices. Candidates come from the partial deadline indexes; each is handled in its own transaction that takes the sale with `SKIP LOCKED`, rechecks committed state and the deadline, and writes. Sweeps never credit, allocate or release. The parking sweep selects only `parked` sales, so an approved sale awaiting payment is never voided by a timer.

### 15. Mobile dependencies (D2)

Versions, licences and reasons are in [0004](0004-testing-and-quality-tooling.md): `qrcode-generator` for the QR, and React Native Testing Library with the Jest Expo preset for component tests. No camera, deep-link or native build dependency.

The app gives every checkout request a deadline (15 seconds; 35 for the long poll) and aborts it when it passes. A passed deadline is an unknown outcome, handled like a lost answer.

## Alternatives considered

- **Answer 409 "in progress" for a same-key request still running.** Needs a second round trip and client retry logic for a transaction that finishes in milliseconds; waiting on the primary key is already how the shift start behaves.
- **Store the cashier's response body for replay.** It would freeze stale state and, for creation, the bearer token. Live re-reads after authorization are both fresher and safer.
- **Record provisional earnings in the ledger and reverse them on void.** Usable progress and rewards would exist before payment, and the ledger would need a "provisional" flag through every reader. Credits outside the ledger until settlement need no ledger change.
- **A plain unique index on receipts with a till default such as `''`.** It cannot express that a missing till conflicts with every till; the group lock can.
- **Measure the outage window from the purchase time.** Contradicts the business flow; refused.
- **Redis or WebSockets for wake-ups.** Not approved before the Scale stage ([0001](0001-technology-baseline.md)).

## Evidence

`apps/api/test/checkout.int.test.ts` (ordinary claims, QR-03, QR-04, selection, authorization, operation keys, receipts), `checkout-offers.int.test.ts` (QR-01, QR-02, parking and sweeps, D5, PRV-01, long poll), `outage.int.test.ts` (OUT-01), `checkout-races.int.test.ts` (staged races, revocation, refresh, listener reconnect), `checkout-api.int.test.ts` (two built API processes), `packages/db/test/checkout-schema.int.test.ts` (upgrade, invariants, DB-01), `packages/domain/test/checkout.test.ts`; browser and Android evidence in [status](../delivery/status.md#phase-04-evidence).

## Consequences

- [Data and API](../architecture/data-api.md) documents migration 0009, the checkout API and the corrected retry wording; [coding](../architecture/coding.md#idempotent-operations) the checkout operations; [security](../security/security-privacy.md) the token and evidence controls; [0008](0008-abuse-rate-limits.md) the limits; [0001](0001-technology-baseline.md#unresolved) the retention decision.
- Readiness requires `0009_checkout`. The phase 03 release runs on 0009 (all additions; it writes no checkout table).
- Open owner decisions: the production outage declaration process; shift-start and billing replay retention; an LBP receipt threshold (D5).
