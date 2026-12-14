# Navigation and entry

```mermaid
flowchart TD
 Entry[Launch or validated link] --> Session{Session and scope}
 Session --> Auth[Language / provider / WhatsApp / recovery]
 Auth --> Resume[Restore authorized intent]
 Resume --> Session
 Session --> Customer[Customer]
 Session --> Staff[Assigned cashier]
 Session --> Web[Private browser continuation]
 Customer --> Home[Home / next card / pending claim]
 Customer --> Discover[Discover / manual area or nearby / merchant / terms]
 Customer --> Wallet[Wallet / active and past / history / receipt]
 Customer --> Profile[Profile / preferences / privacy / access / deletion]
 Home & Wallet --> Reward[Reward / code / pickup / complaint]
 Customer -. separate action .-> Scan[Scan / check / selection / result]
 Reward --> Pickup[Collection scan / confirmed history]
 Web --> Choice[Ordinary claim or verified offer]
 Scan --> Choice
 Choice --> Status[Pending / confirmed / original receipt]
 Staff --> Assign[Invitation / active assignment / shop switch]
 Assign --> Tiles[Program tiles / new purchase]
 Tiles --> Inputs[Independent inputs / review / issue / edit]
 Inputs --> Active[Active sale / status / resume]
 Active --> Queue[Supported POS parking]
 Queue --> Active
 Active --> Finish[Payment / settlement / recovery]
 Finish --> Tiles
 Tiles --> Verify[Reward verification / handover / collection QR]
 Verify --> Tiles
 Staff --> Settings[Account / shop / role / sign out]
```

Use Journey-map.csv and the matching role-flows SVGs for exact steps. A dashed edge means a temporary task. The same customer account owns native and browser receipts. Trusted links validate type, destination, expiry, signed-in actor and shop before loading data. Keep one opaque continuation through authentication. A wrong account can switch safely. Invalid, expired or already-used links offer the appropriate status and a safe role root. Never launch a mutation from a push.

Preserve each tab's stack and scroll position. Reselect to return to root after guarding a draft. Put Scan immediately above the bottom navigation on customer roots. Hide root navigation during centered camera, private verification, selection, settlement and collection tasks. Dismiss restores the trigger and any unresolved reference. Use sheets for country, area, shop and program selection. Confirm discard, void and deletion separately. Back never reverses a transaction.

Receipt → receipt detail. Reward-ready or pickup → current reward. Case notice → case timeline. Campaign or foreground discovery → published offer with fresh eligibility. Reminder → program or current pickup. If expired, show relevant history. No independent inbox. Explain camera at scan, foreground location at Nearby, notifications at opt-in. For denied access offer Settings or a usable fallback. For restriction explain device policy. For unavailable hardware offer another device or receipt assistance. Recheck on return or revocation. Only OS prompts grant access.

Cashier mode replaces all customer tabs. Header keeps active shop and role. Reflect connection loss immediately. New purchase, active work, supported parked queue and verification use separate destinations. Account gives assignment selection and sign out. One assignment can open directly. Require live authority on every protected action. Guard shop changes with active work, reconcile before resuming, clear customer details on switch. Revocation removes the affected context immediately. Show only remaining assignments. No finance, management or cross-shop customer search.

## Availability overrides the composite mockups

|Stage|Visible scope|
|---|---|
|01|Language, identity, session and account exit. No empty loyalty tabs.|
|02|Accept invitation, confirm role, select authorized shop and shift.|
|03|Read-only tiles-baseline. No issue or verify actions.|
|04|Customer quick entry (CUS-04-088) and its Scan purchase button, continuation, result, receipt recovery and account access; no persistent shell and no Scan control above a bar. Cashier checkout, active work and conditional parking, resumable by any authorized cashier or manager at the same shop. Browser claims. Hide Discover, full Wallet, verification and campaign destinations.|
|05|Add the customer shell: Home, Wallet and Profile, with the separate Scan action (C02) above the bar. Add collection, cases, corrections, deletion and staff Verify. Hide discovery content and marketing links.|
|06|Reveal the four approved destinations in order with foreground discovery and consent.|
|07–08|Operational rehearsal, accessibility and device qualification, rollout and pilot gates. No new navigation by assumption.|

Revision 01 (F-06): phase 04 scanning starts from the quick-entry screen; the separate Scan control above the persistent bar arrives with the customer shell in phase 05, matching Component-use.csv. This is a progressive disclosure proposal. Use the phase field in Phase-Mapping.csv for dependencies. Numeric ID segments are stable labels, even when a state spans releases. Gate each component inside a composite independently.
