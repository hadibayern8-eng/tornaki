# 0019 · Outage reconciliation of online purchases, proof scan ownership and bounded review scans

- **Status:** Accepted (phase 04 second corrective pass; phase 04 itself is not accepted or closed); sections 4 and 5 amended by [0020](0020-proof-capacity-and-related-purchases.md)
- **Date:** December 21, 2026
- **Decider:** Technical lead, within owner decision 43
- **Context:** The independent review of `f20745c` raised P04-07 to P04-09. Each was confirmed in the code and reproduced against `f20745c` before it was corrected ([evidence](../delivery/status.md#phase-04-second-corrective-pass--december-21-2026)). The rules are in the [business flow](../product/business-flow.md#cashier-checkout) (revisions R18 and R19) and the [checkout rules](../product/checkout-rules.md). This record amends sections 3 and 4 of [0018](0018-checkout-corrections.md) and section 11 of [0017](0017-checkout-transactions.md).

## Decision

### 1. An approval closes the online purchases of its receipt (P04-07; amends 0018, section 3)

0018 let an unscanned purchase not block an approval, and relied on the receipt credit to refuse a second one. That protection was the receipt itself, which **Edit** can remove or replace. After that the purchase could be credited again.

`sales.outage_claim_id` now records the outage claim that credited the purchase. The approval sets it, in its own transaction, on every open purchase of the receipt (same till, or a till on one side only) that did not block it. A purchase with this link is closed:

| Boundary | What enforces it |
|---|---|
| Edit, new QR, park, resume, Confirm paid, Void, Finish without offer | `commandOutcome` refuses with `sale_reconciled_by_outage` (409) and the current sale |
| First scan and customer claim | `already_processed`, as for any purchase someone else holds |
| Any other write, from any release or tool | `sales_progression_guard` and `sales_outage_reconciled_check`: the link, receipt and till are fixed; no state that holds stock or credit can be reached. Only the sweeps may still record a lapse (`qr_expired`, `expired`) |

- The link does not depend on the receipt, so no later edit can undo it.
- The sale keeps its status, inputs, receipt and purchase time. The cashier sees that it was credited through an outage claim, and is released to the tiles. The API returns `reconciledByOutage`.
- **Void is refused too.** The purchase was paid, so neither void reason would be true (owner decision 43).
- A till on one side only counts as this receipt: the manager saw that purchase before approving. A cashier who enters the right till before the approval keeps the two apart.

### 2. No purchase can take a receipt an outage claim already credited

Creating a sale, or issuing its QR, with such a receipt is refused: `receipt_already_credited`, or `receipt_till_ambiguous` when a till is missing on one side. It could never have been credited with it. The check also closes the race in which a purchase is corrected *to* the claimed receipt while the approval commits. Receipts stay optional for ordinary purchases, and another till or reference is another receipt.

### 3. Lock order (amends 0018, section 2)

- The order is still assignment, operation, session, then the sale **or** outage claim, the receipt group, the ledger.
- Creating a sale or issuing a QR with a receipt now takes the receipt group, after the sale, as an online claim does.
- After the group, an approval locks the receipt's open purchases with `SKIP LOCKED`. The rule that **nothing holding a receipt group waits for a sale** therefore still holds, and no cycle is possible. A purchase someone else is changing at that moment counts as unresolved: the approval answers `online_transaction_unresolved`, and the manager tries again.
- A claim that read the time before its deadline and waited is refused after the approval, because it rereads the sale under its lock.

### 4. One owner per scan attempt (P04-08)

- Taking an attempt writes `scan_attempted_at`. A row accepts a new one only five minutes or more after the last, under its row lock. The value is therefore unique per proof, always increases, and **identifies the attempt**.
- A verdict commits only where the proof is still in quarantine **and** the attempt time is still its own. The audit event is written in that transaction. If no row changed, the attempt was replaced: it records, deletes and reports nothing.
- A file is deleted only after its rejection is committed. A rejection is final, so an accepted file can never be deleted.
- `deleted_at` is now written after storage confirmed the deletion (`outage_evidence.deleted`). A failure is audited (`outage_evidence.deletion_failed`) and tried again, five minutes or more later, when a review page shows the claim. Until then the file stays rejected and unreadable.
- Reading and scanning a file is given up after 30 seconds. A verdict that arrives later is ignored. No transaction or row lock is held during an external call.
- Callers read the committed status afterwards. No attempt reports its own verdict.

### 5. Review pages under a degraded scanner (P04-09; amends 0018, section 4)

The page scanned its quarantined proofs one after the other. It cost one query and one scanner timeout for each.

| Part of a review page | Cost |
|---|---|
| Authorization, claims, proof states, receipt matches | Constant per page (7 queries in the test) |
| Taking the due proofs, and rereading their state | Constant: 2 more queries, only when the page has quarantined or rejected proofs |
| Scans in progress | At most 5 per API process, over all requests; none waits for a free place. *As first built this counted waits: calls that outlived their timeout were not included. Corrected in [0020](0020-proof-capacity-and-related-purchases.md), section 1* |
| Time the page waits for scans | At most 2 seconds; the work then continues without it |
| Committing verdicts and deletions | One transaction per proof actually judged or deleted |

- Proofs are taken in batches of up to 5, the longest untried first. The next batch starts only if the last one achieved something, so an unavailable scanner costs one batch per read and a recovered one clears the page.
- A proof that cannot be scanned stays in quarantine and does not stop the others. Its claim stays listed and can be rejected or referred, but not approved.
- An attempt cut off by a restart is tried again after five minutes.
- `OutageProofs` is one instance per API process, shared by submissions and reviews. A submission that finds no free place leaves its proof in quarantine for the next review page.

## Migration

`0011_outage_reconciliation` is forward-only. It adds the column, its foreign key, check and partial index, and extends the sale guard.

**Existing data.** It links earlier approvals only where the records prove the relationship: the approval's audit event names the purchase as unscanned, or the purchase still carries exactly the credited receipt and till. It writes only the link, the version and `updated_at`. Ledger, claims, credits, proofs and audit do not change.

**Left for review, not guessed.** A purchase that holds a slot (`approved`) or was already credited is not touched, even if an earlier approval named it. To find them:

```sql
SELECT s.id, s.reference, s.status, a.details ->> 'outageClaimId' AS outage_claim_id
  FROM audit_events a
  JOIN sales s ON s.retailer_id = a.retailer_id AND s.shop_id = a.shop_id
              AND s.reference = ANY (string_to_array(a.details ->> 'unscannedSales', ','))
 WHERE a.action = 'outage_claim.decided' AND s.status IN ('approved', 'claimed', 'settled');
```

Approvals made under 0009 recorded no purchase names, so a purchase whose receipt was edited after such an approval cannot be found. A rejected file whose earlier deletion failed is recorded as deleted and cannot be told apart. Nothing is deployed, so both concern local synthetic data only.

**Previous release.** The 0010 release runs on this schema (its checkout suites were run against it). It does not link its own approvals, so do not leave both releases serving outage decisions. If it tries to change a linked sale, the database refuses and it answers with a generic error.

## Alternatives considered

- **Track every receipt a purchase ever had and check them all.** A correction made before the approval would still count against the old receipt, which decision 43 rules out.
- **A new final status.** It would change the state machine, the clients and the previous release, for a fact the link already states.
- **Void with a new reason.** Decision 43 rules out an invented reason.
- **Wait for the sale in the approval.** It deadlocks with an online claim (0018).
- **A separate attempt ID column.** The attempt time is already unique per proof, and needs no schema change.
- **Move scanning to the worker, or add a queue.** The worker has no access to the evidence store, and giving it that is a new security boundary.

## Evidence

[Status: second corrective pass](../delivery/status.md#phase-04-second-corrective-pass--december-21-2026).

## Consequences

- An online purchase with **no** receipt recorded, or whose receipt was changed before the approval, cannot be recognized as the outage purchase. The manager is shown only what the records match. This limit is not new. Since [0020](0020-proof-capacity-and-related-purchases.md), such purchases near the claimed time are listed for information.
- An approval can be refused because someone is changing the purchase at that moment; trying again is enough.
- During a scanner outage, proofs are judged only when a manager opens a page, five or more at a time.
- Rejected files are cleaned up only through review pages. A production sweep belongs with the retention sweep ([0011](0011-verification-evidence-storage.md)).
