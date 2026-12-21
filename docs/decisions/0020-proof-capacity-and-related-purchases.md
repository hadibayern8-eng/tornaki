# 0020 · Proof capacity, potentially related purchases and outage claim recovery

- **Status:** Accepted (phase 04 third corrective pass; phase 04 itself is not accepted or closed)
- **Date:** December 21, 2026
- **Decider:** Technical lead, within owner decision 44
- **Context:** The independent review of `3e8c910` found that the limit on proof scans counted waits, not work (P04-10), that a lost answer could make the browser send an outage claim under a new key (P04-R01), and that shops after the first 200 could not be chosen (P04-11). The owner also approved an informational list of nearby purchases (P04-12, revision R20). Evidence: [status](../delivery/status.md#phase-04-third-corrective-pass--december-21-2026). This record amends sections 4 and 5 of [0019](0019-outage-reconciliation-and-proof-scans.md).

## Decision

### 1. A place counts the external work itself (P04-10)

A scan given up after 30 seconds freed its place although the call was still running. On `3e8c910`, six timeout cycles left 5, 10, 15, 20, 25 and 30 calls running.

- `ProofCapacity` (`apps/api/src/checkout/proof-capacity.ts`) has five places per API process. A place is given back when its attempt is over **and** every operation it started has really ended.
- **Cancellation.** `EvidenceStore.get`, `delete` and `MalwareScanner.scan` receive an `AbortSignal`, aborted at the deadline. The local store cancels reads. Node cannot cancel a file removal, and the fake scanner answers at once. An adapter that cannot cancel keeps its place until its call ends.
- **Adapter contract.** The promise settles only when the work has really ended. An adapter that answers "aborted" while its request continues would break the limit.
- One place covers reading, scanning and deleting a rejected file, so the limit is on all of them together.
- A file that arrives after its attempt ended is not scanned. Late verdicts still commit, audit and delete nothing ([0019](0019-outage-reconciliation-and-proof-scans.md), section 4).
- Nobody queues for a place. With none free, no proof is taken or marked as tried, and the request does not wait.
- The policy is unchanged: 5 operations, a 2 second wait per page, 30 seconds per operation, 5 minutes between attempts on one proof.

**When every place is held for good.** That process scans and deletes nothing more. Review pages stay fast, claims stay listed and can be rejected or referred, new submissions are accepted, and their proofs stay in quarantine, so they cannot be approved. Other API processes are not affected. Only the calls ending, or a restart, frees the places; after a restart the proofs are tried again within the usual interval.

**Required before production** (not built, [release readiness](../delivery/release-readiness.md)):

- The real storage and scanner adapters end every call themselves, with connection and response timeouts below 30 seconds, and honour the signal.
- An alert when no place has been free for longer than the operation timeout, or when quarantined proofs age.
- A runbook: check the provider, then restart one API process at a time.

**Outside this limit:** storing a new proof, discarding an unused copy and a manager's download. Each belongs to one request and ends with it or with the adapter's own timeout. Verification documents (phase 02) are scanned by their own service, unchanged.

### 2. Potentially related purchases (P04-12, revision R20)

`GET /v1/shops/{shopId}/outage-claims/{claimId}/related-purchases` lists purchases that:

- belong to the claim's retailer and shop;
- were purchased within 15 minutes of the claimed time, either way and inclusive, comparing instants;
- were never scanned: status `issued`, `editing` or `qr_expired`, and no scanned token. An expired QR alone proves nothing, because a scanned purchase can expire too;
- are not closed by an outage approval;
- are not already matched by receipt: another reference or none, another business date, or two different tills.

It is a separate read of one claim, made when the manager opens it. The queue, the blocker and the decision do not know it, so it cannot influence them. It takes no lock and writes nothing.

- **Shown:** reference, purchase time, state, receipt, till, and the total when the cashier entered the whole transaction's. Item counts and eligible spend are never shown as a total.
- **Never shown:** customers, tokens, proofs, balances.
- **Order:** purchase time, then ID, in pages of 10 on the dashboard.

### 3. One key per outage claim until its outcome is known (P04-R01)

The form dropped its key after any answer but a network error, so a 502 after the commit led to a new operation.

| Answer | Meaning | Next |
|---|---|---|
| The claim | Recorded | The form is emptied |
| 4xx with the API's code, except 401, 403, 429 | Refused, nothing recorded | Corrected input gets a new key |
| 401, 403, 429 | Stopped before being judged | Same request, same key; an earlier unknown outcome stays unknown |
| Anything else: no answer, 5xx, no code, a success without the claim | **Unknown** | The form is locked. **Try again** sends the same request under the same key |

- The shopper can choose **Change the details instead**. That is a new operation, and the page first points to the list of their claims.
- The request, proof included, is kept in memory only. **A reload or a sign-in loses it.** The list of the shopper's claims then shows whether it arrived, and the API refuses the same receipt twice (`outage_claim_duplicate`).
- `SessionClient` now reports the HTTP status with a refusal. Nothing else in it changed, and neither did the API's recovery.

### 4. The shop list is paged (P04-11)

`GET /v1/outage-claims/shops` takes `limit`, `cursor` and `q`, and answers `nextCursor`. It is ordered by name, then ID, so shops that share a name are neither skipped nor repeated. `q` matches the shop's or brand's name literally. It narrows this list only and is not discovery (phase 06). The page keeps one page of 20 in memory, and shows the chosen shop apart from it.

Two shops with the same name **and** brand cannot be told apart: no further detail is exposed.

## Migration

`0012_related_purchases_index` adds one partial index, `sales(shop_id, purchased_at, id)` for never-scanned states, and changes no row. Measured on 300,000 synthetic sales, 45,000 of them unscanned at the shop:

| | Buffers read | Time |
|---|---|---|
| Without it (`sales_open_idx`) | 8,702, growing with every unscanned purchase ever made | 35 ms |
| With it (3.5 MB) | 20 | 0.2 ms |

Readiness still requires `0011`: the code works without the index. The `3e8c910` release does not notice it.

## Alternatives considered

- **A higher limit or a longer timeout.** Neither bounds the work.
- **A queue for free places.** It would grow without limit while the scanner hangs.
- **Freeing a place after some longer time.** The call may still be running; only its end is proof.
- **Related purchases in the queue answer.** Every page would carry them for claims nobody opens.
- **Keeping the claim in browser storage.** It holds a receipt image.

## Consequences

- A permanently stalled provider stops scanning in a process until it is restarted, instead of exhausting it.
- During an outage a shop's list can hold many unrelated purchases. The manager compares them with the POS; nothing is inferred.
- A purchase whose receipt was changed before the approval is now visible to the manager, but still not recognized automatically.
