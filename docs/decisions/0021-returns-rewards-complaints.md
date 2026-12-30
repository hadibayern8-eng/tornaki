# 0021 · Returns, corrections, reward collection, complaints, wallet and deletion intake

- **Status:** Accepted (phase 05, owner decision 51); amended by owner decision 52 (first corrective pass: P05-05 to P05-13, P05-R01 to P05-R03; business-flow revision R24)
- **Date:** December 22, 2026
- **Decider:** Technical lead, within owner decision 51 (P05-D1 to P05-D16, interpretations I1 to I9, findings P05-01 to P05-04)
- **Context:** [Phase 05 brief](../delivery/phases/05-rewards.md); business flow [Returns and reward eligibility](../product/business-flow.md#returns-and-reward-eligibility), [Completion, collection, and history](../product/business-flow.md#completion-collection-and-history), [Refused reward and support](../product/business-flow.md#refused-reward-and-support) and revision R23; [phase 05 readiness](../delivery/phase-05-readiness.md). Builds on [0014](0014-programs-and-loyalty-ledger.md), [0015](0015-historical-entitlement-and-ledger-integrity.md), [0017](0017-checkout-transactions.md) and [0006](0006-tenant-isolation.md).

## 1. Module boundaries

One API and one worker, as before. No service, store, broker or dependency is added.

| Module | Owns | Never does |
|---|---|---|
| `packages/domain/src/rewards/` | Pure rules: return and correction arithmetic, reward states, collection deadline, QR deadline (D8), upheld pickup window (D9), complaint deadlines and ownership (I3, I4, D10), short-code format | Read the database |
| `apps/api/src/loyalty/ledger.ts` | The only writer of ledger entries and progress. New: `applyPurchaseDelta` (a purchase-linked reversal or adjustment under the original version) and the pause and resume of a reward inside the entry's transaction | Decide how much to reverse |
| `apps/api/src/returns/` | Purchase lookup for returns, returns, corrections, compensating corrections of a return, post-collection review cases | Update a final sale or outage claim |
| `apps/api/src/rewards/` | Short codes, collection attempts, collection QRs, confirmation, handover reports and their review | Write the ledger |
| `apps/api/src/complaints/` | Filing, manager responses and decisions, escalation, support handling, pickup windows | Touch outage receipts or R19 |
| `apps/api/src/wallet/` | Read models: customer wallet, reward detail, history, notices; manager shop history | Write anything but staff-read audit events |
| `apps/api/src/privacy/` | Staff-read audit helper; deletion intake | Delete, anonymize, disable or sign out anyone |
| `apps/worker/src/rewards.ts` | Complaint escalation and takeover sweeps, attempt tidying, notice delivery for the new kinds | Credit, collect or extend anything beyond the rules |

## 2. Data model (migration `0013_returns_rewards_complaints`)

Forward-only and additive. 0001 to 0012 are untouched.

- **`purchase_credits`**: one row per credited purchase and program, created when the purchase is first returned or corrected. It holds the earn entry, the original inputs (copied from that entry's own `earning_inputs`, never reconstructed), the cumulative corrected inputs (what was actually bought), the cumulative returned inputs and the quantity the purchase now credits. A purchase is a final sale (`claimed` or `settled`) or an approved outage claim. Checks: non-negative quantities and inputs; returned never above corrected.
- **`purchase_changes`** and **`purchase_change_lines`**: append-only records of every return, correction and compensating correction of a return, including ones with zero loyalty impact. A change has a mandatory reason, its actor, its POS return reference (D3), a permanent operation key, the redemption it relates to (D4) and, for a compensating record, the return it corrects. A line holds one program's input deltas, the quantity before and after, its ledger entry (none when nothing changed) and its outcome (`recalculated`, `unchanged`, `program_ended`) and reward effect.
- **Ledger:** `source_kind` gains `return`. A decrease is a `reversal` linked to the purchase's earn entry; an increase is an `adjustment`; both carry the change as `source_ref` and the earn entry's program version.
- **`program_rewards`**: `status` gains `paused` and `collected` (`earned` keeps meaning available, so the 0012 release reads it unchanged); `paused_at`, `collected_at`, `collected_shop_id`, `collected_attempt_id`. A trigger refuses any change to a collected reward and any shortening of `individual_collect_until`. Expiry is derived from the clock, never stored.
- **`reward_codes`**: one short code per issuance, HMAC-SHA-256 digest only, ten minutes, superseded by the next one; unique per retailer among live codes.
- **`reward_collection_attempts`** and **`reward_collection_qrs`**: section 5.
- **`reward_cases`**: `post_collection_return` (D6) and `unconfirmed_handover` (D7) cases, one open case per kind and subject, resolution set once.
- **`reward_complaints`** and **`complaint_actions`**: section 6. Actions are append-only.
- **`customer_notices`**: new kinds; the subject (reward, complaint, change, case or deletion request) is named, and `reward_ready` stays unique per reward.
- **`deletion_requests`**: section 9.
- **`platform_staff_assignments.role`** gains `support_agent`.
- **Migration `0014_phase05_corrections` (decision 52):** review-case outcome `reward_paused`, and reviews left open on paused rewards by the 0013 release ended at the pause (one audit event each); two guards for D4 (`reward_collection_customer_only`: an attempt is confirmed only by its reward's customer, never by its cashier; `program_rewards_customer_confirmation`: a reward becomes collected only from `earned`, through an attempt its customer confirmed at the collecting shop); `purchase_changes.pos_date_basis` (`pos_refund` from now on; NULL on 0013 rows, whose date is the recording date); partial indexes for the paged queues and `reward_complaints_reward_idx` for a reward's latest complaint.
- **`audit_events`**: append-only (update, delete and truncate refused by the existing `append_only_guard`) and indexed by subject for staff-read queries.

## 3. Return and correction arithmetic (P05-01, D1, D3 to D5, I1, I8)

For each credited program of a purchase, with the earning rule of the **earn entry's own published version**:

```
remaining inputs  = corrected inputs − returned inputs          (per field, exact integers)
target quantity   = earnedUnits(rule, remaining) when it earns, else 0
ledger delta      = target quantity − quantity the purchase credits now
```

Fields per template: item stamp card `itemCount`; visit card `transactionSpendMinor` with its currency (one transaction fact, shared by every visit card of the purchase); spend target `spendMinor` with its currency. Amounts are minor units of the program's own currency; nothing converts. Rounding is the program's own: whole earning units for points, the inclusive minimum for visits, `stampsPerItem` for stamps.

Worked example (spend target, 1 point per whole USD 1.00): original 12.99 earns 12. A return of 0.50 leaves 12.49, still 12: the return is recorded with zero impact. A second return of 0.50 leaves 11.99, 11: one point is reversed. A correction from 2 to 3 items credits +1 stamp; a later full return of 3 items reverses 3. A return that would take any field below zero is refused (`return_exceeds_purchase`), with nothing written.

- **Programs already ended (D1):** a return is recorded against the purchase and its inputs, but the program is not recalculated (`program_ended`): closed history, rewards and approved exceptional windows (post-expiry outage credit, upheld complaints) are untouched.
- **Corrections (D5):** the manager restates the purchase's actual inputs; the server computes the difference as above. Allowed only while every program it changes is open. Increases and decreases are both possible; no free-form balance change exists.
- **Compensating correction of a return:** a mistaken return is corrected by restating what that return actually took back (zero undoes it). It is a new record linked to the return; the return and its ledger entries stay. In an ended program it changes the recorded inputs only.
- **Evidence (D3):** a reason always; a POS return reference whenever the purchase carries a receipt reference (every outage claim does). No receipt photograph.
- **Promotional purchases (D4):** the offer slot and the once-per-number use stay consumed; the change records the redemption.
- **Missing inputs:** an earn entry whose `earning_inputs` lacks the facts its template reads (only pre-0007 local data) is refused (`original_inputs_unavailable`); nothing is guessed.

**Return policy (I2).** After a decrease in an open program, if the balance falls below the threshold and the reward is available: `honor_until_deadline` keeps it; `pause_until_requalified` pauses it, cancels any live collection attempt and ends an open unconfirmed-handover review (`review_closed`, `reward_paused`; the case resolved `reward_paused`, a `review_resolved` notice, a `reward.handover_review_ended` audit event; report and history kept). Requalification makes the reward available again but never revives that review or its QR: a new collection starts with a new code (decision 52, P05-05). Any later entry that brings the balance back to the threshold before the program ends resumes it, in that entry's transaction. One reward per customer and program remains (`completed_at` is set once). A paused reward at its deadline expires.

**After collection (D6).** If the reward was collected and a decrease takes the balance below the threshold, one `post_collection_return` case opens, linked to the change and the reward. The manager records `kept_by_customer`, `settled_at_till` or `other`, with a reason; the customer sees it. Nothing else follows: no negative balance, penalty or block.

## 4. Lock order and transaction boundaries

Every command is one transaction with its audit events, operation record and outbox events; no network call inside.

```
actor's assignments FOR SHARE (or platform staff rows) → operation claim (idempotency_records)
→ session FOR SHARE
→ purchase: sale or outage claim FOR NO KEY UPDATE         (returns and corrections)
→ purchase_credits rows FOR UPDATE, by program_id
→ per program, by program_id: program FOR SHARE → progress FOR UPDATE → reward FOR UPDATE
→ collection attempts and QRs of that reward FOR UPDATE → review case insert
```

**Time after the locks (decision 52, P05-06).** Every command reads the injected clock only after it holds every lock that decides it (for returns and corrections: the purchase, its credits, and each program and progress row in `program_id` order), and decides expiry, deadlines and ownership with that instant. A wait for a lock therefore never lets a late confirmation, verification, QR, report, answer, filing, response, decision or escalation through, nor dates a notice earlier than its delivery. A committed operation is recognized before any deadline check, so it replays after expiry.

**Short-code verification (decision 53, P05-17).** A code row can be locked by another transaction without the reward (verification and replacement both reach it), so verification holds the reward, then the code row, then the reward's live attempts, and only then reads the clock: a wait on any of them never extends the code's life (exactly at `expires_at` the code is expired). The order is unchanged (reward → code → attempts), so no new deadlock arises; a replay of a committed verification is answered before any code lock. Code issuance also reads the clock before superseding the code row, but a wait there can only shorten the new code's life (never beyond the reward's deadline): no equivalent defect, unchanged.

Collection, complaint and case commands start at the reward (or at the complaint, then its reward). Nothing that holds a later row waits for an earlier one: collection never locks progress (the reward's status already carries the pause), and the earning path (progress, then reward) follows the same order. The purchase lock serializes every mutation of one purchase, so cumulative totals are read and written under it; programs are always taken in `program_id` order.

## 5. Collection state machine (P05-02, D7, D8)

Eligibility is the reward's: status `earned` (available), not expired (`now < deadline`), at a participating shop of its program, by an assigned cashier or manager. Billing state is not a condition: approved collection-only access survives freezes and expiry (I6); a delayed worker cannot widen it because every deadline is stored or derived from the clock.

```
                 verify code                 issue QR                 customer confirms
   (available) ───────────────▶ reserved ───────────────▶ qr_issued ───────────────────▶ confirmed  (reward collected)
                                   │  ▲ reissue (same attempt)  │
                     cancel/expire │  └─────────────────────────┤ QR lapsed unscanned → expired (reward released)
                                   ▼                            │ cashier reports handover
                         cancelled / expired                    ▼
                                                        handover_review ──▶ review_closed
                                                (customer confirms → confirmed; customer says "not received",
                                                 manager releases, or a return pauses it → reward available again)
```

- **One active attempt per reward** (partial unique index over `reserved`, `qr_issued`, `handover_review`), so two cashiers, shops or devices cannot both hold it. An active attempt whose window has passed is expired under the reward lock before any new one is created.
- **Reservation:** verifying the code holds the reward for 10 minutes for that cashier and shop; the cashier sees the exact reward.
- **QR:** 32 random bytes, `tc_` prefix, SHA-256 digest only, link `/r/#t=<token>` (the fragment never reaches a server). Valid until the earlier of five minutes after issue and the collection deadline (D8); none is issued at or after the deadline; the screen shows the server's `expiresAt` against the server's clock. Reissue invalidates the previous QR. An expired, unscanned QR releases the reservation; the cashier may reissue on the same attempt while the reward is still available and before the deadline, if no other attempt holds it.
- **Confirmation:** by the reward's own customer, signed in, with an Idempotency-Key, under the reward lock, valid strictly before `expiresAt` by the transaction's clock. It records the collection once (unique attempt per reward in `collected`, the reward's `collected_*` columns, the guard trigger). A retry by the same customer returns the committed result; anyone else gets the same answer as an unknown code. The cashier cannot mark a reward collected.
- **Customer-only confirmation (decision 52, D4):** only the reward's customer confirms, through the QR or the answer to a handover review; no cashier, manager, owner, support agent or administrator command records a collection, and the database refuses any other path (migration 0014). A paused or expired reward is never collected, whatever path.
- **The answer names its review (P05-07):** `POST /v1/me/rewards/{id}/handover` carries `reviewId`, the review the reward record showed (`handover.reviewId`). The answer locks the reward, then that review's attempt, then the case, and resolves that review only. The same answer to a review already resolved returns the committed result (`replayed: true`), under its key or another; a different answer, or an answer to a review a manager, a pause or the deadline closed, is `handover_review_closed` with the outcome; a review of another reward or customer is `handover_review_not_found`. A newer review is never touched by an older request.
- **Unconfirmed handover:** the cashier may report "handed over, not confirmed" on an attempt with a live or just-expired QR. That opens an `unconfirmed_handover` case and keeps the attempt in `handover_review`, which blocks other attempts (no double handover). It never marks the reward collected. It ends when the customer confirms receipt in the app (collected), says it was not received (released; the denial is recorded and the customer keeps every complaint right), the manager releases it with a reason, or the reward pauses or expires. **No manager power to record collection exists**: that needs an owner decision (handover, outstanding decisions). The hold never outlives the reward's deadline and the customer can always end it, so the case cannot remove an entitlement indefinitely.
- **Races:** two verifications (one active attempt; the second gets `reward_reserved`); reissue against confirmation (both lock the reward; whichever commits first wins, the other sees it); confirmation against expiry (the commit instant decides); return or correction against collection (return first: pause applies or the reward stays available under honor; collection first: the return opens a review case); complaint against collection (a complaint on a collected reward is refused); handover report against confirmation (confirmation wins if first; a report on a confirmed attempt is refused); a lost confirmation answer is recovered by the same key.

## 6. Complaint lifecycle (D9 to D13, I3 to I5, I7)

```
filed (owner: shop manager, first response due filed + 24 h)
  ├─ manager responds (substantive text) before the due instant → investigating
  ├─ due instant passes without a response → escalated to support (automatic; recorded due and actual times)
  ├─ customer escalates while unresolved → support
  ├─ the retailer's subscription actually expires → support at the coverage end (takeover)
  ├─ upheld (manager or support, reason) → pickup notice → window
  └─ rejected by manager (reason) → customer may escalate until the later of rejection notice + 7 days
                                    and the reward's deadline → support upholds or rejects (final)
```

- **Ownership is derived from the clock** (`complaintOwner` in the domain): support when escalated, when the first-response deadline passed without a response, or when the retailer's coverage ended (effective state `ended`, or a stale stored state whose paid-through passed with cancellation scheduled). A freeze or a lapse without cancellation is not expiry: the manager keeps the case and the 24-hour timer runs unchanged (I3). Manager commands check ownership inside their transaction, so a late sweep never lets a manager act after takeover or delays escalation; the sweep only records what the clock already decided.
- **Filing:** text only (D11), by the reward's customer, before its deadline, while the reward is not collected; one open complaint per reward; rate-limited.
- **First response:** a manager-authored message; no automatic acknowledgement counts. Valid strictly before `filed_at + 24 h`, weekends and holidays included (I4).
- **Upheld (D9):** the pickup notice is delivered by the worker; its commit is the confirmed notification. The reward's individual deadline becomes the later of its existing deadline and seven calendar days from the notice in the program's zone (same wall-clock time; never shortened; earlier individual extensions kept). The reward becomes available if it was paused. Only that customer's reward changes.
- **Rejected (D10):** the customer may escalate until the later of seven calendar days from the rejection notice and the reward's deadline. Support's decision is final.
- **Support (D13):** a new `support_agent` platform role, MFA, with `support.complaints.read` and `support.complaints.decide` only: queue, case, notes and pickup coordination notes, uphold or reject with a reason, history. Conflict of interest refused. No finance, verification, moderation or staff powers. The Support Supervisor and outage receipts stay deferred.

## 7. Idempotency and replay

Every mutating route takes an Idempotency-Key and uses the claim-first `claimOperation` (0017). Returns and corrections also keep a **permanent** key per actor in `purchase_changes`, so a retry after the replay record is gone never records a second change. **Short codes (decision 52, P05-11):** `POST /v1/me/rewards/{id}/code` takes an Idempotency-Key, one per deliberate request. A new key replaces the live code; the same key (a retry after a lost answer) changes nothing and, since only the keyed digest is stored, answers `code: null, recovered: true` with whether that code is still live; the customer then asks for a new code deliberately. A delayed or repeated request never invalidates a newer code. Verification reads the code again under the reward lock (`FOR UPDATE`) and spends it once, so a code replaced or verified meanwhile is refused. The operation record holds the code's ID only.

A **POS return reference** is unique per retailer, shop, **the refund's own POS business date** (decision 52, D5; entered with the reference, default the shop's business date, never before the purchase or after today) and till (the receipt identity scope of 0017): the same refund under another key is refused (`pos_return_already_recorded`); two genuinely separate equal returns carry different references or, without a receipt, different keys. Confirmations, complaints, escalations and decisions replay their committed result; a changed body under the same key is `idempotency_key_reused`.

**Clients (decision 53, P05-15 and P05-16).** A client captures a command, when first sent, as one immutable operation: its key, method, path and body, and the reward, shop, complaint, review and answer it names. The app keeps one per slot (`code`, `handover` and `complaint` per reward, `escalate` per complaint, `deletion`), in memory for the signed-in session only; the web keeps one `PendingOperation` per reward for a handover answer and per complaint for a decision. While its outcome is unknown (lost or late answer, timeout, reset, any 5xx, an answer that is not this command's), only that exact request can be sent in its slot, on any later visit; the form or review shown is never used to rebuild it, and a contradictory command waits. An answer is checked before it ends the operation (`packages/domain/src/rewards/answers.ts`), and shows on the screen and visit it belongs to without overwriting a newer command's state. Nothing new is stored on the device: no complaint text, code or token.

**Clients (decision 54, P05-19 to P05-21).** *Manager returns (web).* The return, correction or return correction is one `ChangeRequest` (shop, purchase, command, the return corrected, path, body) under one key. From the moment it is sent until a definite answer, it is the only change the screen can send: the tabs (including the one already selected), **Correct this return**, the form fields, the search and the shop selector are disabled, opening another purchase is refused, and **Try again** sends that request as it is, whatever the form shows; leaving the page asks first (`beforeunload`), because the operation lives in the page only and nothing about the purchase is stored in the browser. The answer is checked against the request's own purchase and command, and shown only over that purchase. A definite result ends it; the next deliberate change, even of the same value, has a new key. The duplicate guard is the key, not the POS refund reference, so a purchase without a receipt is protected too. *Shop changes (decision 55, P05-22).* A manager of several shops may change shop only when no change is on its way or unresolved, and the handler refuses it otherwise. A change of shop starts the screen again: the purchase, search results, search fields, form (amounts, reason, POS reference, refund date, till, full return, the return being corrected) and messages are cleared, and the new shop's history is read. One latest-read counter orders the screen's reads, as `usePagedList` does: a change of shop and each search or purchase read supersede the earlier ones, and an answer to a superseded read, or one arriving after the screen was left, is dropped. A request is built only for the purchase read for the shop now selected. The API's shop authorization and purchase-shop check are unchanged. *Recovery after the page (decision 55, D4).* Keeping an unresolved change across a reload, a closed tab or a new session is not built and is a [production release blocker](../delivery/release-readiness.md#production-release-blockers). *Record order (app).* Each record on screen (`reward:<id>`, `complaint:<id>`, the deletion status) keeps the send order of the request that produced it, and an answer to an earlier request never replaces it. A command's answer replaces the record only if no read of it started after the command was last sent; otherwise the record is read again, so a late answer never undoes a newer read (for example a support decision seen after reopening a complaint), and the operation is still resolved. A filed report opens its complaint only from its own form, and the complaint is read afresh. A delayed short code is still shown on its reward (it cannot be shown later), but not while the screen shows the reward as no longer available, and a reward read that is not available clears any code shown.

## 8. Deadlines

Server time is authoritative and windows are half-open, evaluated at the protected transition after the locks (section 4). A reward's deadline is the later of its program's end and its individual deadline. Calendar days are counted in the program's published zone (`addLocalDays`, the same wall-clock time, seconds carried). Elapsed hours are exact milliseconds.

## 9. Privacy, audit and deletion intake

- **Minimal disclosure (D12):** retailer staff get case, purchase and reward references, times, shop and operational facts; never a customer name, phone or other account data. The cashier sees only the reward. Support sees a masked phone (`+961 ••• •• 34`) on the case.
- **Staff-read audit (AUD-01):** every staff read of a customer-linked record (return lookup and detail, shop history, case, complaint, support queue and case) writes one `staff_read.*` event with the actor, shop or retailer, record ID and kind; never content, codes or tokens. A page of a list writes one event naming the records it showed (`recordIds`), never one row per record (decision 52, P05-08).
- **Audit integrity (AUD-02):** update, delete and truncate on `audit_events` are refused by trigger.
- **Short codes and tokens:** never logged, audited or stored in clear; verification attempts are rate-limited per cashier and per shop; a wrong code, a foreign retailer's code and an expired code get one answer.
- **Deletion intake (D15):** signed in, recently authenticated (the linking rule) or with the single-use proof of [0005, section 9](0005-identity-sessions-and-phone-verification.md) (decision 75), shown pending rewards and open complaints, explicit confirmation, one open request per user, an acknowledgement and status. Nothing is deleted, anonymized, disabled or signed out; processing waits for legal retention rules (D16).
- **Recording a request (decision 75):** one transaction, in this order: the operation key, the linked methods, the session, the request. It uses the proof up, writes the request with the time of the authentication it rests on (`verified_at`), the audit event and the notice. A repeated key gets the recorded answer. If a request is already open, any other key gets that request's receipt and nothing new is recorded, also when the sign-in is no longer recent. The pending counts come from one question whatever the number of rewards.

## 10. Notices and worker recovery

Notices are transactional and in-app (I7): reward ready, return recorded, complaint response, escalation, resolution, pickup available, handover reported, review resolved, deletion received. Each comes from an outbox event and is unique per event. The worker's sweeps are repeatable by any number of workers (`FOR UPDATE SKIP LOCKED`, conditional updates): escalation, takeover, attempt tidying, notice delivery. Each sweep transaction reads the clock after its row locks: a notice is dated when its delivery commits, and the pickup and escalation windows run from that instant (decision 52, P05-06). A stopped worker delays notices only; it never delays escalation (derived ownership), extends a collection window or removes a right.

## 11. Migration compatibility and deployment

- Run 0013 before the new API and worker. `REQUIRED_SCHEMA_VERSION` becomes `0013_returns_rewards_complaints`.
- The 0012 release runs on 0013: new columns are nullable or defaulted; `earned` still means available; it writes no new table. It does not know `paused` or `collected` rewards and would offer neither, so **roll forward, not back**, once any return or collection is recorded.
- The audit guard refuses the application's own updates of `audit_events`; none exist (checked by search).

- **0014 (decision 52):** run before the corrected API and worker (`REQUIRED_SCHEMA_VERSION` = `0014_phase05_corrections`). The 0013 release runs on 0014: no column it writes became required; its POS refunds get a NULL basis (recording-date semantics, as before); its collections are confirmed by the customer, so the new guards accept them. The corrected clients need the corrected API (`reviewId`, the code key, paged lists); an earlier client meets `400 invalid_request` for a handover answer without `reviewId` rather than resolving another review. Roll forward.

## 12. Complete lists (decision 52, P05-08, P05-12)

Every phase 05 list is a keyset page (`limit` 1 to 50, default 20) with the phase 04 cursor: the ID of the last record shown, checked within the list's own scope (shop, customer, platform), so a foreign or unknown cursor is `400 invalid_request`; ordered by an immutable time and the ID. Manager complaints have five views derived from the clock as the commands derive ownership (`actionable` oldest first, `support`, `rejected` while escalation remains, `appeal_ended`, `resolved`); an expired appeal leaves the actionable work without anyone closing it. Support: `open` (owned by support by the clock, across retailers, oldest first) and `resolved`. Cases: `open`, `resolved`. Customer: wallet (programs newest first, each with its reward, open review and latest complaint), complaints, notices, history. Each page is one query (plus the cursor check and, for staff lists, the retailer coverage and one audit event), whatever its size: no per-record reads.

**Decision 53 (P05-14, P05-18).** Each phase 05 cursor now names its list, view and order (`<list>.<id>`; [data and API: Phase 05 lists](../architecture/data-api.md#paged-lists)): a cursor of another view (for example a resolved list's cursor in the oldest-first actionable view, which skipped actionable complaints filed before its anchor) or another list type is refused. The anchor is still checked within the list's scope and still continues the list after a status change. Histories merge their sources with `limit + 1` rows each (a single-source history used to stop after its first page) and anchor on the last record's kind and ID, its time read back exactly.

## Alternatives considered

- **Deriving remaining inputs from ledger units:** refused by P05-01; units lose cents and quantities.
- **Reusing `reverseEntry` for returns:** it caps reversals at the earn entry's quantity, which is wrong after an increasing correction; kept for its existing callers.
- **A cashier attestation that marks collection:** refused by D7.
- **Storing expiry and ownership as worker-written states only:** a late worker would extend rights or delay escalation.

## Evidence

Phase 05 tests: `packages/domain/test/rewards-*.test.ts`, `apps/api/test/returns*.int.test.ts`, `rewards-collection*.int.test.ts`, `complaints*.int.test.ts`, `wallet.int.test.ts`, `deletion.int.test.ts`, decision 52: `rewards-integrity.int.test.ts`, `phase05-races.int.test.ts`, `phase05-queues.int.test.ts`, `returns-pos-date.int.test.ts`, `phase05-schema.int.test.ts`, `apps/worker/test/rewards-worker.int.test.ts`; results in [status](../delivery/status.md#phase-05-evidence).

## Consequences

Updated: [data and API](../architecture/data-api.md), [roles](../product/roles-permissions.md), [security](../security/security-privacy.md), [test strategy](../testing/test-strategy.md), [screens](../ux/screens.md), [release readiness](../delivery/release-readiness.md), [local development](../operations/local-development.md).
