# 0018 · Checkout corrections: competing receipts, paged review, reconciliation, recorded choice, submission recovery and shop parking

- **Status:** Accepted (phase 04 corrective pass; phase 04 itself is not accepted or closed); sections 2, 3 and 4 amended by [0019](0019-outage-reconciliation-and-proof-scans.md) (December 21, 2026)
- **Date:** December 20, 2026
- **Decider:** Technical lead, within owner decision 42
- **Context:** The independent technical review of phase 04 (commit `74ea9c7`) raised P04-01 to P04-06, and owner decision 42 answered the open questions of [0017](0017-checkout-transactions.md). The rules are in the [business flow](../product/business-flow.md#cashier-checkout) (*Platform outage at the till*, revision R16; *Parking by shop*, revision R17) and the [checkout rules](../product/checkout-rules.md). This record amends 0017 where it says so; everything else in 0017 stands.

## Decision

### 1. Competing outage claims (P04-01; amends 0017, section 8)

0017 let a manager approve one of two pending claims for the same receipt, because the receipt credit would refuse the second. That credited whoever was decided first. The business flow says competing claims are handled **through support**.

- **What competes.** Another customer's claim that is `pending` or `needs_support`, at the same retailer, shop, business date and receipt reference, with the **same till, or a till on one side only** (`matchTill`, `packages/domain/src/checkout/receipt-match.ts`). Two different tills are two receipts. References and tills stay normalized identifiers, so `0042` and `042` differ.
- **Approve** on a contested claim commits it as `needs_support` with nothing credited, the same path as an ambiguous till.
- **Reject** on a contested claim is refused (`receipt_ownership_contested`, 409). Rejecting one claimant and approving the other would be the manager deciding the owner. Once the receipt is credited it has an owner, and later claims can be rejected.
- A case with support is still unresolved, so it keeps contesting. Rejected claims do not.
- One customer claiming a receipt with and without its till is not an ownership conflict: the first approval credits it and the second goes to support as ambiguous.
- **Dependency.** No support console exists, so a contested receipt stays with support, uncredited and with its proof kept, until support tooling is built. Nothing closes it automatically.

### 2. One lock per receipt (amends 0017, section 4)

`receipt_groups` already serialized credits of one reference. An **outage submission** and every **approve or reject decision** now lock the same row (`lockReceiptGroup`) before reading the receipt's claims, credits and online purchases. A rival's submission either commits first and is seen, or waits for the decision. Two managers deciding the two claims at once both see a conflict.

The order is unchanged: assignment, operation, session, then the sale **or** outage claim, then the receipt group, then the ledger. One rule is added: **nothing holding a receipt group waits for a sale**, because an online claim holds its sale when it asks for the group. The decision therefore reads online purchases without locking them. A purchase being credited at that moment still reads as open, which refuses the approval; and the unique receipt credit refuses a second credit in every case.

### 3. Online purchases of the same receipt (P04-03)

The review page and the decision use one function, `receiptMatches` (`apps/api/src/checkout/outage-matching.ts`). It returns references, states, times, receipts and tills, never an online shopper's identity.

| Online purchase | Meaning | Approval |
|---|---|---|
| `claimed`, `settled` | Already credited | Refused: `receipt_already_credited` |
| `issued` with a live QR, `scanned`, `parked`, `approved` | Can still be credited | Refused: `online_transaction_unresolved`, with the purchases in `details.onlineSales` |
| `editing`, `qr_expired` | Never scanned, no live QR | Shown, not blocking; recorded in the decision's audit event |
| `voided`, `expired` | Final, nothing credited | Not blocking |

- States are read by server time (`effectiveStatus`), so a lapsed claim does not block until a sweep runs.
- **Why an unscanned purchase does not block.** It is the usual trace of an outage: the cashier generated a QR and the platform failed. No shopper holds a claim on it. The only way to close it is Void, which the business flow allows only after a failed payment or a cancelled bill, so blocking would push managers to record something false. If a fresh QR is issued later, the receipt credit refuses a second credit.
- **No receipt recorded.** An approved offer has no receipt until Confirm paid. The claimant's own purchases at the shop that day without a receipt are shown too, and one still awaiting payment blocks. Another customer's is not shown.
- The manager resolves an open purchase with the existing commands (Confirm paid, Void, Finish without offer), or it is claimed or expires. There is no new state.

### 4. Paged lists (P04-02, P04-04)

The outage queue returned the oldest 100 claims of every status, so decided claims eventually hid new ones, and the reconciliation list stopped at 100 sales. Both now use keyset pages over `(time, id)`, which never change: `limit` 1 to 50 (default 20), `cursor` the last ID shown, `nextCursor` in the answer. The query compares with the cursor row's stored values, so no timestamp is rounded, and the cursor still works after its row is decided. A cursor from another shop is `invalid_request`.

Outage claims have three views: `pending` (default, oldest first), `support` (oldest first) and `history` (approved and rejected, newest first). A page costs a fixed number of queries whatever its size. Proofs still in quarantine are scanned only on a pending page, and at most once per five minutes each: the attempt is claimed on the row (`scan_attempted_at`), so two readers never scan the same file.

### 5. Shift-close reconciliation (P04-04)

The app gains a **Shift close** list over the existing `scope=reconciliation` read, shown to people whose shift start grants `sale.void_any_unsettled` and checked by the API on every request. It only reads. Opening a sale shows its committed state with the existing commands, and Settlement pending still re-reads before any resend. Nothing is settled or voided automatically.

### 6. The customer's choice (P04-05)

`POST …/outage-claims/{id}/preview` writes nothing. It lists the programs open **at the purchase time**, including ones that ended since, and, given the confirmed inputs, the sharing set and each exclusive option. The decision recomputes the options: with several and no `programIds` it answers `choice_required`; a set that is not exactly one option is `choice_invalid`; nothing is chosen for the customer. The audit event records the option kind, the programs, how many options existed and whether a choice was stated. The manager asks the customer directly; there is no new channel.

### 7. Recovering a submission (P04-06; amends 0017, section 5)

The operation key is kept permanently on the claim, so `submit` looks it up **before** the daily limit and the 48-hour window. An identical retry, compared on shop, time, receipt, till and the proof's SHA-256, returns the existing claim at any time, without another upload or scan. The session is rechecked in the transaction. A different request under the same key is `idempotency_key_reused`. Retries have their own limit (30 per 10 minutes, [0008](0008-abuse-rate-limits.md)). Simultaneous identical requests still meet at the operation record: one claim, one kept proof.

### 8. POS parking by shop (owner decision 42 B)

`shops.pos_parking` is `supported`, `unsupported` or `unknown`; every existing shop is `unknown`. The owner sets it at onboarding or later (MFA, audited as `shop.pos_parking_changed`). Creating a sale copies `supported` into `sales.pos_can_park`, which the database now keeps immutable, so a later change never affects an existing sale. The request field `posCanPark` is gone and refused as unknown.

### 9. Code organization

`outage.service.ts` keeps the customer's side. The manager's side is `outage-review.service.ts`; proofs are in `outage-proofs.ts` and receipt matching in `outage-matching.ts`.

## Migration

`0010_checkout_corrections` is forward-only and additive: two columns, the parking snapshot in the sale guard, and six indexes, two of them replacing `outage_claims_review_idx` and `sales_reconciliation_idx`. No row changes. The 0009 release runs on it.

## Alternatives considered

- **Refuse approval with a conflict instead of referring.** The manager would need a second action for the only possible outcome; the ambiguous till already refers.
- **Lock the matching sales in the decision.** It would deadlock with an online claim, which takes the sale first.
- **Offset pages.** Rows shift between pages while claims are decided.
- **A worker job for stuck scans.** The worker has no access to the evidence store; a spaced retry is enough for the pilot.
- **Let a new Void reason close unscanned purchases.** A new business reason needs the owner.

## Evidence

[Status: corrective pass](../delivery/status.md#phase-04-corrective-pass--december-20-2026).

## Consequences

- Production outage claims stay blocked until the governance of revision R16 is built and verified, and contested receipts until support tooling exists ([release readiness](../delivery/release-readiness.md)).
- `GET …/outage-claims` and `GET …/sales` are paged; clients must follow `nextCursor`.
