# Data model and API contract

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Implementation names below are defaults. Define concrete columns, indexes, FK delete behavior and migration order in versioned SQL.

**Created so far.** Migration `0001_foundation` (phase 00) creates:

- the tenancy skeleton: `retailers` (with `is_synthetic`), `brands` and `shops`, with composite `(retailer_id, id)` keys and a same-retailer brand constraint on shops
- `jobs` and `outbox` with their phase 00 partial indexes
- `worker_heartbeats`

These tables hold no business state.

Migration `0002_identity` (phase 01) adds, additively:

- `users`: canonical internal UUID, display name, status, `is_synthetic`.
- `linked_identities`: provider issuer and subject, unique among active rows, and the upstream social identity behind Cognito, also unique among active rows. Methods are limited to Google, Apple, Facebook and phone.
- `verified_phones`: E.164 check. A partial unique index allows one active row per number and one per user; release keeps history.
- `phone_challenges`: the code is stored as a digest, with attempts and expiry.
- `sessions`: access, refresh and CSRF token digests; idle and absolute expiry; revocation reason; the selected shift shop, with a composite key to `shops`.
- `role_assignments`: owner retailer-wide, manager and cashier per shop, with a composite shop key. One active role per user and shop, and one active owner per retailer.
- `audit_events` and `rate_limit_counters`.

Migration `0003_auth_hardening` (phase 01 independent-review corrections) adds, additively, without rewriting any 0002 table:

- `retired_refresh_tokens`: the digest of every refresh token a session has rotated away (primary key), its session (cascade on delete), when it was retired, and the session's absolute expiry. Any of them presented again revokes the session. Deleted by the worker after that expiry or once the session is revoked.
- `phone_challenges.code_key_id`: which server-side key signed `code_digest` (now HMAC-SHA-256). Null for challenges written before keyed digests, which can never be confirmed.
- `mfa_backup_code_redemptions`: spent backup codes as digests, with the primary key `(user_id, code_digest)` making each code single-use under concurrency.

`sessions.previous_refresh_digest` is still written, so the earlier release keeps detecting immediate reuse after a rollback.

Decisions: [0005](../decisions/0005-identity-sessions-and-phone-verification.md), [0006](../decisions/0006-tenant-isolation.md), [0008](../decisions/0008-abuse-rate-limits.md). Readiness now requires `0003_auth_hardening`.

Migration `0004_retail_billing` (phase 02) adds, additively. New columns on existing tables are nullable or defaulted, so the phase 01 release still serves on it.

- **Profile columns.**
  - `retailers` gains country, trade name, billing email, the WhatsApp billing opt-in, tax registration, the creator and the registration time.
  - `brands` gains `third_party_brand`.
  - `shops` gains `lifecycle_status`, address, city, country, a map pin (`numeric(9,6)`, pair check), floor or unit, the public `profile_status` and its reason, and `activated_at`.
- **`markets`.** Signup, billing and activation support per country, currency, tax rate and whether it is confirmed, bank-transfer support, and the verification policy. Seeded rows: LB (billing pilot), AE and SA (signup only).
- **Platform staff.** `platform_staff_assignments`: one active row per user and role ([0009](../decisions/0009-platform-staff-and-privileged-access.md)).
- **Verification.**
  - `verification_cases`: business, brand or shop subject, with composite keys to the brand and shop. There is one open case per subject; a rejected business or brand case can be followed by a new one.
  - `review_decisions`: the append-only history of each case.
  - `evidence_objects`: an opaque object key, sniffed type, size of at most 5 MB, SHA-256 and scan state. No filename is kept ([0011](../decisions/0011-verification-evidence-storage.md)).
- **Invitations.** `invitations`: a token digest, an optional invited user, an expiry, and pending, accepted or revoked state with a consistency check.
- **Billing** ([billing](../product/billing.md)):
  - `plans` (catalog version 1, provisional), `subscriptions` (one per retailer; state checks), `covered_periods`, `subscription_slots` (one included slot; one live slot per shop)
  - `quotes`, `invoices` (a unique reference; the totals arithmetic as a check; one renewal invoice per date; at most one open change invoice), `invoice_lines` (unused credit once per source line)
  - `account_credits` and `credit_applications`, `payment_methods` (token references only)
  - `payment_attempts` (at most one open attempt per invoice), `payment_lookups`, `payment_events` (unique provider event)
  - `bank_transfers`, `reconciliation_cases` and `refunds` (each with a dual-control check), `entitlement_compensations`, `renewal_retries` (once per invoice and number), `renewal_reminders` (once per paid-through date)
  - `accounting_events` (one per kind and source)
- **Notifications and idempotency.** `retailer_notices`, `notification_deliveries`, and `idempotency_records`.
- **Outbox.** `outbox` gains `next_attempt_at`, `last_error` and `dead_at`.

Every reference to a tenant-owned row is a composite `(retailer_id, …)` foreign key.

Migration `0005_billing_corrections` (phase 02 review corrections; [billing](../product/billing.md), [0013](../decisions/0013-billing-corrections.md)) is forward-only and leaves 0001 to 0004 untouched:

- **`invoice_line_funding`.** How each charge line of a settled invoice was funded: root kind (cash or account credit), the attempt or credit, the line an upgrade credit came through (`via_line_id`) and a positive amount. Composite tenant keys; one row per line, root and path. Rows for invoices settled before 0005 are computed the first time a refund needs them.
- **`refunds`.** `approval_basis` (`automatic_rule` or `dual_control`), `proposed_at`, `root_kind`, `credit_id`, and the `suggested` status. `refunds_named_dual_control_check` refuses a dual-control refund past `suggested` without a named proposer, or approved without a different approver.
- **`entitlement_compensations`.** `net_charge_minor`, `service_start`, `service_end`, `proposed_at` and the `suggested` status, with a named dual-control check. `reconciliation_cases` gains the same check for manual resolutions.
- **`renewal_retries`.** `threshold_at`, `decision_reason`, `decided_at`, and the `skipped` and `exhausted` statuses (revision R8).
- **`subscriptions`.** The term-start check now allows `awaiting_initial_payment` without a term (revision R5).
- **`subscription_slots.removal_effective_at`** (revision R9) and **`payment_attempts.lease_until`** (one process per attempt).

Backfill, in the same transaction: a `pending_approval` refund without a proposer becomes `suggested` (a system calculation was never a proposal); refunds with a proposer become `dual_control`, the rest `automatic_rule`; open compensations become `suggested`; `threshold_at` = `due_at`; a scheduled removal gets the current paid-through date. No amount, balance or row count changes. The new checks only bind rows whose new columns are set, so the phase 02 release (`b49efe2`) can still write during a rollback window; see [status](../delivery/status.md) for its limits. Readiness now requires `0005_billing_corrections`.

Migration `0006_programs_ledger` (phase 03; [0014](../decisions/0014-programs-and-loyalty-ledger.md)) is forward-only and additive. It changes no existing row, and 0001 to 0005 are untouched.
- **`shops`** gains the unique key `(retailer_id, brand_id, id)`, so a program's shops can be proven to share its brand and retailer.
- **`retailers`** gains `contact_email_verified_at` and `contact_email_verified_address` (set together, or both null).
- **`contact_email_challenges`** holds keyed code digests only, with attempts, expiry, and consumed or superseded times.
- **`programs`** has one retailer and one brand, a status of `draft` or `published`, the earning rule, reward, sharing and return policy, one IANA zone, local start and end dates and cutoff, the UTC window, a draft revision and the current version. Checks tie mechanic and reward fields together. A trigger makes published terms immutable and refuses any shortening.
- **`program_shops`** has composite keys to the program and the shop on `(retailer_id, brand_id, …)`. A trigger fixes the shops once the program is published.
- **`program_versions`** is append-only: version 1 is the publication, then each content correction or extension, each with the terms snapshot, shop IDs and end.
- **`ledger_entries`** is append-only: signed integer deltas of kind `earn`, `reversal` or `adjustment`, with the program version, participating shop, originating source, inputs, actor, original time and recorded time. Unique indexes allow one earning per program and source, one reversal per entry and source, and one adjustment per customer, program and source. A reversal stays in its original's program and customer.
- **`program_progress`** has one row per customer and program; the balance is never negative and the completion time is set once.
- **`program_rewards`** has one row per customer and program, linked to the completing entry. `individual_collect_until` is reserved for later phases and is never shortened by an extension.

Readiness required `0006_programs_ledger` in phase 03. The phase 02 release (`b1d95c7`) requires 0005 and accepts a later schema, and it writes no phase 03 column.
Migration `0007_loyalty_integrity` (phase 03 review corrections and owner decision 14; [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md)) is forward-only. No existing value changes; two columns are widened. 0001 to 0006 are untouched.
- **`markets`** gains `time_zone` (Lebanon `Asia/Beirut`, also set for the UAE and Saudi Arabia); a market that supports bank transfer must have one.
- **`programs`** gains the `visits` mechanic (Visit card) with `min_spend_minor` (bigint), and `qualifying_item` for stamp cards (null on programs written before 0007). The published-terms guard covers both.
- **`program_shops`**: the guard now checks the old and the new program of an update; `TRUNCATE` is refused here and on `program_versions`, `ledger_entries`, `ledger_operations` and `covered_periods`.
- **`program_versions`**: a new row must be the next number, equal the program's `current_version` and snapshot its end, name, mechanic, threshold and shops; a deferred trigger requires a published program's current version to exist at commit. Migration 0008 strengthens both (below).
- **`ledger_entries.quantity`** and **`program_progress.balance`** become `bigint`, bounded to ±(2⁵³ − 1). Read them with `safeInteger` (`@tornaki/db`).
- **`ledger_operations`** (new, append-only) stores each ledger operation's original result and request digest; a trigger checks it matches its entry. Entries from before 0007 have no row and are not backfilled (their original balances were never recorded).
- **History guards:** covered periods (only a one-time `superseded_at`), settled invoices (`paid_at`, settling attempt, status), payment attempts (`uncertain_since`, `resolved_at` written once) and shop slots (`subscribed_at`, `ended_at`; an ended slot stays ended).

Migration `0008_phase03_closure` (final phase 03 corrections, owner decisions 15 and 16; [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md#final-corrections-migration-0008)) is forward-only. No existing value changes; 0001 to 0007 are untouched.
- **`covered_periods.calendar_zone`** (nullable): the IANA zone whose local calendar counted the period's months (bank value dates, R11, and terms appended to them); `NULL` is the UTC calendar, as for every earlier row. Covered by the history guard.
- **`subscription_slots.activated_at`** (nullable): when the settlement that confirmed the slot's payment made its benefits live, distinct from `subscribed_at` (the payment). Backfilled only from the settling invoice (`paid_at`) of the included slot's initial invoice or an add-on slot's first paid add-on invoice; other live slots stay `NULL` (historical coverage `unresolved`). Written once; a slot leaving `pending_payment` for a live state gets the settling transaction's time when the writer does not set it, and must have `subscribed_at`.
- **`entitlement_compensations.unavailable_intervals`** (nullable jsonb array of `{from, until}`): the counted intervals of a suggestion; overlap checks compare them. `NULL` before 0008 (the span is used).
- **Complete snapshots.** `program_terms_snapshot(programs)` returns a program row's canonical published terms (the API's `termsOf` format: content, earning rule, reward, sharing, return policy, schedule; a stamp card without a qualifying item omits the key). A new `program_versions` row must equal it exactly, belong to the program's retailer, be the next number, equal `current_version`, be created no earlier than the publication and the previous version, and carry the program's end and shops. At commit, a published program's current version must exist, be its latest, and still equal the row's canonical terms and end, so no content or end change escapes a version. Existing snapshots are never re-checked or rewritten.

**Enforced by the database:** the snapshot equality and order above, append-only versions, immutable published terms, never-shortened ends, fixed participating shops, written-once billing and slot facts. **Enforced by the application only:** that a snapshot read for a past instant still agrees with the program's commercial terms (`resolveProgramVersionAt` fails closed with `version_snapshot_invalid` and the conflicting fields, for snapshots written before 0008), the per-program purchase inputs below, and the term-calendar choice of each new covered period.

Phase 03 readiness required `0008_phase03_closure`. Rollback limits are in [status](../delivery/status.md#phase-03-final-corrections--december-12-2026).

Migration `0009_checkout` (phase 04, owner decision 41; [0017](../decisions/0017-checkout-transactions.md)) is forward-only and additive; no existing row changes, and 0001 to 0008 are untouched.
- **Checkout:** `sales`, `qr_tokens`, `pending_claims`, `claims` (the immutable shopper receipt), `sale_credits` (per-program credit: provisional, credited or cancelled).
- **Offers (synthetic fixtures only, D1):** `offers`, `offer_branch_allocations`, `offer_recipients`, `redemptions`.
- **Receipts:** `receipt_groups`, `receipt_credits` (identity with an optional till, D3).
- **Outages:** `service_outages`, `outage_claims`, `outage_evidence`; `customer_notices` for in-app reward-ready notices.
- `ledger_entries.source_kind` also allows `outage_claim`.
- **Triggers:** status transitions, single-step versions and fixed identity on `sales`; `NOTIFY sale_status` on every sale change; the till guard on `receipt_credits`.

Columns, constraints and reasons are in 0017, section 2.

Migration `0010_checkout_corrections` (phase 04 corrective pass, owner decision 42; [0018](../decisions/0018-checkout-corrections.md)) is forward-only and changes no existing row. It adds `shops.pos_parking` (`supported`, `unsupported`, `unknown`; every existing shop is `unknown`) and `outage_evidence.scan_attempted_at`, makes `sales.pos_can_park` immutable in `sales_progression_guard`, and adds the paging and receipt-matching indexes below.

Migration `0011_outage_reconciliation` (second corrective pass, owner decision 43; [0019](../decisions/0019-outage-reconciliation-and-proof-scans.md)) is forward-only. It adds `sales.outage_claim_id`: the outage claim that credited an online purchase nobody scanned. A linked sale is closed by `sales_progression_guard` and `sales_outage_reconciled_check`. Earlier approvals are linked where the records prove it; nothing else changes. Readiness requires `0011_outage_reconciliation`.

Migration `0012_related_purchases_index` (third corrective pass, owner decision 44; [0020](../decisions/0020-proof-capacity-and-related-purchases.md)) adds one partial index on `sales` and changes no row. Readiness does not require it.

Migration `0013_returns_rewards_complaints` (phase 05, owner decision 51; [0021](../decisions/0021-returns-rewards-complaints.md), section 2) is forward-only and additive; 0001 to 0012 are untouched and no existing row changes. Migration `0014_phase05_corrections` (owner decision 52; [0021](../decisions/0021-returns-rewards-complaints.md), sections 2 and 11) adds the D4 collection guards, the case outcome `reward_paused`, `purchase_changes.pos_date_basis` and the paged-queue indexes, and ends reviews the 0013 release left open on paused rewards; no other row changes. **Readiness requires 0014.**
- **Returns:** `purchase_credits` (one per credited purchase and program: original, corrected and returned inputs, credited quantity), `purchase_changes` and `purchase_change_lines` (append-only returns, corrections and compensating corrections of a return, with zero-impact lines). `ledger_entries.source_kind` also allows `return`.
- **Rewards:** `program_rewards.status` allows `paused` and `collected` (`earned` still means available) with their timestamps, shop and attempt; a guard keeps a collected reward final and an individual deadline never shorter. `reward_codes`, `reward_collection_attempts`, `reward_collection_qrs`, `reward_cases`.
- **Complaints:** `reward_complaints` (one unresolved per reward; transition guard) and append-only `complaint_actions`.
- **Customer:** `deletion_requests` (one open per user); `customer_notices` gains transactional kinds and subjects.
- **Platform:** the `support_agent` role. `audit_events` becomes append-only (update, delete, truncate refused).
- **Compatibility:** the 0012 release runs on 0013 but does not know paused or collected rewards; roll forward once any is recorded (0021, section 11).

Scope relationships with composite tenant keys wherever a record references another tenant-owned entity.

| Aggregate and initial tables | Keys and invariants |
|---|---|
| users, linked_identities, verified_phones, sessions | Unique provider issuer/subject and one active identity per normalized verified number; revoke sessions, keep an internal UUID independent of Cognito subject |
| retailers, brands, shops, role_assignments, invitations | Retailer-scoped brand and shop; unique active role assignment; invitation digest, accepted/revoked/expired state, server-checked shop scope |
| verification_cases, evidence_objects, review_decisions | Brand or shop subject, reviewer and decision history; private object key; separate evidence and decision retention |
| plans, plan_features, subscriptions, covered_periods, shop_addons, invoice_lines, credits, payment_events | Versioned prices, currency, service interval and actual paid amount per line; unique provider event and idempotent credit/refund allocations |
| programs, program_versions, participating_shops, offer_inventory | Fixed rule snapshot and timezone, one brand, owner-confirmed extension history, nonnegative remaining stock and auditable branch allocations |
| sales, qr_tokens, claims, receipt_references, redemptions | Shop and cashier, receipt, token digest, first scan/claim deadlines, sale status/version; unique consumed token, settled claim, and qualified once-per-number redemption scoped to offer |
| ledger_entries, progress, rewards, collection_events | Immutable delta linked to sale/program/shopper; reversal references original; unique progress and completion per customer/program; one verified collection |
| disputes, dispute_actions, outage_claims, audit_events | First-response and pickup deadlines, actor and reason, conflict review, receipt dedup across online and outage posting |
| consents, devices, reminder_state, notification_deliveries, jobs, outbox | Brand/channel consent version, local limits, delivery idempotency, bounded retention and due-time indexes |

### API families

| Command or read | Authority and result |
|---|---|
| POST /v1/invitations, /invitations/{id}/accept | Owner or assigned manager chooses shop; authenticated invitee gains exactly that assignment |
| POST /v1/programs/{id}/publish or /extend | Owner; validated dates, coverage, brand scope, version; duplicate submission returns published version |
| POST /v1/shops/{id}/sales; POST /v1/sales/{id}/qr | Assigned cashier; server-generated transaction and expiring single-use token |
| POST /v1/claims; GET /v1/sales/{id}/status?since=version | Claim binds verified actor under offer rules; status is scoped long poll, returns state/version or timeout |
| POST /v1/sales/{id}/{park,confirm-paid,void,finish-without-offer} | Allowed actor/transition; repeat produces same outcome, conflicting transition gives 409 |
| POST /v1/shops/{id}/purchases/{kind}/{id}/returns, /outage-claims, /reward-collections, /collections/confirm, /me/rewards/{id}/complaints | Separate customer, cashier and manager policies per command; auditable ledger and immutable claim result (phase 05: [Phase 05 API](#phase-05-api)) |
| POST /v1/subscription/quotes, /subscription/changes | Owner only; commit bound to quote version/expiry, settlement and idempotency |
| POST /v1/webhooks/{provider} | Verify raw callback then persist once for processing; reconcile out-of-order events against provider truth |
| GET /v1/discovery, /me/wallet, /me/history, /retailer/reports | Public or scoped projections; paginate, redact, exclude synthetic events from merchant metrics |

### Identity and session API

Phase 01, implemented. Wire schemas are in `packages/contracts`. Every route needs a session unless it is marked public. Any of them may carry `X-Tornaki-Account`, the user ID the request belongs to: under another account's session it is refused with `account_changed` (403) and does nothing ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5). Errors are `{code, message}`, plus `retryAfterSeconds` or `attemptsRemaining` where they apply.

| Route | Who | Result and error codes |
|---|---|---|
| `GET /v1/auth/config` | Public | Provider mode, offered methods, whether this API runs phone sign-in |
| `GET /v1/auth/fake/personas` | Public, `AUTH_MODE=fake` only (404 otherwise) | Registered synthetic personas |
| `POST /v1/auth/sessions` `{credential, client}` | Public; rate-limited | 201 session (mobile: tokens in the body; web: HttpOnly cookies and a CSRF token). Errors: `invalid_credential`, `unsupported_sign_in_method` (401); `account_disabled` (403); `origin_not_allowed` (403); `phone_in_use`, `identity_conflict` (409); `rate_limited` (429); `identity_provider_unavailable` (503) |
| `POST /v1/auth/sessions/refresh` | Public; refresh token in the body (mobile) or cookie (web) | 200 rotated tokens (web: new cookies and a new CSRF token in the body). Presenting any refresh token the session already rotated away, including a concurrent duplicate, revokes the session and answers 401. Clients refresh single-flight ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5). Web pages also call it after a reload to restore the CSRF token. |
| `POST /v1/auth/phone/challenges`, `…/{id}/verify` | Public; phone sign-in through the local fake only (404 with Cognito); rate-limited | 201 challenge (`delivery` is `sent` or `uncertain`); verify returns 200 with a session. Errors: `invalid_phone` (400); `whatsapp_unreachable` (422); `verification_unavailable` (503); `invalid_code` (400); `challenge_expired`, `challenge_locked` (410); `phone_in_use` (409); `rate_limited` (429) |
| `GET /v1/session`; `DELETE /v1/session` | Signed in | Current session; sign out (204) |
| `POST /v1/auth/mfa/verify`, `/v1/auth/mfa/recovery` | Signed in; rate-limited | Marks the session MFA-verified. Errors: `invalid_mfa_code` (400); `mfa_unavailable` (503) |
| `GET /v1/me`; `GET /v1/me/assignments` | Signed in | Account, identities, masked phone, active assignments |
| `POST /v1/me/sessions/revoke-all` | Signed in | Revokes every session of the user |
| `POST /v1/me/identities` `{credential}`; `DELETE /v1/me/identities/{id}` | Signed in within the last 10 minutes | Link (201, idempotent) or unlink (204). Errors: `reauthentication_required`, `stale_credential` (401); `identity_linked_to_another_account`, `last_identity` (409) |
| `POST /v1/me/phone/challenges`, `…/{id}/verify`; `DELETE /v1/me/phone` | Signed in; release also needs recent sign-in | Verify or release the account's number. Errors as for phone sign-in, plus `phone_already_verified` and `phone_is_sign_in_identity` (409) |
| `POST /v1/shops/{shopId}/shift`; `GET /v1/shops/{shopId}/staff-context` | Active manager or cashier assignment at the shop. The shift start also needs an `Idempotency-Key`, one per shop selection ([shift start](#shift-start-st-04)) | Selected shop, role and usable capabilities. Otherwise `forbidden` (403), the same response for foreign and missing shops. Shift start errors: `invalid_request` (400, key missing or malformed); `idempotency_key_reused` (409); `shift_superseded` (409) |
| `GET /v1/shops/{shopId}/assignments` | Same-shop manager, or owner with MFA | Assignments at the shop |
| `GET /v1/retailers/{retailerId}/assignments` | Owner with MFA | All assignments of the retailer. Without MFA: `mfa_required` (403) |
| `POST /v1/retailers/{retailerId}/assignments/{id}/revoke` `{reason}` | Owner with MFA | Revoked (idempotent); effective on the next request from every device. Errors: `assignment_not_found` (404); `owner_transfer_required` (409) |

### Retail, verification, billing and platform API

Phase 02, implemented. Request schemas are in `packages/contracts`. Owner writes need MFA, and recheck the assignment and session inside the write transaction. Platform routes need a platform role and MFA. Billing refusals use the same `{code, message}` body.

| Route | Who | Notes and error codes |
|---|---|---|
| `GET /v1/catalog`; `GET /v1/markets/{country}` | Public | Provisional catalog; eligibility and verification policy (legal status pending) |
| `POST /v1/retailers` | Signed in; 5 per day | Creates the retailer, the owner role and, where activation is supported, the business case. `signup_not_available` (409) |
| `GET /v1/me/retailers`; `GET /v1/retailers/{id}/overview` | Signed in; owner (no MFA) | Checklist, cases with required and optional documents, shops, subscription summary |
| `POST /v1/retailers/{id}/shops/{shopId}/pos-parking` `{posParking}` | Owner, MFA | Whether staff can suspend a bill in the shop's POS: `supported`, `unsupported` or `unknown` (default). Also accepted at shop creation. Applies to new sales; a change is audited. `shop_not_found` (404) |
| `POST /v1/retailers/{id}/profile`, `/brands`, `/shops`, `/shops/{shopId}/name` | Owner, MFA | Errors: `activation_not_supported`, `plan_required`, `shop_slot_required`, `brand_not_found`, `shop_name_locked`. A shop's `latitude` (−90 to 90) and `longitude` (−180 to 180) are JSON numbers, stored as `numeric(9, 6)`; the dashboard validates them first ([coding: Coordinate input](coding.md#coordinate-input)) |
| `POST /v1/retailers/{id}/cases/{caseId}/evidence` | Owner, MFA; 60 per hour; 8 MB body | Errors: `evidence_type_mismatch`, `evidence_type_unsupported`, `evidence_invalid` (422); `evidence_too_large` (413); `case_locked`, `requirement_unknown`. Returns the scan status. |
| `POST /v1/retailers/{id}/cases/{caseId}/submit`, `/reopen` | Owner, MFA | Errors: `evidence_missing`, `shop_location_missing` (422); `case_not_reopenable` |
| `GET /v1/retailers/{id}/subscription` | Owner (no MFA) | Plan, term, shops (with `removalEffectiveAt`), paid-through, `effectiveState` and `benefitsUntil`, entitlements, renewal, banners (`paymentPendingConfirmation`, `frozen`, `payNowOnly`), invoices, payments, refunds, credit, comparison |
| `POST …/subscription/plan`, `/quotes`, `/downgrade`, `/keep-plan`, `/cancel`, `/keep`, `/renewal-mode`, `/slots/{slotId}/{remove,keep}` | Owner, MFA | Errors: `quote_expired`, `quote_stale`, `payment_confirmation_pending`, `subscription_frozen`, `pending_change_must_be_resolved`, `automatic_renewal_unavailable`, `payment_method_required`, `not_an_upgrade`. An extension quote while a shop removal is scheduled needs `keepScheduledRemovals`; without it: `removal_choice_required` (409) with `details: {scheduledRemovals, extensionStart}`. Extension quotes return `extensionStart`, `coveredSlotIds`, `scheduledRemovals` and `removalChoice` (revision R9). |
| `POST …/subscription/changes` `{quoteId}`; `POST …/invoices/{invoiceId}/pay` | Owner, MFA; `Idempotency-Key` required | Commit and start hosted checkout. A replay returns the recorded response; the same key with another body gives `idempotency_key_reused`. The provider rejecting or never receiving the request gives `payment_unavailable` (503) and the owner may retry; an ambiguous answer gives `payment_confirmation_pending` (409) and nothing new may start until it is resolved. |
| `POST …/invoices/{invoiceId}/checkout-return` | Owner | The browser returned: the attempt becomes uncertain and the provider is looked up. Nothing is activated by the redirect. |
| `POST /v1/webhooks/{provider}` | Public, signature over the raw body | 200 `{received, duplicate}`; 400 for an invalid signature. Stored only; the worker applies it. |
| `GET`, `POST /v1/fake-gateway/checkout/{reference}[/complete]` | Public, fake gateway only (404 otherwise) | Synthetic hosted page |
| `POST /v1/shops/{shopId}/invitations`; `GET …/invitations`; `POST …/invitations/{id}/revoke`; `POST /v1/invitations/accept` | Owner (MFA) or same-shop manager (cashiers only); invitee | Single-use token in the link fragment. Errors: `invitation_used`, `invitation_expired` (410); `already_assigned`, `self_invitation` (409) |
| `POST /v1/shops/{shopId}/assignments/{id}/revoke` `{reason}` | Same-shop manager, or owner with MFA (revision R4) | Cashiers only: `revocation_not_permitted` (403); `assignment_not_found` (404) |
| `GET /v1/platform/me`; `/verification/cases[/{id}]`; `POST …/claim`, `/release`, `/decision`; `GET …/evidence/{evidenceId}` | Platform staff with the capability, MFA | `conflict_of_interest`, `case_assigned`, `case_not_assigned`, `reason_required`. Evidence is an attachment for the assigned reviewer only. |
| `GET /v1/platform/moderation/shops`; `POST …/{shopId}/decision` | Moderator, MFA | |
| `GET /v1/platform/finance`; `POST …/cases/{id}/{propose,approve}`, `…/refunds/{id}/{propose,approve}`, `…/adjustments`, `…/bank-transfers[/{id}/approve]`, `…/compensations/{id}/{propose,approve}` | Finance operator proposes, a different finance approver approves; MFA; roles rechecked inside the transaction | `proposal_required` (a system suggestion must be proposed by a named operator first), `self_approval_forbidden`, `amount_differs_from_formula` (compensation amounts are fixed by revision R6), `bank_transfer_term_unsupported`, `amount_mismatch`. A bank transfer's `amountMinor` is a positive JSON integer of the invoice currency's minor units, never a string; the console validates it first ([coding: Integer input](coding.md#integer-input)) |
| `GET`, `POST /v1/platform/staff`; `POST …/staff/{id}/revoke` | Platform administrator, MFA | `self_grant_forbidden`, `dual_control_conflict`, `role_already_granted` |

### Programs, contact details and cashier tiles API

Phase 03, implemented ([0014](../decisions/0014-programs-and-loyalty-ledger.md)). Request schemas are in `packages/contracts`. Refusals use the `{code, message}` body, plus `details` where a fact helps the caller decide (for example `maxEndDate`). An unknown program, and a program outside a manager's shops, answer `program_not_found` (404). Another retailer's staff get `forbidden` (403), whether the program exists or not.

| Route | Who | Notes and error codes |
|---|---|---|
| `GET /v1/retailers/{id}/program-builder` | Owner (no MFA) or a manager of the retailer | Brands with the shops in the actor's scope (verified flag and zone), the plan's `templates` (`item_stamp_card`, `visit_card`, `spend_target`, each with its mechanic and input kind), plan mechanics, currencies, emblems, paid-through and effective state, and contact status (owner only) |
| `GET /v1/retailers/{id}/programs`; `GET …/programs/{programId}` | Owner (all), or a manager (programs with one of their shops) | Program views with `phase` (draft, scheduled, active, expired) from the clock and `template`; the detail adds `maxEndDate`, `paidThrough` and the version history |
| `POST /v1/retailers/{id}/programs`; `PUT …/programs/{programId}` `{…, draftRevision}` | `program.draft` at every chosen shop: a manager at their own shops, or the owner with MFA | The earning rule is one of `{mechanic: 'stamps', threshold, stampsPerItem, qualifyingItem}`, `{mechanic: 'visits', threshold, currency, minSpendMinor}` (inclusive minimum) or `{mechanic: 'points', threshold, currency, unitMinor, pointsPerUnit}`. Errors: `cross_brand_shops` (422, `details.shopIds`), `brand_not_found`, `program_invalid` (422, `details.problems`, for example `qualifying_item_required`, `min_spend_invalid`, or `reward_currency_mismatch`: a Visit card's or Spend target's fixed reward in another currency than its spend condition, business-flow revision R15), `draft_stale` (409), `program_published` (409) |
| `POST …/programs/{programId}/publish` | Owner, MFA | A repeat returns the published program. Errors, in order: `program_invalid` (the same validation as a draft save, so a mixed-currency draft stored before R15 is refused with `reward_currency_mismatch` and nothing changes); `contact_verification_required` (409, email and mobile flags); `verification_required` (409, business, brand and unverified shops); `mechanic_not_in_plan`; `subscription_frozen` or `subscription_inactive` (409); `shop_not_covered` (409); `start_in_past` (422); `beyond_paid_coverage` or `no_paid_coverage` (409, `maxEndDate`) |
| `POST …/programs/{programId}/corrections` `{name?, description?, emblem?, reason}` | Owner, MFA | A new version. Errors: `program_not_published`, `program_expired` |
| `POST …/programs/{programId}/extension-preview` `{endDate}`; `POST …/extend` | Owner (the preview without MFA, the extension with MFA) | The preview applies the same checks as the extension and returns the previous and new deadlines, `maxEndDate`, `uncoveredShopIds` and the outcome (`extend`, `unchanged`, `shortening`, `program_expired`, `beyond_paid_coverage`, `no_paid_coverage`, `shop_not_covered`, `subscription_frozen`, `subscription_inactive`). `extend` with the current end returns `extended: false`. Errors: `shortening_not_allowed` (422), `program_expired`, `beyond_paid_coverage` (`maxEndDate`, capped at the earliest scheduled removal of a participating shop), `shop_not_covered` (409, `details.shopIds`), `subscription_frozen` |
| `POST /v1/retailers/{id}/contact-email/challenges`; `POST …/contact-email/verify` `{code}` | Owner, MFA; 5 codes per retailer per hour | Masked address. Errors: `invalid_code` (400, `attemptsRemaining`), `challenge_expired`, `challenge_locked` (410), `contact_email_missing`, `email_unavailable` (503), `rate_limited` |
| `GET /v1/shops/{shopId}/program-tiles` | Active cashier or manager assignment at the shop (`qr.purchase.issue`) | Live programs at the shop (published, inside their window) with status `available`, `frozen` or `inactive` from effective entitlement for the shop; `operationalStatus`; per tile its `template` and `input`: `{kind: 'item_quantity', scope: 'program', fields: ['itemCount'], qualifyingItem, reuseKey}`, `{kind: 'transaction_spend', scope: 'transaction', fields: ['transactionSpendMinor', 'currency'], currency, minSpendMinor, minimumInclusive: true, reuseKey}` or `{kind: 'eligible_spend', scope: 'program', fields: ['eligibleSpendMinor', 'currency'], currency, unitMinor, reuseKey: null}` ([selection inputs](#program-selection-inputs)) |
| `POST /v1/shops/{shopId}/program-selection` `{currency?, transactionSpendMinor?, programs?: [{programId, itemCount?, eligibleSpendMinor?}]}` | Same | [Selection inputs](#program-selection-inputs). Each candidate is bound to the published version in force now and judged by its own rule and inputs. Preview of the sharing set and exclusive choices, with each program's version, accepted inputs, quantity and template, and excluded programs with reasons (for example `missing_item_count`, `missing_transaction_spend`, `missing_spend`, `below_minimum_spend`, `currency_mismatch`, `nothing_earned`, `version_snapshot_invalid`). Errors: unknown fields, including the former shared `itemCount` and `spendMinor` (400); `selection_inputs_invalid` (422, `details.problems` of `unknown_program_input`, `duplicate_program_input`, `input_not_applicable`). Nothing is recorded |

Loyalty credit is recorded only by the checkout routes below, inside their own transactions.

### Checkout API (phase 04)

Implemented under owner decision 41 ([0017](../decisions/0017-checkout-transactions.md)). Request schemas are in `packages/contracts`. Every write except the first scan needs an `Idempotency-Key`. Bearer tokens travel only in request bodies. Cashier writes send `expectedVersion`; a conflict (409) carries the current sale in `details.sale`. Every command on a sale with `reconciledByOutage: true` is refused with `sale_reconciled_by_outage` (409): its purchase was credited through an outage claim ([0019](../decisions/0019-outage-reconciliation-and-proof-scans.md)). Issuing a QR refuses a receipt already credited that way, as creation does.

**Paged lists.** `GET …/sales`, `GET …/outage-claims`, `GET …/related-purchases` and `GET /v1/outage-claims/shops` take `limit` (1 to 50, default 20) and `cursor` (the previous page's `nextCursor`), and answer `nextCursor`, null on the last page. The order is an immutable time and the ID (for shops, the name and the ID), so pages of unchanged data neither skip nor repeat a row. A malformed cursor, or one of another shop, is `invalid_request` (400).

**Phase 05 lists** (owner decision 53, P05-14 and P05-18). The wallet, notices, the customer's complaints, the manager's complaint views and review cases, support's queue, and both histories take `listPageQuery`: a cursor is `<list>.<id>`, the list naming what it continues, including its view and order (`wallet`, `notices`, `complaints`, `shop-complaints-<view>`, `reward-cases-<status>`, `support-complaints-<view>`, `history-<kind>`, `shop-history-<kind>`), and the ID the last record shown. A cursor of another list, view, order or kind, of another customer, shop or retailer, an unknown ID, or a malformed one, is `invalid_request` (400). The anchor is looked up within the reader's own scope and only its immutable ordering values are used, never its status, so a record that changed status after its page was shown still continues the list; a cursor is a position only and grants no access. Phase 04 lists keep their plain-ID cursor. Queries per page: the first page as before; a later page adds one (the anchor): customer history 1 and 2, shop history (authorization, page, audit) plus 1, manager complaints and support 3 and 4, cases 2 and 3.

**Histories** (P05-14). The customer's and the shop's histories merge several sources (purchases, outage purchases, returns and corrections, rewards earned and collected, complaints; for the shop, purchases, outage purchases, changes and collections) newest first by (time, ID). Each source reads `limit + 1` rows in that same order, so a page always knows whether another follows, even when every record comes from one source; collected rewards are ordered by their collection's ID as the tie-breaker. The anchor's time is read back exactly as stored (microseconds), never rounded through the client.

| Route | Who | Result and error codes |
|---|---|---|
| `POST /v1/shops/{shopId}/sales` | `qr.purchase.issue`, with the shift started at this shop | `posCanPark` in the answer comes from the shop's setting; sending it is refused (400). 201 `{sale, qr, replayed}`; `qr` holds the token and claim URL once, and is null on a replay. Errors: `shift_shop_required`, `purchase_qr_unavailable` (409); `selection_inputs_invalid`, `nothing_to_credit`, `offer_unavailable`, `receipt_reference_invalid`, `till_id_invalid`, `receipt_reference_required` (422); `receipt_already_credited`, `receipt_till_ambiguous` (409) when an outage claim already credited the receipt |
| `GET /v1/shops/{shopId}/sales?scope=open\|reconciliation`; `GET …/sales/by-reference/{reference}` | `qr.purchase.issue`; `reconciliation` needs `sale.void_any_unsettled` (manager) | Paged, oldest first: parked and awaiting-payment sales; the manager's shift-close list adds scanned ones. `sale_not_found` (404) |
| `GET /v1/shops/{shopId}/offers` | `qr.purchase.issue` | Offers attachable here now, with the stock left (shown, not reserved) |
| `GET /v1/sales/{saleId}`; `GET …/status?since=version` | `qr.purchase.issue` at the sale's shop | Committed state. `status` is the 25-second long poll |
| `POST /v1/sales/{saleId}/edit`, `/qr` | `qr.purchase.issue` | Invalidate the live QR; issue a fresh one (corrected `inputs` only after Edit: `inputs_locked`) |
| `POST /v1/sales/{saleId}/park`, `/resume`, `/finish-without-offer` | `qr.purchase.issue` | `parking_unavailable`, `offer_not_open`, `sale_state_conflict`, `sale_final`, `sale_version_conflict` (409) |
| `POST /v1/sales/{saleId}/confirm-paid` `{receiptReference?, tillId?}` | `sale.confirm_payment` | `receipt_required` (422); `receipt_already_credited`, `receipt_till_ambiguous`, `credit_refused` (409) |
| `POST /v1/sales/{saleId}/void` `{reason}` | The issuing cashier, or a same-shop manager | `reason` is `payment_failed` or `bill_cancelled`; never after settlement |
| `POST /v1/claims/scan`, `/v1/claims/pending` | Public; rate-limited | The private pending claim. `qr_invalid`, `qr_expired`, `qr_invalidated` (410); `already_processed` (409); `claim_not_found` (404). A scan uses the code: the web page asks the shopper before sending one while another purchase is unfinished (revision R21), and keeps or shows an answer only when it is a complete pending view (revision R22; [0020](../decisions/0020-proof-capacity-and-related-purchases.md), section 7) |
| `POST /v1/claims` `{pendingToken, programIds?}` | Signed in | The receipt (ordinary credit, or an offer approval with provisional credit). `choice_required`, `already_processed`, `out_of_stock`, `receipt_conflict`, `entitlement_unresolved` (409); `choice_invalid` and the other offer refusals such as `phone_verification_required`, `staff_excluded`, `already_redeemed` (422); `claim_expired`, `sale_voided` (410); `self_claim_forbidden` (403) |
| `POST /v1/claims/lookup`; `GET /v1/me/purchases/{saleId}` | Signed in, own claims only | The original receipt with its live settlement state |
| `POST /v1/outage-claims`; `GET /v1/outage-claims/shops`; `GET /v1/me/outage-claims` | Signed in; 8 MB body | `outage_not_recorded`, `outage_window_closed` (422); `outage_claim_duplicate`, `idempotency_key_reused` (409); the evidence errors. An identical retry returns the existing claim (`replayed: true`) at any time, without the daily limit, another upload or another scan. A client keeps the key until the outcome is known ([0020](../decisions/0020-proof-capacity-and-related-purchases.md), section 3). `shops` is paged and takes `q` (up to 60 characters of a shop or brand name); it answers `{shops: [{id, name, brand}], nextCursor}`, active shops only |
| `GET /v1/shops/{shopId}/outage-claims?view=pending\|support\|history`; `GET …/{id}/evidence` | `outage_claim.review` (same-shop manager) | Paged. Each claim carries `competingClaims`, `receiptCredits`, `onlineSales` (reference, state, receipt, `resolution`, `match`) and `blocker`, why Approve cannot credit it now. Proofs still in quarantine are scanned within fixed limits (at most 5 external operations running per process, including those that outlived their timeout; a wait of at most 2 seconds), so the page answers while the scanner is slow or down; `evidenceStatus` is always the committed one. The proof is an attachment, `no-store`, audited for each read; the web client names its account and saves the file only once the API has confirmed it again ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5) |
| `GET …/outage-claims/{id}/related-purchases` | `outage_claim.review` | Paged, by purchase time. Never-scanned online purchases of the shop within 15 minutes of the claimed time that the receipt does not match: `{purchases: [{id, reference, status, purchasedAt, receiptReference, tillId, total}], nextCursor}`; `total` is `{amountMinor, currency}` only when the whole transaction's total was recorded. Information only; writes nothing and never affects `blocker` or a decision |
| `POST …/outage-claims/{id}/preview` `{inputs?}` | `outage_claim.review` | Writes nothing. The programs open at the purchase time with what to enter and, with `inputs`, the options the purchase had |
| `POST …/outage-claims/{id}/decision` `{decision, reason, inputs?, programIds?}` | `outage_claim.review` | Approve, reject or refer to support. A client keeps the key and the exact request until the outcome is known ([0020](../decisions/0020-proof-capacity-and-related-purchases.md), section 5), as for `POST /v1/claims`. Approving a contested receipt, an ambiguous till or an unresolved history commits `needs_support`. `receipt_already_credited`, `online_transaction_unresolved` (`details.onlineSales`; also while another request is changing the purchase: try again), `receipt_ownership_contested` (reject only), `evidence_not_clean`, `outage_claim_decided` (409); `choice_required`, `choice_invalid`, `nothing_to_credit` (422) |

### Phase 05 API

Implemented under owner decision 51 ([0021](../decisions/0021-returns-rewards-complaints.md)). Wire schemas are in `packages/contracts`. Every route needs a session; every mutating route an `Idempotency-Key` (claim-first, 0017); collection tokens travel only in request bodies. Retailer routes answer a foreign or missing record alike (`purchase_not_found`, `complaint_not_found`, `case_not_found`, or `forbidden` for the shop). Staff reads write `staff_read.*` audit events.

| Route | Who | Result |
|---|---|---|
| `GET /v1/shops/{shopId}/purchases?reference=` or `?receipt=&date=[&till=]` | Same-shop manager (`sale.return`) | This shop's final purchases (claimed or settled sales, approved outage claims) |
| `GET /v1/shops/{shopId}/purchases/{sale\|outage_claim}/{id}` | Same-shop manager | Per program: original, corrected, returned and remaining inputs, credited quantity, open or ended; every change with its lines; no customer identity |
| `POST …/{id}/returns` `{reason, posReference?, posTillId?, posBusinessDate?, full \| returned}` | Same-shop manager | A return (D1 to D4). `posBusinessDate` (`YYYY-MM-DD`) is required with `posReference` (decision 52, D5): from the purchase's business date to the shop's business date now (`pos_business_date_required`, `pos_business_date_invalid` with `reason` `future` or `before_purchase`); the detail view gives `shopBusinessDate` as the default and each change's `posBusinessDate` and `posDateBasis` (`pos_refund`, or `recording_date` for 0013 rows). `pos_reference_required`, `pos_return_already_recorded` (same retailer, shop, refund date, till and reference), `return_exceeds_purchase`, `return_empty`, `currency_mismatch` |
| `POST …/{id}/corrections` `{reason, actual}` | Same-shop manager (`sale.correct`) | A correction (D5); `program_ended`, `correction_below_returned`, `correction_empty` |
| `POST …/{id}/returns/{changeId}/corrections` `{reason, returned}` | Same-shop manager | Restates what that return took back (zero undoes it) |
| `GET /v1/shops/{shopId}/history?cursor=&limit=` | Same-shop manager | The shop's purchases, returns, corrections and collections, newest first; each row's `purchase` `{kind, id}` opens its returns screen (decision 52, P05-R02) |
| `GET /v1/shops/{shopId}/reward-cases?status=&cursor=&limit=`; `POST …/reward-cases/{id}/resolution` `{outcome, reason}` | Same-shop manager (`dispute.respond`) | Review cases; `kept_by_customer`, `settled_at_till`, `other` (after collection) or `manager_released` (unconfirmed handover) |
| `GET /v1/shops/{shopId}/complaints?view=&cursor=&limit=` (`actionable` default, `support`, `rejected`, `appeal_ended`, `resolved`; decision 52), `GET …/complaints/{id}`; `POST …/responses` `{message}`, `POST …/decision` `{outcome, reason}` | Same-shop manager while the shop owns the case | `complaint_with_support` once support owns it by the clock |
| `POST /v1/shops/{shopId}/reward-collections` `{code}` | Cashier or manager (`reward.verify_code`) | Verifies and reserves; `reward_code_invalid` (wrong, expired, used, foreign), `reward_reserved`, `reward_under_review`, `reward_paused`, `reward_expired`, `reward_already_collected`; rate-limited |
| `GET /v1/reward-collections/{id}`; `POST …/qr`, `…/cancel`, `…/handover-report` `{note?}` | The attempt's cashier at its shop (`qr.collection.issue`) | Attempt state (expiry by the clock); the QR link `{web}/r/#t=tc_…` with `expiresAt` (D8); a lost QR answer returns `qr: null` |
| `POST /v1/collections/preview`, `POST /v1/collections/confirm` `{token}` | The reward's customer | What would be confirmed; the collection (once, replayed by the same customer); `collection_code_invalid` for anyone else, `collection_code_expired` |
| `GET /v1/me/wallet?cursor=&limit=`, `GET /v1/me/rewards/{id}`, `GET /v1/me/history?cursor=`, `GET /v1/me/notices?cursor=&limit=` | The customer | Loyalty records only (no money, I9). Wallet pages are programs newest first, each with its reward; a reward has `deadline` (effective), `extendedUntil` (only when an individual deadline passes the program's end) and `handover` `{reviewId, reportedAt, shop}` when a review waits. A pickup notice's `pickupUntil` is the reward's effective deadline now, with `timeZone` (decision 52, P05-10) |
| `POST /v1/me/rewards/{id}/code` (Idempotency-Key) | The customer | A fresh short code (ten minutes, HMAC digest stored); rate-limited. The same key again returns `code: null, recovered: true` and replaces nothing (decision 52, P05-11) |
| `POST /v1/me/rewards/{id}/handover` `{reviewId, answer}` | The customer | Resolves that review only: `received` records the collection (an available reward only), `not_received` ends the hold; the same committed answer replays; `handover_review_closed`, `handover_review_not_found` (decision 52, P05-07) |
| `POST /v1/me/rewards/{id}/complaints` `{shopId, description}`; `GET /v1/me/complaints?cursor=&limit=`, `GET /v1/me/complaints/{id}`; `POST /v1/me/complaints/{id}/escalation` | The customer | One unresolved complaint per reward; escalation rules D10 |
| `GET`, `POST /v1/me/deletion-request` `{confirm: true, channel}` | The customer, recently authenticated | Intake only (D15); `reauthentication_required` |
| `GET /v1/platform/support/complaints?view=&cursor=&limit=`, `GET …/{id}`; `POST …/notes` `{kind, message}`, `POST …/decision` | `support_agent` with MFA | Queue by the clock, masked phone, notes, final decision; `conflict_of_interest` |

**Command answers** (owner decision 53, P05-16). A successful status is not a usable answer by itself. Both clients check every phase 05 command's answer with the shared checks in `packages/domain/src/rewards/answers.ts` before ending the operation that sent it: the record it names (the reward, review, attempt, complaint, case or purchase sent for), its state discriminators, required and nullable fields, instants, counts and, for a short code, the code's format. The code answer has exactly two usable shapes: fresh (`recovered: false`, a six-character code from the code alphabet, `active: true`, `expiresAt` after `serverTime`) and recovered (`recovered: true`, `code: null`, `active` and a nullable `expiresAt`). An empty, cut-off, malformed or foreign body, and any 5xx even with an error code, is an unknown outcome: the client keeps the key and the exact request and resends them, and the server answers from what it recorded. A refusal the API judged (4xx other than 401, 403 and 429) ends the operation.

### Program selection inputs

Finding 2 of the final phase 03 review: one shared item count could credit unrelated programs. The purchase is now stated as `PurchaseInputs` (`packages/domain/src/programs/selection.ts`):

| Fact | Scope | Read by |
|---|---|---|
| `currency` | The transaction | Visit cards and spend targets (must equal the program currency) |
| `transactionSpendMinor` | The transaction (the verified total) | Every Visit card, each against its own inclusive minimum (R13) |
| `programs[].itemCount` | That program only | That item stamp card |
| `programs[].eligibleSpendMinor` | That program only | That spend target |

An item count or eligible spend is never reused for another program by the server: a program without its own entry has no such input (`missing_item_count`, `missing_spend`), and an explicit zero earns nothing. Where qualification is genuinely identical, the client states the value for each program; the tile's `reuseKey` says when a value already entered applies (Visit cards share `transaction_spend:<currency>`; stamp cards share only an identical published qualifying-item definition; spend targets never). An entry for a program that is not a candidate at the shop (another shop, brand or retailer, or unknown), a repeated entry, or a field the program's template does not read is refused as a whole. `programEarningInputs(rule, programId, purchase)` derives one program's `EarningInputs`; phase 04 passes exactly those to `recordEarning`. The ledger accepts only the fields its mechanic reads (`acceptedEarningInputs`; a misrouted program-specific field is `input_not_applicable`), binds the request digest to them and records them as `earning_inputs`, so a retry with changed qualifying inputs is `operation_conflict`.

**Ledger interface for phases 04 and 05** (`apps/api/src/loyalty/ledger.ts`; [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md)). `recordEarning`, `reverseEntry` and `adjustProgress` run in the caller's transaction after the caller's authorization and return a `LedgerResult`: entry, operation, program version applied, quantity, the balance **when the operation committed**, completion and reward, and `duplicate`. A retry returns the stored original result; the same identity with other inputs is `operation_conflict`; a sale already credited to another customer is `source_already_credited`; an entry from before 0007 is `original_result_unavailable`. Earning is judged at `occurredAt` under `resolveProgramVersionAt` and `loadHistoricalEntitlement`: `before_publication`, `program_not_active`, `shop_not_participating`, `earning_not_allowed`, `entitlement_unresolved`, the template refusals, and `balance_out_of_range` past ±(2⁵³ − 1). Any refusal means: roll the transaction back. `currentProgress` reads today's balance.

`staff-context` and `shift` responses gain `operationalStatus` (active, payment pending, frozen or inactive), as revision R3 asks for cashiers. It comes from the time-aware effective entitlement, never from the stored status alone.

Generate OpenAPI and a typed client. Include sanitized examples for success, expired token, quota reached, verification required, duplicate retry, denied scope and conflict. Keep raw tokens out of URLs used for telemetry; redact claim links at every logging boundary.

## Checkout transactions

Governing sections: business flow *Languages, frameworks, and deployment* (Database row: "Keep the purchase record, loyalty credit and attached offer redemption in one transaction"), *Customer signup and checkout*, *Promotional sale settlement*, and [checkout rules](../product/checkout-rules.md).

Each row below is one database transaction. Each transaction also writes the audit event, the idempotency record for its operation ID (see the next section) and its outbox events. Network calls to WhatsApp, push, email, the gateway or accounting never run inside the transaction; the worker delivers them from the outbox. Serialize competing writers with a row lock or version check on the sale and offer rows, and rely on the unique constraints in the index table further down.

| Command | Commits together |
|---|---|
| Create sale and issue QR | Sale with shop, cashier, earning inputs, optional receipt reference, status and version; token digest with its five-minute first-scan deadline. **Edit** invalidates the previous token in the same transaction that issues the new one. |
| Ordinary claim | Consume the token once; claim bound to the authenticated customer; sale status and version; enrollment and progress row for each credited program; ledger entries for each program, with the sharing set or exclusive choice recorded on the purchase; reward when a threshold is met; outbox events for the cashier wake-up and reward-ready notice. |
| Claim awaiting signup | Private pending claim with a deadline at the earlier of 24 hours from first scan or program end; sale marked scanned so the cashier returns to the tiles. No ledger entry until the signed-in customer completes the claim, which then commits as an ordinary claim. |
| Capped or customer-specific offer approval | Everything in an ordinary claim, with the credit recorded on the sale as provisional rather than in the ledger ([0017](../decisions/0017-checkout-transactions.md), section 9), plus eligibility checks against locked rows (verified WhatsApp number, staff exclusion, once per number, cashier and shop limits), the redemption row, a stock decrement that keeps remaining stock nonnegative under the global ceiling and branch allocation, sale state **approved · awaiting payment**, and provisional credit. An anonymous scan writes none of this. |
| Confirm paid, or a verified POS payment event | Sale settled after a version check; receipt reference and actor; the provisional credit is recorded in the ledger and becomes usable; redemption settled. |
| Void before settlement | Sale voided; provisional credit cancelled (it never reached the ledger); slot released once (stock restored, redemption voided). |
| Finish without offer | Discount eligibility closed; ordinary credit committed as in an ordinary claim. |
| Park expiry of an unapproved attempt | Attempt closed. No slot consumed and no credit granted. An approved sale is never voided by this timer. |
| Collection confirmation | Collection token consumed; one verified collection per reward. |
| Return | Ledger reversals that reference the original entries; recomputed progress in each affected program; honor or pause effect on uncollected rewards; manager review case when a collected reward falls below its threshold. |

## Idempotent retries and receipts

Governing sections: business flow *Cashier checkout* ("Retry the original transaction using the same identifier. If confirmation was lost, recover its recorded result") and *Promotional sale settlement*. General rules are in the [coding contract](coding.md).

- **Operation ID.** Every mutating checkout and billing command carries a client-generated operation ID in an `Idempotency-Key` header, scoped to the authenticated actor and the command. For checkout, the server claims the key, with a hash of the request, before the effects and in their transaction ([0017](../decisions/0017-checkout-transactions.md), section 5).
- **Same key and same payload.** After rechecking the session and authorization: a shopper's claim returns its immutable receipt (the same transaction ID, credited programs, progress and any reward); a cashier or manager command returns the live committed state, never a stored copy or a bearer token. This is how a shopper whose phone lost signal after scanning gets the original receipt and exactly one credit.
- **Same key while the first request is still running.** The second request waits for the first transaction, which is short and holds no network call, then replays it, or runs if the first rolled back.
- **Same key with a different payload.** Return a conflict and make no change.
- **Rescan without the key.** A camera re-read or a fresh app session uses the token digest as the natural key. If the same customer already consumed the token, return that customer's recorded receipt. If another customer consumed it, or it expired, return the distinct already-processed or expired response without revealing who claimed it.
- **Cashier after a lost acknowledgement.** The client shows **Pending** or **Settlement pending** and reads `GET /v1/sales/{id}/status`. It resends with the same operation ID only if the state has not advanced. When Confirm paid and Void race, the version check lets one win. The other receives 409 with the final state.
- **Permanent guards.** The consumed token, claim, redemption and ledger uniqueness constraints keep enforcing one effect after the replay record expires. Checkout records are deleted after 30 days; shift-start and billing records are kept ([0017](../decisions/0017-checkout-transactions.md), section 6).
- **Payment callbacks** follow [billing: payment callbacks, duplicates and timeouts](../product/billing.md#payment-callbacks-duplicates-and-timeouts).

### Shift start (ST-04)

Implemented under owner decision 37 (December 16, 2026) for `POST /v1/shops/{shopId}/shift` only; checkout-wide idempotency stays phase 04. The shift start sets the session's active shop and audits `shift.started`; it has no other effect. The code is `StaffService.startShift` (`apps/api/src/authorization/staff.service.ts`).

- **Operation.** One logical shift start is one deliberate opening of a shop: a shop chosen from the list, "Change shop" followed by a choice, the automatic opening of a cashier's only shop, or the web dashboard's **Start shift here**. Its client generates one `Idempotency-Key` for it (8 to 128 of `A-Z a-z 0-9 - _`, the billing format). Transport resends, a retry after a lost or uncertain answer, the retry after a coordinated token refresh, and the user's **Try again** for that start all carry the same key. A new deliberate selection, including a return to a shop selected earlier, gets a new key. A missing or malformed key is `invalid_request` (400) with no effect; both current clients send one (the mobile cashier panel and the web staff page).
- **Scope and binding.** The record lives in `idempotency_records` under the primary key (actor, `shift.start`, key). Its request hash covers the session and the shop, so the same key from another session of the same user, or for another shop, is `idempotency_key_reused` (409) and changes nothing. Keys of different users never interact. The record stores only the hash and `{retailerId, shopId}`: no token, credential or session identifier.
- **Key uniqueness (ST-09, owner decision 38).** Because the session is in the hash, not the primary key, a key must be unique among all of the user's shift starts, across every session and device, for as long as the records are kept (see retention). Uniqueness within one session is not enough. The web uses `web-` plus a random UUID. The app uses `m-` plus a random UUID, or random bytes, from the engine's `crypto`; without it, it falls back to the time in milliseconds, a process counter and about 50 bits of `Math.random` (`apps/mobile/src/operation-id.ts`, which explains the residual chance). A collision is refused safely and never applied: from another session or for another shop it is `idempotency_key_reused`; from the same session and shop it is a replay that writes nothing, or `shift_superseded`.
- **One transaction, in this order.** (1) The assignment is locked `FOR SHARE` and `shift.start` checked (403 when revoked, foreign or absent). (2) The operation is claimed: its record is inserted with `ON CONFLICT DO NOTHING` (the insert's foreign key also share-locks the user row, `FOR KEY SHARE`). (3) The session is locked `FOR NO KEY UPDATE` and its user `FOR SHARE` (`SessionService.lockActiveForChange`), and the session must still be usable (401 after sign-out, revocation, expiry or a disabled user). (4) A new operation records the active shop and writes `shift.started`; a replay writes nothing. A failure at any step rolls back the record with the effects, so a later retry with the same key runs once.
- **Concurrency.** The claim is the serialization point for one key. A concurrent request with the same key waits on the primary key until the first transaction ends. It then finds the committed record and replays, or claims the key itself if the first rolled back. At most one request reaches step 4, and none executes its effects before the claim is decided. The waiting request holds only the assignment's share lock, never the session's, so it cannot deadlock with the first one's session update. The existing lock order against revocation and sign-out (assignment, then session) is unchanged.
- **Different operations on one session (ST-07, owner decision 38).** Until decision 38, step 3 took the session `FOR SHARE`. Two shift starts with different keys on one session could both hold that shared lock, then each wait for the other in step 4's update: a lock-upgrade deadlock, and PostgreSQL aborted one with `40P01`. Step 3 now takes the session in the mode the update needs, so the second start waits at step 3, holding no session lock, until the first commits or rolls back. Then it rechecks the session and runs. Each distinct operation commits once, with one record and one `shift.started`. The active shop is that of the last one committed; the server's commit order decides, never a client timestamp. A replay queued behind a newer selection then finds that selection and answers `shift_superseded`. Only the shift start uses this lock. Other protected writes keep their shared lock and still run concurrently with each other; one of them and a shift start on the same session now wait for each other at the lock instead of at the update. Token refresh locks the session `FOR UPDATE` and its user `FOR SHARE`. Before decision 38 it locked the user `FOR UPDATE`, and a refresh arriving between a shift start's claim and its session lock deadlocked with it, because the claim already held the user `FOR KEY SHARE` ([0006](../decisions/0006-tenant-isolation.md)). Evidence: [status](../delivery/status.md#shift-concurrency-and-operation-safety-st-07-to-st-09--december-16-2026).
- **Web coordination (ST-08, owner decision 38).** The staff page sends one shift start at a time (`apps/web/lib/shift-start.ts`). Every **Start shift here** button is disabled while a start is out, and a synchronous guard refuses a second press in the same tick. A press on the same shop after an uncertain failure resends the pending key. A success, a refused replay or another shop begins a new key. A result changes only its own operation's state, and none applies after sign-out or leaving the page. The status shows the start that completed, or "Starting the shift at …" while one is out. This guards one page only; other tabs and clients rely on the server's serialization above.
- **Replay.** Every replay passes the current checks of steps 1 and 3 first, so a revoked assignment, a signed-out, revoked or expired session, or a foreign shop is refused as for a new request; a key is never a credential. The stored body is not returned. While the session's active shop is still the operation's shop, the answer is the present staff context, computed now (capabilities and operational status as they are). Once the cashier has selected another shop, or a revocation has cleared it, the replay is `shift_superseded` (409, "Select the shop again") and nothing changes. An old operation can therefore never restore a shop the cashier has left.
- **Retention.** Shift records are kept with the billing records: one small row per shop selection. The phase 04 retention decision leaves them out, because a shift start has no permanent guard behind its record ([0017](../decisions/0017-checkout-transactions.md), section 6). No cleanup was added, so today a key stays reserved for its user and command indefinitely. A later retention window shortens how long keys must stay unique, not the clients' obligation while a record exists.
- **Shared with checkout.** A same-key request still running is waited for, not answered 409 in-progress, because the shift transaction is short and holds no network call. A replay answers with the present state rather than the recorded body, because the staff context carries permissions that must not be stale.

## Indexes and uniqueness for checkout

The uniqueness constraints are required: the business flow names unique claim identifiers, single-use tokens and once-per-number redemption. The supporting indexes are expected from Launch. Define each one in the migration of the phase listed, and verify its query plan against seeded volume (test DB-01 in the [test strategy](../testing/test-strategy.md)). Table and column names are illustrative.

| Query or invariant | Constraint or index | Phase |
|---|---|---|
| Find a QR token by digest at scan | Unique `qr_tokens(token_digest)` | 04 |
| A purchase token is consumed once | Unique claim per token; unique settled claim per sale | 04 |
| Replay a retried command | Unique `(actor_id, command, idempotency_key)` | 04 |
| Long-poll status read | Primary key on `sales(id)` with a tenant-scoped composite key `(retailer_id, id)` | 04 |
| Assignment check on every cashier operation | Partial unique `role_assignments(user_id, shop_id)` where active | 01 |
| Tiles: active programs at the selected shop | `program_shops(shop_id, program_id)` index; program window filter on `programs(starts_at, ends_at)` | 03 (implemented) |
| Customer progress within a program | Primary key `program_progress(program_id, customer_id)`; unique `program_rewards(program_id, customer_id)` (one reward per named program) | 03 (implemented) |
| Earn once per sale and program; find entries for reversal | Unique `ledger_entries(program_id, source_kind, source_ref)` where `entry_kind = 'earn'` (a sale is `source_kind = 'sale'`); index on `(source_kind, source_ref)` | 03 (implemented) |
| Customer history | `ledger_entries(customer_id, recorded_at, id)`; customer indexes on `purchase_changes`, `program_rewards`, `reward_complaints` | 05 (implemented) |
| Capped offer once per verified number | Partial unique `redemptions(offer_id, verified_phone_id)` where approved or settled | 04 |
| Offer stock | One `offer_inventory` row per offer and branch allocation, with a nonnegative check | 04 |
| Retailer-filtered purchase history | `sales(retailer_id, shop_id, created_at, id)` for cursor pagination | 04 |
| Outage review pages | `outage_claims(shop_id, status, submitted_at, id)`; partial `(shop_id, submitted_at, id)` for decided claims | 04 |
| Reconciliation pages | Partial `sales(shop_id, created_at, id)` where scanned, parked or approved | 04 |
| Claims and online purchases of one receipt | `outage_claims` and partial `sales` on `(retailer_id, shop_id, business_date, receipt_reference)`; partial `sales(customer_id, shop_id, business_date)` without a receipt | 04 |
| Online purchases credited through an outage claim | Partial `sales(outage_claim_id)` where set | 04 |
| Never-scanned purchases near an outage claim | Partial `sales(shop_id, purchased_at, id)` for `issued`, `editing`, `qr_expired` | 04 |
| Receipt deduplication across online purchases and outage claims | Partial unique on credited receipts: `(retailer_id, shop_id, business_date, till_id, receipt_reference)` where a receipt reference exists. Competing claims may be submitted; a manager credits none of them while they are unresolved ([0018](../decisions/0018-checkout-corrections.md)). | 04 |
| Claim, park and QR expiry sweeps | Partial index on the deadline where the record is still pending | 04 |
| Collection confirmed once | Partial unique `reward_collection_attempts(reward_id)` where confirmed; one consumed QR per reward; at most one active hold per reward | 05 (implemented) |
| A return per purchase and program; one POS refund recorded once | Unique `purchase_credits(earn_entry_id)`; partial unique `purchase_changes(retailer_id, shop_id, pos_business_date, pos_reference, pos_till_id)` NULLS NOT DISTINCT; permanent `(recorded_by, operation_key)` | 05 (implemented) |
| Complaint escalation sweep and support queue | Partial `reward_complaints(first_response_due_at)` awaiting a first response; partial `(escalated_at, id)`; one unresolved complaint per reward | 05 (implemented) |
| Short code lookup | Partial unique `reward_codes(retailer_id, code_digest)` where live | 05 (implemented) |
| Jobs due and unpublished outbox | Partial `jobs(run_at)` where queued; partial `outbox(id)` where unpublished | 00 |
| Marketing delivery reservation | Unique `(campaign_id, customer_id, window_key)` | 06 |
| Payment events | Unique `payment_events(provider, provider_event_id)` | 02 |

**Nearby discovery.** The device monitors a shortlist of shops; the server checks eligibility. The discovery query needs a geographic search. A spatial index such as PostGIS GiST is a candidate only. Its availability on the Lightsail managed database (Launch), high-availability Lightsail (Growth) and RDS (Scale) is unverified. The fallback is a bounding-box B-tree on latitude and longitude with an exact distance check. Decide in phase 06 after testing against realistic shop density. See [open decisions](../decisions/0001-technology-baseline.md#unresolved).
