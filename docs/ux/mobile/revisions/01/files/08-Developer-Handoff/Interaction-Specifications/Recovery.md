# Command and recovery contract

Use an actor- and command-scoped operation ID and immutable payload for each intentional write. Block repeat taps. Preserve the reference and last known version across interruption. For a lost response, read committed status first. The documented future sales status read is GET /v1/sales/{id}/status. Reattach after foregrounding and re-read after wake or timeout. A notification is a prompt to read. If unchanged and retryable, resend the identical request with its original Idempotency-Key. For 409 in progress wait, for a changed payload stop, for a version race display the authoritative winner. An intentional new command after review gets a new ID. Never repeat the POS charge. Same-customer rescan recovers the original receipt. For someone else show only already processed. Keep permanent uniqueness independent of short-term replay storage.

Ordinary registration frees the till. An authenticated ordinary claim commits atomically: purchase, enrollment, progress and ledger entries in one transaction, with no separate ordinary settlement step (revision 01, F-01). Confirm paid on a promotional sale likewise settles in one request; Settlement pending is only the client state after a lost or unknown result (F-02). Only show a pending interval if confirmation is outstanding. Do not add a new cashier payment step to ordinary claims. With offers distinguish scanned, verified, eligible, approved and held, POS payment confirmed, server settled and usable credit. Never grant against client time. Attached offer and credit must reconcile as one purchase. The issuing cashier or authorized same-shop manager can void only when cancellation or failure is established before settlement. An unresolved paid receipt stays pending through shift close.

## Manager handoff on the authorized web surface

|Entry|Minimum review|Allowed resolution and return|
|---|---|---|
|Shift exception|Shop, till, payment proof, sale and POS references, amount, last version, actor and time|Match paid evidence or established cancellation. Resolve pending state with audit reason. Unclear evidence stays open. Return current status to till.|
|Outage proof|Private receipt, shop, business date, till, time, original entitlement and program version, potential duplicates|Request clarification, reject with reason or post eligible ordinary credit once. Show the same case ID to shopper.|
|Settled return|Original lines, prior reversals, remaining units, affected awards and policy|Manager records full or partial return and reason. Link ledger adjustments and preserve original receipt. Collected reward below threshold opens review.|
|Refusal|Reward, location, report time, evidence, response due and owner|Respond with a recorded reason. Permit escalation and preserve history across transfer. Show personal deadline only on confirmed eligibility.|

No staff elevation occurs in mobile. Recheck authorization at submit, retain the original on conflict and exclude unrelated customer records.
