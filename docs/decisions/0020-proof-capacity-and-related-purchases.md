# 0020 · Proof capacity, potentially related purchases and outage claim recovery

- **Status:** Accepted (phase 04 third corrective pass; section 5 added in the fourth, owner decision 45, section 6 in the fifth, owner decision 46, and section 7 in the sixth, owner decision 47, completed in the seventh, owner decision 48; phase 04 itself is not accepted or closed)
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
- Section 5 extends this to the purchase claim and the manager's decision.

### 4. The shop list is paged (P04-11)

`GET /v1/outage-claims/shops` takes `limit`, `cursor` and `q`, and answers `nextCursor`. It is ordered by name, then ID, so shops that share a name are neither skipped nor repeated. `q` matches the shop's or brand's name literally. It narrows this list only and is not discovery (phase 06). The page keeps one page of 20 in memory, and shows the chosen shop apart from it.

Two shops with the same name **and** brand cannot be told apart: no further detail is exposed.

### 5. The same rule for purchase claims and manager decisions (owner decision 45, P04-14)

The manager's page dropped its key after any answer but a network error. The claim page cleared the stored claim before it had checked the answer. Both now use the table of section 3 (`operationOutcome`, `apps/web/lib/pending-operation.ts`), with two additions:

| Answer | Meaning |
|---|---|
| 403 `self_claim_forbidden`, `self_review_forbidden` | Refused: the API judged the request itself |
| `account_changed`, from the API or the client | Not sent. An answer dropped after an account change is **unknown** |

A request counts as unresolved **from the moment it is sent**, not only after it failed.

| | Outage claim | Manager's decision | Purchase claim |
|---|---|---|---|
| Kept | Exact request and key, in memory | Exact request and key, in memory | Key and chosen programs, in `localStorage` beside the private pending token, with the user ID |
| Survives | Nothing but the open page | Changing tab, page or shop in the review | Reload, language change, sign-in and return |
| Meanwhile | Form locked; **Change the details instead** | Only **Try again**: no other decision, no edit | Only **Try again**: the choice is locked |
| Success needs | The claim's ID | This claim, in a decided state | A complete receipt |
| Another account | Everything is discarded | Everything is discarded | Told that another account started the claim, but not which programs it chose (P04-17); cannot claim the purchase in this browser until the outcome is known or the pending claim ends |

- Retries are always the person's choice. The client repeats a request by itself only once, after a refresh.
- The API was not changed: it already replays an operation by its key, returns a claim's receipt to its own customer whatever the key, and refuses a decision with an old version.
- The manager's list is the authority: a claim it shows as decided has nothing left to recover. A purchase claim the API reports as completed shows its receipt without sending again.
- **A reload loses a manager's unresolved decision.** The list then shows whether it was recorded, and the claim's version prevents a second one.

### 6. One stored purchase, several tabs (owner decision 46, P04-19)

The browser keeps one pending purchase (section 5). Answers used to clear or overwrite it without checking what it held, so a late answer about purchase A erased purchase B, scanned meanwhile in another tab.

`ClaimStore` (`apps/web/lib/claim-store.ts`) is now the only code that writes it. Each change reads what is stored at that moment and changes it under one Web Lock, `tornaki-claim-storage`. The lock is never held during a request.

| Change | Applies only when |
|---|---|
| A scan's answer | The purchase is already the stored one (its operation is kept), or was scanned after the stored one. A purchase that was reopened, but finished or replaced meanwhile, does not come back |
| Start of a claim | This tab shows what is stored for the purchase. If another tab sent a claim meanwhile, this tab shows that claim and sends nothing |
| Release after a refusal | The stored operation is the one that was refused |
| Removal after success or a final refusal | The purchase is the stored one, and no different operation is unresolved |

- A tab whose purchase is no longer the stored one goes on in memory, with the same key and choice, until it is reloaded.
- The record gained an optional `scannedAt`. Records without it are read as before and count as older.
- **Why a lock.** Checking a value and writing it later is not one step across tabs. The refresh already relies on Web Locks. Without that API, each change is still checked, but two tabs could make one at the same instant. Web storage itself does not promise when another process sees a write; the lock orders the changes, and nothing in the browser can promise more. The API still allows one claim for a purchase, whatever the browser stores.
- **Policy:** another purchase replaces the stored one. Since owner decision 47, one whose claim is unresolved is replaced only after a warning (section 7).

### 7. Warning before an unfinished purchase is replaced (owner decision 47, P04-21; revision R21)

Scanning uses a code for good: `POST /v1/claims/scan` consumes it, opens the pending claim and changes the sale. So the warning comes **before** that request, and the code waits in memory.

- **When.** A page opened by a purchase code first reads the stored purchase. If it holds a claim whose outcome is unknown (`unresolved`, from the moment the claim is sent; an expired record is removed when it is read), the page shows the warning and sends nothing. Otherwise the code is used at once, as before.
- **The code.** Read from the fragment and removed from the address as before; then kept only in the page's memory (`claim.tsx`), never in storage, the address, history, the document or a log. Returning, a reload or a language change leaves it unused: the shopper scans it again.
- **Return to previous purchase** (primary). Nothing is sent: the stored purchase is shown as it is, with its account, key, choice and deadline, and its existing recovery (**Try again** for its owner). If it is no longer stored (finished in another tab, or expired), the page says so and offers only to continue.
- **Continue with new purchase** (secondary, explicit). The page reads the stored purchase again. If its unresolved claim is no longer the one the shopper was asked about, it asks again. Then the ordinary scan. `ClaimStore.remember()` replaces the stored record only if the answer is complete (see *A usable answer* below) and the stored unresolved claim is still that one; a claim sent since, or a newer purchase, stays, and the new purchase goes on in its own page.
- **A usable answer** (owner decision 48, P04-22; revision R22). Until decision 48, "complete" meant a well-formed private token and deadline only, so an answer with those and no shop or selection replaced the stored record and then made the page throw while rendering it: the unfinished claim was lost from this browser (reproduced on `dcde093`). Now `isScanAnswer()` (`apps/web/lib/claim-model.ts`) requires the private token and a whole pending view, `isPendingView()`, checked against the API's pending view (`ClaimsService`) and the selection stored by `selectionView`: transaction ID and reference (non-empty), shop name and brand, purchase time and deadline (dates), claim status (`open`, `completed`, `expired`), sale status (`SALE_STATUSES`), `selection.automatic` (boolean) and `selection.options`, each a `sharing_set` of one program or more or an `exclusive` of exactly one, each program with an ID, a name, a quantity of at least 1 and a threshold of at least 1 or null, and an offer that is null or has a title, a whole non-negative `valueMinor`, a supported currency (`SPEND_CURRENCIES`) and `earnsLoyalty`. Fields the page does not read (`shop.id`, `offer.kind`, `offerRefusal`, `serverTime`, `selection.excluded`, a program's template, emblem, version and inputs) may be absent; no options means a purchase that earns nothing. `PendingView` is defined once, beside the check, and the page uses it. An unusable answer is handled like an unanswered one, as `scan_unreadable`: nothing is stored or shown, the stored purchase keeps its token, account, key, choice and deadline, the page says in English and Arabic that the code may already have been used, and only the shopper's **Try again** sends it again. The same check guards a stored claim read again (`/v1/claims/pending`), which is then shown as a generic failure instead of in part.
- **The new code fails.** A refusal (invalid, expired, replaced, already processed) changes no stored state; the page says so and offers **Return to previous purchase**. With no answer, or an incomplete one, the code may or may not have been used: nothing is replaced, nothing is sent again by itself, and **Try again** sends the same code once more, which the API either opens or answers with `already_processed`.
- **Another account.** If the stored claim belongs to another account, or nobody is signed in, the warning says only that a purchase in this browser is unfinished and its account is not signed in: no name, shop, programs, key or credit. Returning shows the existing "another account" state. Continuing replaces the record without passing anything on: the new purchase has no account, key or choice until its own claim. Confirmed as policy by owner decision 48, D4 (revision R22).
- **The same purchase.** A code says which purchase it is for only once it is used, and no endpoint was added to find out earlier, so a camera re-read of the unfinished purchase is warned about too. Continuing reopens it with the stored private token, and its claim is kept.
- **Double clicks.** One synchronous guard per page; a second press does nothing.
- **Unchanged:** one stored purchase, the Web Lock, the API, deadlines, one-time use, idempotency.

| Measured in Chromium, on PostgreSQL (`replacement.spec.ts`) | Observed |
|---|---|
| Warning shown, also for 1.5 seconds, then returning | 0 scan requests; the new sale `issued`, code unused, no pending claim, claim, credit, redemption or `sale.scanned` event; the stored record byte for byte the same |
| Continue, pressed twice at once | 1 scan request; 1 pending claim; 1 `sale.scanned`; the first purchase unchanged |
| Invalid, expired or unanswered new code | The stored record unchanged each time; an unanswered code was used once when the person tried again |
| A code used whose answer was lost | 1 scan in the database, the stored record unchanged, the next try answered `already_processed` |
| A code used whose successful answer was incomplete or malformed (decision 48: no shop, no selection, options not a list, a program without name or quantity, no transaction, an unknown status, a malformed offer, an empty or cut-off body) | 1 scan each in the database; the stored record byte for byte the same each time; no uncaught page error; the first claim then repeated under its own key: 1 claim, 1 credit |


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
- **One stored record for each purchase.** It would avoid the lock, but it is a list of purchases to show, order and expire: a new feature.

## Consequences

- A permanently stalled provider stops scanning in a process until it is restarted, instead of exhausting it.
- During an outage a shop's list can hold many unrelated purchases. The manager compares them with the POS; nothing is inferred.
- A purchase whose receipt was changed before the approval is now visible to the manager, but still not recognized automatically.
