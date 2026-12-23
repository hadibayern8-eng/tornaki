# 0022 · Discovery, consent, messaging, campaigns and reporting (phase 06)

- **Status:** Proposed. Written for phase 06 checkpoint 1 under owner decision 57. It becomes accepted only after independent GitHub review and the owner's approval (decision 57, D12). Until then nothing here authorizes implementation.
- **Date:** December 23, 2026.
- **Decider:** the project owner, on Claude's proposal. The technical lead owns the implementation choices marked *routine*.
- **Baseline:** `54203cb` (decision 56 documents) on the accepted phase 05 code `e9586e7`. Migration `0014_phase05_corrections` is the latest schema.

Inputs: the active [business flow](../product/business-flow.md) and its revisions (R14 above all), the derived [notifications contract](../product/notifications.md), the [phase 06 readiness review](../delivery/phase-06-readiness.md) (kept unchanged as the historical record), and the existing lock orders in [0006](0006-tenant-isolation.md), [0015](0015-historical-entitlement-and-ledger-integrity.md), [0017](0017-checkout-transactions.md) and [0021](0021-returns-rewards-complaints.md). Table and endpoint names are proposals. The data contract is [data and API: phase 06 (proposed)](../architecture/data-api.md#phase-06-data-model-and-api-proposed), and the acceptance contract is [test strategy: phase 06](../testing/test-strategy.md#phase-06-acceptance-contract-proposed).

## 0. How to read this record

Every rule or design below carries one of these tags. Nothing tagged **Proposed** or **Owner** is approved by being written here.

| Tag | Meaning |
|---|---|
| **Rule** | An approved business rule, quoted or cited from the active business flow |
| **Approved** | A technical decision the owner approved in decision 57 (D1 to D13) |
| **Routine** | A routine engineering decision inside approved rules; the technical lead may change it without the owner |
| **Proposed** | A technical design awaiting independent review and owner approval with this record |
| **Owner** | An unresolved owner decision (P06-Dnn in the [register](../delivery/phase-06-readiness.md#17-owner-decision-register)); the architecture supports each option and chooses none |
| **Deferred** | A pilot or production requirement, verified only with real providers, devices or infrastructure |

## 1. Context

Phase 06 builds foreground discovery, consent and preferences, the reminder scheduler, campaign targeting and dispatch, provider retry and invalid-token cleanup, staged flags, a pilot-only background proximity adapter, and merchant reporting with synthetic exclusion ([brief](../delivery/phases/06-campaigns.md)). Decision 57 authorized phase 06 as one coordinated phase with nine checkpoints (D2, D3) and **only this checkpoint** (D11).

The readiness review proposed an architecture. ChatGPT's verification found four gaps that must be closed before any migration:

| ID | Gap | Resolved in |
|---|---|---|
| P06-R01 | Marketing consent versus foreground discovery, and the apparent conflict C2 | [Section 5](#5-consent-eligibility-and-enforcement-p06-r01) and [notifications](../product/notifications.md#eligibility-matrix-decision-57) |
| P06-R02 | Dispatch locked a reservation or campaign while reading eligibility unlocked, so a concurrent withdrawal, mute or freeze was not ordered against it | [Section 6](#6-concurrency-and-the-dispatch-commit-point-p06-r02) |
| P06-R03 | A `sending` state appeared in recovery but not in the state list; states were duplicated across tables | [Section 7](#7-state-machines-p06-r03) |
| P06-R04 | A device-level time zone cannot carry one customer-level daily allowance | [Section 8](#8-time-zones-and-several-devices-p06-r04) |

## 2. Decision summary

1. **No new infrastructure** (**Approved**, D5, D10). Everything stays in the modular monolith, the worker, PostgreSQL 17 and the existing packages. There is no broker, cache, analytics store, PostGIS, paid map service or new navigation framework.
2. **One coordination row per customer** (**Proposed**). `customer_messaging_profiles` serializes every change to a customer's marketing eligibility with every dispatch decision for that customer. That covers consent, brand and program mutes, device bindings, the time zone, exposure, timers, reservations and attempts. Retailer-side facts (campaign, program, subscription, progress and reward) are share-locked in a fixed order after it ([section 6](#6-concurrency-and-the-dispatch-commit-point-p06-r02)).
3. **Three worker transactions around each provider call** (**Proposed**):
   - *authorize*: decide eligibility, priority and grouping, and consume exposure;
   - *lease*: recheck the late revocations and mark the attempt `sending`;
   - *record*: store the outcome.

   No lock is held during a network call. Marketing is **at most once after an uncertain result**. Exactly-once external delivery is not claimed.
4. **Three tables with distinct state machines** (**Proposed**):
   - `message_reservations`: one per source, customer and window. This generalizes C7.
   - `message_dispatches`: one logical customer notification, which is one daily exposure.
   - `message_attempts`: one per device binding.

   No state is repeated across them ([section 7](#7-state-machines-p06-r03)).
5. **An authoritative customer zone and sticky exposure days** (**Proposed**; the selection policy is **Owner**, P06-D06). Exposure days never overlap, so a change of zone or device cannot reopen an allowance. Quiet hours protect each device in its own reported zone ([section 8](#8-time-zones-and-several-devices-p06-r04)).
6. **Discovery: a bounding-box B-tree on existing columns and an exact distance in SQL** (**Routine**, within D5). PostGIS stays out. The criteria for reconsidering it are measurable ([section 9](#9-discovery-and-geolocation)).
7. **Campaigns reuse the phase 04 offer and redemption path** (**Approved**, D4). Authoring creates or withdraws `offers` rows. Checkout eligibility and redemption stay in `apps/api/src/checkout/offers.ts` ([section 11](#11-campaigns-and-offer-authoring)).
8. **Reports are SQL projections over the ledger, sales, redemptions and the messaging tables.** They are rebuildable per shop and local day and never feed eligibility ([section 12](#12-reporting-and-attribution)).

## 3. Modules

**Proposed**, except where a cell says otherwise. API modules are folders under `apps/api/src`, and worker loops live in `apps/worker/src`, as before ([overview](../architecture/overview.md)).

**A new shared package, `packages/messaging`** (**Proposed**). It follows the precedent of `packages/billing` and holds the transactional code that the API and the worker must share:

- the anchor lock helper (`lockCustomerMessaging`);
- device detachment (which sign-out also calls);
- eligibility loaders;
- the reservation planner, the authorization, lease and record transactions;
- exposure accounting.

The alternative was to duplicate this SQL in the API (sign-out, previews, audience estimates) and the worker (dispatch). It was rejected: two copies of an eligibility query diverge, and the lock order must have one implementation.

### 3.1 Responsibilities and data

| Module | Location | Responsibility | Owns (writes) | Public interface |
|---|---|---|---|---|
| Plan features | `packages/domain/src/billing/plan-features.ts`; `plan_features` rows | Tier limits: radii, intervals, sending-hours mode, inactivity, promotional pushes, offer authoring, report sets | `plan_features` (seeded per plan version) | `planFeaturesFor(plan)`, read through `loadEffectiveEntitlement` |
| Shop opening hours | `apps/api/src/retail` (shop forms); rules in `packages/domain/src/retail/opening-hours.ts` | Weekly local hours per shop, overnight periods, open-at checks in the shop zone | `shop_opening_hours` | Owner commands; `isOpenAt(hours, zone, instant)` |
| Customer messaging profile | `packages/messaging` | The anchor row: authoritative zone, language, eligibility version | `customer_messaging_profiles` | `lockCustomerMessaging(trx, customerId, mode)` |
| Marketing consent | `apps/api/src/preferences` + `packages/messaging` | Grant and withdraw brand consent with its wording record | `marketing_consent_events`, `marketing_preferences.consented*`, `consent_wordings` (catalog) | Customer commands; `consentState(customerId, brandId)` |
| Customer preferences | same | Brand mute and program mute (separate from consent) | `marketing_preferences.brand_muted*`, `program_mutes` | Customer commands |
| Customer devices | same | Installation bindings, push tokens, OS permission, reported zone and language; detachment on sign-out and on another account | `device_bindings` | `registerDevice`, `detachDevice`, `detachSessionDevices(trx, sessionId)` |
| Foreground discovery | `apps/api/src/discovery` | Nearby and area search, brand and shop pages, listing programs and live offers | nothing (reads only) | `GET /v1/discovery…` |
| Reminder scheduling | `apps/worker/src/messaging/planner.ts` + `packages/messaging/planner.ts` | Detects due inactivity, progress, near-completion and collection nudges, and pilot nearby triggers; writes reservations | `message_reservations` (insert only), `reminder_timers` (planner reads; authorization advances) | `planReminder(trx, source)` |
| Notification reservations and dispatch | `packages/messaging/dispatch.ts`; loop in `apps/worker/src/messaging/dispatcher.ts` | Authorize, lease, record and reconcile; exposure; grouping and priority | `message_reservations` (state), `message_dispatches`, `message_attempts`, `exposure_days`, `brand_exposures`, `reminder_timers` | Worker loop only |
| Provider adapters | `packages/platform/src/push.ts` | `PushProvider` port, `FakePushProvider`; FCM and APNs adapters later (**Deferred**) | nothing | `send(message, token) → accepted \| rejected_permanent \| rejected_retryable \| ambiguous` |
| Campaigns | `apps/api/src/campaigns` | Drafts, versions, review hand-off, scheduling, cancellation, audience estimate, downgrade clamping | `campaigns`, `campaign_versions`, `campaign_version_shops`, `campaign_runs` | Retailer commands |
| Promotional offers | `apps/api/src/campaigns/offers.ts` (authoring only) | Platinum offer drafts and publication into `offers` and `offer_branch_allocations`; withdrawal | `offer_drafts`; `offers` and allocations (insert); `offers.withdrawn_at` | Retailer commands. Redemption stays in `apps/api/src/checkout/offers.ts` |
| Campaign moderation | `apps/api/src/platform` (moderation pattern) | Review of first offers per brand (**Rule**) and campaign copy (**Owner**, P06-D13) | `content_reviews` | Moderator commands |
| Proximity pilot | `apps/api/src/proximity` + `apps/mobile/src/geofence/` (port and fake only) | Flagged intake of shop-level enter and exit events, the shortlist, the 30-minute rule | `proximity_events`, `proximity_presence` | Off unless flagged; the mobile `GeofenceAdapter` has a fake only |
| Merchant reporting | `apps/api/src/reports`; projector in `apps/worker/src/reports.ts` | Brand- and shop-scoped aggregates, synthetic exclusion, staff-read audit | `report_shop_days`, `brand_first_purchases` (rebuildable) | `GET /v1/retailers/{id}/reports/…` |
| Attribution | `packages/domain/src/reports/attribution.ts` + the projector | Redemption-linked attribution (**Owner** for the rule, P06-D12) | `campaign_attributions` (rebuildable) | Read through reports |
| Feature flags | `packages/db/src/flags.ts` (read) + `apps/api/src/platform/flags` (administration) | Versioned flags by market, retailer and plan | `feature_flags`, `feature_flag_changes` | `flagEnabled(trx, key, scope)` |

### 3.2 Dependencies

| Module | May depend on | Must not depend on | Reuses |
|---|---|---|---|
| Domain rules (`packages/domain`) | nothing but itself | database, network, clock source (time is a parameter) | `zoned-time.ts`, `entitlementsFor`, `effectiveEntitlement`, `PROGRAM_LIMITS` style constants |
| `packages/messaging` | `packages/domain`, `packages/db`, `packages/billing` (read `loadEffectiveEntitlement` only), `packages/platform` (clock, push port types) | `apps/*`, HTTP, any provider call inside a transaction | outbox lease pattern (`packages/billing/src/outbox.ts`), `safeInteger` |
| API modules | domain, db, billing, messaging, platform, contracts | the worker; each other's services, except through a documented function (auth → `detachSessionDevices`; campaigns → offer publication) | session guard, `X-Tornaki-Account`, capabilities, MFA, `idempotency_records`, `pagination.ts`, staff-read audit, audit writer |
| Worker loops | domain, db, billing, messaging, platform | API modules | SKIP LOCKED leasing, `worker_heartbeats`, bounded pool (4) |
| Reports | db, domain | messaging writes, billing writes; never used for any eligibility decision (**Rule**: "Reports … never feed eligibility decisions", [overview](../architecture/overview.md#consistency-boundaries)) | `is_synthetic` flags, ledger `source_kind` |
| Push adapters | platform | consent, eligibility, database | breaker ([0007](0007-provider-failure-handling.md)), fake failure modes ([integrations](../architecture/integrations.md)) |
| Mobile and web | contracts, i18n, tokens | any eligibility decision (a preview only; the server decides) | `customer-flow.ts` operation pattern, `transport.ts`, `refresh.ts`, `usePagedList` |

**Potential cycles and duplicated responsibilities found before implementation:**

- **Campaigns and checkout offers.** Authoring must never copy redemption rules. One predicate, `offerRefusal` in the domain, serves both checkout approval and the authoring preview. Checkout gains only the `withdrawn_at` check ([section 11](#11-campaigns-and-offer-authoring)).
- **Auth and messaging.** Sign-out must detach devices. `apps/api/src/auth` calls `packages/messaging.detachSessionDevices`. Messaging never imports auth.
- **Billing and campaigns.** Downgrade clamping must not run inside the billing renewal transaction. That would lock campaigns after the subscription, the reverse of campaign commands. Billing emits an outbox event, and campaigns clamp in their own transaction ([section 6.3](#63-lock-order)).
- **Two inboxes.** Transactional notices stay in `customer_notices` (R14). Any marketing list is built from `message_dispatches` (**Owner**, P06-D15). Never mix the two.
- **The `jobs` table** stays unused. The durable queue for phase 06 is the reservation, attempt and run rows with their due times, as for every existing loop. This answers the readiness note that the documents say "durable PostgreSQL queue" while the worker uses loops (**Routine**).

### 3.3 Transactions, errors, authorization and tests

| Module | Transaction boundary | Error handling | Authorization | Future tests |
|---|---|---|---|---|
| Plan features, flags | Read inside the caller's transaction; flag changes are one transaction with their history row and audit | Unknown key: fail closed (feature off) | Flags: platform administrator with MFA (**Proposed**); reads are internal | Unit (values per plan), integration (versioned change, audit) |
| Opening hours | One command replaces the shop's whole week, with audit | `opening_hours_invalid` (422) with per-period problems | Owner with MFA, as every shop setting (**Rule**: owner manages shops) | Unit (overnight, DST), integration, isolation |
| Consent, mutes, devices | One command: session check → anchor → rows → audit → idempotency record ([section 6.3](#63-lock-order)) | `brand_not_found`, `program_not_found` (same answer for a foreign or missing record), `idempotency_key_reused` | The customer only, for their own record | Integration, isolation (customer B never reads or changes A), races ([section 6.4](#64-race-analysis)) |
| Discovery | Read-only, one statement for the page | Invalid coordinates or radius: 400 | Public or signed-in (**Owner**, P06-D14) | Integration at seeded density, query plans, boundary tests |
| Planner, campaign expansion | One short transaction per page of customers; insert with `ON CONFLICT DO NOTHING` | A failure rolls back the page; the cursor is unchanged | Worker | Fake clock, concurrency |
| Dispatch | Authorize, lease and record, each one short transaction; the provider call outside ([section 6.2](#62-the-dispatch-commit-point)) | Provider outcomes are classified, never thrown past the loop; dead letter after the bounded retries | Worker | MSG-01, OPS-01, the race suite |
| Campaigns and offers | One command per transaction, claim-first idempotency ([0017](0017-checkout-transactions.md), section 5) | `campaign_invalid` (422, problems), `draft_stale`, `campaign_not_editable`, `subscription_frozen`, `plan_feature_unavailable`, `beyond_paid_coverage`, `shop_not_covered`, `review_required` | Manager drafts at own shops; owner schedules, publishes and cancels with MFA (**Approved**, D6) | Integration, authorization matrix, browser |
| Proximity | One event per transaction; unique device event | Flag off: 404 (the feature does not exist for the caller) | The customer's attached device binding | Synthetic events: duplicates, reordering, delays |
| Reports | Reads are one statement per report; the projector works in idempotent shop-day batches | Range too wide: 422 | Owner: all shops; manager: own shops (**Owner**, with P06-D10); audited staff reads | Isolation, attribution fixtures, synthetic exclusion |

## 4. Data ownership

Columns, keys and indexes are in [data and API: phase 06](../architecture/data-api.md#phase-06-data-model-and-api-proposed). The ownership principles (**Proposed**):

- **Customer-owned messaging state** is written only while the customer's anchor row is held: preferences, consent, mutes, devices, timers, exposure, reservations, dispatches and attempts.
- **Retailer-owned state** is written by retailer commands and never locks a customer row: campaigns, versions, runs, offer drafts, opening hours and offers. A customer's consent is never visible to a retailer as an individual fact. Retailers see counts only, suppressed below a minimum ([section 13](#13-security-privacy-retention-and-recovery)).
- **Projections** (report tables, first brand purchases, attributions) are derived, rebuildable and never authoritative.
- **Tenant and brand isolation.** Every retailer-owned row carries `retailer_id` with composite `(retailer_id, …)` foreign keys, as in every earlier migration. Brand-scoped rows also carry `brand_id` with the existing `(retailer_id, brand_id, id)` keys.

## 5. Consent, eligibility and enforcement (P06-R01)

**Rule** (R14 and *Who gets a Platinum campaign?*): brand-specific marketing consent, off by default, is required for every nontransactional message. "At launch send campaign pushes to customers who explicitly opted into marketing from that brand. Eligible non-members can discover the offer in the foreground."

**The matrix** (member, non-member, with and without brand consent) is a product contract and lives in [notifications: eligibility matrix](../product/notifications.md#eligibility-matrix-decision-57). Foreground discovery is permitted in all four cases. Promotional notifications are eligible only with explicit brand consent and only where the approved audience includes the person.

**C2 resolved.** The readiness review listed an apparent conflict between "a shop can reach eligible nearby app users, including people who have never purchased" (Platinum nearby audience) and R14. There are two separate questions:

- **Audience eligibility**: whom a plan's campaign or nearby feature may address. Platinum may address non-members.
- **Permission to send**: R14 requires brand consent for every marketing message.

A person is sent a marketing message only when both hold. A Platinum non-member who switched on that brand's marketing is reachable, and is in the audience other plans cannot address. A non-member without consent sees offers only in foreground discovery. The business flow's own launch answer says exactly this, so **no owner decision is needed for C2**. What stays open under **P06-D05** is whether "following" a brand is a state distinct from consent, and how exactly the eligible non-member audience is bounded beyond consent.

**Nothing implies consent** (**Rule**, R14). These never grant marketing consent: installing the app, opening a brand page, joining or earning in a program, scanning a QR, collecting a reward, granting OS notification or location permission, or a merchant's upgrade ("a merchant's upgrade should never change a customer's marketing preferences"). Consent is one explicit customer action per brand, recorded as an event.

### 5.1 Enforcement dimensions

Each dimension is stored once and checked independently. Every check below runs at authorization, and those marked *L* run again at lease ([section 6.2](#62-the-dispatch-commit-point)).

| Dimension | Stored in | Changed by | Checked | Transactional messages |
|---|---|---|---|---|
| Marketing consent (brand) | `marketing_preferences.consented` and `marketing_consent_events` | The customer only | Authorize, *L* | Not required |
| Brand mute | `marketing_preferences.brand_muted` | The customer | Authorize, *L* | Not affected |
| Program mute | `program_mutes` | The customer | Authorize, *L* | Not affected |
| OS notification permission | `device_bindings.os_permission`, reported by the app; the OS still decides | The device | Authorize (a binding needs `granted`, or `unknown` with a token), *L* | Also governs transactional push (**Rule**) |
| Location permission | Not stored server-side. Foreground discovery uses a point sent per query. Pilot proximity needs the device's own permission and sends shop-level events only | The device | At the device; the server sees only events | Not applicable |
| Account eligibility | `users.status`, the session behind a device binding, `is_synthetic` | Identity, sign-out | Authorize, *L* (binding attached, session not revoked) | Synthetic users never receive real sends (**Rule**: isolate synthetic records from notifications) |
| Campaign eligibility | `campaigns.status`, `campaign_versions`, audience rule, window, shops | Retailer commands | Authorize, *L* (status) | — |
| Subscription entitlement | `subscriptions` through `loadEffectiveEntitlement` (`campaigns`, `nearbyAlerts`), slots and plan features | Billing | Authorize, *L* (effective state after the share lock) | Not affected (R3: collection continues) |
| Geographic eligibility | `markets` of the retailer; pilot flags by market | Platform | Authorize | — |
| Transactional notifications | `customer_notices` and future transactional push | The existing phase 05 paths | Never pass through the marketing tables, caps or quiet hours; never carry promotional content (**Rule**, R14) | — |

**Default.** The absence of any preference row means *not consented, not muted*. Consent is therefore off by default without a backfill, and a missing row can never be read as consent.

**Withdrawal guarantees** (**Rule**, made precise here):

- Withdrawal is immediate in the sense of [section 6.2](#62-the-dispatch-commit-point): no marketing provider call starts after the withdrawal has committed.
- It never touches the ledger, progress, rewards, collection, complaints, history, wallet access, purchase receipts or transactional notices.
- A notification already handed to a provider before the withdrawal committed cannot be recalled. Providers offer no recall.
- Withdrawal ends the customer's inclusion in pending reservations by suppression at the next authorization or lease. It deletes nothing.

### 5.2 The consent record

**Proposed**, meeting "store wording version, time, brand and channel" (**Rule**). Each grant or withdrawal appends one `marketing_consent_events` row:

| Field | Content |
|---|---|
| Customer, retailer, brand | The scope of the consent (brand-specific) |
| Action | `granted` or `withdrawn` |
| Wording version | A `consent_wordings` row: version, language, the exact text's SHA-256 and the text itself (not personal data), and a legal status (`synthetic_v0` locally; `approved` only after legal review, **Deferred**, P06-D19) |
| Language | The language the customer saw (`en`, `ar`) |
| Capture channel | `app` or `web` (where the switch was), with the surface: `brand_page`, `after_enrollment`, `claim_result`, `settings` (C9 interpretation; **Proposed**) |
| Delivery scope | The marketing channels the consent covers. One value per channel; push and the in-app list only, until **P06-D15** is answered. A later channel (email, WhatsApp) needs new consent and never inherits an old one (**Proposed**) |
| Times | `occurred_at` (server clock after the anchor lock); the client's time is never stored as fact |
| Operation | The command's idempotency key, so a resent grant is one event |

The current state in `marketing_preferences` is updated in the same transaction. Events are append-only: update, delete and truncate are refused, as for `audit_events`. Retention waits for legal confirmation (**Deferred**, P06-D18).

## 6. Concurrency and the dispatch commit point (P06-R02)

### 6.1 Shared coordination: the customer anchor

**What existing code does.** Every command is one READ COMMITTED transaction with explicit row locks in a documented order:

- billing: subscription first;
- program writes: program, then subscription share, then slots share;
- ledger: program share, then progress, then reward;
- checkout: assignment, then operation, session, sale, offer, allocation, receipt group, then the ledger.

The clock is read after the locks (decision 52, P05-06), and worker sweeps lease with `FOR UPDATE SKIP LOCKED`. SERIALIZABLE isolation is not used anywhere.

**Options evaluated.**

| Option | Assessment |
|---|---|
| Lock only the reservation or campaign (the readiness proposal) | Insufficient: a withdrawal that commits between the dispatcher's read and its commit is not ordered against it |
| Lock each preference row the dispatcher reads | Fails for a row that does not exist yet (scenario 14). It needs one lock per brand and per program in a grouped alert, with no single order across a customer's brands |
| `users` row as the coordination point | Rejected: [0006](0006-tenant-isolation.md) requires that nothing holding a session waits for a stronger-than-share lock on its user, and refresh and shift start take the user `FOR SHARE`. Preference commands would break that rule |
| Advisory lock per customer | Works for missing rows, but is invisible in the schema, needs a hashed key, and holds no data |
| Version-based conditional updates (optimistic) | A check-then-act across several tables still needs a lock or SERIALIZABLE; retries would spread to every command |
| SERIALIZABLE for messaging transactions | Correct but foreign to the codebase; serialization failures need retry loops in the API and worker, and they mix badly with explicit locks elsewhere |
| **One anchor row per customer (chosen)** | Every command that changes a customer's marketing eligibility, and every worker transaction that decides or sends that customer's marketing, locks the same row first. It works when no preference exists (the row is created with `INSERT … ON CONFLICT DO NOTHING`), carries the authoritative zone and an `eligibility_version`, and contends only within one customer |

**Why share locks for retailer-side facts.** A dispatch takes the campaign, program and subscription `FOR SHARE` (and progress and reward for reminders). Their writers take them `FOR UPDATE` or update them, so a cancellation, freeze or purchase either commits first and is seen, or waits for the short dispatch transaction. Rows that are written before the subscription elsewhere are not locked by dispatch at all. Shops are the example: shop review writes the shop, then the slots. A shop that is hidden or closed in the milliseconds before a send is a documented residual risk. Shop removal itself goes through the slots under the subscription lock, so it is covered.

**Time-derived states** need no write and therefore no lock: a lapse at `paid_through`, the end of grace, a window or a program end. They are evaluated with the clock read after the last lock (the decision 52 convention).

### 6.2 The dispatch commit point

| Step | What happens | Transaction | Guarantee from that point |
|---|---|---|---|
| **Planned** | The planner (reminders) or the expansion (campaigns) inserts `message_reservations` rows as `pending`, with `due_at`, `expires_at` (the end of the window) and the unique key `(source_kind, source_id, customer_id, window_key)` | One short transaction per page; no anchor | Deduplication only. Planning is a pre-filter and authorizes nothing |
| **Authorization**: capacity reserved, eligibility decided | The worker leases a customer (`customer_messaging_profiles` `FOR NO KEY UPDATE SKIP LOCKED`), takes all of that customer's due pending reservations, share-locks the retailer facts, then reads the clock. It evaluates every dimension of [5.1](#51-enforcement-dimensions), plan features, hours and quiet hours, timers and exposure. It chooses by priority and grouping, then inserts one `message_dispatches` row per logical notification. It consumes the exposure, advances the timers, marks the chosen reservations `dispatched` and creates one `message_attempts` row (`ready`) per eligible device binding. Ineligible reservations become `suppressed` with a reason; past their window, `expired`; eligible but deferred ones stay `pending` with a later `due_at` | **A**, one customer | Anything that committed before **A** is honored: nothing is dispatched against it |
| **Lease**: dispatch authorized for one device | The worker locks the anchor, then the ready attempt, the campaign, the program and the subscription (share), and for reminder sources the progress and reward (share). It reads the clock and rechecks the *late revocations* (*L* in [5.1](#51-enforcement-dimensions)): consent and mutes for every source in the dispatch, the binding still attached with the same token generation, OS permission, device-local quiet hours ([section 8](#8-time-zones-and-several-devices-p06-r04)), the window not ended, the campaign not cancelled and the effective entitlement. If any fails, the attempt becomes `cancelled`; otherwise `sending`, with `lease_until` and a `lease_token` | **L**, one customer | **The last database instant.** A withdrawal, mute, sign-out, cancellation or freeze that committed before **L** prevents this attempt's send |
| **Provider call** | After **L** commits, the adapter sends with a bounded timeout. Its collapse identifier is the dispatch ID, so a duplicate replaces the visible notification on most devices; this is a mitigation, not a guarantee | No transaction, no lock | **Externally irreversible** from the moment the request may have left the process. The worker treats the start of the call as that moment |
| **Record** | The worker locks the anchor, then the dispatch and the attempt (the M2 order), and updates the attempt only where `state = 'sending'` and the `lease_token` matches. A definitive pre-acceptance failure becomes `ready` again, with a backoff, while retries and the window remain, and otherwise `failed`. It summarizes the dispatch when the last attempt ends, releases the exposure when nothing could have reached the customer ([7.4](#74-exposure-accounting)) and marks the token invalid only where the generation matches | **R**, one customer | One recorded outcome per lease |
| **Reconcile** | A sweep turns `sending` attempts whose lease expired into `uncertain` (never `ready`); pending reservations past `expires_at` into `expired`; and ready attempts whose window ended into `cancelled` | Short, one customer, anchor `SKIP LOCKED` | No automatic second send after an uncertain result |

**Realistic guarantees** (**Proposed**):

- **Withdrawal before the lease.** If a consent withdrawal or a brand or program mute commits before the lease of an attempt, that attempt is never sent.
- **Before authorization.** If it commits before the authorization, the reservation is suppressed and consumes no exposure.
- **After the provider call began.** A withdrawal that commits after the call began cannot stop it. Tornaki does not promise to cancel a notification a provider accepted.
- **Freeze and lapse.** No lease commits after a freeze has committed, or after `paid_through` (and grace) passed by the clock read after the locks.
- **Cancellation.** No lease commits after a campaign cancellation has committed. A lease committed before the cancellation may still send.
- **No locks across the network.** No database lock is held during a provider call; each transaction holds its locks for milliseconds.

**A crash after the lease and before the call** leaves an attempt `sending` that never left. After the lease expires it becomes `uncertain`, so the customer may miss that notification. The system cannot tell "crashed just before the call" from "crashed just after the bytes left": recording the intent and making the call cannot be one atomic step. Resending would risk a duplicate marketing message, a breach of the caps and, for a customer who withdrew in between, a message without consent. **For marketing, a possible miss is preferred to a possible duplicate** (**Proposed**; readiness section 10). The window is narrowed by starting the call immediately after **L** commits, and every uncertain attempt is counted and reported ([section 7](#7-state-machines-p06-r03)).

### 6.3 Lock order

**Proposed.** Every phase 06 transaction takes its locks in this order, skipping what it does not need. Every row it will update is taken in the needed mode the first time, so a shared lock is never upgraded.

```
Command prefix (API only; unchanged, 0006 / 0017):
  actor's assignments FOR SHARE → operation claim (idempotency_records) → session
  (FOR SHARE; sign-out: FOR UPDATE with its user FOR SHARE, as today)

M1  customer_messaging_profiles (the anchor)       FOR NO KEY UPDATE
       commands: blocking; worker: SKIP LOCKED (its unit of work)
       two anchors (a device moving between accounts): ascending customer_id
M2  that customer's messaging rows                 FOR UPDATE, in this order:
       device_bindings → message_reservations → reminder_timers
       → exposure_days → message_dispatches → message_attempts
M3  campaigns (by id)                              FOR SHARE   (campaign_versions are immutable: no lock)
M4  programs (by id)                               FOR SHARE
M5  subscriptions (by retailer_id)                 FOR SHARE   (slots and plan features read under it)
M6  program_progress, then program_rewards         FOR SHARE   (by program_id; reminders only)
    → read the clock
```

Rows at M2 are touched only by transactions that already hold their customer's anchor, so M1 alone serializes them. Their sub-order is still fixed, so a future path that touched them without the anchor would not deadlock among them. No such path is proposed.

**Retailer-side commands** (campaign draft, schedule and cancel, offer publication and withdrawal, opening hours) use the command prefix, then:

```
campaign → program (share) → subscription (share) → slots (share) → offer → offer allocations
```

They never take M1 or M2. **Planner and expansion** take the campaign run `FOR UPDATE SKIP LOCKED` after the campaign (share), and insert reservations with `ON CONFLICT DO NOTHING`. They never take M1 or M2 locks on existing rows.

**Why there is no cycle with existing paths:**

- **Checkout and returns** take a program share, then progress and reward `FOR UPDATE`; they never touch M1 to M3. Dispatch takes the same rows in the same relative order (program before progress, progress before reward), only shared. A purchase waits at most one dispatch transaction, and is never locked by phase 06 on any other row. Phase 06 adds **no lock to ordinary purchases**.
- **Billing** locks the subscription first and never takes M1 to M4. Downgrade clamping is moved out of the billing transaction: billing publishes `subscription.plan_changed` to the outbox, and the campaigns loop clamps under `campaign → subscription (share)`. Dispatch always rechecks plan features, so a delayed clamp can never widen a campaign beyond the tier.
- **Program writes** take the program, then the subscription (share). Dispatch takes the program (share), then the subscription (share). The shared locks are compatible, so no cycle arises.
- **Sign-out and session paths.** Sign-out takes its session, then M1 to detach the session's bindings. Dispatch never locks sessions or users, so the 0006 rule, that nothing holding a session waits for a stronger-than-share user lock, still holds. Session revocation paths other than sign-out (revoke all, refresh replay, expiry) do not take M1. Dispatch reads the session state unlocked at **L**. A send racing such a revocation by milliseconds can still reach that same customer's device, never another account's ([scenario 10](#64-race-analysis)).
- **Customer and retailer commands never lock reservations, dispatches, attempts or runs.** They change eligibility rows, and the worker observes the change at its next authorization or lease. This is what keeps the worker's SKIP LOCKED leases free of waits.
- **Foreign keys.** A mute's insert holds the program `FOR KEY SHARE`, which waits only for a `FOR UPDATE` program writer. That writer never waits for M1, so there is no cycle. The worker takes M1 before M4, so it cannot hold a program lock while waiting for a customer that a mute holds.

### 6.4 Race analysis

Every scenario is staged in a PostgreSQL integration test with a held lock or a hook that pauses one transaction at a named point. That is the phase 05 technique (`phase05-races.int.test.ts`). The test IDs refer to [test strategy](../testing/test-strategy.md#phase-06-acceptance-contract-proposed).

| # | Scenario | Transactions | Locks or versions | Allowed outcomes | Prohibited | Recovery | Test |
|---|---|---|---|---|---|---|---|
| 1 | Consent withdrawal just before dispatch | W (withdraw), A, L | M1 in all three | W→A: `suppressed (consent_withdrawn)`, no exposure. A→W→L: attempt `cancelled`, exposure released. L→W: one send (W came after the last check) | A lease committed after W; any exposure kept for a dispatch nothing was sent for | None needed | MSG-03 |
| 2 | Brand mute just before dispatch | M (mute), A, L | M1 | As 1, reason `brand_muted` | As 1 | None | MSG-01 (variant), MSG-04 |
| 3 | Subscription freeze during campaign expansion | F (billing freeze), E (expansion page), A, L | F: subscription `FOR UPDATE`; E, A, L: subscription `FOR SHARE` after the campaign | E pages after F stop expanding (the run is `paused_frozen`); reservations already planned are suppressed at A (`subscription_frozen`) or cancelled at L; leases before F send | A lease after F commits, or after the clock passed `paid_through` and grace | Pending reservations stay suppressed; behavior after an unfreeze inside the window is **Owner**, P06-D23 | MSG-05 |
| 4 | Campaign cancellation during dispatch | C (owner cancel: campaign `FOR UPDATE`, `status = cancelled`, offer `withdrawn_at`), A, L | Campaign share at A and L | Before A: `suppressed (campaign_cancelled)`. Between A and L: `cancelled`, exposure released. After L: the call proceeds; it cannot be recalled. Checkout refuses new approvals of the withdrawn offer; approved redemptions are honored | A lease after C; a new offer approval after C | None | CMP-03 |
| 5 | Purchase while an inactivity reminder is prepared | P (claim: program share → progress `FOR UPDATE` → ledger), A, L | Progress `FOR SHARE` at A and L (inactivity sources) | P first: `suppressed (purchased)` and the timer is rearmed from the new purchase. A first and P before L: `cancelled (purchased)`. L first: one reminder, then the purchase. The purchase never waits more than one dispatch transaction | A reminder leased after the purchase committed | None | REM-02 |
| 6 | Reward completion while a progress reminder is queued | Ledger completion (progress → reward), A, L | Progress, then reward, share | `suppressed` or `cancelled (completed)`; a collection nudge becomes a separate source the planner may reserve later | A progress reminder leased after completion committed | None | REM-03 |
| 7 | Two branches trigger the same reminder | Two planner transactions (shop 1, shop 2) | The unique reservation key; the timer read at A | Exactly one reservation for the program, customer and window; one dispatch at most | Two reservations, two dispatches, two timer advances | The losing insert does nothing | MSG-01 |
| 8 | Two workers on the same delivery | Two worker loops | M1 `SKIP LOCKED`; the attempt locked under it; record conditional on `lease_token` | One worker processes the customer; the other skips it this pass | Two provider calls for one attempt row | None | OPS-03 |
| 9 | Device token replaced during dispatch | D (registration: session → M1 → binding, token generation + 1), L, R | M1; `token_generation` stored on the attempt | D before L: the new token is used. L before D: the old token is used; an `unregistered` answer invalidates only generation n, and the retry (pre-acceptance) uses n + 1 | Invalidating the new token; resending after an uncertain or accepted result | Retry only after a definitive pre-acceptance failure | DEV-03 |
| 10 | Sign-out, then another account on the device | S (sign-out: session → M1(A) → detach), B's sign-in and registration (session → M1(A), M1(B) ascending → bindings), L for A | M1 of each customer; attempts are bound to a binding, and L requires `binding.customer_id = dispatch.customer_id` and attached | A's attempts after S: `cancelled (device_detached)`. B's registration of the same installation detaches any binding A still had | Any attempt of A's dispatch delivered through B's binding | If A's sign-out never reached the server, the binding stays attached until B registers the installation, A's session ends, or the app deletes its push token at local termination (client requirement, [section 13](#13-security-privacy-retention-and-recovery)) | DEV-04 |
| 11 | Worker crash before authorization | A rolled back | — | Reservations stay `pending`; the next pass authorizes once | Any partial exposure, timer advance or attempt | Automatic | OPS-01 CP1 and CP2 |
| 12 | Worker crash after authorization, before the provider's answer | A committed; L or the call interrupted | `lease_token`, `lease_until` | After A, before L: attempts `ready`, leased and sent once later. After L: lease expiry → `uncertain`, never resent; reported as uncertain | A second call for one attempt after a possible send | Reconciler | OPS-01 CP3 to CP6 |
| 13 | Several campaigns compete for the last daily allowance | One A per customer | M1 `SKIP LOCKED` (one worker per customer); `exposure_days.count ≤ 3` check; unique `brand_exposures` | Exactly the remaining allowance is dispatched, by the priority order ([7.4](#74-exposure-accounting)); the rest stay `pending` (deferred, P06-D07) or end `suppressed (daily_cap \| brand_cap)` at their window's end | A fourth marketing dispatch in one exposure day; two for one brand in one day | None | CAP-01 |
| 14 | A preference record that does not exist yet | G (first grant: `INSERT` anchor `ON CONFLICT DO NOTHING` → M1 → rows), A | The anchor insert, then M1 | G before A: consent seen. A before G: `suppressed (no_consent)`; consent applies from the next window. A waits at most for G's insert | Treating an absent row as consent | None | MSG-06 |
| 15 | An expired reservation or worker lease is recovered | Reconciler, a late R | M1 `SKIP LOCKED`; R conditional on `state = 'sending'` and the `lease_token` | `pending` past `expires_at` → `expired`; `sending` past `lease_until` → `uncertain`; a late R of the same lease may refine `uncertain` to `accepted` or `failed` (better evidence, no new send) | `uncertain` → `ready`; any resend | Automatic | OPS-04 |

The readiness review's 17 scenarios map onto these and onto [test strategy](../testing/test-strategy.md#phase-06-acceptance-contract-proposed). Its scenario 16 (late, repeated or reordered location events) and scenario 17 (program or shop ineligible after an event) are covered in [section 10](#10-background-proximity-pilot-interfaces) and by the authorization rechecks.

## 7. State machines (P06-R03)

The readiness review's single `message_reservations` state list (`reserved`, `sent`, `uncertain`, `suppressed`, `expired`) mixed the logical notification with each device's attempt. Its recovery design also needed a `sending` state that the list omitted. **Corrected design** (**Proposed**): three tables, each with its own state, and no state repeated in another.

### 7.1 Reservation (`message_reservations`): one source, one customer, one window

| State | Meaning | From | To | Module and transaction | Retry | Expiry | Exposure | Audit and reporting |
|---|---|---|---|---|---|---|---|---|
| `pending` | Planned; nothing consumed. A later `due_at` means deferred | (insert) | `dispatched`, `suppressed`, `expired` | Planner or expansion (insert); dispatch **A** | Reconsidered at each pass until `expires_at` | At `expires_at` → `expired` (reconciler) | None | "Planned" count |
| `dispatched` | Included in a dispatch (`dispatch_id` set). Terminal for the reservation; the outcome lives on the attempts | `pending` | — | **A** | — | — | Through its dispatch | Links source to dispatch |
| `suppressed` | A rule decided not to send: `no_consent`, `consent_withdrawn`, `brand_muted`, `program_muted`, `subscription_frozen`, `plan_feature_unavailable`, `campaign_cancelled`, `campaign_ineligible`, `program_ended`, `shop_ineligible`, `purchased`, `completed`, `daily_cap`, `brand_cap`, `timer`, `quiet_hours_window_closed`, `outside_sending_hours`, `no_device`, `synthetic_customer`, `flag_off` | `pending` | — | **A** | No | — | None | Count by reason; never shown to a retailer per customer |
| `expired` | The window ended while still eligible but undispatched (for example the worker was down). An operational signal, not a rule | `pending` | — | Reconciler | No | — | None | Alert when nonzero for scheduled campaigns |

`cancelled` is not a reservation state: a cancelled campaign suppresses with reason `campaign_cancelled`. `reserved` and `sent` are not states either: capacity is reserved on the dispatch, and sending belongs to attempts.

### 7.2 Dispatch (`message_dispatches`): one logical customer notification

A dispatch is created at **A**, never changes its contents, and is **not a state machine**. It stores `authorized_at`, its exposure day, its brands and sources (through its reservations), whether it is grouped, and a summary written once when its last attempt ends:

- `closed_at`;
- `outcome`, one of:
  - `accepted`: at least one attempt was accepted;
  - `uncertain`: none was accepted and at least one is uncertain;
  - `failed`: every attempt that reached a provider failed definitively;
  - `withheld`: no attempt ever reached `sending`.

The outcome is derived from the attempts and stored for reporting only. A dispatch is one daily exposure and one exposure per included brand ([7.4](#74-exposure-accounting)); `opened_at` records the first reported open ([7.5](#75-measurement-vocabulary)).

### 7.3 Attempt (`message_attempts`): one device binding

```
            lease (L)                    provider accepted (R)
  ready ─────────────────▶ sending ─────────────────────────▶ accepted
    ▲  │                     │  │  definitive rejection, no retries left (R) ──▶ failed
    │  │ recheck fails (L),  │  │  timeout or lost answer after possible acceptance (R) ──▶ uncertain
    │  │ window closed       │  └─ lease expired (reconciler) ──▶ uncertain
    │  ▼                     │
    │ cancelled              │ definitive pre-acceptance failure, retries and window left (R)
    └────────────────────────┘ (attempt_count + 1, not_before = backoff)
  uncertain ──(late R of the same lease only)──▶ accepted | failed
```

| State | Meaning | From | To | Transaction | Retry | Expiry | Exposure effect | Reporting |
|---|---|---|---|---|---|---|---|---|
| `ready` | Authorized for this device; not handed to a provider now. With `attempt_count > 0` it is a scheduled retry | (insert at **A**), `sending` (retry) | `sending`, `cancelled` | **A**, **R** | Leased when `not_before ≤ now` | Dispatch window end → `cancelled (window_closed)` | Holds the dispatch's exposure | — |
| `sending` | Leased; the provider call may be in progress | `ready` | `accepted`, `failed`, `ready`, `uncertain` | **L** | — | `lease_until` → `uncertain` | Holds | "Attempted" |
| `accepted` | The provider accepted (FCM message name, APNs `apns-id`). **Not** confirmed delivery to the device | `sending`, `uncertain` (late answer) | — | **R** | No | — | Keeps | "Provider accepted" |
| `failed` | The provider definitively did not accept: an invalid or unregistered token, a rejected payload, or retries exhausted | `sending`, `uncertain` (late answer) | — | **R** | No | — | Released if no sibling attempt could have reached the customer | "Failed" by reason; an invalid token marks the binding |
| `uncertain` | The request may have been accepted; the answer is unknown | `sending` | `accepted` or `failed` (only a late answer for the same lease) | **R**, reconciler | **Never** for marketing | — | Keeps (it may have been shown) | Reported separately; an alert above a threshold |
| `cancelled` | Never handed to a provider in this row: a late revocation at **L**, device detached, window closed, device in quiet hours | `ready` | — | **L**, reconciler | No | — | Released if no sibling attempt reached `sending` | "Withheld" by reason |

**Retry eligibility** (**Routine** defaults, changeable): only `rejected_retryable` (the provider says nothing was accepted: a refused connection before the request was written, HTTP 429, or an explicit "unavailable, not sent"), at most 3 sends per attempt with exponential backoff, and never past the dispatch window. The mapping of real FCM and APNs codes to these four outcomes is qualified with the providers (**Deferred**, P06-D20). The fake implements every class ([integrations](../architecture/integrations.md#push-provider-phase-06-proposed)).

**Several devices.** One dispatch has one attempt per eligible binding. Partial success (one `accepted`, one `failed`) is an `accepted` dispatch. An `unregistered` answer invalidates that binding's token, at that generation only. Exposure is never counted per device.

### 7.4 Exposure accounting

**Rule:** three marketing notifications per shopper local day across retailers (a pilot ceiling) and one per brand per day. A grouped notification counts once, with exposure recorded for every included brand (answer 5). Every-visit and collection nudges consume slots (prior answer 4).

**Proposed model.** `exposure_days` holds one row per customer and exposure day: `[starts_at, ends_at)`, the zone it was opened in, `local_date` and `count`, with `count BETWEEN 0 AND 3`. `brand_exposures` is unique per exposure day and brand. Both are written only at **A**, or released at **L**, **R** or by the reconciler, under the anchor.

**Consumption.** A dispatch consumes one daily count and inserts one `brand_exposures` row per included brand. Whether a grouped dispatch consumes **each included brand's daily slot** (option a) or only the daily count (option b) is **Owner**, P06-D07. The schema supports both: under (b), brand rows are recorded with `consumes_slot = false`.

**Release** (**Proposed**; confirm with P06-D07). When a dispatch closes as `withheld`, or `failed` with no attempt `accepted` or `uncertain`, its daily count and brand rows are released in the same transaction, and its timers are restored ([7.7](#77-reminder-timers)). A notification no device could have shown is not a "delivery" under prior answer 4. An `uncertain` dispatch keeps its exposure and timers.

**Priority** (**Rule**, answer 5; tie-breakers **Routine**):

1. opted-in loyalty memberships first;
2. then the least recently shown brand (from `brand_exposures`);
3. then proximity (pilot only);
4. then the earliest `due_at`, then the reservation ID, so the result is deterministic.

The reserved third slot for an underexposed brand, its hour and the meaning of "underexposed" are **Owner**, P06-D07. The authorization function takes them as parameters with no default enabled.

### 7.5 Measurement vocabulary

| Fact | Where it is recorded | Measurable? |
|---|---|---|
| Delivery planned | `message_reservations` (`pending` or later) | Yes |
| Dispatch authorized (one exposure) | `message_dispatches` | Yes |
| Delivery attempted | An attempt reached `sending` | Yes |
| Provider accepted | Attempt `accepted` | Yes |
| Confirmed device delivery | — | **No**: FCM and APNs give no per-message receipt; never inferred from acceptance |
| Notification opened | `message_dispatches.opened_at` from the app's report of a tap (idempotent per dispatch) | Where the app reports it |
| Offer redeemed | `redemptions` of the campaign's offer | Yes |
| Purchase attributed | Attribution projection under P06-D12 | Yes, once the rule is approved |

Reports must label provider acceptance as such ("accepted by the notification service"), never as "delivered".

### 7.6 Campaign lifecycle

**Proposed.** Roles are **Approved** (D6). Moderation is **Rule** for the first offer and **Owner**, P06-D13, for campaign copy.

```
draft ──submit──▶ in_review ──approve──▶ approved ──schedule (owner, MFA)──▶ scheduled ──window opens──▶ active ──▶ completed
  ▲  │                │ reject (reason)                                   │                          │
  │  └─ discard       ▼                                                   │ cancel (owner, MFA)      │ cancel
  └──── edit ◀──── draft (new version)                                    ▼                          ▼
                                                                       cancelled                 cancelled
  scheduled | active ──(downgrade makes it incompatible; shop or program ineligible)──▶ disabled
```

- **Versions.** Each draft save is a new `campaign_versions` row (immutable). Review approves a version, and scheduling pins it. Content can change only while `draft`. A scheduled or active campaign is never edited: the owner cancels it and creates a new one, or, before the first run's expansion begins, returns it to draft (**Proposed**). Every reservation records its `campaign_version_id`, so already dispatched content is never silently changed and reports stay stable.
- **Runs.** A campaign has one or more `campaign_runs`: send windows in the campaign's zone. A run's expansion is paged, and its cursor is leased with `SKIP LOCKED`. A run's states are `pending`, `expanding`, `expanded`, `paused_frozen` and `cancelled`.
- **Freeze.** A freeze does not change the campaign's state. Dispatch suppresses while the retailer is frozen, and expansion pauses. Whether runs resume after a freeze ends inside their window, and what happens to suppressed reservations, is **Owner**, P06-D23 (new). The recommended answer: suppressed reservations stay suppressed, with no catch-up burst, and later runs proceed.
- **Expiry.** A campaign ends at the end of its last window, on or before paid-through (**Rule**: offers and campaigns end within the paid term).
- **Downgrade.** At renewal, the plan clamp (**Rule**) runs in the campaigns loop. An incompatible campaign becomes `disabled`, and a compatible one keeps running with clamped parameters as a new system version, audited.
- **Shop removal.** A removed shop is dropped from the audience and from the offer's allocations at the next authorization. A campaign with no remaining shop becomes `disabled`.

### 7.7 Reminder timers

`reminder_timers` has the primary key `(customer_id, program_id, kind)`. This is the cross-branch timer (**Rule**: "one timer per customer and program across all participating locations"). It holds:

- `last_dispatched_at` and `next_eligible_at`;
- for inactivity, `anchor_entry_id`: the earn entry whose inactive period was reminded (one reminder per inactive period, **Owner**, P06-D08);
- `generation`.

A timer is advanced **only at A**, by an authorized dispatch, and records that dispatch (`last_dispatch_id`). A suppressed or withheld notification is not "the last nearby alert" and must not hold a timer. When a dispatch closes `withheld`, the transaction that releases its exposure also recomputes each of its timers from the latest earlier dispatch of the same customer, program and kind that was not withheld (or clears it). Both happen under the anchor. This corrects the readiness review's MSG-01 expectation of "one timer advance" for a suppressed message. The kinds are `nearby` (pilot), `inactivity`, `progress`, `near_completion` and `collection`. Window keys are listed in [data and API](../architecture/data-api.md#phase-06-data-model-and-api-proposed).

## 8. Time zones and several devices (P06-R04)

### 8.1 Model

**Proposed.**

- **Instants** are stored in UTC (`timestamptz`), and **zones** as IANA identifiers, validated against the runtime's database. Arithmetic uses the existing `packages/domain/src/programs/zoned-time.ts`.
- **The customer zone.** `customer_messaging_profiles.time_zone` is the customer-level zone for daily exposure accounting, with `time_zone_source` (`device`, `manual`, `fallback`) and `time_zone_observed_at`.
- **The device zone.** `device_bindings.reported_time_zone` and `reported_at` are each device's own zone, used for that device's quiet-hours protection.
- **Other zones.** Shop opening hours use `shops.time_zone`; program sending windows use `programs.time_zone`; campaign schedules use the campaign version's zone, which defaults to the brand's first shop zone.
- **Exposure days never overlap.** Each `exposure_days` row fixes its zone when it is opened. The next row starts at the later of the previous row's end and the start of the local date in the then-authoritative zone, and ends at the start of the next local date. A change of zone therefore takes effect at the next exposure day, and **no instant belongs to two exposure days**. Switching devices or zones can never reopen an allowance. A day can be shorter or longer than 24 hours, as local days are under DST or travel.
- **The start of a local date** is its first instant, not 00:00. On Asia/Beirut's spring-forward day, 00:00 does not exist and the date starts at 01:00.

### 8.2 Selecting the authoritative customer zone

This is **Owner**, P06-D06. The options:

| Option | Rule | Advantage | Risk |
|---|---|---|---|
| (a) Recommended | The newest report from an attached device seen in the last 30 days, adopted only if newer than the current `time_zone_observed_at`; applied from the next exposure day | Follows the person; no manual step | Two active devices in different zones alternate; stickiness per day bounds the effect |
| (b) | A home zone the customer sets in Profile; devices used only for quiet hours | Stable and predictable | One more setting; wrong after relocation until changed |
| (c) | The market zone of the customer's account or first enrollment | Simplest | Wrong for travelers and for EU and Gulf customers |

**Missing zone.** The fallback chain is: the authoritative zone, then the newest device zone, then the zone of the shop or program being messaged, then `markets.time_zone` of the retailer. The first fallback is recorded as `time_zone_source = 'fallback'`.

**Stale and delayed updates.** A report older than the stored observation is ignored, and a binding not seen for 30 days never supplies the zone. An offline device's late report changes nothing retroactively, because exposure days are sticky.

### 8.3 Examples

These use recommended option (a) and P06-D09 option (a), as proposals.

| # | Situation | Outcome |
|---|---|---|
| 1 | A phone in Dubai and a tablet in Beirut | One exposure day, in the authoritative zone (the most recent report). Each device's quiet hours are checked in its own zone: at 21:30 Dubai (20:30 Beirut), the phone's attempt is cancelled (`quiet_hours`) and the tablet's proceeds. If every device is in quiet hours, the dispatch is withheld and its exposure released. Whether the dispatch should wait or be sent to the devices outside quiet hours is part of **Owner**, P06-D06 |
| 2 | Beirut to Paris after two marketing alerts | The Beirut exposure day stays open until Beirut's next local date (23:00 Paris). One alert remains that day; the Paris zone applies from 23:00 Paris |
| 3 | Device zone changed several times in one day | Each report may update the authoritative zone, but the open exposure day keeps its zone: still three in total |
| 4 | No active device reports a reliable zone | Fallback chain. A device without a zone uses the authoritative zone for its quiet hours |
| 5 | The shop is open but the customer is in quiet hours | Not sent while quiet hours last. Quiet hours apply to all marketing (**Rule**). The reservation stays pending until 09:00 if its window allows, and is otherwise suppressed (`quiet_hours_window_closed`) |
| 6 | The customer is outside quiet hours but the shop is closed | Basic and Growth reminders are not sent (opening hours, **Rule**); they wait for opening if the window allows. A Platinum campaign: **Owner**, P06-D09 |
| 7 | A campaign window spans a DST change | Windows are evaluated on local wall-clock times per instant. A scheduled local time that does not exist is refused at authoring; an ambiguous one takes the earlier instant (**Routine**). The exposure day is 23 or 25 hours long |
| 8 | A grouped alert with several brands | Each included source passes its own shop's opening hours and its brand's consent and mutes. A source that fails is left out of the group, and the others are sent. One daily count; brand slots per P06-D07 |

## 9. Discovery and geolocation

**Approved** (D3, D5):

- foreground discovery and manual area discovery;
- `expo-location` for foreground use only, installed at checkpoint 4, not before;
- synthetic coordinates locally;
- no continuous location upload, no raw location history, no background monitoring, no paid map service and no PostGIS.

**Query** (**Routine**):

1. Candidates are active shops (`lifecycle_status = 'active'`) with an approved public profile, whose retailer passes the visibility rule. That rule is **Owner**, P06-D14; the recommendation hides frozen and ended retailers.
2. A bounding box from the point and radius. Longitude is scaled by `cos(latitude)`. A box crossing ±180° is split into two ranges, and latitude is clamped at ±90°.
3. A partial B-tree on `shops (latitude, longitude)` where active and approved, built at checkpoint 4.
4. The exact haversine distance in SQL, kept within the radius.
5. Order by `(distance, shop_id)`, so shops at the same coordinates have a stable order. The page limit is 1 to 50 (default 20).
6. The cursor is `discovery.<shop_id>`, bound to a digest of the rounded query point and radius. A cursor for another point is `invalid_request`. It continues after `(distance, shop_id)` of the anchor recomputed for the same point.

**Input validation:**

- Coordinates use the existing grammar (`parseCoordinateInput` rules: decimal degrees, at most 6 decimals, exact bounds).
- The radius is between 50 m and the plan or discovery maximum. Discovery's own maximum is **Routine**: 5 km.
- A reported accuracy worse than 1 km gets a hint to use area search.
- The point is rounded to 3 decimals (about 110 m) before use. This minimization is **Proposed**; the owner may decline it.
- The point is never stored or logged.

**Area discovery.** Search by city or by brand or shop name within the market (`q`, up to 60 characters, as in the outage shop search), paged. No geocoding.

**Dense areas** (a mall with hundreds of shops within 200 m): the radius cap and page size bound the work. Ranking within equal distance is by shop ID. Grouping by brand on the brand page shows each brand once with its nearest shop.

**Performance evidence** (**Deferred** to checkpoint 4; nothing here is measured):

- **Fixtures:** seeded synthetic volumes of 1,000, 10,000 and 100,000 shops, uniform and clustered (malls of 300 shops within 200 m).
- **Recorded:** `EXPLAIN (ANALYZE, BUFFERS)` plans, p50 and p95 latency locally and in CI, and candidate rows per query.

**Reconsider PostGIS** only when all of these hold:

- measured p95 for the discovery query exceeds 100 ms on the production-class database at the target volume, or bounding-box candidates routinely exceed 10 times the returned rows, or a required feature (polygons, routing, nearest-K across a market) cannot be met;
- PostGIS availability is verified on that stage's database;
- a decision record supersedes this section.

## 10. Background proximity: pilot interfaces

**Approved** (D3): a future feature-flagged adapter, a fake and server-side rules only. No real background tracking and no native module.

- **Eligibility** (all must hold, checked at the event and again at authorization):
  - the flag, by market, retailer and plan, is on (flags are off everywhere by default);
  - the plan's nearby feature;
  - the retailer's effective entitlement `nearbyAlerts`;
  - customer consent for the brand (R14), and the program not muted;
  - the binding attached and reporting location permission;
  - membership for Basic and Growth (**Rule**); for Platinum, the non-member audience (**Owner**, P06-D05).
- **Shortlist.** `GET /v1/proximity/shortlist` returns at most N nearby eligible shop regions (center, radius clamped to the plan) for the device to monitor. N is **Routine**: 15 on iOS and 60 on Android. Verified in the pilot (**Deferred**).
- **Events.** `POST /v1/proximity/events` takes `{deviceEventId, shopId, kind: enter | exit, occurredAt}`:
  - `deviceEventId` is unique per binding, so a duplicate is a no-op replay;
  - an event older than the last processed event of the binding and shop is recorded and ignored (out of order);
  - an event older than a staleness bound (**Routine**: 10 minutes) is recorded and triggers nothing;
  - no coordinates are accepted or stored.
- **Every-visit mode.** An `enter` qualifies only if the last `exit` for the same customer and shop was at least 30 minutes earlier, or no presence exists (**Rule**).
- **Fixed intervals.** An `enter` creates at most one reservation per customer, program and timer generation (**Rule**: across branches).
- **Mobile.** A `GeofenceAdapter` port in the app has only `FakeGeofenceAdapter`, driven by tests and a hidden developer screen. Physical-device validation is **Deferred** (P06-D16, P06-D17).

## 11. Campaigns and offer authoring

**Approved** (D4, D6):

- Platinum offer authoring, reusing the phase 04 infrastructure;
- managers draft within their shops; owners draft, schedule and publish with MFA;
- cashiers have no campaign power;
- moderation never grants publishing authority;
- the first-purchase template stays deferred.

**Integration without duplicating checkout** (**Proposed**):

- **Offer drafts.** A draft (`offer_drafts`) holds the terms the existing `offers` columns already express:
  - title, kind `capped`, `value_minor` and currency, `earns_loyalty`, `once_per_number`;
  - start and end, the global cap, the per-shop allocation (the participating shops), the cashier limit;
  - English and Arabic copy (**Owner**, P06-D24 (new): which languages a retailer must supply, and the fallback).
- **Receipt requirement.** The existing rule applies, computed by `packages/domain/src/checkout/receipt.ts` (`RECEIPT_THRESHOLD_USD_MINOR`; a receipt is required for capped offers in the pilot) and shown in the preview.
- **Publication** (owner, MFA) inserts one `offers` row and its `offer_branch_allocations` in one transaction, after revalidating every selected shop:
  - same brand, active, approved profile, covered slot;
  - an effective Platinum entitlement with `campaigns`;
  - the end on or before paid-through (**Rule**);
  - for the brand's first offer, an approved review (**Rule**, answer 7).

  A published offer's terms are immutable, as are published program terms.
- **Withdrawal** sets `offers.withdrawn_at`. Checkout's `approveOffer` and `GET shops/{shopId}/offers` add `withdrawn_at IS NULL` to the existing window check. That is the only checkout change. Redemptions already approved are honored, and `offerRefusal`, stock, staff exclusion, verified number and once-per-number stay exactly as they are.
- **Manager drafts** are rechecked on every save: every chosen shop must be one of the manager's active assignments and of one brand. A shop the manager loses later makes the draft unsavable, never silently narrowed.
- **Owner scheduling** revalidates every shop, the plan features (radius, intervals, scheduling), the window within paid-through, and moderation, inside the scheduling transaction.
- **MFA** is required for owner scheduling, publication, cancellation and withdrawal. Managers need no MFA for drafts, as for program drafts today.
- **Audience** is evaluated server-side at expansion and again at authorization:
  - opted-in brand consenters;
  - members by progress, last purchase or earned-but-uncollected (Growth and above, **Rule**);
  - eligible non-members (Platinum, **Owner**, P06-D05).

  The retailer sees an estimate with small counts suppressed, never a list.

## 12. Reporting and attribution

**Proposed.** No new infrastructure (**Rule**: SQL for initial reports; analytics stores deferred).

- **Sources reused:**
  - `ledger_entries` (earn, reversal and adjustment, with `source_kind`);
  - `sales` and `claims`, `outage_claims` (approved), `purchase_changes`;
  - `program_progress`, `program_rewards` (completion, collection, expiry), `redemptions`;
  - `message_*` for campaign activity.
- **Projections.** `report_shop_days` holds `(retailer_id, brand_id, shop_id, local_date, metric, value)`, with `local_date` in the shop's zone. It is rebuilt idempotently per shop and day by the worker. An outbox event from a return, correction or delayed outage approval names the shop and the purchase's business date, so later changes reach the past day they belong to. Projections lag the ledger by at most one projector pass, and are labeled with their freshness.
- **Counting once across branches.** Brand-level customer metrics (members, repeat purchasers, first purchasers) are computed as distinct customers per brand and period from the ledger, **never as a sum of shop rows**. Shop rows sum only additive counts (purchases, redemptions).
- **Isolation.** Every report filters by retailer and brand. A multi-brand retailer sees brands separately, and cross-retailer activity is never exposed (**Rule**).
- **First recorded brand purchase** (**Rule**: "a first recorded purchase for the relevant brand"). `brand_first_purchases` is unique per `(customer_id, brand_id)`, with the source (sale or approved outage claim), the purchase instant and the time recorded. A delayed outage approval with an earlier purchase instant, and a later full return, are the edge cases of **Owner**, P06-D11. The projection is rebuildable either way.
- **Attribution.** Redemption-linked attribution is a first brand purchase whose sale redeemed the campaign's offer (`redemptions.offer_id` → `offers.campaign_id`). Exposure-window attribution ("purchased within N days of an accepted or opened dispatch") is supported by the data. Which is reported, and with what label, is **Owner**, P06-D12. Redemption is evidence of redemption, not of incremental sales (**Rule**). Incrementality (holdout tests) is **Owner**, P06-D21, and is not phase 06.
- **Returns and corrections** never rewrite the first-purchase record. They mark the related report rows "returned" (P06-D11 decides whether that changes counts). Outage-claim purchases count as purchases at their original instant.
- **Synthetic exclusion:**
  - every report excludes `retailers.is_synthetic`, `users.is_synthetic`, `offers.is_synthetic` and ledger `source_kind = 'synthetic'`;
  - every local seed retailer is synthetic, so tests create a non-synthetic disposable retailer beside a synthetic one, and require the synthetic one's activity to be absent.
- **Metrics per plan:** **Owner**, P06-D10 (conflict C1). Report access by role (owner all shops, manager own shops) was a readiness interpretation and is confirmed with P06-D10. Cashiers have no report access (**Rule**, R1).

## 13. Security, privacy, retention and recovery

**Proposed**, with the existing controls of [security and privacy](../security/security-privacy.md) unchanged.

**Isolation:**

- Tenant and brand isolation use composite keys. Every route gets an isolation test.
- Staff assignments are rechecked inside each write transaction, and owner MFA for scheduling, publication, cancellation, withdrawal and opening hours.

**Account continuity and devices:**

- A device binding belongs to one account and one session.
- Sign-out detaches the session's bindings in its transaction. A new account's registration of the same installation detaches the earlier account's binding.
- **Client requirement** (checkpoint 3, effective once `expo-notifications` exists): the app deletes its push token at every local termination (ST-06 path). A sign-out that never reached the server then cannot keep receiving the earlier account's marketing.

**Tokens:**

- Push tokens are stored because sending needs them, and only in `device_bindings`.
- They never appear in logs, audit details, outbox payloads, reports, exports, error messages or test snapshots.
- An `invalid` token is never used again, and it is cleared by the reconciler. Detached bindings are deleted after a short period (**Routine**: 30 days).

**Content.** Marketing copy names the brand and offer only, never the customer, their balance or history. Transactional notices carry no promotion (R14).

**Location.** No point, coordinate or location history is stored. Proximity keeps shop-level events only, for the longest timer need (**Deferred**: legal retention, P06-D18).

**Retention.** Consent events are kept for the relationship plus a legal period. Delivery records and exposure are kept while reports need them. Nothing is deleted until the legal schedule is confirmed (**Deferred**, P06-D18). Customer deletion processing stays intake-only (R23). When processing exists, it must cover profiles, bindings, preferences and messaging rows, keeping consent evidence for its legal period.

**Audit.** The following write audit events with identifiers only:

- consent grant and withdrawal (the event itself is the record);
- mutes, device attach and detach;
- campaign and offer commands, moderation decisions, flag changes;
- report reads by staff.

**Abuse and limits:**

- Customer preference and device commands are rate-limited per user (**Routine**: 30 per 10 minutes).
- Discovery is rate-limited per address.
- Proximity events: 60 per hour per binding.
- These counters stay separate from the marketing caps ([overview](../architecture/overview.md#rate-limits)).

**Recovery:**

- Leases expire into `uncertain`; reservations past their window into `expired`.
- Campaign expansion resumes from its cursor.
- The breaker per push provider follows [0007](0007-provider-failure-handling.md).
- An attempt whose retries are exhausted ends `failed` and raises the existing `outbox_dead_letter`-style alert.

**Processing limits:**

- Batches are bounded: 200 customers per expansion page and 50 customers per dispatch pass.
- Worker loop budgets are separate, so the checkout and rewards sweeps are never starved.
- Messaging uses the worker's existing pool of 4. The production connection budget stays a phase 07 decision.

## 14. Performance

Nothing here is measured. All volumes are hypothetical until checkpoint tests record them.

- **Planning**
  - Due-time partial indexes on `message_reservations (due_at) WHERE state = 'pending'`, on `reminder_timers (next_eligible_at)` and on the inactivity source.
  - The planner works set-based per page, never one query per customer and program.
- **Authorization**
  - One customer per transaction.
  - The query count per customer is bounded and tested, as the phase 05 query-count tests do.
- **Campaigns**
  - A 10,000-recipient campaign (the business flow's load scenario) expands in pages of 200.
  - The subscription share lock is held per authorization only. With a pool of 4, at most 4 concurrent sharers, which bounds multixact growth. The checkpoint 5 load test measures it.
- **Checkout coexistence**
  - Dispatch adds no lock to checkout.
  - The only shared rows are progress and reward share locks, held for one short transaction.
  - Measured with the 10 QR per second baseline in checkpoint 5 (**Deferred** for production scale).
- **Reports**
  - Read projections, with raw queries bounded by date range.
  - The projector rebuilds only shop-days named by events.

## 15. Testing strategy

[Test strategy: phase 06](../testing/test-strategy.md#phase-06-acceptance-contract-proposed) defines the deterministic tests for MSG-01, OPS-01 and every scenario of [section 6.4](#64-race-analysis), the 17 readiness scenarios, P06-R01 to P06-R04, attribution, synthetic exclusion and English and Arabic behavior. It also sets the verification classes A to F. No test is implemented in checkpoint 1.

## 16. Implementation sequence

**Approved** sequence (D3, D11). Proposed contents:

| CP | Scope | Depends on | Migration (proposed) | Owner decisions needed first |
|---|---|---|---|---|
| 1 | This record and the contracts | — | none | — |
| 2 | Plan features, feature flags, shop opening hours (with the shop form), the customer messaging profile with its zone and language, the pure time rules (exposure day, quiet hours, opening hours, DST) | 1, accepted (D12) | `0015_phase06_foundations` | None mandatory. Seed only approved plan values; Growth and Platinum inactivity choices wait for **P06-D08** (or the owner answers it with the checkpoint 2 approval) |
| 3 | Consent, wordings (synthetic v0), brand and program mutes, device bindings, sign-out detachment, the preference screens (app and web) | 2 | `0016_phase06_consent_devices` | **P06-D05** (follow versus consent), **P06-D15** (marketing channels) |
| 4 | Foreground discovery API and screens, the tab shell, `expo-location` (foreground), the coordinate index, density plans | 2 | `0017_phase06_discovery` (index only) | **P06-D14** |
| 5 | The messaging engine: reservations, dispatches, attempts, exposure, timers, the push port and fake, MSG-01, OPS-01, the race suite | 2, 3 | `0018_phase06_messaging` | **P06-D06**, **P06-D07**, **P06-D09** (the engine takes each as a parameter; tests cover every option, but the default needs an answer before 6) |
| 6 | Reminders: inactivity, progress, near-completion, collection nudge | 5 | none expected | **P06-D08** |
| 7 | Campaigns, offer authoring, moderation, cancellation, downgrade clamp, offer withdrawal in checkout | 5 | `0019_phase06_campaigns` | **P06-D13**, **P06-D23**, **P06-D24** |
| 8 | Fake proximity adapter and server rules behind flags (off) | 5 | `0020_phase06_proximity` | None (the pilot decisions P06-D16 and P06-D17 are not needed for a fake) |
| 9 | Reports, attribution, synthetic exclusion, phase acceptance evidence | 6, 7 | `0021_phase06_reporting` | **P06-D10**, **P06-D11**, **P06-D12** |

Migration numbers are indicative; each checkpoint takes the next free number. Each migration is forward-only and additive, and is verified upgrading from a populated previous schema (the phase 05 practice).

## 17. Alternatives considered

- **Locking reservations or campaigns only:** rejected (P06-R02).
- **SERIALIZABLE, advisory locks, optimistic versions:** [section 6.1](#61-shared-coordination-the-customer-anchor).
- **One reservation table with a combined state list:** rejected (P06-R03).
- **A device-level zone for caps:** rejected (P06-R04).
- **Resending uncertain marketing attempts:** rejected. A duplicate can break consent and caps.
- **Releasing exposure for uncertain dispatches:** rejected. The notification may have been shown.
- **The `jobs` table as a generic queue:** rejected; it would duplicate state held on business rows.
- **PostGIS now:** rejected (D5, availability unverified).
- **Separate offer and redemption logic for campaigns:** rejected (D4: reuse).
- **Releasing exposure only at day end:** rejected. A withheld notification would then block the allowance for the rest of the day.
- **Clamping campaigns inside the billing renewal transaction:** rejected (lock inversion).

## 18. Evidence

Pending. Checkpoint 1 is documentation only. Each checkpoint records its tests, plans and CI runs in [status](../delivery/status.md).

## 19. Consequences

Documents updated in checkpoint 1: [notifications](../product/notifications.md), [roles and permissions](../product/roles-permissions.md), [business flow](../product/business-flow.md) (revision R25, roles only), [baseline](../product/baseline.md), [data and API](../architecture/data-api.md), [overview](../architecture/overview.md), [integrations](../architecture/integrations.md), [security and privacy](../security/security-privacy.md), [test strategy](../testing/test-strategy.md), [screens](../ux/screens.md), [0001](0001-technology-baseline.md), [status](../delivery/status.md), [handover](../delivery/handover.md), [release readiness](../delivery/release-readiness.md), the [phase 06 brief](../delivery/phases/06-campaigns.md) and an addendum to the [readiness review](../delivery/phase-06-readiness.md#21-decision-57-addendum).

Code, tests, migrations, dependencies and configuration change only in checkpoints 2 to 9, each separately authorized.

## 20. Discrepancies found (no correction made)

| Item | Evidence | Severity | Route |
|---|---|---|---|
| The readiness review's reservation states omitted `sending` | Readiness section 8 (table) and section 10 (scenarios 7, 8) | Design, before any migration | Corrected here ([section 7](#7-state-machines-p06-r03)) |
| The readiness review's dispatch recheck locked only the reservation, or the campaign `FOR SHARE` | Readiness section 10, scenarios 2 to 4 | Design | Corrected here ([section 6](#6-concurrency-and-the-dispatch-commit-point-p06-r02)) |
| The readiness review's MSG-01 expectation advanced a timer for a suppressed message | Readiness section 14 | Design | Corrected ([7.7](#77-reminder-timers)) |
| `data-api.md` links to `#paged-lists`, which is no heading | `0021` section 7 and `status.md` link to it | Documentation | Corrected in checkpoint 1 (decision 57, D9) |
| `notifications.md` omits Basic's "inactivity after 30 days" and the Growth interval choice (C6) | Contract versus plan table | Documentation | Corrected in checkpoint 1 |
| `data-api.md` lists `plan_features` and `GET /v1/discovery` among existing aggregates and families, though neither exists | `plans` has prices only; no discovery route | Documentation | Marked as phase 06 in checkpoint 1 |
| Documents describe a "durable PostgreSQL queue"; the worker uses loops and the outbox, and `jobs` is unused | `apps/worker/src/*.ts`; no `jobs` query | Informational | Recorded here ([3.2](#32-dependencies)) |
| `offers` has no lifecycle, withdrawal, campaign link or review state; it holds synthetic fixtures only | `0009_checkout.sql` | Expected (D1 of decision 41) | Checkpoint 7 |
| Shop weekly opening hours and the customer zone and language were never collected | `shops` and `users` columns | Earlier-phase gap (readiness section 19) | Checkpoint 2 |

No implementation defect was found in the existing code during this review.
