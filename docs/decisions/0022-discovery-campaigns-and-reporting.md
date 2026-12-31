# 0022 · Discovery, consent, messaging, campaigns and reporting (phase 06)

- **Status:** **Accepted** by owner decision 59 (December 23, 2026; D1, D10, D11), with the time-zone refinements of [sections 8.2, 8.5 and 8.6](#85-three-coordinated-allowance-checks-p06-tz01-decision-59) ([section 22](#22-decision-59-acceptance-and-time-zone-refinements)). Written for phase 06 checkpoint 1 under owner decision 57 and corrected in place under owner decision 58 (P06-01 to P06-05, [section 21](#21-decision-58-corrections-and-consistency-matrix)). Acceptance approves the architecture; each later checkpoint still needs its own authorization. Checkpoint 2 is accepted and closed and checkpoint 3 authorized and implemented under decision 61 ([section 24](#24-decision-61-checkpoint-3-consent-preferences-and-devices)); checkpoint 3 was corrected under decisions 62 ([section 25](#25-decision-62-checkpoint-3-corrections)) and 62A ([section 26](#26-decision-62a-token-ownership-and-the-consent-moment)); checkpoints 4 to 9 are not authorized (decision 62A, D15). Items tagged **Owner** below stay pending unless section 22 says otherwise.
- **Date:** December 23, 2026 (decision 57); corrected December 23, 2026 (decision 58); accepted December 23, 2026 (decision 59).
- **Decider:** the project owner, on Claude's proposal. The technical lead owns the implementation choices marked *routine*.
- **Baseline:** `54203cb` (decision 56 documents) on the accepted phase 05 code `e9586e7`. Migration `0014_phase05_corrections` is the latest schema.

Inputs: the active [business flow](../product/business-flow.md) and its revisions (R14 above all), the derived [notifications contract](../product/notifications.md), the [phase 06 readiness review](../delivery/phase-06-readiness.md) (kept unchanged as the historical record), and the existing lock orders in [0006](0006-tenant-isolation.md), [0015](0015-historical-entitlement-and-ledger-integrity.md), [0017](0017-checkout-transactions.md) and [0021](0021-returns-rewards-complaints.md). Table and endpoint names are proposals. The data contract is [data and API: phase 06 (proposed)](../architecture/data-api.md#phase-06-data-model-and-api-proposed), and the acceptance contract is [test strategy: phase 06](../testing/test-strategy.md#phase-06-acceptance-contract-proposed).

## 0. How to read this record

Every rule or design below carries one of these tags. Nothing tagged **Proposed** or **Owner** is approved by being written here.

| Tag | Meaning |
|---|---|
| **Rule** | An approved business rule, quoted or cited from the active business flow |
| **Approved** | A technical decision the owner approved in decision 57 (D1 to D13), decision 58 (D1 to D11) or decision 59 (D1 to D21) |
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

ChatGPT's independent review of this record under decision 57 found five more inconsistencies. Owner decision 58 approved their correction in this record (documentation only; D9). Each was confirmed against the text before it was corrected:

| ID | Finding, as confirmed | Resolved in |
|---|---|---|
| P06-01 | The record step updated an attempt only while `sending` with a matching lease, yet `uncertain` could become `accepted` or `failed` on a late answer, and the dispatch outcome was "written once" | [7.2](#72-dispatch-message_dispatches-one-logical-customer-notification), [7.3](#73-attempt-message_attempts-one-device-binding), [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01) |
| P06-02 | The lease required the token generation fixed at authorization, yet race 9 and DEV-03 expected a token replaced before the lease to be used | [7.9](#79-devices-installations-and-token-generations-p06-02) |
| P06-03 | Release restored timers for a `failed` dispatch (7.4), but the restore rule (7.7) covered only `withheld` dispatches and could take a failed dispatch as its baseline | [7.4](#74-exposure-accounting), [7.7](#77-reminder-timers) |
| P06-04 | Non-overlapping exposure days alone let a change of zone open a very short accounting day with a fresh allowance (Beirut to Paris: one hour) | [8.1](#81-model), [8.4](#84-exposure-day-transitions-p06-04) |
| P06-05 | Feature-flag administration was proposed for "a platform administrator with MFA" without a capability, scope rules or audit contract | [3.4](#34-feature-flags-and-their-administration-p06-05) |

## 2. Decision summary

1. **No new infrastructure** (**Approved**, D5, D10). Everything stays in the modular monolith, the worker, PostgreSQL 17 and the existing packages. There is no broker, cache, analytics store, PostGIS, paid map service or new navigation framework.
2. **One coordination row per customer** (**Proposed**). `customer_messaging_profiles` serializes every change to a customer's marketing eligibility with every dispatch decision for that customer. That covers consent, brand and program mutes, device bindings, the time zone, exposure, timers, reservations and attempts. Retailer-side facts (campaign, program, subscription, progress and reward) are share-locked in a fixed order after it ([section 6](#6-concurrency-and-the-dispatch-commit-point-p06-r02)).
3. **Three worker transactions around each provider call** (**Proposed**):
   - *authorize*: decide eligibility, priority and grouping, and consume exposure;
   - *lease*: recheck the late revocations, choose the device's current token generation, open one provider-call lease and mark the attempt `sending`;
   - *record*: store the provider's answer on that lease, once, and project it onto the attempt and the dispatch.

   No lock is held during a network call. Marketing is **never resent after an uncertain result**; a later answer for the same lease may refine the record without any new send ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)). Exactly-once external delivery is not claimed.
4. **Distinct state machines, with immutable evidence under a current projection** (**Proposed**; corrected by decision 58):
   - `message_reservations`: one per source, customer and window. This generalizes C7.
   - `message_dispatches`: one logical customer notification, which is one daily exposure. Its contents are immutable; its outcome is a reconcilable projection of its attempts, and every change of it is kept in `message_dispatch_revisions`.
   - `message_attempts`: one per device binding, with its current state.
   - `message_provider_calls`: one per provider call (the lease), whose answer is written once and never changed.

   No state is repeated across them ([section 7](#7-state-machines-p06-r03)).
5. **An authoritative customer zone and sticky exposure days of at least 23 hours** (**Proposed**; the selection policy is **Owner**, P06-D06). Exposure days never overlap, and a day opened after a change of zone lasts until the first local midnight at least 23 hours after its start, so neither a change of zone nor a change of device can open a short day with a fresh allowance ([8.4](#84-exposure-day-transitions-p06-04)). Quiet hours protect each device in its own reported zone ([section 8](#8-time-zones-and-several-devices-p06-r04)).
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
| Notification reservations and dispatch | `packages/messaging/dispatch.ts`; loop in `apps/worker/src/messaging/dispatcher.ts` | Authorize, lease, record and reconcile; exposure; timers; grouping and priority | `message_reservations` (state), `message_dispatches`, `message_dispatch_revisions`, `message_attempts`, `message_provider_calls`, `message_dispatch_timers`, `exposure_days`, `brand_exposures`, `reminder_timers` | Worker loop only |
| Provider adapters | `packages/platform/src/push.ts` | `PushProvider` port, `FakePushProvider`; FCM and APNs adapters later (**Deferred**) | nothing | `send(message, token) → accepted \| rejected_permanent \| rejected_retryable \| ambiguous` |
| Campaigns | `apps/api/src/campaigns` | Drafts, versions, review hand-off, scheduling, cancellation, audience estimate, downgrade clamping | `campaigns`, `campaign_versions`, `campaign_version_shops`, `campaign_runs` | Retailer commands |
| Promotional offers | `apps/api/src/campaigns/offers.ts` (authoring only) | Platinum offer drafts and publication into `offers` and `offer_branch_allocations`; withdrawal | `offer_drafts`; `offers` and allocations (insert); `offers.withdrawn_at` | Retailer commands. Redemption stays in `apps/api/src/checkout/offers.ts` |
| Campaign moderation | `apps/api/src/platform` (moderation pattern) | Review of first offers per brand (**Rule**) and campaign copy (**Owner**, P06-D13) | `content_reviews` | Moderator commands |
| Proximity pilot | `apps/api/src/proximity` + `apps/mobile/src/geofence/` (port and fake only) | Flagged intake of shop-level enter and exit events, the shortlist, the 30-minute rule | `proximity_events`, `proximity_presence` | Off unless flagged; the mobile `GeofenceAdapter` has a fake only |
| Merchant reporting | `apps/api/src/reports`; projector in `apps/worker/src/reports.ts` | Brand- and shop-scoped aggregates, synthetic exclusion, staff-read audit | `report_shop_days`, `brand_first_purchases` (rebuildable) | `GET /v1/retailers/{id}/reports/…` |
| Attribution | `packages/domain/src/reports/attribution.ts` + the projector | Redemption-linked attribution (**Owner** for the rule, P06-D12) | `campaign_attributions` (rebuildable) | Read through reports |
| Feature flags | Catalog `packages/domain/src/flags.ts`; reads `packages/db/src/flags.ts`; administration `apps/api/src/platform/flags` | Versioned flags by market, plan and retailer; administration by the explicit platform capability ([3.4](#34-feature-flags-and-their-administration-p06-05)) | `feature_flags`, `feature_flag_changes` | `flagEnabled(trx, key, context)` |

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
| Plan features, flags | Read inside the caller's transaction; flag changes are one transaction with their history row and audit | Unknown key: fail closed (feature off) | Flags: an active platform administrator holding `platform.flags.manage`, with MFA and a reason (**Approved**, decision 58, D6; revision R26); reads by the internal resolver, and by `platform.flags.read` in the console | Unit (values per plan, resolution), integration (versioned change, audit), FLG-01 to FLG-05 |
| Opening hours | One command replaces the shop's whole week, with audit | `opening_hours_invalid` (422) with per-period problems | Owner with MFA, as every shop setting (**Rule**: owner manages shops) | Unit (overnight, DST), integration, isolation |
| Consent, mutes, devices | One command: session check → anchor → rows → audit → idempotency record ([section 6.3](#63-lock-order)) | `brand_not_found`, `program_not_found` (same answer for a foreign or missing record), `idempotency_key_reused` | The customer only, for their own record | Integration, isolation (customer B never reads or changes A), races ([section 6.4](#64-race-analysis)) |
| Discovery | Read-only, one statement for the page | Invalid coordinates or radius: 400 | Public or signed-in (**Owner**, P06-D14) | Integration at seeded density, query plans, boundary tests |
| Planner, campaign expansion | One short transaction per page of customers; insert with `ON CONFLICT DO NOTHING` | A failure rolls back the page; the cursor is unchanged | Worker | Fake clock, concurrency |
| Dispatch | Authorize, lease and record, each one short transaction; the provider call outside ([section 6.2](#62-the-dispatch-commit-point)) | Provider outcomes are classified, never thrown past the loop; dead letter after the bounded retries | Worker | MSG-01, OPS-01, the race suite |
| Campaigns and offers | One command per transaction, claim-first idempotency ([0017](0017-checkout-transactions.md), section 5) | `campaign_invalid` (422, problems), `draft_stale`, `campaign_not_editable`, `subscription_frozen`, `plan_feature_unavailable`, `beyond_paid_coverage`, `shop_not_covered`, `review_required` | Manager drafts at own shops; owner schedules, publishes and cancels with MFA (**Approved**, D6) | Integration, authorization matrix, browser |
| Proximity | One event per transaction; unique device event | Flag off: 404 (the feature does not exist for the caller) | The customer's attached device binding | Synthetic events: duplicates, reordering, delays |
| Reports | Reads are one statement per report; the projector works in idempotent shop-day batches | Range too wide: 422 | Owner: all shops; manager: own shops (**Owner**, with P06-D10); audited staff reads | Isolation, attribution fixtures, synthetic exclusion |

### 3.4 Feature flags and their administration (P06-05)

**Approved** (decision 58, D6; business-flow revision R26): only an **active Tornaki platform administrator** holding the **explicit feature-flag management capability**, signed in with MFA, authorized on the server and giving a mandatory reason, changes a feature flag. Every change is versioned and kept in immutable history. The design below is **Proposed**; the capability name is **Routine**.

**Who may act.** Platform capabilities are already derived from active platform roles in `packages/domain/src/platform-permissions.ts`, and every platform capability needs an MFA-verified session ([0009](0009-platform-staff-and-privileged-access.md)). Flags follow that convention:

- Two new capabilities, `platform.flags.read` and `platform.flags.manage`, held by the `platform_admin` role only. The service checks the capability, never a role name, and `platform.staff.manage` grants nothing here.
- The actor's active `platform_staff_assignments` rows and session are locked `FOR SHARE` and rechecked inside the changing transaction (the existing `PlatformAuthorizationService` pattern, 0009 point 3), so a role revoked or suspended a moment earlier stops the change.
- Refused, with the existing platform denial audit: customers, cashiers, shop managers, retailer owners (no retailer role yields a platform capability), moderators, verification reviewers, support agents, the deferred Support Supervisor, finance operators and approvers who do not also hold `platform_admin`, and any administrator whose role is revoked or inactive or whose session lacks MFA.

**Identity and catalog.** A flag's identity is its key, a dotted name such as `proximity.background_alerts`. Keys exist only in a code catalog (`packages/domain/src/flags.ts`). Each catalog entry states:

- the feature it gates and the conditions it can never override (below);
- its **activation gate**: `available` (an administrator may turn it on), or `blocked` (the feature is not authorized or its prerequisites are not met; no row can make it effective, and the administration API refuses to set it on with `flag_not_activatable`). A gate moves from `blocked` to `available` only in code, by a reviewed change that cites the owner's authorization. **Real background geofencing is `blocked`** until it is separately authorized and its prerequisites (P06-D16, P06-D17) are met. Its fake adapter has its own key, which is `available` in local and test environments only.

A key that is not in the catalog is unknown: the API answers `flag_unknown`, and the resolver treats it as off.

**Scopes, precedence and resolution.** A row sets one key at one scope: `global`, `market` (a market code), `plan` (a plan code) or `retailer` (a retailer ID). Each row's `state` is `on`, `off` or `inherit`. Rows are never deleted; `inherit` behaves as if the row were absent.

1. For a context (market, plan, retailer), take the most specific row that is not `inherit`, in the order **retailer, then plan, then market, then global**. An explicit `off` at a narrower scope therefore overrides a broader `on`.
2. With no such row the flag is **off**. Everything is off by default, with no seed row.
3. The flag's result is ANDed with the activation gate. A `blocked` key is off whatever its rows say, so a flag written directly into the database cannot activate an unauthorized pilot feature.
4. The feature itself is then checked against every condition a flag never overrides: marketing consent; brand and program mutes; the operating system's notification and location permissions; the retailer's subscription state and effective entitlement; plan entitlements and plan features; tenant isolation; financial restrictions; mandatory privacy controls; explicit owner restrictions; and production release blockers ([release readiness](../delivery/release-readiness.md#production-release-blockers)). A flag can only narrow what those already allow.

The resolver runs inside the caller's transaction (authorization or lease), so one decision reads one consistent set of rows.

**Changing a flag.** `PUT /v1/platform/flags/{key}/scopes/{scopeKind}/{scopeRef}` with `{state, expectedVersion, reason}` and an `Idempotency-Key`. One transaction:

1. The command prefix: the MFA session and the actor's active staff rows `FOR SHARE` with `platform.flags.manage` among their capabilities, then the operation claim (claim-first, [0017](0017-checkout-transactions.md), section 5).
2. The scope row: `INSERT … ON CONFLICT DO NOTHING` at version 0 and state `inherit`, then `FOR UPDATE`.
3. The version check: `expectedVersion` must equal the row's version, or the answer is `flag_version_stale` (409) with the current version and state, and nothing changes. The client rereads and decides again.
4. The validation: the key is in the catalog (`flag_unknown`), the scope exists (`flag_scope_unknown`), setting `on` is refused for a `blocked` key (`flag_not_activatable`), and the reason is required (`reason_required`: 10 to 500 characters after trimming, **Routine**). A change to the same state is refused (`flag_unchanged`), so the history never records empty changes.
5. The row update: `state` and `version + 1`.
6. One `feature_flag_changes` row: key, scope kind and reference, previous and new state, previous and new version, the actor's user ID, the server time after the locks, the reason, the operation key and the request's correlation ID.
7. One `audit_events` row, `platform_flag.changed`, naming the change row by ID. Then the operation record. (The decision 58 text wrote `platform.flag.changed`; the existing `audit_events` check allows one dot, as in `platform_staff.granted`, so checkpoint 2 uses `platform_flag.changed` rather than altering a 0002 constraint.)

The change, its history row and its audit event commit together or not at all. A replay with the same key and body returns the stored result. The same key with another body is `idempotency_key_reused`. **Enable, disable and rollback** are all this one command. A rollback is a new audited change to the earlier state, citing the change it reverts in its reason; the history is never edited. `feature_flag_changes` refuses update, delete and truncate (the `audit_events` guard).

**Reading.** `GET /v1/platform/flags` (the catalog with every scope row and its version) and `GET …/flags/{key}/changes` (paged history) need `platform.flags.read` with MFA. No customer- or retailer-facing route reveals a flag. A feature that is off answers as if it did not exist (404), as the proximity routes do.

**Tests:** FLG-01 to FLG-05 in [test strategy](../testing/test-strategy.md#phase-06-acceptance-contract-proposed).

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
| Language | The language the customer saw (`en`, `ar`). A withdrawal shows no wording: its event carries the wording and language of the grant it ends ([section 25](#25-decision-62-checkpoint-3-corrections)) |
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
| **Authorization**: capacity reserved, eligibility decided | The worker leases a customer (`customer_messaging_profiles` `FOR NO KEY UPDATE SKIP LOCKED`), takes all of that customer's due pending reservations, share-locks the retailer facts, then reads the clock. It evaluates every dimension of [5.1](#51-enforcement-dimensions), plan features, hours and quiet hours, timers and exposure. It chooses by priority and grouping, then inserts one `message_dispatches` row per logical notification. It consumes the exposure provisionally (`exposure_state = 'held'`), advances the timers and records each advance in `message_dispatch_timers` ([7.7](#77-reminder-timers)), marks the chosen reservations `dispatched` and creates one `message_attempts` row (`ready`) per eligible device binding attached at that moment. Ineligible reservations become `suppressed` with a reason; past their window, `expired`; eligible but deferred ones stay `pending` with a later `due_at`. Within the last 2 minutes of the open exposure day (**Routine**), nothing is authorized: due reservations are deferred to the day's end ([8.4](#84-exposure-day-transitions-p06-04)) | **A**, one customer | Anything that committed before **A** is honored: nothing is dispatched against it |
| **Lease**: one provider call authorized for one device | The worker locks the anchor, then the binding, the ready attempt, the campaign, the program and the subscription (share), and for reminder sources the progress and reward (share). It reads the clock and rechecks the *late revocations* (*L* in [5.1](#51-enforcement-dimensions)): consent and mutes for every source in the dispatch; the binding still attached, owned by the dispatch's customer, with an active session, an active token and OS permission ([7.9](#79-devices-installations-and-token-generations-p06-02)); device-local quiet hours ([section 8](#8-time-zones-and-several-devices-p06-r04)); the window and the dispatch's exposure day not ended; the campaign not cancelled; the effective entitlement. If any fails, the attempt becomes `cancelled`, or `failed` if an earlier call of it was already rejected ([7.3](#73-attempt-message_attempts-one-device-binding)). Otherwise it inserts one `message_provider_calls` row (the lease: its ID is the lease token) with the binding's **current** token generation, and marks the attempt `sending` with `current_call_id` and `lease_until` | **L**, one customer | **The last database instant.** A withdrawal, mute, sign-out, cancellation or freeze that committed before **L** prevents this call |
| **Provider call** | After **L** commits, the adapter sends to the token of the call's generation with a bounded timeout. Its collapse identifier is the dispatch ID, so a duplicate replaces the visible notification on most devices; this is a mitigation, not a guarantee | No transaction, no lock | **Externally irreversible** from the moment the request may have left the process. The worker treats the start of the call as that moment |
| **Record** | The worker locks the anchor, then the rows it may change in the M2 order ([6.3](#63-lock-order)). It writes the answer onto **its own call row only while that row has no answer**, then projects it onto the attempt only while the call is still the attempt's current call, by the conditional transitions of [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01). It revises the dispatch outcome, releases the exposure and restores the timers exactly once when the outcome becomes `failed` or `withheld` ([7.4](#74-exposure-accounting)), and marks the token invalid only at the call's generation | **R**, one customer | One answer per call, recorded once; a late answer of the same call refines the record, an answer of another call changes nothing |
| **Reconcile** | A sweep turns `sending` attempts whose lease expired into `uncertain` (never `ready`) and stamps the call `expired_at`; pending reservations past `expires_at` into `expired`; and ready attempts whose window or exposure day ended into `cancelled` (or `failed` after an earlier rejected call). It revises dispatch outcomes in the same transaction | Short, one customer, anchor `SKIP LOCKED` | No automatic second send after an uncertain result |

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
       → message_dispatch_timers → exposure_days → brand_exposures
       → message_dispatches → message_attempts → message_provider_calls
       (several rows of one table: ascending id)
M3  campaigns (by id)                              FOR SHARE   (campaign_versions are immutable: no lock)
M4  programs (by id)                               FOR SHARE
M5  subscriptions (by retailer_id)                 FOR SHARE   (slots and plan features read under it)
M6  program_progress, then program_rewards         FOR SHARE   (by program_id; reminders only)
    → read the clock
```

A device registration also takes two transaction-scoped advisory locks between the session and M1: its installation, then its push token ([section 26](#26-decision-62a-token-ownership-and-the-consent-moment)). No other command takes either.

Rows at M2 are touched only by transactions that already hold their customer's anchor, so M1 alone serializes them. Their sub-order is still fixed, so a future path that touched them without the anchor would not deadlock among them. No such path is proposed. Because nothing changes them without the anchor, a record or reconcile transaction may read them plainly after taking M1 to decide which ones it needs (for example, whether a release is due), and then lock exactly those in this order. `message_dispatch_revisions` and `feature_flag_changes` are insert-only and take no lock.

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
| 8 | Two workers on the same delivery | Two worker loops | M1 `SKIP LOCKED`; the attempt locked under it; **L** only from `ready`; record conditional on the call row ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)) | One worker processes the customer; the other skips it this pass | Two provider calls for one attempt row | None | OPS-03 |
| 9 | Device token replaced during dispatch (corrected by decision 58) | D (registration: session → M1 → binding, token generation n → n + 1), L, R | M1; the generation is chosen at **L** and stored on the call, not on the attempt ([7.9](#79-devices-installations-and-token-generations-p06-02)) | D before L: the ready attempt adopts n + 1 at L (same binding, so the same customer, installation and session). L before D: the call uses n. Its answer: accepted → `accepted`; ambiguous → `uncertain`; `rejected_retryable` or `unregistered` → back to `ready` (one call of the 3 used) and the next L uses n + 1; the invalidation touches generation n only, a no-op once n + 1 exists | Invalidating n + 1; resending after an uncertain or accepted result; resetting `call_count`; a new dispatch or exposure for the new token | Retry only after a definitive pre-acceptance answer | DEV-03, DEV-06 |
| 10 | Sign-out, then another account on the device | S (sign-out: session → M1(A) → detach), B's sign-in and registration (session → M1(A), M1(B) ascending → bindings), L for A | M1 of each customer; attempts are bound to a binding, and L requires `binding.customer_id = dispatch.customer_id` and attached | A's attempts after S: `cancelled (device_detached)`. B's registration of the same installation detaches any binding A still had | Any attempt of A's dispatch delivered through B's binding | If A's sign-out never reached the server, the binding stays attached until B registers the installation, A's session ends, or the app deletes its push token at local termination (client requirement, [section 13](#13-security-privacy-retention-and-recovery)) | DEV-04 |
| 11 | Worker crash before authorization | A rolled back | — | Reservations stay `pending`; the next pass authorizes once | Any partial exposure, timer advance or attempt | Automatic | OPS-01 CP1 and CP2 |
| 12 | Worker crash after authorization, before the provider's answer | A committed; L or the call interrupted | The call row (lease token), `lease_until` | After A, before L: attempts `ready`, leased and sent once later. After L: lease expiry → `uncertain`, never resent; reported as uncertain | A second call for one attempt after a possible send | Reconciler | OPS-01 CP3 to CP6 |
| 13 | Several campaigns compete for the last daily allowance | One A per customer | M1 `SKIP LOCKED` (one worker per customer); `exposure_days.count ≤ 3` check; unique `brand_exposures` | Exactly the remaining allowance is dispatched, by the priority order ([7.4](#74-exposure-accounting)); the rest stay `pending` (deferred, P06-D07) or end `suppressed (daily_cap \| brand_cap)` at their window's end | A fourth marketing dispatch in one exposure day; two for one brand in one day | None | CAP-01 |
| 14 | A preference record that does not exist yet | G (first grant: `INSERT` anchor `ON CONFLICT DO NOTHING` → M1 → rows), A | The anchor insert, then M1 | G before A: consent seen. A before G: `suppressed (no_consent)`; consent applies from the next window. A waits at most for G's insert | Treating an absent row as consent | None | MSG-06 |
| 15 | An expired reservation or worker lease is recovered (corrected by decision 58) | Reconciler, a late R | M1 (reconciler `SKIP LOCKED`, R blocking); the call's `answer IS NULL`; the attempt's `current_call_id` | `pending` past `expires_at` → `expired`; `sending` past `lease_until` → `uncertain`; a late R of the **same call** writes the call's answer once and refines `uncertain` to `accepted` or `failed` (better evidence, no new send) by [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01) | `uncertain` → `ready`; any resend; an answer of another call changing the attempt | Automatic | OPS-04, OPS-06 |
| 16 | Late answer and reconciler at the same moment | Reconciler K, a late R of call c | M1: whichever commits first; both conditional | K then R: `sending` → `uncertain` → (`accepted` or `failed`), two dispatch revisions. R then K: `sending` → `accepted` or `failed`; K's condition (`state = 'sending'`) matches nothing | Both writing an answer; a lost answer; exposure released twice | None | OPS-06 |
| 17 | The same answer delivered twice, or two answers for one call | Two R of call c | M1; `answer IS NULL` on the call | The first is recorded; an identical repeat is a no-op; a different answer is not applied and raises `answer_conflict` (alert and one audit event) | A second accounting effect (exposure, timer, revision, invalidation) | None | OPS-07 |
| 18 | Two registrations of one installation race | D1, D2 (session → M1 → binding) | M1; `registration_seq` on the binding | Serialized; the higher sequence wins; an older sequence changes nothing (an idempotent replay if identical). The generation rises only when the token value changes | A token moving backwards; a generation reused for another token | None | DEV-06 |
| 19 | An invalidation for generation n after n + 1 is registered | R of a call at n, D | M1; `WHERE token_generation = n AND token_state = 'active'` | n + 1 stays active; the attempt retries on it if it may ([7.9](#79-devices-installations-and-token-generations-p06-02)) | n + 1 marked invalid | None | DEV-03 |
| 20 | Two releases of one dispatch (a late failure and the reconciler, or two late answers) | Any two of R, K | M1; `exposure_state = 'held'` → `released` conditional; `message_dispatch_timers.released_at IS NULL` | Exactly one release and one timer restoration | A count decremented twice; a timer restored twice or over a newer write | None | CAP-04, TMR-01 |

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

A dispatch is created at **A**. Its **contents are immutable**: `authorized_at`, its exposure day, its brands and sources (through its reservations), whether it is grouped, and the timers it advanced. Its **outcome is a reconcilable projection** of its attempts (corrected by decision 58, P06-01; the decision 57 text said "written once", which contradicted the late answers of 7.3):

| Outcome | Derived when | Can change to |
|---|---|---|
| none (open) | Some attempt is `ready` or `sending` | Any of the four below, when the last attempt leaves `ready` and `sending` |
| `accepted` | At least one attempt is `accepted` | Nothing: an accepted attempt is final |
| `uncertain` | None is accepted, and at least one is `uncertain` | `accepted` (a late acceptance), or `failed` (every uncertain attempt later answered as not accepted) |
| `failed` | None is accepted or uncertain, and at least one provider call was made | Nothing |
| `withheld` | No provider call was ever made for any attempt | Nothing |

- `closed_at` is set once, when the dispatch first gets an outcome.
- Every write of the outcome (the first and each refinement) adds one row to `message_dispatch_revisions` (`dispatch_id`, `revision`, from, to, the call or reconciler run that caused it, the time). That table is append-only; it is the history that reports correct themselves from ([section 12](#12-reporting-and-attribution)).
- `exposure_state` is `held` from **A** and becomes `released` once, when the outcome becomes `failed` or `withheld` ([7.4](#74-exposure-accounting)). Neither of those can change again, so a released exposure is never taken back.

A dispatch is one daily exposure and one exposure per included brand ([7.4](#74-exposure-accounting)); `opened_at` records the first reported open ([7.5](#75-measurement-vocabulary)).

### 7.3 Attempt (`message_attempts`): one device binding

Corrected by decision 58 (P06-01, P06-02). The attempt is the **current state** of one device binding's delivery. Each provider call it makes is a separate `message_provider_calls` row (the lease, [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)); the attempt points at its current call.

```
            lease (L): new call row          answer of the current call (R)
  ready ──────────────────────────▶ sending ── accepted ─────────────────────▶ accepted
    ▲  │                              │  │ ── rejected_permanent ───────────────▶ failed
    │  │ recheck fails (L) or         │  │ ── ambiguous ────────────────────────▶ uncertain
    │  │ window or exposure day       │  └─ lease expired (reconciler) ─────────▶ uncertain
    │  │ ended (L, reconciler):       │
    │  ▼ cancelled if no call made,   │ rejected_retryable, or unregistered with a newer
    │    failed otherwise             │ active generation (7.9), with calls and window left (R)
    └─────────────────────────────────┘ (call_count stays, not_before = backoff)
  uncertain ── a late answer of its current call (R) ──▶ accepted (accepted)
                                                       ▶ failed (rejected_permanent, rejected_retryable)
```

| State | Meaning | From | To | Transaction | Retry | Expiry | Exposure effect | Reporting |
|---|---|---|---|---|---|---|---|---|
| `ready` | Authorized for this device; no call in progress. With `call_count > 0` it is a scheduled retry after a definitive non-acceptance | (insert at **A**), `sending` (retry) | `sending`, `cancelled`, `failed` | **A**, **R** | Leased when `not_before ≤ now` | Window or exposure-day end → `cancelled`, or `failed` when `call_count > 0` | Holds the dispatch's exposure | — |
| `sending` | Leased: its current call may be in progress | `ready` | `accepted`, `failed`, `ready`, `uncertain` | **L** | — | `lease_until` → `uncertain` | Holds | "Attempted" |
| `accepted` | The provider accepted (FCM message name, APNs `apns-id`). **Not** confirmed delivery to the device | `sending`, `uncertain` (a late answer of the same call) | — | **R** | No | — | Keeps | "Provider accepted" |
| `failed` | Definitively not accepted by any call: an invalid or unregistered token with no newer one, a rejected payload, the calls exhausted, or a retry that could not be leased | `sending`, `uncertain` (a late answer of the same call), `ready` (retry not leasable) | — | **R**, **L**, reconciler | No | — | Released if no sibling attempt is accepted or uncertain | "Failed" by reason; an invalid token marks the binding at that generation |
| `uncertain` | Its current call may have been accepted; the answer is unknown | `sending` | `accepted`, `failed` (only the answer of its current call) | **R**, reconciler | **Never** for marketing | — | Keeps (it may have been shown) | Reported separately; an alert above a threshold |
| `cancelled` | No provider call was ever made for it: a late revocation at **L**, device detached, session ended, window or exposure day ended, device in quiet hours | `ready` with `call_count = 0` | — | **L**, reconciler | No | — | Released if no sibling attempt is accepted or uncertain | "Withheld" by reason |

**Retry eligibility** (**Routine** defaults, changeable): only after an answer that proves the call was not accepted, `rejected_retryable` (a refused connection before the request was written, HTTP 429, or an explicit "unavailable, not sent"), or `unregistered` when the binding already has a newer active generation ([7.9](#79-devices-installations-and-token-generations-p06-02)). At most 3 calls per attempt (`call_count`, counted across token generations and never reset), with exponential backoff, never past the dispatch window or its exposure day, and **never from `uncertain`**. The mapping of real FCM and APNs codes to these outcomes is qualified with the providers (**Deferred**, P06-D20). The fake implements every class ([integrations](../architecture/integrations.md#push-provider-phase-06-proposed)).

**Several devices.** One dispatch has one attempt per binding attached at **A**; a binding attached later gets nothing for that dispatch. Partial success (one `accepted`, one `failed`) is an `accepted` dispatch. An `unregistered` answer invalidates that binding's token at that generation only. Exposure and timers are never counted per device ([7.4](#74-exposure-accounting)).

### 7.4 Exposure accounting

**Rule:** three marketing notifications per shopper local day across retailers (a pilot ceiling) and one per brand per day. A grouped notification counts once, with exposure recorded for every included brand (answer 5). Every-visit and collection nudges consume slots (prior answer 4).

**Proposed model.** `exposure_days` holds one row per customer and exposure day: `[starts_at, ends_at)`, the zone it was opened in, `local_date` and `count`, with `count BETWEEN 0 AND 3` ([section 8](#8-time-zones-and-several-devices-p06-r04) sets the boundaries). `brand_exposures` holds one row per dispatch and included brand, with `released_at`, and is unique per exposure day and brand among unreleased rows. Both are written only at **A**, or released at **L**, **R** or by the reconciler, under the anchor.

**Consumption.** A dispatch consumes one daily count and inserts one `brand_exposures` row per included brand, on the exposure day open at **A**. Whether a grouped dispatch consumes **each included brand's daily slot** (option a) or only the daily count (option b) is **Owner**, P06-D07. The schema supports both: under (b), brand rows are recorded with `consumes_slot = false`.

**Accounting outcomes** (**Approved** principles, decision 58, D4 and D5; the mechanics are **Proposed**). Consumption at **A** is provisional (`exposure_state = 'held'`); the dispatch outcome of [7.2](#72-dispatch-message_dispatches-one-logical-customer-notification) decides whether it stays.

| Case | Dispatch outcome | Daily count and brand slots | Reminder timers | Resend |
|---|---|---|---|---|
| A. Provider accepted on some device | `accepted` | Kept | Kept advanced | — |
| B. Uncertain delivery | `uncertain` | Kept (conservative) | Kept advanced (conservative) | Never |
| C. Definitively failed on every device that was called | `failed` | Released | Restored | — |
| D. Suppressed before dispatch | No dispatch (reservation `suppressed`) | Never consumed | Never advanced | — |
| E. Withheld before any device could receive it | `withheld` | Released | Restored | — |
| F. Partial multi-device success | `accepted` | One daily count, one row per brand; never per device | One advance per timer; never per device | — |
| G. Mixed failure and uncertainty | `uncertain` while any attempt is uncertain | Kept until definitive evidence: released only if a late answer turns the outcome into `failed` | Kept; restored with the release | Never |

**Release, exactly once.** When a dispatch's outcome first becomes `failed` or `withheld` (at **L**, **R** or by the reconciler, possibly long after **A** through a late answer), the same transaction:

1. updates `message_dispatches SET exposure_state = 'released' WHERE id = … AND exposure_state = 'held'`, and continues only if that changed one row, so a duplicate answer or a concurrent reconciler releases nothing twice;
2. decrements `count` on the dispatch's own exposure day and sets `released_at` on its brand rows;
3. restores its timers ([7.7](#77-reminder-timers)).

Released capacity belongs only to the exposure day it was taken from. A release after that day has ended corrects the record but opens no allowance in any other day ([8.4](#84-exposure-day-transitions-p06-04), example 17). A notification no device could have shown is not a "delivery" under prior answer 4. The release rules stay subject to P06-D07 for grouped slots.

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

`reminder_timers` has the primary key `(customer_id, program_id, kind)`. This is the cross-branch timer (**Rule**: "one timer per customer and program across all participating locations"). The kinds are `nearby` (pilot), `inactivity`, `progress`, `near_completion` and `collection`. Window keys are listed in [data and API](../architecture/data-api.md#phase-06-data-model-and-api-proposed). A timer holds:

- `last_dispatch_id`, `last_dispatched_at` and `next_eligible_at`;
- `epoch_key`: the event that the timer's current period belongs to. For inactivity it is the earn entry whose inactive period is reminded (one reminder per inactive period, **Owner**, P06-D08); for progress and near-completion, the threshold step of the current reward cycle; for collection, the reward; for nearby, none;
- `version`, increased by every write of the row.

**Advance.** A timer is advanced **only at A**, by an authorized dispatch. The same transaction inserts one `message_dispatch_timers` row per timer the dispatch advanced: the dispatch, the timer key, the `epoch_key`, and the `last_dispatched_at` and `next_eligible_at` that this dispatch set. A suppressed reservation advances nothing. Each grouped source advances its own program's timer once; several devices never advance a timer more than once.

**Timers are never written by checkout.** A newer qualifying purchase, a completed reward or a new threshold changes the *derived* epoch of a timer. The planner and **A** read it from the ledger, progress and reward rows they already share-lock, and the dispatch that serves the new epoch writes the timer. So no purchase ever waits for a messaging row ([6.3](#63-lock-order)). Eligibility compares the derived epoch first: a timer whose `epoch_key` is older than the derived one never blocks, whatever its `next_eligible_at`. A restored timer can therefore never undo a newer purchase, completion or threshold.

**Restore** (corrected by decision 58, P06-03; the decision 57 text covered only `withheld` dispatches and could take a failed dispatch as the baseline). In the release transaction of [7.4](#74-exposure-accounting), for each `message_dispatch_timers` row of the released dispatch:

1. Set its `released_at`, conditionally on `released_at IS NULL`, so a duplicate reconciliation restores nothing twice.
2. Lock the timer (M2). If `last_dispatch_id` is not this dispatch, or `epoch_key` differs from the row's, **change nothing more**: a newer legitimate dispatch, a newer epoch (a purchase, completion or new threshold) or a newer generation of the timer owns it.
3. Otherwise set the timer from its **baseline**: the latest `message_dispatch_timers` row with the same timer key and `epoch_key`, `released_at IS NULL`, other than this dispatch's, ordered by `last_dispatched_at` then dispatch ID. Copy that row's `last_dispatch_id`, `last_dispatched_at` and `next_eligible_at`. With no baseline, return to the epoch's start: no last dispatch, and `next_eligible_at` as the epoch defines it (for inactivity, the earn entry's time plus the program's interval; for nearby, null). Write `version + 1`.

A failed or withheld dispatch can never become a baseline, because its row is released before any later restoration reads the table. Uncertain and accepted dispatches remain baselines. The order of late answers does not matter. If dispatch 2 (advanced over dispatch 1) is released while dispatch 1 is still uncertain, the timer returns to dispatch 1's values. If dispatch 1 is released later, that release finds itself as `last_dispatch_id` and recomputes past it.

The restore runs under the anchor in the same transaction as the exposure release. Concurrent finalizations of two dispatches are therefore serialized, and each sees the other's committed `released_at`. This corrects the readiness review's MSG-01 expectation of "one timer advance" for a suppressed message. Business choices about grouping and slot allocation (P06-D07) do not change this mechanism.

### 7.8 Provider calls, late answers and reconciliation (P06-01)

Added by decision 58. **Proposed.**

**The conflict.** Decision 57's record step was conditional on `state = 'sending'` and a matching lease, so it could never apply the late answer that 7.3 allowed for an `uncertain` attempt. The dispatch outcome was also "written once", so a legitimate late answer could not correct it.

**The choice: immutable evidence under a current projection.** Three options were weighed:

| Option | Assessment |
|---|---|
| Mutable attempt and dispatch fields only (decision 57) | Rejected. A late or repeated answer either cannot be applied, or overwrites the only record of what happened |
| Fully event-sourced outcomes, with every state derived from an event log | Correct, but every eligibility, report and recovery query would have to fold the log. Nothing in the codebase works this way |
| **Write-once evidence per provider call, with the attempt and dispatch as conditional projections (chosen)** | Each provider call has its own row, whose answer is written once and never changed. The attempt's state and the dispatch's outcome are current projections that move only along allowed refinements, and every change of the dispatch outcome is kept. This is the smallest model that keeps the evidence and allows correction. It reuses the conditional-update and lease patterns of the outbox and checkout |

**Identities.**

- **Dispatch**: one logical notification (`message_dispatches.id`).
- **Attempt**: one per dispatch and binding (unique `(dispatch_id, binding_id)`).
- **Provider call**: one per lease. `message_provider_calls.id` is the lease token, unique `(attempt_id, call_number)`. The row records the binding, the token generation used, `leased_at`, `lease_until`, and once each: `answer` (`accepted`, `rejected_permanent`, `rejected_retryable`, `ambiguous`), its reason (for example `unregistered`), the provider's message ID, `answered_at` and `expired_at`.

A trigger makes the answer columns and `expired_at` write-once and every other column immutable after insert. `message_attempts.current_call_id` names the call that may still change the attempt.

**Recording an answer (R).** Under M1, the worker first writes the answer to its call: `UPDATE message_provider_calls SET answer = … WHERE id = :call AND answer IS NULL`. Then:

- **No row changed.** The call already has an answer: an identical answer is a duplicate, and nothing else happens. A different answer is an `answer_conflict`: it is not applied, raises the alert and writes one `messaging.answer_conflict` audit event with identifiers only.
- **One row changed.** The answer is new evidence, and it is projected onto the attempt by exactly one conditional update, from this table:

| Answer of call *c* | Attempt is `sending`, current call *c* | Attempt is `uncertain`, current call *c* |
|---|---|---|
| `accepted` | → `accepted` | → `accepted` (late acceptance) |
| `rejected_permanent` (also `unregistered` with no newer active generation) | → `failed` | → `failed` (late definitive failure) |
| `rejected_retryable`, or `unregistered` with a newer active generation ([7.9](#79-devices-installations-and-token-generations-p06-02)) | → `ready` with a backoff, if calls, window and exposure day remain; otherwise → `failed` | → `failed`: the call proved non-acceptance, but nothing is resent after an uncertain result |
| `ambiguous` | → `uncertain` | No change: still uncertain |

Every update carries its condition: `WHERE id = :attempt AND current_call_id = :c AND state IN (…)`.

**Superseded calls cannot change anything.** The current call changes only at **L**, and **L** leases only a `ready` attempt. An attempt returns to `ready` only after its current call has an answer. So every superseded call already has an answer, and any later answer for it changes no row: it is a duplicate or a conflict as above. The same holds for an answer that names an attempt of another dispatch or binding: the call row belongs to its own attempt only.

**The reconciler (K).** Under M1 `SKIP LOCKED`:

- `UPDATE message_attempts SET state = 'uncertain' WHERE id = … AND state = 'sending' AND current_call_id = :c AND lease_until < now`;
- `UPDATE message_provider_calls SET expired_at = now WHERE id = :c AND answer IS NULL AND expired_at IS NULL`.

**K** never writes an answer, so a late answer can still be written to that call afterwards.

**Concurrency** (races 15 to 17 and 20 in [6.4](#64-race-analysis)). **R** and **K** both hold M1, so they are serialized. Whichever commits first, the second sees its result and its condition decides. Late acceptance gives `sending → accepted`, or `sending → uncertain → accepted`. Neither order loses the answer or applies it twice.

**Transaction boundary.** One **R** or **K** transaction for one customer does all of this:

- the call's answer or expiry;
- the attempt's projection;
- the token invalidation at the call's generation;
- the dispatch's derived outcome, and its `message_dispatch_revisions` row if it changed;
- the release and timer restoration, if the outcome became `failed` or `withheld`;
- an outbox event `message.dispatch_revised` (identifiers only), which the report projector uses.

**Locks.** M1, then in the M2 order: the binding (only when invalidating), the dispatch's `reminder_timers` and `message_dispatch_timers` (only when releasing), `exposure_days` and `brand_exposures` (only when releasing), the dispatch, the attempt, the call.

**Reporting corrections.** Reports count the current attempt states and dispatch outcomes, label them "as of" the projector's watermark, and rebuild the shop-days a revision touches. Moving a dispatch from `uncertain` to `accepted` or `failed` changes counts after the fact. That is intended: the earlier figure was the best evidence at the time, and the revision rows say when and why it changed.

**Exposure and timers.** These follow [7.4](#74-exposure-accounting) and [7.7](#77-reminder-timers): a late acceptance keeps what an uncertain result kept, and a late failure releases and restores exactly once.

**Audit.** Message transitions are not copied into `audit_events`, which would add one row per notification. The write-once call rows and append-only revision rows are their evidence, and they carry no token or payload. Only `answer_conflict` writes an audit event.

**Lost answers.** A lost answer is `ambiguous` (the adapter's timeout) or a lease expiry. Both give `uncertain`. There is no lookup API at FCM or APNs, so a late answer can come only from the worker that made the call, recording after its lease expired. **No path leads from `uncertain` back to `ready`**, so an uncertain marketing attempt is never resent.

### 7.9 Devices, installations and token generations (P06-02)

Added by decision 58. **Proposed.**

**The conflict.** Decision 57 required the token generation fixed at **A** to match at **L**, so a token replaced before the lease cancelled the attempt. Race 9 and DEV-03 expected the new token to be used. The correction separates the identities involved:

| Identity | Meaning | Where | Changes |
|---|---|---|---|
| Customer | The account | `users.id` | Never |
| Installation | One install of the app on one device, a random ID the app creates on first start | `device_bindings.installation_id` | A reinstall creates a new one |
| Device binding | One installation signed into one customer account through one session | `device_bindings.id`; `customer_id`, `installation_id` and `session_id` are immutable | Ends (`detached_at`) at sign-out, when another account or session registers the installation, or when its token moves to another binding; unusable once its session has ended (read at **L**; other revocation paths do not take M1, [6.3](#63-lock-order)) |
| Authenticated session | The platform session the binding was registered from | `device_bindings.session_id` → `sessions` | Revocable; the binding cannot outlive it |
| Provider token | The FCM or APNs token currently held by the binding | `device_bindings.push_token`, `token_state` | Replaced by registration; invalidated by a provider answer |
| Token generation | The version of the binding's token: +1 whenever the stored token value changes | `device_bindings.token_generation` | Only upward |
| Logical dispatch | One notification to the customer | `message_dispatches` | Contents never |
| Device attempt | That notification for one binding | `message_attempts`, bound to `binding_id` forever | State only |
| Provider call (lease) | One call to the provider, with one generation | `message_provider_calls` | Answer once |

**The rule.** An attempt is tied to its binding, never to a token. The generation is chosen **at each lease** and recorded on the call. An unsent attempt therefore "adopts" a newer generation simply by being leased after the replacement. There is no successor attempt and no change to the attempt row's identity, so the unique `(dispatch_id, binding_id)` and the limit of 3 calls per attempt hold unchanged. **L** leases a `ready` attempt with the binding's current token only when all of these hold:

- the binding is attached and its `customer_id` is the dispatch's customer (immutable on both rows, so the same customer and installation are proven, not inferred);
- its session is active;
- its token is `active` and its generation is not lower than the last call's;
- the attempt is `ready`, so no earlier call could have been accepted or be uncertain;
- consent, mutes, eligibility, OS permission and device quiet hours pass as in [6.2](#62-the-dispatch-commit-point);
- the dispatch window and its exposure day are open.

If any condition fails, the attempt ends `cancelled`, or `failed` after an earlier call. Its exposure follows [7.4](#74-exposure-accounting). An accepted or uncertain attempt is never redirected to another token, binding or account.

**Registration** (`POST /v1/me/devices`). The command prefix, then M1 of the customer. If the installation, or the token, is held by an attached binding of another customer, both anchors are taken in ascending customer ID. Then every binding matching the installation or the token is taken `FOR UPDATE`, in ascending ID:

- **Ownership first (owner decision 62, P06-10; decision 62A, P06-13).** The owner of an installation, and of a push token, only moves forward in the order in which sessions began, by the server's clock (`sessions.created_at`). If another session recorded for the installation, or for the token on any installation, whether it still holds them or not, began later than the acting one, the request changes nothing (`stale`, `superseded`), whatever its sequence ([section 26](#26-decision-62a-token-ownership-and-the-consent-moment)).
- The app sends `registrationSequence`, a counter it keeps per installation. It only orders the requests of a session that may still register; a higher number is never proof of ownership. A sequence lower than the installation's stored one changes nothing (`stale`, `sequence_behind`); an equal one with the same contents is an idempotent replay.
- The same installation, customer and session: update the binding in place. The token, permission, zone and language are updated, and `token_generation + 1` only if the token value changed.
- The same installation, but another customer or another session: detach the earlier binding (`installation_reassigned` or `session_replaced`) and insert a new binding. A pending marketing attempt of the earlier binding is never moved: it is cancelled or failed at its next lease or reconciliation.
- The same token on another attached binding (a reinstall that kept its token): detach that binding (`token_moved`).

**Invalidation** after `unregistered` or `invalid token`, at the call's generation *n*: `UPDATE device_bindings SET token_state = 'invalid' WHERE id = :binding AND token_generation = :n AND token_state = 'active'`. A newer generation is never touched.

**The cases.**

| # | Situation | Outcome |
|---|---|---|
| 1 | Token rotates before **A** | The attempt is created for the binding, and **L** uses the current generation |
| 2 | Token rotates after **A**, before **L** | **L** adopts generation n + 1, recorded on the call. Nothing else changes: no new dispatch, attempt or exposure |
| 3 | Token rotates after **L**, before the answer | The call used n. `accepted` → `accepted`, and no second send to n + 1. `ambiguous` → `uncertain`, never resent. `rejected_retryable` or `unregistered` → `ready`, invalidation of n (a no-op), and the next **L** uses n + 1, counting one of the 3 calls |
| 4 | The old token is rejected as unregistered, and no newer token exists | n becomes `invalid`, and the attempt `failed (token_unregistered)` |
| 5 | The old token's call is accepted late | Applied to that call only ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)): `uncertain → accepted`. Nothing is sent to n + 1 |
| 6 | The old token's call is uncertain | Stays uncertain; never resent to n + 1 |
| 7 | Reinstall | A new installation means a new binding, which gets no attempt for dispatches authorized before it. The old binding's token is usually dead (`unregistered` → `failed`). If the platform kept the token, its registration detaches the old binding (`token_moved`), and the old attempt is cancelled at **L** |
| 8 | Sign-out | The sign-out transaction detaches the binding under M1. Ready attempts are cancelled at **L** or by the reconciler. A call already in flight may still reach this customer's own device ([race 10](#64-race-analysis)) |
| 9 | Another customer signs in on the same installation | B's registration detaches A's binding under both anchors. A's attempts stay bound to A's binding and are cancelled. Nothing of A's ever goes to B's binding, even with an identical token |
| 10 | Several devices of one customer | One attempt per binding, each with its own calls and generations. One exposure for the dispatch ([7.4](#74-exposure-accounting)) |
| 11 | Two registrations race | Serialized per installation, then per token, then at M1. The later sign-in wins; within one session, the higher `registrationSequence`. The generation rises only on a changed token ([race 18](#64-race-analysis)) |
| 12 | An invalidation for n arrives after n + 1 is registered | It matches no row; n + 1 stays active ([race 19](#64-race-analysis)) |

**Limits that never reset.** A generation change never resets `call_count`, never creates a new dispatch or exposure, and never reopens a window or exposure day.

## 8. Time zones and several devices (P06-R04)

### 8.1 Model

**Proposed.**

- **Instants** are stored in UTC (`timestamptz`), and **zones** as IANA identifiers, validated against the runtime's database. Arithmetic uses the existing `packages/domain/src/programs/zoned-time.ts`.
- **The customer zone.** `customer_messaging_profiles.time_zone` is the customer-level zone for daily exposure accounting, with `time_zone_source` (`device`, `manual`, `fallback`) and `time_zone_observed_at`.
- **The device zone.** `device_bindings.reported_time_zone` and `reported_at` are each device's own zone, used for that device's quiet-hours protection.
- **Other zones.** Shop opening hours use `shops.time_zone`; program sending windows use `programs.time_zone`; campaign schedules use the campaign version's zone, which defaults to the brand's first shop zone.
- **Exposure days never overlap, and none is shorter than 23 hours** (corrected by decision 58, P06-04). Each `exposure_days` row fixes its zone when it is opened. The next row starts at the later of the previous row's end and the start of the current local date in the then-authoritative zone. It ends at the **first start of a local date in its zone that is at least 23 hours after its own start**. A change of zone therefore takes effect at the next exposure day, and **no instant belongs to two exposure days**. A short remainder left by a change of zone is absorbed into the following local date instead of becoming a day of its own. Switching devices or zones can never reopen an allowance early. An ordinary day is 24 hours, and a DST day 23 or 25; after a change of zone a day lasts from 23 to 47 hours ([8.4](#84-exposure-day-transitions-p06-04)).
- **The start of a local date** is its first instant, not 00:00. On Asia/Beirut's spring-forward day, 00:00 does not exist and the date starts at 01:00.

### 8.2 Selecting the authoritative customer zone

**Resolved by owner decision 59 (D3, D4; P06-D06): option (a), automatic and device-based.** The authoritative customer zone follows the newest valid report from an attached **mobile** binding observed in the last 30 days; otherwise the zone already established; otherwise the fallback chain below. A browser's reported zone never sets it. Invalid or unknown reports, and reports older than the stored registration sequence, change nothing. The server validates the zone (a geographical IANA zone, never a fixed offset or `Etc/` zone), stamps its own observation time and applies a change from the customer's next exposure day. The app reads `Intl.DateTimeFormat().resolvedOptions().timeZone` at registration, start-up and foreground resume, and reads it afresh when reporting, never from a stale offline queue. Manual override (option (b)) stays deferred; GPS, coordinates, IP geolocation and external zone services are never used (D7). Pure rule: `selectCustomerZone` and `zoneReportOutcome` in `packages/domain/src/messaging/zone-selection.ts`; device reporting is checkpoint 3. The options as evaluated under decision 57:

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
| 2 | Beirut to Paris after two marketing alerts | The Beirut exposure day stays open until Beirut's next local date (23:00 Paris), with one alert left. The next day uses the Paris zone and lasts at least 23 hours, so the hour from 23:00 to 00:00 Paris never becomes a day of its own ([8.4](#84-exposure-day-transitions-p06-04), example 1) |
| 3 | Device zone changed several times in one day | Each report may update the authoritative zone, but the open exposure day keeps its zone: still three in total. The next day lasts at least 23 hours whatever zone it opens in |
| 4 | No active device reports a reliable zone | Fallback chain. A device without a zone uses the authoritative zone for its quiet hours |
| 5 | The shop is open but the customer is in quiet hours | Not sent while quiet hours last. Quiet hours apply to all marketing (**Rule**). The reservation stays pending until 09:00 if its window allows, and is otherwise suppressed (`quiet_hours_window_closed`) |
| 6 | The customer is outside quiet hours but the shop is closed | Basic and Growth reminders are not sent (opening hours, **Rule**); they wait for opening if the window allows. A Platinum campaign: **Owner**, P06-D09 |
| 7 | A campaign window spans a DST change | Windows are evaluated on local wall-clock times per instant. A scheduled local time that does not exist is refused at authoring; an ambiguous one takes the earlier instant (**Routine**). The exposure day is 23 or 25 hours long |
| 8 | A grouped alert with several brands | Each included source passes its own shop's opening hours and its brand's consent and mutes. A source that fails is left out of the group, and the others are sent. One daily count; brand slots per P06-D07 |

### 8.4 Exposure-day transitions (P06-04)

Added by decision 58. **Proposed**, except where tagged.

**The gap.** Under decision 57 a day opened after a change of zone ended at the next local midnight of the new zone, however soon that was. Travelling from Beirut to Paris left a one-hour day (23:00 to 00:00 Paris) with a fresh allowance of three. Beirut to Los Angeles left a ten-hour day, seven of its hours outside quiet hours. Repeated switching between two zones could do this every day.

**What must hold whatever P06-D06 decides** (the invariants, implementable now):

1. **One customer-level exposure day at a time.** Rows never overlap. This is enforced by the exclusion constraint and by the anchor (M1), so two workers cannot open competing days.
2. **No exposure day is shorter than 23 hours,** the shortest legitimate local day under a one-hour DST change. A 23-hour or 25-hour DST day is an ordinary day; only remainders created by a change of zone are merged. Validated by the scratch sweep in [status](../delivery/status.md#phase-06-checkpoint-1-corrective-pass--december-23-2026): 38,160 zone pairs through 2027, including Lord Howe's 30-minute DST and Kathmandu's +05:45 offset.
3. **A row's zone is fixed when it opens.** A device, a zone report or a manual change affects only the next row, so no device switch or zone change can reset an open allowance.
4. **Consumption belongs to the row open at A,** and is never moved, duplicated or carried forward. A release corrects only that row.
5. **Instants are UTC; zones are IANA identifiers;** shops, programs and campaigns keep their own zones for opening hours and schedules. Quiet hours are checked per device in its own reported zone, which the exposure day does not affect.

**Consequence of invariant 2.** In any period of length *T*, a customer has at most ⌈*T* / 23 h⌉ + 1 exposure days. That is the same bound as for a stationary customer in a zone with DST, so travel and zone changes never yield more allowances than staying put. The cost is the other way: a customer who changes zone can get fewer marketing messages for one day, because a 23-to-47-hour transition day carries one allowance of three. That direction is the conservative one for marketing.

**Approaches evaluated** (decision 58 asked for at least these):

| # | Approach | Advantages | Disadvantages | Verdict |
|---|---|---|---|---|
| 1 | **Sticky customer-local days with a controlled transition: a day opened after a zone change absorbs the remainder and lasts at least 23 hours** | Keeps the approved *shopper local day*; DST days unchanged; deterministic from (previous end, zone, clock); one rule covers travel, the date line and manual changes; no new state beyond `exposure_days` | A transition day can last up to 47 hours (one allowance for it); labels can repeat after crossing the date line eastward | **Recommended** as the invariant |
| 2 | A stable home zone chosen by the customer; device-local quiet hours | Predictable; zone changes become rare and deliberate | One more setting; wrong after relocation until changed; a *selection* policy, not a protection, so a manual change still needs approach 1's minimum | Kept as option (b) of **P06-D06**; compatible with 1 |
| 3 | Customer-local days plus a second, rolling-24-hour cap of three as an anti-reset safeguard | Simple to state | Changes the approved rule: three at 20:00 and three after 09:00 the next morning would be refused. It silently replaces the shopper-local-day rule with a rolling one, which decision 58 forbids | Rejected |
| 4 | A zone-change cooldown (at most one change of authoritative zone per N days) | Limits repeated switching | Still allows one short day per change; delays legitimate travel; needs its own timer | Rejected: approach 1 already bounds every case |
| 5 | Fixed UTC or market days | Trivial | Not the shopper's local day | Rejected |

**The rule** (approach 1). Under M1, **A** finds the row containing its clock instant `now`. If there is none, it opens one in the authoritative zone *z*:

```
start = max(previous_row.ends_at, first instant of the local date of now in z)
end   = the first start of a local date in z that is ≥ start + 23 h
label = the local date (in z) of the instant just before end
```

"The first instant of a local date" is not always 00:00. On Asia/Beirut's spring-forward day, 00:00 does not exist and the date starts at 01:00. A date with no instants at all (Pacific/Apia skipped 30 December 2011) is skipped. Rows are opened lazily, so a stretch with no dispatch belongs to no row. `local_date` is a label for reports, not a key: after crossing the date line eastward (Auckland to Honolulu, example 6) the same label can occur twice, each on a row of at least 23 hours.

**Authorization, lease, retry and reconciliation** (corrected by decision 58):

- **A** consumes on the row containing its instant. Within the **last 2 minutes** of a row (**Routine**), **A** authorizes nothing and defers due reservations to the row's end. A dispatch is therefore rarely authorized just before a boundary.
- **L** requires `now < exposure_day.ends_at`, as well as the dispatch window. A call can never be leased after its day ended, so an earlier dispatch cannot take a call into the next day's hours without consuming that day's allowance. An attempt that misses its day ends `cancelled`, or `failed` after an earlier call, with reason `exposure_day_ended`. Its dispatch then releases on the old row. The message is missed, not moved: a miss is preferred to a bypass.
- **A retry** is scheduled only if its `not_before` falls before both the window end and the row end; otherwise **R** ends the attempt `failed (exposure_day_ended)`.
- **Reconciliation and late answers** never consume. A release decrements only the original row, which may already have ended.

**P06-D06 is answered by decision 59** (option (a), [8.2](#82-selecting-the-authoritative-customer-zone)), and the multi-device question of [8.3](#83-examples), example 1, by D8: a dispatch goes to the devices outside quiet hours and within their own allowance ([8.5](#85-three-coordinated-allowance-checks-p06-tz01-decision-59)); if none is eligible it follows the deferral, suppression or withholding rules. The invariants above hold unchanged. Checkpoint 2 implemented them as pure rules (`packages/domain/src/messaging/exposure-day.ts`), with all 18 examples below as tests (`packages/domain/test/exposure-days.test.ts`).

**Examples.** Every instant was computed with the runtime's IANA database (scratch script, recorded in [status](../delivery/status.md#phase-06-checkpoint-1-corrective-pass--december-23-2026)). January 2027 offsets: Beirut +02:00, Paris +01:00, Dubai +04:00, New York −05:00, Los Angeles −08:00, Auckland +13:00, Honolulu −10:00. Quiet hours are 21:00 to 09:00 on each device. The allowance is 3 per day and 1 per brand. P06-D06 option (a) is used as the example policy (the newest device report becomes authoritative), and P06-D07 does not arise. "Decision 57 rule" is the corrected-away behavior, shown as the negative control.

| # | Situation and zones | UTC instants and local times | Already consumed | Outcome and next boundary | Brand limits | Quiet hours |
|---|---|---|---|---|---|---|
| 1 | Beirut → Paris | Beirut day [2027-01-11T22:00Z, 2027-01-12T22:00Z) = 00:00 to 00:00 Beirut. The phone reports Paris at 19:30Z (20:30 Paris). A row opened at 22:30Z: [22:00Z Jan 12, 23:00Z Jan 13) = 23:00 Paris Jan 12 to 00:00 Paris Jan 14, 25 h, label Jan 13. Opened at 08:00Z Jan 13 instead: [23:00Z Jan 12, 23:00Z Jan 13), 24 h | 2 by 18:00 Beirut | 1 more until 22:00Z, then 3 in the next row. Next boundary 23:00Z Jan 13 (00:00 Paris Jan 14) either way. Decision 57 rule: [22:00Z, 23:00Z Jan 12), a 1-hour day with 3 fresh slots | Brand rows belong to their own day; Cedar Cup used in Beirut stays used until 22:00Z | Paris device quiet from 21:00 Paris (20:00Z), so the remaining slot is usable only until 20:00Z |
| 2 | Paris → Beirut | Paris day [2027-01-11T23:00Z, 2027-01-12T23:00Z). Next row opened at 23:30Z (01:30 Beirut Jan 13): [23:00Z Jan 12, 22:00Z Jan 13) = 01:00 to 00:00 Beirut, 23 h, label Jan 13 | 3 in Paris | Nothing more until 23:00Z; then 3 until 22:00Z Jan 13. 23 h is not merged (the rule's minimum) | Same | Beirut device quiet 21:00 to 09:00 Beirut (19:00Z to 07:00Z) |
| 3 | Beirut → Dubai | Beirut day ends 22:00Z Jan 12 = 02:00 Dubai Jan 13. Next row opened at 05:00Z Jan 13 (09:00 Dubai): [22:00Z Jan 12, 20:00Z Jan 14) = 02:00 Dubai Jan 13 to 00:00 Dubai Jan 15, 46 h, label Jan 14 | 1 in Beirut | 3 for the 46-hour transition day; boundary 20:00Z Jan 14. Decision 57 rule: a 22-hour day, then normal days (this direction never produced a short remainder; the 22-hour day is merged because it is under 23 h) | One slot per brand for the whole transition day | Dubai device quiet 21:00 to 09:00 Dubai (17:00Z to 05:00Z) |
| 4 | Large eastward: New York → Dubai | New York day [05:00Z Jan 12, 05:00Z Jan 13). Next row opened at 06:00Z Jan 13 (10:00 Dubai): [05:00Z Jan 13, 20:00Z Jan 14) = 09:00 Dubai Jan 13 to 00:00 Dubai Jan 15, 39 h, label Jan 14 | 3 in New York | 3 for the transition day; boundary 20:00Z Jan 14. Decision 57 rule: a 15-hour day with 3 fresh slots | Same | Dubai quiet hours apply from arrival |
| 5 | Large westward: Beirut → Los Angeles | Beirut day ends 22:00Z Jan 12 = 14:00 LA Jan 12. Row opened at 23:00Z: [22:00Z Jan 12, 08:00Z Jan 14) = 14:00 LA Jan 12 to 00:00 LA Jan 14, 34 h, label Jan 13 | 3 in Beirut | 3 for the transition day; boundary 08:00Z Jan 14. Decision 57 rule: [22:00Z Jan 12, 08:00Z Jan 13), a 10-hour day with 7 non-quiet hours and 3 fresh slots, so up to 6 in one local day | Same | LA quiet 21:00 to 09:00 LA (05:00Z to 17:00Z) |
| 6 | Crossing the date line: Auckland → Honolulu (eastward, the date repeats), and back | Auckland day [11:00Z Jan 11, 11:00Z Jan 12). Honolulu row opened at 19:00Z Jan 12: [11:00Z Jan 12, 10:00Z Jan 13) = 01:00 to 00:00 Honolulu, 23 h, label Jan 12 (the label repeats). Back to Auckland, row opened at 10:30Z Jan 13: [10:00Z Jan 13, 11:00Z Jan 14) = 23:00 Auckland Jan 13 to 00:00 Jan 15, 25 h, label Jan 14 | 3 in each | Each row ≥ 23 h. Decision 57 rule on the way back: [10:00Z, 11:00Z Jan 13), a 1-hour day | Per row | Per device zone |
| 7 | Repeated switching, a row opened at every boundary | Beirut ↔ Dubai daily: rows of 24, 46, 26, 46, 26, 46, 26, 46 h (minimum 24, mean 35.75). Beirut ↔ Los Angeles: 24, 34, 38, 34, 38, 34 h | Full each day | Never more than one allowance per 23 h. Decision 57 rule: Beirut ↔ Dubai gave 24, 22, 2, 22, 2, … h (a fresh allowance every 2 hours on alternate days); Beirut ↔ LA gave 10-hour and 14-hour days | Per row | Per device zone |
| 8 | Two devices in two countries | Phone in Dubai (newest report, authoritative), tablet in Beirut. At 17:30Z (21:30 Dubai, 19:30 Beirut) one dispatch is authorized | 0 | One row in Dubai's zone; one count for the dispatch. The phone's attempt is `cancelled (quiet_hours)`; the tablet's proceeds | One slot for the brand | Per device: Dubai quiet, Beirut not. If every device were quiet, the reservation would stay pending (deferred) |
| 9 | Zone change after all three slots | As example 1, with 3 consumed in Beirut by 18:00 Beirut (16:00Z) | 3 | Nothing until 22:00Z (reservations deferred, or `daily_cap` at window end). The next row is at least 23 h; boundary 23:00Z Jan 13 | — | — |
| 10 | Zone change after a brand's slot | Cedar Cup consumed at 08:00Z Jan 12 on the Beirut row; zone becomes Paris at 19:30Z | 1 (Cedar Cup) | Cedar Cup refused (`brand_cap`, or deferred) until 22:00Z; other brands can take the remaining 2 slots. In the next row Cedar Cup has one slot again | One per brand per row | — |
| 11 | Shortened DST day | Asia/Beirut 28 March 2027: [2027-03-27T22:00Z, 2027-03-28T21:00Z) = 01:00 to 00:00, 23 h. Europe/Paris the same day: [23:00Z Mar 27, 22:00Z Mar 28), 23 h | — | An ordinary day of 23 h, not merged | One per brand | Quiet hours at local wall-clock times |
| 12 | Extended DST day | Europe/Paris 31 October 2027: [2027-10-30T22:00Z, 2027-10-31T23:00Z), 25 h. Asia/Beirut 30 October 2027 (clocks back at 00:00): [2027-10-29T21:00Z, 2027-10-30T22:00Z), 25 h | — | An ordinary day of 25 h, 3 slots | One per brand | The repeated hour is quiet in both copies |
| 13 | A date whose midnight does not exist | Beirut 27 March 2027: 23:59 local is 21:59Z, and the next instant 22:00Z is 01:00 on 28 March. Row for 27 March: [2027-03-26T22:00Z, 2027-03-27T22:00Z); 28 March starts at 01:00 local. (Apia had no 30 December 2011 at all; the rule skips such a date) | — | Start-of-date is the first existing instant | — | — |
| 14 | Unknown or stale zone | No profile zone; the only device report is 40 days old, so it is ignored | — | Fallback chain ([8.2](#82-selecting-the-authoritative-customer-zone)): the zone of the shop or program messaged, then the market zone (Asia/Beirut), recorded as `time_zone_source = 'fallback'`. Rows follow the same rule; a later real zone gives a transition row of at least 23 h | Unchanged | A device with no zone uses the authoritative (here fallback) zone |
| 15 | Authorized before a boundary, leased after it | Beirut row ends 22:00Z Jan 12; a tablet in New York (17:00, not quiet). **A** at 21:57:00Z (2nd slot); the worker stalls; **L** at 22:00:05Z. A reservation due at 21:58:30Z is in the 2-minute guard and is deferred to 22:00:00Z | 1 | The stalled attempt is `cancelled (exposure_day_ended)`; the dispatch is `withheld`, and the Beirut row returns to 1. The deferred reservation is authorized in the next row and consumes that row's allowance | Released with the dispatch | Checked at the next **L** only |
| 16 | A retry after the date changes | Call 1 at 21:57:10Z answered `rejected_retryable`; the backoff puts `not_before` at 22:02:10Z, after the row's end at 22:00Z | 1 | **R** ends the attempt `failed (exposure_day_ended)`; the dispatch is `failed` and releases on the old row. No call in the new day without that day's authorization | Released | — |
| 17 | A provisional exposure released after its day ended | A dispatch authorized at 19:00Z Jan 12 is `uncertain`; at 22:30Z a late `rejected_permanent` answer of the same call arrives | 3 (the third was this one) | Outcome `uncertain → failed`; the Beirut row's count goes 3 → 2 and its brand row is released, but the row has ended, so no allowance reopens. The new row is untouched. Nothing is resent | Corrected on the old row only | — |
| 18 | Concurrent workers opening the next day | Two workers reach the same customer at 22:00:01Z | 3 on the ended row | M1 `SKIP LOCKED`: one worker opens the row and authorizes; the other skips the customer. If a future path bypassed the anchor, the exclusion constraint refuses the overlapping row | — | — |

### 8.5 Three coordinated allowance checks (P06-TZ01, decision 59)

**Approved** (decision 59, D5, D6; ChatGPT's additional multiple-device protection). The accounting day of 8.4 alone lets a device in another zone receive up to six marketing notifications on its own local date: a customer whose tablet in Beirut reports last keeps Beirut accounting days, while the phone in Los Angeles sees the Beirut day end at 14:00 its time and a fresh allowance begin. The approved limits (three per shopper local day, one per brand, quiet hours 21:00 to 09:00) are therefore protected by three cumulative checks, every one of which must pass:

1. **Customer accounting window** (8.4): the open exposure day, at least 23 hours, its zone fixed while open; fewer than 3 held logical dispatches authorized in it, and the brand's slot free in it. A zone change never reopens it; the 2-minute guard defers authorization near its end; no lease after it ends.
2. **Customer current local calendar date**: in the customer's currently reported zone, fewer than 3 held logical dispatches since that date began, and the brand free since then.
3. **Receiving-device local calendar date**: for each device in its own reported zone (the customer zone if it reported none), the customer's logical history since that device's local date began leaves room (daily and brand), and the device is outside quiet hours. An exhausted or quiet device receives nothing; other eligible devices may. With no eligible device the reservation is deferred, suppressed or withheld by the existing rules.

**Counting** (deterministic, one evidence set for all three): logical dispatches, never device attempts; duplicate dispatch IDs count once (a conflicting copy counts as held); `released` exposure (failed or withheld) never counts; `held` (accepted, uncertain or still open) always counts; the dispatch being rechecked never counts against itself. For checks 2 and 3 a dispatch occupies the interval from its authorization to its latest provider-call lease, so one authorized before a device's midnight and leased or retried after it counts in both local dates. Check 1 counts a dispatch only in the row open at its authorization (8.4 invariant 4). No rolling 24-hour rule replaces the calendar-day policy, and a reported zone establishes nothing about where the person is.

**Enforcement contract** (checkpoint 5; nothing enforces it before then): the engine reads the customer's dispatch history and open exposure day while holding the customer's anchor (M1, 6.3), at authorization (**A**), at every lease (**L**) and every retry lease, and passes them to `evaluateMarketingAllowance` (`packages/domain/src/messaging/allowance.ts`) with the server clock read after the locks. Because M1 serializes the customer, two workers cannot each take the last allowance. **A** records the dispatch; **L** records the lease instant that extends its interval; record and reconcile only release.

**Mandatory regression** (12 January 2027; tests in `packages/domain/test/allowance.test.ts`): phone in Los Angeles, tablet in Beirut reporting last, Beirut accounting day [22:00Z Jan 11, 22:00Z Jan 12), dispatches of distinct brands at 17:00Z, 17:30Z and 18:00Z (09:00 to 10:00 LA). The accounting-window-only rule lets the phone receive three more at 22:00Z, 23:00Z and 00:00Z (14:00 to 16:00 LA; the tablet is in quiet hours), six on its 12 January; the customer-zone check passes at 22:00Z because Beirut's 13 January has just begun; the receiving-device check stops the phone at three, and its brand allowance likewise, until its own midnight (08:00Z), and it receives again from 09:00 LA (17:00Z). A device or zone switch inside the open row changes nothing, and the lease recheck of the third dispatch does not count it twice.

### 8.6 Business-time ownership and governmental zone changes (decision 59, D4, D9)

| Time | Zone that owns it |
|---|---|
| The current authoritative instant | Server UTC (the injected clock); a client clock never authorizes QR validity, purchase eligibility, deadlines, campaign eligibility, allowances, subscriptions, claims or money |
| Purchase business date, shop opening hours | The shop's IANA zone (`shops.time_zone`) |
| Program schedule | The program's zone |
| Campaign schedule | The campaign version's zone (checkpoint 7) |
| Customer display time | The receiving device's local zone |
| Marketing allowance | Server-controlled accounting (8.4, 8.5) |
| Quiet hours | Each receiving device's reported zone |
| Audit events | UTC instants |

**Rule changes by a government.** Historical instants (purchases, dispatches, audit events) are stored in UTC and never recomputed. Recurring and future one-time schedules are stored as their **local intention** (date, wall time and zone), and their instants are resolved from the zone rules in force when needed (`packages/domain/src/messaging/schedule.ts`). An occurrence is identified by its local intention (`occurrenceKey`), never by its instant, and runs at most once (`occurrenceDue`): a rule change that moves the instant later defers it, one that moves it earlier makes it due, and neither can repeat an executed occurrence, reopen a completed campaign or rewrite a record. One-time authoring refuses a nonexistent local time and takes the earlier instant of an ambiguous one; recurring times move a gap forward and take the earlier instant of an overlap (the existing `zonedToUtc` policy). The runtime's time-zone database (ICU in Node, tzdata in PostgreSQL) must be kept current in production ([release readiness](../delivery/release-readiness.md)).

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
- **Projections.** `report_shop_days` holds `(retailer_id, brand_id, shop_id, local_date, metric, value)`, with `local_date` in the shop's zone. It is rebuilt idempotently per shop and day by the worker. An outbox event from a return, correction or delayed outage approval names the shop and the purchase's business date, so later changes reach the past day they belong to. Projections lag the ledger by at most one projector pass, and are labeled with their freshness. Delivery outcomes can be refined by a late provider answer, so campaign activity is also rebuilt when a `message.dispatch_revised` event names one of the campaign's dispatches ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)).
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
- campaign and offer commands, moderation decisions;
- flag changes, each with its immutable `feature_flag_changes` row and mandatory reason ([3.4](#34-feature-flags-and-their-administration-p06-05));
- report reads by staff;
- a conflicting second provider answer for one call (`messaging.answer_conflict`). Ordinary delivery transitions are evidenced by the write-once call rows and append-only revision rows instead ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)).

**Abuse and limits:**

- Customer preference and device commands are rate-limited per user (**Routine**: 30 per 10 minutes).
- Discovery is rate-limited per address.
- Proximity events: 60 per hour per binding.
- These counters stay separate from the marketing caps ([overview](../architecture/overview.md#rate-limits)).

**Recovery:**

- Leases expire into `uncertain`; reservations past their window into `expired`. A late answer of the same provider call refines an uncertain record once, without any send; an answer of a superseded call changes nothing ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)).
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

[Test strategy: phase 06](../testing/test-strategy.md#phase-06-acceptance-contract-proposed) defines the deterministic tests for MSG-01, OPS-01 and every scenario of [section 6.4](#64-race-analysis), the 17 readiness scenarios, P06-R01 to P06-R04, attribution, synthetic exclusion and English and Arabic behavior. It also sets the verification classes A to F. Decision 58 added the tests for P06-01 to P06-05: OPS-06 and OPS-07 (late and repeated answers), DEV-06 and DEV-07 (registration races, reinstalls and account changes), CAP-04 (the accounting outcomes A to G), TMR-01 and TMR-02 (timer restoration), TZ-04 (the 18 transition examples of [8.4](#84-exposure-day-transitions-p06-04)) and FLG-01 to FLG-05 (flag administration). It also revised OPS-01, OPS-04, DEV-03, DEV-05 and TZ-01. No test is implemented in checkpoint 1.

## 16. Implementation sequence

**Approved** sequence (D3, D11). Proposed contents. The planned migration numbers moved up by one when owner decision 60 (D2) took `0016_plan_feature_validation` for the checkpoint 2 correction ([section 23](#23-decision-60-checkpoint-2-corrective-pass)); the names are unchanged and nothing is created before its checkpoint is authorized. They moved up by one again when owner decision 62A (D11) used `0018_phase06_token_ownership` for the checkpoint 3 correction ([section 26](#26-decision-62a-token-ownership-and-the-consent-moment)):

| CP | Scope | Depends on | Migration (proposed) | Owner decisions needed first |
|---|---|---|---|---|
| 1 | This record and the contracts | — | none | — |
| 2 | Plan features, feature flags (catalog, resolver, versioned scopes, administration with `platform.flags.*`, [3.4](#34-feature-flags-and-their-administration-p06-05)), shop opening hours (with the shop form), the customer messaging profile with its zone and language, the pure time rules (exposure-day boundaries with the 23-hour minimum, quiet hours, opening hours, DST) | 1, accepted (decision 57, D12; decision 58, D11) | `0015_phase06_foundations` | None mandatory ([16.1](#161-checkpoint-2-prerequisite-review-decision-58)). Seed only approved plan values; Growth and Platinum inactivity choices wait for **P06-D08** (or the owner answers it with the checkpoint 2 approval) |
| 3 | Consent, wordings (synthetic v0), brand and program mutes, device bindings, sign-out detachment, the preference screens (app and web) | 2 | `0017_phase06_consent_devices`; `0018_phase06_token_ownership` (decision 62A) | **P06-D05** (follow versus consent), **P06-D15** (marketing channels): both answered by decision 61 ([section 24](#24-decision-61-checkpoint-3-consent-preferences-and-devices)); implemented, awaiting verification |
| 4 | Foreground discovery API and screens, the tab shell, `expo-location` (foreground), the coordinate index, density plans; consent on the brand page and on the claim result of a first enrollment (decision 62A, D9) | 2 | `0019_phase06_discovery` (index only) | **P06-D14** |
| 5 | The messaging engine: reservations, dispatches, attempts, exposure, timers, the push port and fake, MSG-01, OPS-01, the race suite | 2, 3 | `0020_phase06_messaging` | **P06-D06**, **P06-D07**, **P06-D09** (the engine takes each as a parameter; tests cover every option, but the default needs an answer before 6) |
| 6 | Reminders: inactivity, progress, near-completion, collection nudge | 5 | none expected | **P06-D08** |
| 7 | Campaigns, offer authoring, moderation, cancellation, downgrade clamp, offer withdrawal in checkout | 5 | `0021_phase06_campaigns` | **P06-D13**, **P06-D23**, **P06-D24** |
| 8 | Fake proximity adapter and server rules behind flags (off) | 5 | `0022_phase06_proximity` | None (the pilot decisions P06-D16 and P06-D17 are not needed for a fake) |
| 9 | Reports, attribution, synthetic exclusion, phase acceptance evidence | 6, 7 | `0023_phase06_reporting` | **P06-D10**, **P06-D11**, **P06-D12** |

Migration numbers are indicative; each checkpoint takes the next free number. Each migration is forward-only and additive, and is verified upgrading from a populated previous schema (the phase 05 practice).

### 16.1 Checkpoint 2 prerequisite review (decision 58)

Reassessed after the P06-01 to P06-05 corrections. This review approves no pending decision.

| Checkpoint 2 item | Architecture settled? | Can proceed without more owner decisions? | Pending decisions affecting its database structure | Pending decisions affecting later behavior only | Conservative schema |
|---|---|---|---|---|---|
| Plan feature definitions (catalog, `plan_features`) | Yes | Yes | None: every value is validated `jsonb` per feature | P06-D08 (inactivity choices), P06-D10 (report sets) | One row per plan version and feature; a later answer adds values, not columns |
| Approved plan feature values (seed) | Yes for the approved values (radii, nearby intervals, sending-hours mode, Basic's 30-day inactivity, Platinum campaigns and offer authoring) | Yes, seeding approved values only | None | P06-D08 and P06-D10 values are not seeded until answered | Absent values mean the feature is unavailable (fail closed) |
| Versioned feature flags | Yes ([3.4](#34-feature-flags-and-their-administration-p06-05)) | Yes | None | None | Scope rows with versions; append-only history |
| Flag administration | Yes: approved by decision 58, D6 (revision R26) | Yes | None | None | — |
| Shop opening hours | Yes | Yes | None | P06-D09 (how hours combine with quiet hours and campaign schedules, at checkpoints 5 and 6) | Weekly periods in the shop zone; the precedence is applied later by separate predicates |
| Customer messaging profile (the anchor) | Yes | Yes | None. P06-D05 and P06-D15 shape the consent tables of checkpoint 3, not the profile | P06-D05, P06-D15 | Created lazily; no backfill |
| Customer zone and language foundations | Yes: zone, source (`device`, `manual`, `fallback`), observation time, language | Yes | None. The source values support each P06-D06 option, and the nullable language supports each P06-D24 option | P06-D06 (which zone becomes authoritative, from checkpoint 3 reports and checkpoint 5 dispatch), P06-D24 (copy fallback, checkpoint 7) | Every option fits the same columns |
| Pure time and scheduling rules | Yes: the [8.4](#84-exposure-day-transitions-p06-04) invariants, quiet hours per zone, opening hours with overnight periods and DST, start of a local date | Yes | None | P06-D06 (zone selection), P06-D07 (the reserved third slot's hour, a dispatch parameter), P06-D09 | Pure functions with the zone and policy as parameters |
| Migration `0015_phase06_foundations` | Yes: `plan_features`, `feature_flags`, `feature_flag_changes`, `shop_opening_hours`, `customer_messaging_profiles`. Exposure, timer and messaging tables are not in it (checkpoint 5) | Yes | None | — | Forward-only, additive, upgrade-tested |
| Future tests | Yes: FLG-01 to FLG-05, the pure parts of TZ-01 to TZ-04, opening-hours and plan-feature tests, an upgrade test from a populated 0014 database | Yes | — | — | — |

**The named decisions, for checkpoint 2:**

| Decision | Affects checkpoint 2? | First needed |
|---|---|---|
| P06-D05 | No | Checkpoint 3 (consent model) and 7 (audience) |
| P06-D06 | No: the columns and invariants serve every option | Checkpoint 5 (the engine selects a zone). Checkpoint 3 records device reports either way |
| P06-D07 | No | Checkpoint 5 (`brand_exposures.consumes_slot` supports both options) |
| P06-D08 | Only if its values are to be seeded | Checkpoint 6, or with checkpoint 2 if the owner wants the values seeded then |
| P06-D09 | No | Checkpoints 5 and 6 |
| P06-D15 | No | Checkpoint 3 (consent delivery channels) |
| P06-D23 | No | Checkpoint 7 |
| P06-D24 | No | Checkpoint 7 |

**Conclusion.** No owner decision is mandatory before checkpoint 2. Checkpoint 2 still needs the independent acceptance of checkpoint 1 as corrected and the owner's explicit authorization (decision 57, D12; decision 58, D11). No further owner question was found.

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
- **A dispatch outcome written once, or an attempt changed only while `sending`:** rejected by decision 58 (P06-01). A late answer could then never correct the record. Write-once call evidence with conditional projections is used instead ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)).
- **A token generation fixed at authorization, or a successor attempt per new token:** rejected by decision 58 (P06-02). The generation is chosen per call on the same binding ([7.9](#79-devices-installations-and-token-generations-p06-02)).
- **Restoring a timer from the latest earlier dispatch that was not withheld:** rejected by decision 58 (P06-03). A failed dispatch could become the baseline ([7.7](#77-reminder-timers)).
- **Exposure days ending at the next local midnight of a new zone, a rolling 24-hour cap, or a zone-change cooldown:** rejected by decision 58 (P06-04) ([8.4](#84-exposure-day-transitions-p06-04)).
- **Flag administration by role name or by `platform.staff.manage`:** rejected by decision 58 (P06-05) ([3.4](#34-feature-flags-and-their-administration-p06-05)).
- **Clamping campaigns inside the billing renewal transaction:** rejected (lock inversion).

## 18. Evidence

Checkpoint 1 was documentation only. Checkpoint 2 (decision 59): migration `0015_phase06_foundations`, the pure rules and their tests, flag administration and opening hours; evidence in [status](../delivery/status.md#phase-06-checkpoint-2--december-23-2026). Its corrective pass (decision 60): migration `0016_plan_feature_validation`, flag-operation continuity and lazily read opening hours; evidence in [status](../delivery/status.md#phase-06-checkpoint-2-corrective-pass--december-23-2026). Each later checkpoint records its own.

## 19. Consequences

Documents updated in checkpoint 1: [notifications](../product/notifications.md), [roles and permissions](../product/roles-permissions.md), [business flow](../product/business-flow.md) (revision R25, roles only), [baseline](../product/baseline.md), [data and API](../architecture/data-api.md), [overview](../architecture/overview.md), [integrations](../architecture/integrations.md), [security and privacy](../security/security-privacy.md), [test strategy](../testing/test-strategy.md), [screens](../ux/screens.md), [0001](0001-technology-baseline.md), [status](../delivery/status.md), [handover](../delivery/handover.md), [release readiness](../delivery/release-readiness.md), the [phase 06 brief](../delivery/phases/06-campaigns.md) and an addendum to the [readiness review](../delivery/phase-06-readiness.md#21-decision-57-addendum).

Documents updated in the decision 58 corrective pass: this record (sections 1 to 3.4, 6 to 8.4, 12, 13, 15 to 21), [notifications](../product/notifications.md), [roles and permissions](../product/roles-permissions.md), [business flow](../product/business-flow.md) (revision R26, the flag-administration permission only), [baseline](../product/baseline.md), [data and API](../architecture/data-api.md), [integrations](../architecture/integrations.md), [security and privacy](../security/security-privacy.md), [test strategy](../testing/test-strategy.md), the [decision index](README.md), [status](../delivery/status.md), [handover](../delivery/handover.md), the [phase 06 brief](../delivery/phases/06-campaigns.md) and a second addendum to the [readiness review](../delivery/phase-06-readiness.md#22-decision-58-addendum).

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
| P06-01 to P06-05 (ChatGPT's review of this record) | Sections 6.2, 7.2 to 7.4, 7.7, 8.1 and 3.3 of the decision 57 text, and `data-api.md` ("the outcome is written once") | Design, before any migration | Corrected under decision 58 ([section 21](#21-decision-58-corrections-and-consistency-matrix)) |

No implementation defect was found in the existing code during this review, or during the decision 58 pass, which changed documents only. The existing worker, push code and database were not modified.

## 21. Decision 58 corrections and consistency matrix

Owner decision 58 (December 23, 2026) approved, after ChatGPT's independent GitHub review of decision 57:

- **D1:** the decision 57 documentation, subject to these corrections;
- **D2 to D5:** the corrections P06-01 to P06-04, with the accounting principles of [7.4](#74-exposure-accounting);
- **D6:** P06-05, feature-flag administration by an explicit platform-administrator capability with MFA, a mandatory reason and immutable history (business-flow revision R26);
- **D7:** consistent state machines, contracts and future regression tests;
- **D8:** P06-D23, P06-D24 and every other pending decision kept pending;
- **D9:** documentation corrections only;
- **D10:** zero expenditure, the stack, privacy and testing restrictions;
- **D11:** checkpoint 2 and every later checkpoint not authorized.

**What each finding became:**

| Finding | Approved owner decision | Architectural correction (**Proposed**) | Future acceptance tests | Still unresolved |
|---|---|---|---|---|
| P06-01 | D2 | Write-once provider-call evidence; attempt and dispatch as conditional projections; revisions kept ([7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01)) | OPS-01 (CP6), OPS-04, OPS-06, OPS-07, DEV-05 | The real FCM and APNs code mapping (P06-D20, production) |
| P06-02 | D3 | Attempts bound to bindings; the generation chosen per call; registration sequence; invalidation by generation ([7.9](#79-devices-installations-and-token-generations-p06-02)) | DEV-03, DEV-06, DEV-07 | Real token rotation on devices (class D and E) |
| P06-03 | D4 | Exactly-once release; timer restore from released-aware history with version and epoch guards ([7.4](#74-exposure-accounting), [7.7](#77-reminder-timers)) | CAP-03, CAP-04, TMR-01, TMR-02, MSG-01 B | Grouped slot allocation (P06-D07) |
| P06-04 | D5 | The 23-hour minimum and the A, L and retry rules around a day's end ([8.4](#84-exposure-day-transitions-p06-04)) | TZ-01, TZ-02, TZ-04 | Which zone is authoritative (P06-D06) |
| P06-05 | D6 (approved, R26) | Capabilities `platform.flags.read` and `platform.flags.manage`; catalog with activation gates; scope precedence; versioned, idempotent, audited changes ([3.4](#34-feature-flags-and-their-administration-p06-05)) | FLG-01 to FLG-05 | None |

**Consistency matrix.** Each subject has one authoritative section; the other documents link to it rather than restate it.

| Subject | Authoritative | Consistent with |
|---|---|---|
| Reservation states | [7.1](#71-reservation-message_reservations-one-source-one-customer-one-window) | [data and API](../architecture/data-api.md#tables) `message_reservations` |
| Dispatch outcomes and revisions | [7.2](#72-dispatch-message_dispatches-one-logical-customer-notification) | data and API `message_dispatches`, `message_dispatch_revisions`; test strategy CAP-03, DEV-05 |
| Attempt states | [7.3](#73-attempt-message_attempts-one-device-binding) | data and API `message_attempts`; race table [6.4](#64-race-analysis) |
| Provider-call (lease) identity and answers | [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01) | [6.2](#62-the-dispatch-commit-point) L and R; [integrations](../architecture/integrations.md#push-provider-phase-06-proposed); OPS-01, OPS-04, OPS-06, OPS-07 |
| Token generations and device identity | [7.9](#79-devices-installations-and-token-generations-p06-02) | data and API `device_bindings`, `POST /v1/me/devices`; [security](../security/security-privacy.md); DEV-01 to DEV-07 |
| Late-answer reconciliation | [7.8](#78-provider-calls-late-answers-and-reconciliation-p06-01) | races 15 to 17 |
| Exposure consumption and release | [7.4](#74-exposure-accounting) | [notifications](../product/notifications.md#delivery-accounting-decision-58); data and API `exposure_days`, `brand_exposures`; race 20; CAP-03, CAP-04 |
| Reminder timer restoration | [7.7](#77-reminder-timers) | data and API `reminder_timers`, `message_dispatch_timers`; TMR-01, TMR-02 |
| Daily allowance transitions | [8.1](#81-model), [8.4](#84-exposure-day-transitions-p06-04) | notifications; data and API `exposure_days`; TZ-01 to TZ-04 |
| Brand-level limits | [7.4](#74-exposure-accounting) (slot allocation: P06-D07) | 8.4 examples 9 and 10; CAP-01, CAP-02 |
| Lock order | [6.3](#63-lock-order) | 6.2, 7.8, 7.9, [3.4](#34-feature-flags-and-their-administration-p06-05) |
| Feature-flag administration | [3.4](#34-feature-flags-and-their-administration-p06-05); the rule in the [business flow](../product/business-flow.md) (R26) | [roles](../product/roles-permissions.md#feature-flag-administration-decision-58); data and API flag routes; security; FLG-01 to FLG-05 |
| Customer and tenant isolation | [section 4](#4-data-ownership), [section 13](#13-security-privacy-retention-and-recovery); 7.9 for devices | security; CMP-01, DEV-04, DEV-07 |
| Pending owner decisions | [readiness register](../delivery/phase-06-readiness.md#17-owner-decision-register) and its addenda | [16](#16-implementation-sequence), [16.1](#161-checkpoint-2-prerequisite-review-decision-58); [handover](../delivery/handover.md) |
| Checkpoint authorization | [phase 06 brief](../delivery/phases/06-campaigns.md) | [status](../delivery/status.md), handover |

## 22. Decision 59: acceptance and time-zone refinements

Owner decision 59 (December 23, 2026), after ChatGPT's independent verification of decision 58 and the time-zone investigation:

- **D1, D10, D11:** decision 58's corrections are accepted; this record is accepted with the refinements below; checkpoint 1 is formally closed.
- **D2 to D9:** automatic device-based IANA zones and server UTC ([8.2](#82-selecting-the-authoritative-customer-zone), P06-D06 answered); the three coordinated allowance checks with the 23-hour minimum kept ([8.5](#85-three-coordinated-allowance-checks-p06-tz01-decision-59)); no GPS or external zone validation; device-specific quiet hours and controlled multiple-device behavior; local civil-time intention for future schedules ([8.6](#86-business-time-ownership-and-governmental-zone-changes-decision-59-d4-d9)). Business-flow revision R27.
- **D12 to D17:** checkpoint 2 authorized: migration 0015 with the five tables, flag administration (R26), shop opening hours, the pure time rules, and the P05-18 test-fixture correction.
- **D18, D19:** approved plan values only; every other pending decision stays pending (P06-D05, P06-D07 to P06-D24 except P06-D06); zero expenditure, privacy and testing restrictions.
- **D20, D21:** independent GitHub verification and owner acceptance before checkpoint 3; checkpoints 3 to 9 not authorized.

**Implemented in checkpoint 2** (evidence in [status](../delivery/status.md#phase-06-checkpoint-2--december-23-2026)): the five tables of [data and API](../architecture/data-api.md#phase-06-data-model-and-api-proposed); the flag catalog, resolver and administration (3.4); opening hours with the shop form; the exposure-day, quiet-hour, allowance, zone-selection and schedule rules as pure functions. **Accepted architecture, not implemented:** everything of sections 5 to 7, 9 to 12 and the enforcement contracts of 8.5. **Production-only:** real device zones and token behavior, provider qualification, and the currency of the time-zone databases.

**Interpretation recorded for the owner:** opening and closing times that are equal are refused, because "09:00 to 09:00" could mean closed or open all day; a shop open all day is entered as 00:00 to 24:00. No earlier document gave this a customer-facing meaning. *Approved by owner decision 60 (D6, D7) as business-flow revision R28 ([section 23](#23-decision-60-checkpoint-2-corrective-pass)).*

## 23. Decision 60: checkpoint 2 corrective pass

Owner decision 60 (December 23, 2026), after ChatGPT's independent review of decision 59. Checkpoint 2 stays open until independent GitHub verification and the owner's acceptance (D12); checkpoints 3 to 9 are not authorized (D13). Evidence: [status](../delivery/status.md#phase-06-checkpoint-2-corrective-pass--december-23-2026).

- **D1, D8, D9, D11:** decision 59's improvements are accepted subject to the corrections below; this record's time-zone architecture (sections 8.2, 8.5, 8.6) and revision R27 are unchanged; the P05-18 fixture correction stands; every financial, security, testing and project restriction is kept.
- **D2 (P06-06):** `plan_feature_value_valid()` of 0015 answered SQL NULL, which a CHECK accepts, for an explicit JSON null in an enumerated property (`{"audience": null}` and three others), and its casts relied on an evaluation order PostgreSQL does not guarantee. The forward-only migration `0016_plan_feature_validation` replaces it with a function that never answers NULL and guards every cast with `CASE`, checks every stored row first (and stops, naming each refused row and changing nothing, if one fails), then replaces `plan_features_value_check` with `CHECK (plan_feature_value_valid(feature, value) IS TRUE)`, which PostgreSQL validates against every row as it is added. The database and `parsePlanFeature()` accept exactly the same configurations, checked case by case on one shared matrix. 0001 to 0015 are unchanged; readiness now requires 0016. The planned migrations of checkpoints 3 to 9 move up by one ([section 16](#16-implementation-sequence)).
- **D3 (P06-07):** the console's flag change lived in the flag's card, which a change of flag replaced, so an unconfirmed change lost its key and request; and a successful answer was accepted on its version number alone. The change now belongs to the feature-flag tab, which a change of flag never replaces. While it is on its way or unconfirmed, the flag selector (and its handler), the console's other tabs and the form are locked, **Try again** resends the identical request under its key, and leaving the page asks first. Only the complete record of that change (flag, scope, state, the version after the expected one, the reason, the signed-in actor) ends it. No browser storage or recovery infrastructure was added; the server's version check, authorization, MFA, history, audit and idempotency are unchanged.
- **D4 (P06-08):** the shop list mounted every shop's opening-hours form, so a list of N shops sent N reads. Each shop now has a closed opening-hours section; its form is created, and reads once, only when the owner opens it, then stays mounted while closed (unsaved edits kept, no second read; the server's revision check still guards each save). A save on its way or unconfirmed keeps its section open; only a complete view of the same shop is shown or ends a save, and a replay that answers with a week replaced since is shown as the current week, not as saved. No bulk endpoint, cache or framework was added.
- **D5 (SEC-03):** one exact gitleaks fingerprint in `.gitleaksignore` for the reviewed synthetic test value ([security](../security/security-privacy.md)).
- **D6, D7:** equal opening and closing times are invalid (09:00 to 09:00, 00:00 to 00:00); a whole day is 00:00 to 24:00, and 24:00 is only a closing boundary. Business-flow revision R28; the domain, API, database and form already enforced it, and the missing tests were added.
- **D10:** targeted regression, migration and browser tests.

**Remaining limitations (not changed by this pass):** an unconfirmed flag change or opening-hours save lives in its page. Choosing another retailer in the dashboard header, or confirming the browser's leave warning, discards it, as for every dashboard command since decision 54; the server's idempotency, version and revision checks still prevent a duplicate or a lost update. Durable recovery would need owner authorization.

## 24. Decision 61: checkpoint 3, consent, preferences and devices

Owner decision 61 (December 23, 2026), after ChatGPT's independent GitHub verification of decision 60. **D1 to D3:** decision 60's four corrections (P06-06 to P06-08, SEC-03) are accepted; checkpoint 2 is formally accepted and closed at `ed98f235b47f5bf1fd40468f1b7dfdce01f7fd1a`, with the schema through `0016`. **D4, D5:** revision R28 is accepted and decision 59 with R27 preserved. **D6:** durable recovery of an unconfirmed flag change or opening-hours save is a production requirement, deferred ([release readiness](../delivery/release-readiness.md#phase-06-production-requirements-owner-decision-59)). **D7, D8 (P06-D05, option A; revision R29):** explicitly opting into a brand's marketing is following it; no separate follow state; no membership or purchase is needed; nothing else grants consent. **D9, D10 (P06-D15, option A; revision R30):** push and the in-app updates list are the only marketing channels; transactional communications are separate. **D11, D12:** checkpoint 3 only, with migration `0017_phase06_consent_devices`. **D13 to D16:** English and Arabic, RTL, Android emulator where applicable; zero expenditure and fakes; independent verification and owner acceptance before checkpoint 4; checkpoints 4 to 9 not authorized. Evidence: [status](../delivery/status.md#phase-06-checkpoint-3--december-23-2026).

**What checkpoint 3 implements**, against sections 5, 6.3, 7.9 and 8.2:

| Area | Implementation | Where |
|---|---|---|
| Schema | `consent_wordings`, `marketing_consent_events`, `marketing_preferences`, `program_mutes`, `device_bindings`, and the key `sessions (id, user_id)` so a binding's session is its own customer's; nothing backfilled or granted | `db/migrations/0017_phase06_consent_devices.sql` |
| Consent evidence | One event per committed change, numbered per customer and brand, grants and withdrawals alternating (a trigger); the wording's own language (composite key); `capture_channel` from the session's client kind, never the request; `surface` `settings`; `delivery_channels` exactly push and the in-app list (a check); server time after the locks; the operation key unique per customer. Append-only (update, delete, truncate refused). A deferred trigger keeps `marketing_preferences` equal to the latest event at every commit, both ways | migration, `apps/api/src/preferences/preferences.service.ts` |
| Wording | Immutable rows with a checked SHA-256 of the exact text; `synthetic_v0` only at version 0 and only usable where `APP_ENV` is `local` or `test`; the synthetic English and Arabic texts are a local and test **seed**, never a migration row, so a production database has none and consent capture there waits for approved wording (P06-D19) | `db/seeds/0006_synthetic_consent_wordings.sql`, `packages/domain/src/messaging/consent.ts` |
| Mutes | Brand mute on the preference row, program mute per program; neither touches consent; unmuting never creates it; a program mute is that program only | as above |
| Devices | `POST /v1/me/devices` from the customer's own **app** session (a web session is refused, so a browser zone can never become the customer's); the outcome rule of 7.9 as a pure function (`registrationOutcome`); the sequence alone did **not** protect a newer owner, as this row claimed (corrected by decision 62, [section 25](#25-decision-62-checkpoint-3-corrections)); generations rise exactly when the token value changes (a trigger); one attached binding per installation and per active token (unique keys); the token stored with its SHA-256 and never returned, logged or audited | `apps/api/src/preferences/devices.ts`, `packages/domain/src/messaging/devices.ts` |
| Lock order | Claim, session `FOR SHARE`, anchors `FOR NO KEY UPDATE` in ascending customer ID, bindings `FOR UPDATE` in ascending ID, then the clock. A registration reads the owners of the installation and token first, locks their anchors in order, rereads under the locks and restarts if an owner appeared (never waiting out of order); two first registrations that both found nothing meet the unique keys or the sequence guard, and the loser restarts (bounded) and finds the winner | `apps/api/src/preferences/anchor.ts`, `devices.ts` |
| Sign-out | `DELETE /v1/session` detaches the session's bindings in its transaction (session row, then the anchor, then the bindings). Other session ends leave bindings attached but undeliverable (`bindingDeliverable` needs an active session), as section 6.3 records | `apps/api/src/auth/session.service.ts` |
| Zones | Validated with `canonicalTimeZone`; an invalid report is ignored (the rest of the registration applies); server observation time; the customer zone by `selectCustomerZone` over the attached app bindings (30 days) and the established zone | `devices.ts` (`#profileZone`) |
| Clients | Web Account · Preferences and app Profile · Preferences; explicit desired-state commands; one unresolved change at a time; Retry resends the exact request under its key; Check reads what is saved (`preferenceApplied`); answers accepted only for the requested record and state (`preferenceAccepted`) | `apps/web/components/rewards/preferences.tsx`, `apps/mobile/src/preferences-flow.ts`, `apps/mobile/src/preferences/` (since decision 80), `packages/domain/src/messaging/answers.ts` |
| App registration | A random installation identifier and its counter in secure storage (the counter written before each send); registration at start and sign-in (the signed-in area mounts per session) and at every foreground resume, only when something changed or once a day; the zone read afresh, nothing queued offline; the notification adapter reports `unavailable` and no token in Expo Go The identifier came from the `Math.random` fallback in Expo Go until decision 62 ([section 25](#25-decision-62-checkpoint-3-corrections)) | `apps/mobile/src/installation.ts`, `device-registration.ts`, `notifications.ts`, `DeviceReporter.tsx` |

**Routine choices made here** (the technical lead may change them): the API keeps the anchor and detachment helpers in `apps/api/src/preferences` until the checkpoint 5 worker needs them, when they move unchanged to the shared messaging package of section 3 (no worker exists to share them yet); the device route is idempotent by installation and sequence, as the data contract states, without an `Idempotency-Key` record per registration; `os_permission` adds `unavailable` (this build cannot read the permission) beside `granted`, `denied` and `unknown`, and only `granted`, or `unknown` with a token, can ever be deliverable; detached bindings are deleted 30 days after detachment by housekeeping, and attached ones with their session; the brands listed are those with a membership, a preference or a program mute, newest brand first, 20 a page.

**Not implemented here, by design:** the `brand_page`, `after_enrollment` and `claim_result` capture surfaces (the brand page belongs to discovery, checkpoint 4; the others are integration requirements for the screens that show them, and must offer an unselected control with the current wording and record their own surface); delivery, dispatch, the populated in-app updates list, reminders, campaigns, discovery and reports; the client requirement of section 13 to delete the push token at local termination, which takes effect with `expo-notifications` (not authorized).

## 25. Decision 62: checkpoint 3 corrections

Owner decision 62 (December 24, 2026) authorized one corrective pass of checkpoint 3. Decision 59's zone architecture, R27, R29, R30 and decision 61's rules are unchanged. Evidence: [status](../delivery/status.md#phase-06-checkpoint-3-corrective-pass--december-24-2026). No migration was needed: `0017` already holds every record these rules use, and `0018` stays free.

**Withdrawing and suppressing (P06-09).** Only giving consent has conditions: a visible brand (an active shop or a published program) and the current usable wording. A withdrawal and a mute need only that the brand is visible **or** that the customer already has a preference, a program mute or a membership there; otherwise the answer is the same `brand_not_found` as for a brand that does not exist. A withdrawal needs no wording. Its event stores the wording and language of the **grant it ends**: those columns say which consent ended, never that a text was shown at withdrawal. (Withdrawals recorded before this pass name the wording on screen at the time.) An ended program stays `published` by the database guard, so its brand stays visible and its mute was never blocked; the blocked cases were a brand without published programs whose shops are all inactive, a missing or changed wording, and a retry after either.

**Replays (P06-11).** The operation record keeps the original outcome and never changes. A replay answers `changed` and `eventId` from that record (what the command did), `brand` or `program` as they are **now**, and `superseded: true` when a newer change replaced what the command asked for. It is looked up before any eligibility check, and applies nothing. Preference operation records are not deleted by housekeeping. Both clients accept an answer only if its state and `superseded` agree, say in words that a newer change replaced the request, and order list reads and answers (`preference-view.ts`), so an older read never covers a newer answer nor the reverse. Check compares states: a match does not prove that the command was saved, nor a difference that it was not, and the texts say so. It reads at most 50 pages (1,000 brands) and then says that it did not find the brand.

**Ownership of an installation (P06-10).** The rule is the first bullet of the registration in [7.9](#79-devices-installations-and-token-generations-p06-02). Two sessions of different customers that began in the same millisecond have no order: the one already recorded stays. The server takes one transaction-scoped advisory lock per installation, after the session and before the anchors, so a newer session cannot register and sign out unseen while an older one decides. A `superseded` answer echoes the request's own sequence and nothing about the owner. The app ends its registration on `superseded`, continues above a `sequence_behind` answer once, treats a self-contradicting answer as none, and after every wait (adapter, installation counter, answer, token refresh) sends nothing if the session's registration was closed.

**What retention guarantees (D9).** The rule reads stored bindings, which are deleted 30 days after detachment, or with their session, 30 days after it ended. A session lives at most 30 days (`SESSION_POLICY.absoluteMs`). A newer session starts after the older one, so any binding of it is detached, or the session ends, after the older one began, and is deleted at least 30 days later still: by then the older session has expired and cannot register. The guarantee therefore holds for as long as a session exists that could break it, and not longer: afterwards nothing remembers the installation, and any new sign-in may register it. No longer retention is needed. A test ties the constants together; shortening either retention, or lengthening sessions, fails it.

**The installation identity (P06-12).** `uuid.v4()` exported by `expo` (already installed; no new dependency): 122 random bits from the platform's generator, through the native module (Android `UUID.randomUUID()`, iOS `UUID()`), which throws when the module is absent. There is no fallback: without it nothing is stored or sent, registration fails until the next lifecycle event, and the rest of the app works. A stored valid identity is kept, including those created earlier by `Math.random`: they exist only on development devices (no build was released), authenticate nobody, and a collision or guess gives no ownership beyond the rule above. Operation keys (`operation-id.ts`) are unchanged.

**Accepted limits.** The order of two sign-ins is the API hosts' clocks; hosts with skewed clocks could misorder two sign-ins on one phone closer together than the skew. Two phones carrying one copied identity share an owner: the later sign-in. (Decision 62A corrected one listed here: a token is now remembered after its holder let it go, [section 26](#26-decision-62a-token-ownership-and-the-consent-moment).) A request that never reached the server takes effect when the customer presses Retry, even if a different choice was saved meanwhile; it is their explicit press, and the screen then shows the result. Delivery to devices does not exist before checkpoint 5, so none of this is evidence about notifications received.

### 25.1 Where consent may be asked (D11)

Business flow: "on the brand page or immediately after enrollment, with the switch initially off … immediate withdrawal in settings". C9 (Proposed) reads "after enrollment" as the claim result page and the app.

| Surface | Requirement | Existing screen | Checkpoint so far | Status | Missing | Evidence recorded | Recommended delivery |
|---|---|---|---|---|---|---|---|
| Settings (`settings`) | Business flow, *Consent and controls*; R14, R29 | Web Account · Preferences; app Profile · Preferences | 3 | **Implemented**, English and Arabic | Approved wording (P06-D19) | Wording, language, `web` or `app`, `settings`, channels, server time, operation | Done |
| Brand page (`brand_page`) | Business flow: named first | None: no public brand page exists | Not named in any checkpoint's scope; the page belongs to discovery (4) | **Not implemented** | The page, an unselected switch with the wording, API acceptance of the surface | The database accepts `brand_page`; the API refuses it | Checkpoint 4, with the page. A non-member's opt-in (R29) has no entry point before it |
| After enrollment (`after_enrollment`) | Business flow: "immediately after enrollment" | Enrollment is a customer's first credited purchase; it has no screen of its own. The app has no claim screen: it shows the new program in the wallet | Not named in any checkpoint's scope | **Not implemented** | A place in the app, or the decision that the claim result is that place | The database accepts it; the API refuses it | **Owner decision** (below) |
| Purchase claim result (`claim_result`) | C9 (Proposed) | Web claim result (`apps/web/components/claim/claim.tsx`, phase 04) | Not named in any checkpoint's scope | **Not implemented** | The brand in the claim answer, an unselected switch with the wording, its own unconfirmed-change handling beside the claim's, tests | The database accepts it; the API refuses it | **Owner decision** (below) |

**Answered by owner decision 62A (D8, D9): both as recommended** ([section 26.3](#263-the-moment-after-enrollment-d8-d9)). The questions as asked: (1) whether the claim result satisfies "immediately after enrollment", as C9 proposes, or the app needs a prompt too; (2) in which checkpoint it is delivered. Recommendation: accept C9, and deliver the claim result switch with the brand page in checkpoint 4, because both need the same switch outside the settings; a prompt in the app is then unnecessary for launch.

### 25.2 Durable recovery of preference changes (D10)

A production requirement, **not implemented** by the decision. Conditions of acceptance: [release readiness](../delivery/release-readiness.md#phase-06-production-requirements-owner-decision-59). Today an unconfirmed change lives in its page or app session.

## 26. Decision 62A: token ownership and the consent moment

Owner decision 62A (December 24, 2026) authorized a second, focused corrective pass of checkpoint 3: P06-13 here, and P06-R07 in the web session client ([0005, section 5](0005-identity-sessions-and-phone-verification.md)). Evidence: [status](../delivery/status.md#phase-06-checkpoint-3-second-corrective-pass--december-24-2026).

### 26.1 Who may register a push token (P06-13)

**The defect.** Decision 62 compared the acting session with every session recorded for the *installation*, but for the *token* only with its attached holder. After a reinstall that kept token T, the newer owner's binding is on another installation. Once that owner let T go, nothing named them any more, and a delayed registration of the earlier account attached T again.

**The rule** is the first bullet of the registration in [7.9](#79-devices-installations-and-token-generations-p06-02): every session that ever held the token counts, not only its present holder.

| How the newer owner let T go | Where the evidence is |
|---|---|
| Sign-out, device removal, the token moved, another account or session on the installation | The detached binding, which keeps the digest of its last token |
| Every session revoked, refresh replay, expiry | The binding is still attached |
| T replaced by U, or cleared (permission lost) | `device_token_history`: the binding's own row was overwritten |

**Migration `0018_phase06_token_ownership`.** The first two rows needed no schema. The third did: an update in place destroys the only record of T, and no query can bring it back. The alternative, a new binding at every rotation, would break the approved rule that a rotation keeps its binding and raises its generation. The table holds the token's SHA-256, the session and an expiry; no token, installation or customer. A trigger writes it, so no writer can forget to, including the 0017 release. The migration also adds an index on the digest of every binding.

**Nobody is barred.** The rule only compares sign-ins: the same account, or another one, that signs in again registers T at once.

**Concurrency.** Two installations can present one token, and the installation lock does not serialize them. A registration therefore takes, in this order: its session (`FOR SHARE`); the advisory lock of its installation; the advisory lock of its token, if it sends one; the anchors, by ascending customer; the bindings (`FOR UPDATE`), by ascending ID. Only registrations take the advisory locks, at most one of each, always in that order, so they cannot form a cycle, and registrations that share neither an installation, a token nor a customer never wait for each other. A sign-out or rotation does not take the lock of the token it gives up. It does not need to: whether it commits before or after, one statement reads the bindings and the history in one snapshot and finds the token in one or the other. The existing limit of 4 rounds on a unique-key conflict is unchanged.

**Retention.** The evidence matters only while a session that began earlier could still register.

| Evidence | Deleted by housekeeping | Why no older session is left |
|---|---|---|
| Detached binding | More than 30 days after detachment (unchanged) | It was detached after the older session began, and a session lives 30 days at most |
| Binding of an ended session | With the session, more than 30 days after it ended (unchanged) | The same |
| `device_token_history` | Once the absolute end of the session that held the token has passed, or earlier with that session | Every session that began earlier ended no later |

A history row therefore lives less than 30 days. No retention period changed, and the binding's raw token is still overwritten at rotation. A registration that waited for a lock past its session's own end is refused when it resumes, so housekeeping running meanwhile opens no gap.

**Provider assumptions and Tornaki's guarantee.** Whether a push provider keeps honouring a replaced token, or gives a token to another device, is the provider's behavior and is not verified. Tornaki does not rely on it: whatever the provider does, an older session cannot attach the token. If a provider ever moved a token to a phone whose session is *older* than the token's last holder, that phone would stay without push until its next sign-in.

**Limits.** A token replaced before 0018 left no evidence. The order of sign-ins is the API hosts' clocks. Two sessions of different customers that began in the same millisecond have no order: the one recorded keeps the token. Two such sessions of *one* customer may exchange it, which crosses no account. While instances of the 0017 release still serve registrations beside the new one, the old rule applies on them.

### 26.2 The web session client (P06-R07)

Recorded in [0005, section 5](0005-identity-sessions-and-phone-verification.md) (*A late notice of a given-up refresh*).

### 26.3 The moment after enrollment (D8, D9)

**Approved (business-flow revision R31); not implemented.** The result of a successful purchase claim that creates the customer's first enrollment is the "immediately after enrollment" moment of the business flow. It is **scheduled for checkpoint 4**, with the brand page, and checkpoint 4 is not authorized.

Contract for that implementation:

- The success of the purchase and enrollment is shown first, naming the brand; the invitation comes after it and changes nothing about the purchase, enrollment, progress or reward.
- An unticked opt-in with the approved wording. Ignoring or declining it costs nothing and records no consent.
- Its own operation key and its own recovery, separate from the claim's.
- Recorded with the surface `claim_result` (`brand_page` on the brand page). The database already accepts both; the API refuses them until then.
- Shown for a first enrollment only, not after every purchase, and not to a customer who already has a preference for the brand, granted or withdrawn.

**Other ways to be enrolled**, to assess at checkpoint 4. Every enrollment is a first credited purchase, but not always one the customer is watching:

| Route | Result screen | To decide |
|---|---|---|
| Claim on the web | Yes: the claim result | Covered by D8 |
| Outage claim approved later by a manager or support | None: the customer is away | Nothing asks at that moment. Proposed: the brand page and the settings are enough |
| A credit seen in the app | The wallet shows the program; the app has no claim screen | Whether the app needs its own prompt. Proposed: no, not for launch |

**Answered by owner decision 63 (D4, revision R32): once per brand.** Consent is per brand, so a second program of the same brand does not ask again, however many the customer joins. The question as asked: whether "first enrollment in a brand or applicable loyalty relationship" means once per brand or once per program.
