# Phase 06 readiness review

Prepared December 23, 2026 under owner decision 56 (D5, D6), at `e9586e7`, the accepted phase 05 baseline. It answers one question: **can phase 06 begin safely once the owner authorizes it, and what must the owner decide first?** It does not start phase 06. It adds no feature, code, test, migration, dependency, configuration or business rule (decision 56, D8). Production, paid launch, store and device qualification are separate milestones ([release readiness](release-readiness.md)).

> **Decision 57 (December 23, 2026).** The owner accepted this review subject to architectural refinements P06-R01 to P06-R04. Decision 57 also approved P06-D01 to P06-D04 (option A each), authorized phase 06 as nine checkpoints, and authorized **checkpoint 1 only**. The text below is kept as delivered and is the historical record. Where [ADR 0022](../decisions/0022-discovery-campaigns-and-reporting.md) differs from section 8 or 10, the ADR governs once accepted. See the [addendum](#21-decision-57-addendum).

The phase brief is [phases/06-campaigns.md](phases/06-campaigns.md); its scope and entry condition are unchanged. Rules come from the active [business flow](../product/business-flow.md) and its derived contract [notifications](../product/notifications.md). Decision identifiers here (P06-D01 and so on) are working labels, not owner decision numbers. **Nothing marked proposed, recommended or interpretation below is approved.**

Every statement is classified with one of these labels:

| Label | Meaning |
|---|---|
| **Accepted** | Implemented and formally accepted by the owner (phases 00 to 05) |
| **Reusable** | Existing code or schema that phase 06 can build on, verified in the source |
| **Missing** | An approved requirement with no implementation |
| **Approved, deferred** | Approved, but placed in a pilot, a later stage or production |
| **Proposed** | Claude's architecture or sequencing proposal; needs the owner |
| **Owner decision** | An unresolved rule; see the [register](#17-owner-decision-register) |
| **Production-only** | Can only be verified with real providers, devices or infrastructure |

## 1. Executive summary

**Verdict: ready to authorize, subject to four owner decisions before authorization and eleven before specific steps** ([section 20](#20-readiness-verdict)).

- **Phase 05 is formally closed** at `e9586e7` (decision 56, D2), with every production blocker preserved ([section 2](#2-phase-05-closure)).
- **Entry conditions are met** in the sense the brief states them: enrollment, identities able to hold consent, and purchase history all exist in the schema, the API and the tests. **No consent-management system exists**; building it is phase 06 scope, not a precondition ([section 3](#3-entry-conditions)).
- **Phase 06 is almost entirely greenfield.** There is no discovery endpoint, consent record, preference, device registry, push adapter, reminder, campaign, offer authoring, feature flag, plan-feature entitlement, report or attribution. The mobile app has no location, notification or navigation package ([section 5](#5-missing-implementation)).
- **The architecture fits without new infrastructure.** The modular monolith, the per-topic outbox consumers with `FOR UPDATE SKIP LOCKED`, keyset pagination, claim-first idempotency, the staff-read audit, `entitlementsFor` (which already has `campaigns` and `nearbyAlerts` switches) and the `is_synthetic` flags are all reusable. A plain bounding-box B-tree on the existing `shops.latitude`/`longitude` columns is enough for discovery; PostGIS is not needed for phase 06 ([sections 8](#8-proposed-architecture) and [9](#9-geolocation-technology-assessment)).
- **Two approved requirements were never built in earlier phases:** shop weekly opening hours (business flow, *Creating a loyalty program*) and any record of a customer's time zone or language. Both gate sending-hour and quiet-hour rules ([section 19](#19-existing-defects-and-gaps-found)).
- **Development can proceed at zero cost** with fakes and foreground location in Expo Go. Real push needs a development build, and push on iOS needs a paid Apple membership ($99 a year): both are pilot or production decisions, not phase 06 local work ([section 15](#15-cost-and-external-dependencies)).
- **Exactly-once external delivery is not achievable** with FCM or APNs. The design gives database-level exactly-once reservations, at-most-once marketing sends after an uncertain provider result, and bounded reconciliation ([section 10](#10-delivery-reliability-and-concurrency)).
- **Twenty-two owner decisions** are listed: four before authorization (scope packaging, offer authoring, mobile dependencies, campaign roles), eleven before specific steps, two before the device pilot, three before production, two safely deferrable ([section 17](#17-owner-decision-register)).

## 2. Phase 05 closure

The owner formally accepted and closed phase 05 on December 23, 2026 (decision 56, D2), after ChatGPT's independent GitHub verification of decision 55. Full record: [status: phase 05 closure](status.md#phase-05-closure--december-23-2026).

| Item | Recorded |
|---|---|
| Accepted baseline | `e9586e7ba08e36518081c98fc087a2d8afd1420c` |
| CI | [Run 51300571644](https://github.com/hadibayern8-eng/tornaki/actions/runs/51300571644): five jobs succeeded. Counts below re-read from the run's log on December 23, 2026 |
| Tests | Unit 1,633 (57 files), mobile component 22 (6 suites), PostgreSQL integration 567 (47 files), browser 135 passed with 87 project skips; **2,357** passed |
| Security | Production audit: 2 moderate, 0 high, 0 critical; gitleaks: 140 commits, no leaks |

Phase 05 acceptance is development acceptance with local fakes. It closes none of the [production release blockers](release-readiness.md#production-release-blockers) or the [phase 05 production dependencies](release-readiness.md#phase-05-production-dependencies-owner-decision-51).

## 3. Entry conditions

Brief: "Enrollment, consent-capable identities and purchase history exist." Each was checked in source and schema at `e9586e7`, without rerunning suites (decision 56, section 3).

| Condition | Current implementation | Source files | Tables and constraints | Existing tests | Reusable | Missing | Verdict |
|---|---|---|---|---|---|---|---|
| **Enrollment** | The first credited claim creates the customer's progress row for each credited program (business flow, *Customer signup and checkout*, step 3); later earning updates it | `apps/api/src/loyalty/ledger.ts` (insert into `program_progress`), `apps/api/src/checkout/claims.service.ts` | `program_progress` primary key `(program_id, customer_id)`, `program_progress_customer_idx`; `program_shops` for participating shops; `program_rewards` unique `(program_id, customer_id)` | `checkout.int`, `checkout-api.int`, `programs.int`, `ledger-integrity.int`, `returns.int` (LED-01) | Membership = a `program_progress` row; "member of any program of brand X" is a join on `programs.brand_id` | A brand-level membership view for audiences; no explicit "joined at" beyond the first ledger entry | **Met** |
| **Consent-capable identities** | One internal user per person with linked sign-in methods, a verified phone where provided, revocable sessions that know whether they are web or mobile | `apps/api/src/identity`, `apps/api/src/auth`, `packages/domain/src/phone.ts` | `users` (with `is_synthetic`), `linked_identities` unique issuer and subject, `verified_phones` one active per number, `sessions.client_kind` | `identity.int`, `auth.test`, session suites, `sign-out.int` | A stable customer ID to which a consent record, a mute and a device can attach; account continuity and sign-out ([0005](../decisions/0005-identity-sessions-and-phone-verification.md)) | **Any consent record**, withdrawal, wording version, mutes, device registry, push token, customer time zone, customer language | **Met as identities; the consent system is missing and is phase 06 scope** |
| **Purchase history** | Every sale, claim, per-program credit, return, correction and outage credit is recorded; the customer and the shop manager read complete keyset-paged histories | `apps/api/src/wallet/wallet.service.ts` (`history`, `shopHistory`), `apps/api/src/returns`, `apps/api/src/checkout` | `sales` (shop, cashier, `business_date`, `purchased_at`), `claims`, `sale_credits`, `ledger_entries` with `source_kind` (`sale`, `outage_claim`, `return`, `manager_correction`, `synthetic`), `purchase_changes`, `redemptions` | `phase05-history.int` (75 to 500 purchases traversed exactly), `phase05-queues.int`, `wallet-privacy.int` | First purchase per customer and brand is derivable; offer redemption is linked to the sale (`sales.offer_id`, `redemptions`) | A brand-level first-purchase record, attribution links, report projections | **Met** |

**Conclusion.** The entry conditions are satisfied. Readiness is not inferred from phase 05 acceptance: it rests on the tables and tests above. The consent system, which the brief asks phase 06 to build, is correctly absent.

## 4. Existing implementation available for reuse

| Need in phase 06 | Reusable component (verified) | Notes |
|---|---|---|
| Freeze, expiry and grace gating | `packages/domain/src/billing/entitlements.ts` (`entitlementsFor`: `campaigns`, `nearbyAlerts`, `earning`); `packages/billing/src/effective.ts` and `packages/domain/src/billing/effective.ts` (`effectiveEntitlement`, time-aware) | Already distinguishes active, grace, frozen and ended. Plan *tier* features are not encoded ([section 5](#5-missing-implementation)) |
| Durable asynchronous work | `outbox` with `next_attempt_at`, `last_error`, `dead_at`; per-topic consumers that lease rows with `FOR UPDATE SKIP LOCKED` and deliver in a second transaction (`apps/worker/src/checkout.ts` `deliverRewardNotices`, `apps/worker/src/rewards.ts` `deliverPhase05Notices`, `packages/billing/src/outbox.ts` with backoff and dead letter) | The `jobs` table from 0001 is **unused**; every current sweep is a worker loop over business tables. Phase 06 should keep this pattern (see [section 8](#8-proposed-architecture)) |
| In-app inbox | `customer_notices` (transactional kinds only) and `GET /v1/me/notices` with keyset pages | Marketing items must not be mixed into the transactional kinds (R14); a separate list is proposed |
| Idempotent commands | `idempotency_records` (claim the key first), the operation conventions in [coding](../architecture/coding.md#idempotent-operations), `apps/api/src/pagination.ts` scoped cursors | Campaign and preference commands reuse them |
| Authorization and scopes | `packages/domain/src/permissions.ts` capabilities, server-resolved assignments, owner MFA, `platform-permissions.ts` moderator and support roles | New capabilities are added to the same policy |
| Staff-read audit | `staff_read.*` audit events with identifiers only; append-only `audit_events` guard (0013/0014) | Report reads can be audited the same way |
| Moderation | `shops.profile_status` and the moderation queue (`GET moderation/shops`) | A pattern for first-offer and campaign review |
| Synthetic exclusion | `retailers.is_synthetic`, `users.is_synthetic`, `offers.is_synthetic`, `service_outages.is_synthetic`, ledger `source_kind = 'synthetic'` | Locally **every** seeded retailer is synthetic, so report tests must create non-synthetic disposable fixtures ([section 14](#14-testing-and-acceptance-strategy)) |
| Offers and redemption | `offers`, `offer_branch_allocations`, `offer_recipients`, `redemptions` (once per verified number), the capped-offer checkout (phase 04); `GET shops/:shopId/offers` for the cashier | Synthetic fixtures only (decision 41, D1): no authoring API or screen |
| Shop location and zone | `shops.latitude`, `longitude` `numeric(9,6)`, `time_zone`, `lifecycle_status`, `profile_status`; `parseCoordinateInput` | No opening hours, no index on coordinates |
| Provider adapter pattern | `packages/platform` ports with fakes and failure modes (WhatsApp, email, evidence store), the circuit breaker ([0007](../decisions/0007-provider-failure-handling.md)) | A push port follows the same shape |
| Clients | Web dashboard shell and keyset `usePagedList`; app `customer-flow.ts` immutable operations, `transport.ts`, `refresh.ts`; `packages/i18n` English and Arabic catalogs | The app has one customer screen (`CustomerHome.tsx`) and no tab navigation yet |
| Test tooling | Vitest unit and integration on PostgreSQL 17 with a fake clock, Playwright on two projects, React Native component tests, Maestro on the Android emulator, `scripts/mobile/fault-proxy.mjs` (`loseOnce`, `breakOnce`, `alterOnce`) | Enough for every local scenario in [section 14](#14-testing-and-acceptance-strategy) |

## 5. Missing implementation

All of the following are **Missing** (approved, not built). Items marked † are earlier-phase gaps.

| Area | Missing |
|---|---|
| Discovery | Public discovery read (`GET /v1/discovery` is listed in [data and API](../architecture/data-api.md) but does not exist), brand and shop pages, program and offer listings, distance ordering, coordinate index |
| Shops | † Weekly opening hours, collected at location setup (business flow, *Creating a loyalty program*); their editing and audit |
| Consent and preferences | Brand marketing consent with wording version, channel, time and withdrawal; program mute and brand mute; consent history; device registrations and push tokens; † customer time zone and language |
| Messaging engine | Delivery reservations, daily and per-brand caps, quiet hours, grouping, priority and rotation, timers per customer and program, dispatch, retry, reconciliation, invalid-token cleanup |
| Push provider | A `PushProvider` port and fake with the failure modes required by [integrations](../architecture/integrations.md) |
| Reminders | Inactivity, progress, near-completion, collection nudge, nearby (pilot) |
| Campaigns | Campaign authoring, scheduling, cancellation, audience evaluation, moderation, the one-time offer and its push; offer authoring (owner decision P06-D02) |
| Plans | Plan-feature entitlements (radii, intervals, sending hours, inactivity, promotional pushes, report sets); downgrade clamping of campaigns |
| Flags | Versioned feature flags scoped to market, retailer and plan (business flow, *Consent and controls*) |
| Proximity pilot | Device shortlist, geofence event intake, every-visit and 30-minute-outside rules, adapter behind a flag |
| Reporting | Merchant metrics per brand and shop, campaign performance, first-brand-purchase attribution, synthetic exclusion, report authorization |
| Mobile | `expo-location`, `expo-notifications`, `expo-task-manager`, tab navigation (Home, Discover, Wallet, Profile; owner decision 19), Discover and Preferences screens |
| Web | Campaign management, reports, preferences on the customer account page, opening hours in the shop form |

## 6. Business rules and requirements review

References are to the active business flow unless stated. "Confirmed" means stated in an active section; "interpretation" means Claude's recommended reading, which the owner may correct.

### A. Customer discovery

| Topic | Approved rule | Status and gaps |
|---|---|---|
| Foreground discovery | "Foreground discovery and consented campaign pushes are the launch paths" (*Notifications and promotional offers*); discovery shows participating shops wherever they operate (*Launch scope*) | Confirmed. Missing |
| Shops, programs and offers | Eligible non-members "can discover the offer in the foreground" (*Who gets a Platinum campaign?*); the design reference's Discover shows "manual area or nearby / merchant / terms" (revision 01, navigation) | Confirmed. Which programs and offers are listed is not itemized: interpretation, published programs open to earning and live offers of active, approved shops |
| Members versus non-members | Members see their wallet; non-members see what they could join. Platinum non-member campaign reach is consent-bound (R14) | Owner decision [P06-D05](#p06-d05-who-is-an-eligible-non-member) |
| Geographic eligibility | Markets and EU readiness (*Launch answers*, 8) | Market enablement exists for signup (`markets.signup_enabled`); no discovery market gate. EU location processing is a production decision ([P06-D19](#p06-d19-consent-wording-and-eu-location-assessment)) |
| Search and filtering | Not required beyond the design's "manual area"; map tiles and address search use Amazon Location (answer 14) | Manual area or name search is enough; maps deferred ([P06-D01](#p06-d01-phase-packaging-and-local-scope)) |
| Opening hours | "Use local hours for nearby alerts" | † Not collected. Showing "open now" is an interpretation, not required |
| Frozen, expired, hidden, removed | Freeze blocks campaigns and nearby alerts; customers keep history and collection | Whether discovery lists a frozen retailer's shops is not stated: [P06-D14](#p06-d14-discovery-visibility-and-public-access) |
| Location denied or unavailable | Reminders by progress or inactivity "can operate without location" (*Program template catalog*) | Manual area discovery is the alternative; no background prompt at launch (design open decisions) |

### B. Geolocation and geofencing

| Topic | Approved rule | Status |
|---|---|---|
| Foreground location | Launch path | Missing; works in Expo Go ([section 9](#9-geolocation-technology-assessment)) |
| Background geofencing | "Background nearby alerts are pilot features on every tier"; "Pilot background proximity before selling it"; "Exclude background proximity from guaranteed benefits" (answer 11) | **Approved, deferred (pilot).** The brief asks for a "pilot-only background geofencing adapter": proposed as a port plus a fake only, no native module ([P06-D01](#p06-d01-phase-packaging-and-local-scope)) |
| Plans | Basic: members, 50 m fixed, 7 days. Growth: members, slider to 300 m, 3 or 7 days. Platinum: members and eligible non-members, slider to 1 km, 24 h, 3 d, 7 d or every qualifying visit (*Notifications*; *Recommended plan features*) | Confirmed in both the business flow and [notifications](../product/notifications.md); no plan-name, radius or interval conflict found. Audience wording differs: see [C2](#7-business-rule-conflicts-and-gaps) |
| Every-visit | A return qualifies after at least 30 consecutive minutes outside the radius; "a marketing delivery still consumes one of three daily slots and the brand's one daily slot" (prior answer 4) | Confirmed. Every-visit is therefore bounded by one per brand per day |
| Timers across branches | Fixed intervals: one timer per customer and program across participating locations; passing another branch does not repeat | Confirmed |
| Overlaps and several shops | "When several shops qualify simultaneously ... send one grouped notification" | Confirmed; interaction with the per-brand slot: [P06-D07](#p06-d07-grouping-and-slot-reservation) |
| Accuracy, drift, repeats, late events | Android geofence events "can arrive minutes late"; pilot measures missed, late and wrong-shop alerts | Rules for late or out-of-order events are engineering ([section 10](#10-delivery-reliability-and-concurrency), scenario 16) |
| Permissions, termination, battery, providers | "Monitor a shortlist of shops on the device"; "avoid continuous location uploads" | Platform limits in [section 9](#9-geolocation-technology-assessment) |
| Field trial and flags | Pilot the 50 m setting in malls on locked iOS and Android phones; "do not turn pilot settings on globally after a simulator pass"; flags scoped to market, retailer and plan | **Production-only** evidence; flags missing |

### C. Consent and preferences

| Topic | Approved rule | Status |
|---|---|---|
| Brand marketing consent, default off | R14; ask on the brand page or immediately after enrollment, switch off | Confirmed. Missing |
| Wording, version, channel, time | "Store wording version, time, brand and channel" | Confirmed. Wording itself needs legal review ([P06-D19](#p06-d19-consent-wording-and-eu-location-assessment)); a synthetic v0 is enough locally |
| Withdrawal | "Immediate withdrawal in settings"; marketing off never removes earned rights or transaction information | Confirmed |
| Brand mute, program mute | "Customers can mute one program or all marketing from a brand and continue earning and collecting" | Confirmed. Interpretation: brand mute and consent withdrawal are separate records with the same suppression effect; consent is the legal basis, mute is a preference that can be undone without a new consent |
| OS notification and location permissions | OS permission "still governs push delivery"; nearby needs location and notification permissions | Confirmed |
| Transactional versus marketing | R14 lists both classes | Confirmed; phase 05 notices are transactional only |
| Consent history and audit | Implied by storing version, time and withdrawal | Interpretation: append-only consent events, current state derived |
| Account replacement and sign-out | Not stated for devices | Engineering: a device token belongs to one signed-in account; sign-out or another sign-in detaches it ([section 10](#10-delivery-reliability-and-concurrency), scenario 12) |
| Deletion and retention | Deletion intake only (R23); retention waits for legal confirmation | Consent and delivery records fall under the same deferral ([P06-D18](#p06-d18-retention-of-location-delivery-and-consent-records)) |
| Withdrawal after scheduling | "Before dispatch recheck consent"; "Stop pending pushes after mute, freeze or expiry" ([notifications](../product/notifications.md)) | Confirmed |
| Merchant upgrade | "A merchant's upgrade should never change a customer's marketing preferences" | Confirmed |

No consent state is missing from the approved rules except a customer who **follows** a brand without being a member: see [P06-D05](#p06-d05-who-is-an-eligible-non-member).

### D. Reminders and notification rules

| Topic | Approved rule | Status |
|---|---|---|
| Inactivity | One timer per customer and program, restarted by a purchase at any participating shop; schedule only while the program is live; Basic "after 30 days", Growth and Platinum "choose the interval per program" | Confirmed; Growth bounds missing ([P06-D08](#p06-d08-inactivity-intervals)). Interpretation: a return or correction is not a purchase and does not restart it |
| Progress and near-completion | Growth audiences by progress; near-completion reminders; consent required (R14) | Confirmed; thresholds are the retailer's choice within the Growth feature (interpretation) |
| Nearby | Section B | Pilot |
| Collection reminder | After a reward is earned the next eligible nearby reminder becomes a collection reminder; stops at collection or expiry; marketing (R14) | Confirmed |
| Promotional campaigns | Platinum one-time offer pushes to brand-consented customers; cashier can attach the offer to the QR | Confirmed; offer authoring: [P06-D02](#p06-d02-offer-authoring) |
| Reward and pickup notices, receipts | Transactional, already implemented in-app (phase 05) | Accepted |
| Program dates, freeze, expiry, eligibility | Freeze blocks campaigns and nearby alerts; inactivity only inside the live program | Confirmed |
| Opening hours and sending hours | Basic during opening hours; Growth chooses days and hours within opening hours; Platinum also schedules campaigns | Confirmed; precedence with quiet hours: [P06-D09](#p06-d09-sending-hours-precedence) |
| Quiet hours | "Observe local quiet hours of 9 pm to 9 am" | Whose local time: [P06-D06](#p06-d06-whose-local-time) |
| Daily limits | Three marketing per shopper local day across retailers (labeled a **pilot ceiling**); one per brand per day | Confirmed; status kept as pilot default |
| Grouping, priority, rotation | Group eligible offers; prioritize opted-in loyalty memberships; within a priority rotate to the least recently shown brand, then proximity; reserve the third slot until later in the day for an underexposed brand; count a grouped notification once, record exposure for each brand; no retailer buys priority (answer 5) | "Later in the day" and "underexposed" undefined; per-brand slot under grouping unclear: [P06-D07](#p06-d07-grouping-and-slot-reservation) |
| Duplicates across branches | Timers across branches; a reservation unique per campaign, customer and window | Confirmed |
| Time zones and DST | Program zones are stored; customer zone is not | Engineering once [P06-D06](#p06-d06-whose-local-time) is answered |

**Scenarios the rules do not settle** (each mapped to a decision): a nearby alert at a shop that is open while the shopper's local time is 21:30 (P06-D06, P06-D09); two brands of one retailer in one grouped alert when one brand has already used its slot (P06-D07); a Growth retailer choosing a one-day inactivity interval (P06-D08); a non-member nearby who never interacted with the brand (P06-D05).

### E. Campaign management

| Topic | Approved rule | Status |
|---|---|---|
| Who creates | Cashiers have no campaign permissions (R1); managers draft programs, the owner publishes | Campaigns are not assigned: [P06-D04](#p06-d04-campaign-roles) |
| Plan eligibility | Promotional pushes for one-time offers: Platinum only; Growth: reminders and audiences by progress, last purchase or earned-but-uncollected | Confirmed |
| Audience | Opted-in brand followers at launch; eligible non-members only in the foreground | Confirmed; non-member definition P06-D05 |
| Scheduling, start and end | An offer's end date on or before the paid-through date (*Creating a loyalty program*) | Confirmed for offers; campaign windows follow the same check (interpretation) |
| Edits and cancellation | Not stated | Interpretation: editable until dispatch begins; a material edit returns to review if moderation applies; cancellation stops undelivered reservations, never recalls delivered ones |
| Downgrade, expiry, removal | "At renewal clamp future campaign radii, intervals and schedules to the new tier, disable incompatible campaigns"; freeze blocks campaigns; a removed shop leaves the audience | Confirmed |
| Audience changes before dispatch | Recheck before dispatch | Confirmed |
| Duplicate prevention | Unique `(campaign_id, customer_id, window_key)` ([data and API](../architecture/data-api.md)) | Confirmed |
| Multiple brands and branches | "Campaign calendar across brands" (Platinum, expanded catalog, future features) | Not launch scope: listed as future in the capability table |
| Moderation | A reviewer approves the first public shop profile and first offer; later edits screened (answer 7) | Campaign push copy is not named: [P06-D13](#p06-d13-campaign-and-offer-moderation) |
| Opt-out and mute | Consent, brand mute, program mute | Confirmed |

### F. Merchant reporting and attribution

| Topic | Approved rule | Status |
|---|---|---|
| Metrics per plan | Two tables differ: see [C1](#7-business-rule-conflicts-and-gaps) and [P06-D10](#p06-d10-report-metrics-per-plan) | Owner decision |
| First brand purchase | "Define a new customer in Platinum reports as a first recorded purchase for the relevant brand" | Edge cases: [P06-D11](#p06-d11-first-brand-purchase) |
| Campaign attribution | "Distinct first recorded brand purchasers tied to a campaign"; "track whether that person claims it at checkout"; "A claim is evidence of redemption, not proof of incremental sales" | Linking rule: [P06-D12](#p06-d12-campaign-attribution) |
| Multi-branch, cross-brand | "Keep spending, redemption and reporting scoped to the selected brand and program"; never expose cross-retailer activity | Confirmed |
| Returns after attribution, outage claims | Not stated for reports | P06-D11 |
| Synthetic activity | "Isolate synthetic records from billing, merchant reporting and customer notifications"; "Seed a synthetic account explicitly excluded from business reports" | Confirmed |
| Time zones | Business dates exist per shop | Interpretation: report days in each shop's zone; brand totals sum shop days |
| Privacy | Staff never see the customer's name or phone (D12); retailer exports only authorized fields | Confirmed: reports are aggregates |
| Role access | Not stated | Interpretation: owner all shops; manager own shops; cashier none (R1) |

**Measurement vocabulary** (from [notifications](../product/notifications.md), "measure sent, provider accepted, failed, opened where available, and verified redemption separately"):

| Event | Meaning | Measurable with the approved design? |
|---|---|---|
| Delivery attempt | Tornaki called the provider | Yes |
| Provider acceptance | The provider returned a message ID | Yes (FCM returns one; APNs returns an ID header) |
| Confirmed delivery | The device received it | **No** for FCM/APNs without client receipts; FCM delivery data exports are aggregate, not per message. Not promised |
| Opening | The customer opened the notification | Yes, when the app reports the tap; "where available" |
| Discovery interaction | The customer viewed a brand or offer in Discover | Yes in-app; optional, needs data-minimization review |
| Attributed purchase | A purchase linked by the rule in P06-D12 | Yes, from the ledger and redemptions |

No analytics store or new infrastructure is needed: reports are SQL over the ledger plus small daily aggregates (*Database and reporting* row; ClickHouse and Redshift stay deferred).

## 7. Business-rule conflicts and gaps

None is resolved here. Each is routed to a decision or recorded as a gap.

| ID | Conflict or gap | Where | Route |
|---|---|---|---|
| C1 | Report sets per plan differ: *Recommended plan features* (Basic: members, completions, rewards collected; Growth: adds repeat purchases and comparison by location; Platinum: adds new customers acquired and offers redeemed by campaign) versus *Expanded feature recommendations* (Basic: enrolled, completed, collected, expired, disputed; Growth: completion and collection rates, repeat visits, time to completion, location filters; Platinum: campaign-linked first purchases, reward cost, cost per attributed first purchase). The second table "includes future features" | Business flow lines in both sections | [P06-D10](#p06-d10-report-metrics-per-plan) |
| C2 | Platinum nearby audience: "eligible nearby app users, including people who have never purchased" versus R14 (brand consent required for nearby reminders) and [notifications](../product/notifications.md) ("At launch Platinum campaign pushes target opted-in brand followers") | *Notifications*; R14 | [P06-D05](#p06-d05-who-is-an-eligible-non-member) |
| C3 | Platinum "24 hours" and "every nearby visit" intervals versus one marketing notification per brand per day | *Notifications*; answer 5; prior answer 4 | Prior answer 4 already settles it: the brand's daily slot bounds every-visit. **No owner decision**; documented interpretation |
| C4 | Quiet hours 9 pm to 9 am versus sending inside shop opening hours (a shop open until 23:00 cannot send after 21:00) | *Who gets a Platinum campaign?*; plan table | [P06-D09](#p06-d09-sending-hours-precedence) |
| C5 | "Local" quiet hours and "shopper local day": no customer zone is stored | *Who gets a Platinum campaign?*; [notifications](../product/notifications.md) | [P06-D06](#p06-d06-whose-local-time) |
| C6 | The [notifications](../product/notifications.md) contract omits Basic's "inactivity after 30 days" and the Growth interval choice | Contract versus plan table | Contract update when phase 06 is authorized (business flow governs) |
| C7 | The delivery reservation key `(campaign_id, customer_id, window_key)` covers campaigns, not reminders | [data and API](../architecture/data-api.md) | Engineering: generalize to a source kind and ID in the phase 06 ADR |
| C8 | † Opening hours approved but never collected | *Creating a loyalty program* | [Section 19](#19-existing-defects-and-gaps-found); scope in P06-D01 |
| C9 | Consent prompt "immediately after enrollment": enrollment happens on the mobile-web claim page, possibly before the app is installed | *Consent and controls* | Interpretation: offer the switch on the claim result page and in the app; both write the same record with their channel |
| C10 | "A Platinum shop can promote" while plans are account-wide | *Notifications* | Interpretation: a shop of a Platinum retailer. No owner decision |

## 8. Proposed architecture

**Proposed.** No new service, broker, database or paid provider. Everything lives in the existing repository layout ([overview](../architecture/overview.md)).

### Modules

| Module | Responsibility | Location | Reuses | Depends on | Owns data | Transaction boundary | Tests |
|---|---|---|---|---|---|---|---|
| Messaging rules | Pure functions: consent state, eligibility, quiet hours, local day, caps, grouping, priority and rotation, timers, plan feature limits, DST | `packages/domain/src/messaging/`, `packages/domain/src/billing/plan-features.ts` | `entitlementsFor`, `effectiveEntitlement`, `Clock` | none | none | none (pure) | Unit, property-style tables, DST fixtures |
| Preferences | Consent grant and withdrawal, brand and program mutes, device registration and detachment, customer zone and language | `apps/api/src/preferences/` | idempotency, auth, audit writer | Messaging rules | `marketing_consent_events`, `marketing_preferences`, `customer_devices` | One per command | Integration, authorization, isolation |
| Discovery | Public and signed-in discovery, brand and shop pages | `apps/api/src/discovery/` | keyset pagination, i18n | shops, programs, offers, entitlements | none (reads) | Read-only | Integration with seeded density, query plans |
| Campaigns | Draft, schedule, cancel, review hand-off, offer authoring if P06-D02 | `apps/api/src/campaigns/` | permissions, MFA, moderation pattern, offers tables | Messaging rules, billing effective state | `campaigns`, `campaign_versions`, (`offers`) | One per command; scheduling validated against paid-through | Integration, authorization, downgrade |
| Message planner (worker) | Finds due reminders and campaign windows; writes reservations | `apps/worker/src/messaging.ts` | SKIP LOCKED loop pattern | Messaging rules | `message_reservations`, `reminder_timers`, `daily_exposure` | One short transaction per customer batch, rechecking state after locks | Integration with fake clock, races |
| Dispatcher (worker) | Sends reserved messages through the push port; records outcome | same | outbox delivery pattern, breaker | `PushProvider` | `delivery_attempts`, `customer_devices` (token state) | Reserve in tx 1; provider call outside any tx; record result in tx 2 | Integration with fake provider failure modes; OPS-01 |
| Reconciler (worker) | Ages out uncertain attempts, closes expired windows, cleans invalid tokens | same | dead-letter pattern | none | same tables | Short transactions | Integration |
| Push port | `PushProvider` interface; `FakePushProvider` with success, rejection, invalid token, timeout before and after acceptance, duplicate, quota | `packages/platform/src/push.ts` | [integrations](../architecture/integrations.md) fake rules | none | none | none | Unit |
| Proximity (pilot) | Accepts shop-level enter events behind a flag; applies 30-minute-outside and timer rules; never stores coordinates | `apps/api/src/proximity/` | flags, Messaging rules | Preferences | `proximity_visits` | One per event, unique per device event ID | Integration, late and duplicate events |
| Flags | Versioned flags by market, retailer and plan | `apps/api/src/flags/` or `packages/db` read helper | none | none | `feature_flags` | Read at command start and recheck at dispatch | Unit, integration |
| Reports | Scoped aggregate reads, attribution, synthetic exclusion, audited staff reads | `apps/api/src/reports/` | staff-read audit, pagination | ledger, redemptions, deliveries | `report_daily_*` aggregates (rebuildable) | Read-only; aggregates refreshed by worker in idempotent day batches | Integration, isolation, attribution fixtures |

### Data (proposed tables)

| Table | Key and invariant |
|---|---|
| `marketing_consent_events` | Append-only; customer, brand, granted or withdrawn, wording version, channel (`app`, `web`), time; audit-style update and delete refused |
| `marketing_preferences` | Current state per customer and brand (consented, brand muted) plus program mutes; derived from events in the same transaction |
| `customer_devices` | One row per installation: customer, opaque installation ID, push token (stored to send; never logged), platform, IANA zone, language, OS permission state, `detached_at`; unique active token |
| `shop_opening_hours` | Shop, weekday, local open and close times (overnight allowed), exceptions later |
| `feature_flags` | Flag, scope (market, retailer, plan), version, value, actor, time |
| `campaigns`, `campaign_versions` | Retailer, brand, shops, audience rule, window, state (`draft`, `in_review`, `scheduled`, `sending`, `completed`, `cancelled`, `disabled`), version per edit |
| `reminder_timers` | `(customer_id, program_id, kind)` primary key with last sent time: the cross-branch timer |
| `daily_exposure` | `(customer_id, local_date)` with marketing count; `(customer_id, local_date, brand_id)` unique for the brand slot |
| `message_reservations` | Unique `(source_kind, source_id, customer_id, window_key)` (generalizes C7); state `reserved`, `sent`, `uncertain`, `suppressed`, `expired`; reasons as codes |
| `delivery_attempts` | One per reservation and device; provider message ID; outcome |
| `proximity_visits` | Device event ID unique; customer, shop, entered at; no coordinates |
| `report_daily_shop` | Shop, local date, metric counts; rebuilt idempotently |

**Why not the `jobs` table.** It is unused today; every existing background effect is a worker loop over business rows or the outbox. Reservations already carry `run_at`-like due times and states, so a generic job row would duplicate state. Recommendation (engineering, ADR): keep the existing pattern; leave `jobs` for later use or remove it in a later migration.

**Geospatial query.** A B-tree on `(latitude, longitude)` for active, approved shops, a bounding box from the request point and radius, then an exact haversine distance in SQL. Hypothetical: 100,000 shops, a 1 km box returns tens of rows from an index range scan. PostGIS is not needed ([section 9](#9-geolocation-technology-assessment)). Engineering ADR, not an owner decision.

**Observability.** Structured logs with IDs only (no token, coordinate or phone), counters for reserved, sent, uncertain, suppressed by reason, invalid tokens and oldest due reservation; an alert hook matching the existing `outbox_dead_letter` notice.

**Authentication and authorization.** Reuse the session guard, `X-Tornaki-Account`, capabilities and MFA. Discovery may be public ([P06-D14](#p06-d14-discovery-visibility-and-public-access)); everything else needs a session.

## 9. Geolocation technology assessment

Current stack: Expo SDK 58.1.2, React Native 0.88.2, `expo-secure-store`, no location, notification, task-manager or navigation package; `app.json` has no permissions or plugins; the app runs in **Expo Go**; `expo prebuild` hung on the Windows host twice (December 16, deferred by decision 35). Facts below were checked against current documentation on December 23, 2026.

| Capability | Expo Go | Development build | Notes |
|---|---|---|---|
| Foreground location (`expo-location`) | **Works** | Works | Enough for Discover "nearby"; Android emulator can inject coordinates (`adb emu geo fix`, Maestro `setLocation`) |
| Background location and geofencing | **No** (needs a development build; [Expo Location docs](https://docs.expo.dev/versions/v58.0.0/sdk/location/)) | Yes, with `expo-task-manager`, a top-level task, foreground and background permission ("Always" on iOS), the iOS `location` background mode | Android: at most **100** active geofences per app; a terminated Android app is not restarted by a geofence event; background events arrive every couple of minutes on Android 8+ ([Android geofencing](https://developer.android.com/develop/sensors-and-location/location/geofencing)). iOS: about **20** monitored regions per app (vendor sources; confirm against Apple docs) |
| Remote push (`expo-notifications`) | **No** since SDK 53 ([Expo push FAQ](https://docs.expo.dev/push-notifications/faq/)) | Yes, with FCM credentials (Android) and APNs credentials (iOS) | Local notifications still work in Expo Go: useful for UI only, not delivery evidence |
| Android emulator | Foreground location, synthetic coordinates, local notifications | Geofence triggers with mock locations are possible but unreliable as evidence | Field behavior is **production-only** |
| iOS simulator | Deferred (decision 37 (c)) | Location simulation exists; push needs a paid account | Kept deferred |
| Physical devices | — | Required for push, background limits, battery, wrong-shop rates | Decision 56 keeps device testing deferred |

**Shortlist size.** A 20-region iOS limit means the device monitors only the nearest few eligible shops and refreshes the list on significant movement (business flow: "monitor a shortlist of shops on the device"). Proposed default: at most 15 regions on iOS and 60 on Android, leaving headroom. Engineering, verified in the pilot.

**Store and policy.** Google Play restricts background location to core user-benefiting features and disallows it solely for ads; Apple requires explicit in-app consent for marketing pushes (business flow, *Research and proposed launch pricing*). Background proximity for marketing is therefore the riskiest store item: production decision [P06-D17](#p06-d17-background-location-and-field-trial).

**Battery and privacy.** OS geofencing is low power compared with continuous updates; the design never uploads continuous location, only shop-level enter events (pilot) or a coarse point for a foreground query.

**Zero-cost verification.** Domain rules, the planner and dispatcher, the fake push provider, synthetic location events posted to the proximity API, foreground location on the emulator, and the UI all run locally. Real push, background events and battery do not.

**PostgreSQL.** PostGIS availability on Lightsail managed PostgreSQL is still unconfirmed (no AWS page lists Lightsail extensions; RDS documents PostGIS). The [technology register](../decisions/0001-technology-baseline.md#unresolved) already says not to depend on it until verified on the stage's database; the bounding-box fallback is sufficient for phase 06 discovery and the device shortlist. Enabling PostGIS locally would change the Compose image: not proposed.

**Minimum technical decisions before implementation:** P06-D03 (packages), and an ADR (engineering) for the geospatial approach, discovery caching, reservation schema and worker loops.

## 10. Delivery reliability and concurrency

**Principle.** Inside PostgreSQL, effects are exactly once: one reservation per source, customer and window; one exposure count per reservation; one timer advance. Outside, FCM and APNs offer **no idempotency key** that guarantees one display; collapse identifiers only replace a visible notification on the device and are not a guarantee. Therefore marketing sends are **at most once after an uncertain result**: a timeout after the request may have reached the provider is recorded `uncertain` and is not retried. Only a definitive pre-acceptance failure (connection refused, provider error saying nothing was accepted) is retried, a bounded number of times inside the window. This matches "Reconcile uncertain delivery without uncontrolled retries" ([notifications](../product/notifications.md)).

| # | Scenario | Required outcome | Existing protection | Transaction and lock or uniqueness | Retry | Reconciliation | Privacy | Deterministic test |
|---|---|---|---|---|---|---|---|---|
| 1 | Two branches of one program trigger together | One message; one timer advance | None (no messaging) | Lock `reminder_timers (customer, program, kind)` `FOR UPDATE` before reserving; unique reservation | Loser sees the timer and suppresses | — | Shop IDs only | Two planner transactions staged with a held lock; one reservation, one `suppressed: timer` |
| 2 | Mute just before dispatch | Nothing sent | — | Dispatcher locks the reservation, rereads preferences in the same transaction that marks it `sending` | None | Reservation `suppressed: muted` | — | Mute committed between reserve and dispatch with a held lock (MSG-01) |
| 3 | Consent withdrawn after scheduling | Nothing sent; earned rights kept | — | Same recheck; withdrawal locks the customer's preference row, so the dispatcher's read either precedes (sent) or follows (suppressed) | None | — | Consent event append-only | Withdrawal and dispatch in both orders |
| 4 | Subscription freezes during a campaign | Undelivered items stop | `effectiveEntitlement` | Dispatcher rereads effective entitlement after locking the campaign row `FOR SHARE`; freeze writes lock the subscription row | None | Campaign `disabled`; reservations `suppressed: frozen` | — | Freeze committed mid-batch; delivered count stops at the freeze |
| 5 | Purchase while inactivity reminder prepared | No inactivity reminder after a purchase | Ledger updates `program_progress` in the claim transaction | Planner and dispatcher reread the last earn time after locking the timer row; the claim updates the timer row in its transaction | None | `suppressed: purchased` | — | Claim staged between plan and dispatch |
| 6 | Reward earned while progress reminder queued | Progress reminder suppressed; collection reminder eligible later | `program_rewards` unique | Dispatcher rereads reward state | None | `suppressed: completed` | — | Reward earned between plan and dispatch |
| 7 | Two workers on one delivery | One provider call | SKIP LOCKED pattern | Lease the reservation with `FOR UPDATE SKIP LOCKED` and a `sending` state with lease expiry | Second worker skips | Expired lease → `uncertain`, not resent | — | Two worker loops on one reservation; one attempt row |
| 8 | Crash after committing the reservation | Durable; sent at most once | Outbox lease pattern | `reserved` → `sending` committed before the call | A `sending` row whose lease expired is marked `uncertain` | Report counts it as attempted-uncertain | — | Kill the worker process between commit and call (OPS-01) |
| 9 | Provider received, response lost | No second send | — | Attempt recorded `uncertain` | No retry | Optional provider lookup does not exist for FCM single sends: stay `uncertain` | No payload logged | Fake provider "timeout after acceptance"; one fake delivery observed |
| 10 | Retry after uncertain result | Not retried (marketing) | — | State machine forbids `uncertain` → `sending` | — | — | — | Assert the reconciler never re-enqueues |
| 11 | Token invalid or replaced | Stop using it; send to the current token | — | Provider "unregistered" marks `customer_devices.token_state = invalid` in tx 2; a new registration replaces the token on the same installation | No retry to an invalid token | Periodic cleanup of detached and invalid rows | Token never in logs or reports | Fake returns invalid token; next reservation uses the new one |
| 12 | Sign-out, then another customer on the device | Customer A's marketing never reaches B | Session sign-out (0005) | Sign-out and new sign-in detach the installation from A in their transaction; dispatcher joins only attached devices | — | — | Message copy names no customer data | Sign out A, sign in B, dispatch A's reservation: zero attempts |
| 13 | Several devices of one customer | One message logically; one exposure | — | Exposure counted per reservation, attempts per device | Per device | — | — | Two devices, one exposure count, two attempts |
| 14 | Campaign expires with retries pending | No send after the end | — | Dispatcher checks window end after locks | Stop | `expired` | — | Clock past end between retries |
| 15 | Several campaigns compete for the allowance | Three per local day, one per brand; priority and rotation | — | Lock `daily_exposure (customer, local_date)`; insert brand row unique; choose by priority inside the lock | Losers `suppressed: cap` or deferred to the reserved slot (P06-D07) | — | — | Four candidates for one customer; exactly three, distinct brands, order per rule |
| 16 | Location event late, repeated or out of order | One visit; no alert for stale events | — | Unique device event ID; ignore events older than a staleness bound or older than the last visit | Idempotent replay | — | No coordinates stored | Replay, reorder and delay synthetic events |
| 17 | Program or shop ineligible after an event | No message | Entitlements; program status | Dispatcher rereads program, shop and entitlement | None | `suppressed: ineligible` | — | Program closed between event and dispatch |

## 11. Security and privacy review

| Data | Proposal | Open legal or owner item |
|---|---|---|
| Precise location | Never stored. A foreground query sends a point used only for that query (rounded, for example to about 100 m, if the owner wants extra minimization); not logged | EU Article 3 location-monitoring assessment ([P06-D19](#p06-d19-consent-wording-and-eu-location-assessment)) |
| Approximate location | Not stored either | — |
| Proximity events (pilot) | Shop-level enter time only, for the 30-minute and timer rules; deleted after the longest timer need | Retention period ([P06-D18](#p06-d18-retention-of-location-delivery-and-consent-records)) |
| Push tokens | Stored because sending requires them; excluded from logs, audit details, reports and exports; detached on sign-out | — |
| Consent records | Append-only with version, channel, time | Retention and wording (P06-D18, P06-D19) |
| Interests | No interest profiling is approved; none proposed | — |
| Targeting | Rules evaluated server-side; merchants see counts, never recipient lists | Minimum audience size for displayed counts (engineering default, for example suppress counts below 5) |
| Notification content | No personal data beyond the brand and offer; transactional notices carry no promotion (R14) | — |
| Reports | Aggregates per brand and shop; staff reads audited; cross-retailer activity never exposed | — |
| Deletion | Intake only (R23); devices and preferences included in the future processing design | P06-D18 |
| Tenant isolation | Composite tenant keys; isolation tests for every new route | — |
| Provider credentials | Never in Git; secrets manager in production; fakes locally | — |
| Logs | IDs and reason codes only, consistent with the business flow's telemetry rule (no claim tokens, codes, phones or precise locations) | — |
| Public repository | No real data, tokens or keys; synthetic fixtures only | — |

**Can the approved behavior work without storing location history?** Yes. Foreground discovery needs only the request point. Nearby reminders need the shop a device entered and when, which is not a location history of the person. Consent does not resolve every legal requirement: EU representation, location-monitoring assessment and retention schedules remain legal items.

## 12. Performance and scalability

Workloads are **hypothetical** where no target exists; nothing here is measured.

| Volume (hypothetical) | Risk | Mitigation |
|---|---|---|
| 100,000 shops | Full scan of `shops` for discovery | B-tree on coordinates with partial predicate (active, approved); bounded radius and page size |
| 1 million customers, 10 active programs each | Planner scanning all progress rows every pass | Due-time indexes on `reminder_timers`; process in customer-ordered batches with SKIP LOCKED; never one query per customer per program |
| 10,000-recipient campaign (the business flow's baseline load scenario) | One giant transaction or lock contention on campaign row | Expand into reservations in pages of a few hundred per transaction; lock the campaign `FOR SHARE` only |
| Concurrent workers | Starving checkout | Existing bounded pools (worker 4 connections); separate loop budgets; campaigns never block checkout sweeps |
| Provider requests | Rate limits, quota | Breaker per provider ([0007](../decisions/0007-provider-failure-handling.md)); batch where the provider allows; backoff |
| Daily exposure writes | Hot row per customer and day | Small row, short lock; insert-on-conflict |
| Reports over years of ledger | Slow aggregate queries | Daily aggregates rebuilt idempotently; reports read aggregates; raw queries bounded by date range |
| Location events (pilot) | Write volume | Shop-level events only; unique event ID; short retention |
| N+1 | Per-recipient eligibility reads | Set-based eligibility queries per batch; query-count tests like phase 05 |
| Duplicate scheduling | Two planners | Unique reservation key |
| Historical growth | Delivery and attempt tables | Retention after legal decision; partition only on measured growth (deferred, [0001](../decisions/0001-technology-baseline.md#deferred)) |

## 13. User interface and experience

| Surface | Required screens (existing scope) | Existing reuse | Gaps |
|---|---|---|---|
| Customer app | Tab shell revealing Home, Discover, Wallet, Profile (design revision 01, phase 06 row); Discover nearby and manual area; brand and shop page with consent switch; offers; Preferences (brand consent, brand and program mute, notification and location permission explanations); grouped-alert list | `CustomerHome.tsx`, i18n, colors, the phase 05 operation and retry patterns | No navigation package (a tab bar can be hand-built with React Native views, or a navigation dependency needs approval under P06-D03); empty, loading, denied, unavailable and offline states to design per [screens](../ux/screens.md) |
| Customer web | Preferences on the account page; brand page and consent on the claim result page | Account page sections (decision 52) | — |
| Retailer web | Campaign list, editor, audience, schedule, status; opening hours in the shop form; reports with brand and shop filters; plan-gated controls (Range Slider behind the pilot flag, [UI patterns](../ux/ui-patterns.md)) | Dashboard shell, Search Select, keyset lists | Chart components (UI patterns: values must stay readable in Arabic) |
| Platform console | Campaign or offer review (P06-D13); flag management; delivery health counts | Moderation queue, support console | Flag UI may be a minimal list |

English and Arabic with full RTL, Western digits (decision 22), no unsupported background-location promise ([screens](../ux/screens.md)). Design gaps: Astra's package has Discover concepts but no campaign editor, report or preferences designs reviewed against these rules; a short design pass or implementation from the existing tokens and patterns is needed.

## 14. Testing and acceptance strategy

**No test implementation or suite execution is authorized by decision 56.** Proposed for the phase.

| Level | Content |
|---|---|
| Domain unit | Consent states, quiet hours across DST in Beirut and a DST zone, local-day boundaries, caps, grouping, rotation, timers, plan limits, attribution rules |
| PostgreSQL integration | Every command and sweep with the fake clock; staged races with held locks (the phase 05 technique); query counts and plans at volume |
| API authorization and isolation | Owner, manager, cashier, customer, platform roles; another retailer, brand and shop refused; customer A never reads B's preferences |
| Browser | Campaign authoring, review, reports, preferences, Arabic phone-sized |
| Mobile component | Discover states, preferences, permission explanations |
| Android emulator | Foreground location with injected coordinates, Discover, consent and mute journeys, local notification rendering only |
| Synthetic location and push | Posted proximity events; fake push provider with every failure mode |
| Worker recovery | Process killed between reservation commit and provider call (OPS-01) |

**Acceptance scenarios.**

- **MSG-01:** two branches of one program trigger at once; the customer mutes before dispatch. Expected: one timer advance, cap and brand slot unchanged by the suppressed message, nothing sent, reservation `suppressed: muted`. Verified at levels A and B.
- **OPS-01:** worker killed after the reservation commits and before the provider answers. Expected: after restart the reservation is `uncertain` (if the call may have left) or sent once (if it never left), never twice; bounded retries; dead-letter alert. Levels A and B.
- Frozen-subscription race (scenario 4), local quiet hours (P06-D06), grouped alerts (P06-D07), failure recovery (scenarios 7 to 11), first-brand-purchase attribution (P06-D11, P06-D12), synthetic exclusion (non-synthetic disposable retailer beside a synthetic one).

**Where each can be verified.**

| Class | Items |
|---|---|
| A. Locally at zero cost | All domain, integration, isolation, race, recovery, attribution and synthetic-exclusion tests; fake push; synthetic location events; browser journeys |
| B. Existing GitHub CI | The same suites in the five existing jobs (no workflow change needed) |
| C. Android emulator | Discover with injected coordinates, preferences, consent, local notification rendering, Arabic |
| D. Native development build | Real `expo-notifications` token registration, background task registration, geofence wiring |
| E. Physical Android or iPhone | Push delivery, background geofencing in malls, missed, late and wrong-shop rates, battery, permission flows; iOS stays deferred |
| F. Real providers or production | FCM and APNs live, provider acceptance rates, store review, load with a 10,000-recipient campaign, production time-zone data |

## 15. Cost and external dependencies

Checked December 23, 2026. Nothing registered, activated or purchased.

| Dependency | Required for | Exists? | Local substitute | Free option | Registration or billing | Limitations | Owner approval when |
|---|---|---|---|---|---|---|---|
| Push: FCM | Android push | No | Fake provider | FCM has no cost ([Firebase](https://firebase.google.com/products/cloud-messaging)) | Google account and Firebase project; no billing for FCM | Needs a development build; no exactly-once | Before a development build (P06-D16) |
| Push: APNs | iOS push | No | Fake | Service free | Apple Developer Program, about $99 a year (third-party sources; confirm with Apple) | iOS deferred | Before iOS device work |
| Expo push service | Optional relay | No | Fake | Free | Expo account | Adds a third party | Engineering choice at P06-D16; direct FCM/APNs avoids it |
| Development build | Push, background location | No | Expo Go for foreground | EAS free plan (15 Android and 15 iOS builds a month, low priority; [Expo pricing](https://expo.dev/pricing)) or a local Gradle build | Expo account for EAS; none for local | `expo prebuild` hung on the Windows host | P06-D16 |
| Signing | Store or device builds | No | Debug keystore | Android debug signing free | Play Console $25 one-time (business flow) | — | Before store release (phase 07/08) |
| Maps and geocoding (Amazon Location) | Map tiles, address search | No | Manual coordinates and list view | Trial credits only ([AWS](https://aws.amazon.com/location/pricing/)) | AWS account with billing | Storage rights for geocodes unpriced | P06-D01 (excluded), P06-D20 |
| Device location services | Foreground and geofencing | OS built-in | Emulator injection | Free | None | Platform limits ([section 9](#9-geolocation-technology-assessment)) | — |
| Analytics service | Not required | No | SQL reports | — | — | Not proposed | — |
| Native SDKs | `expo-location`, `expo-notifications`, `expo-task-manager` | No | — | Open source | None | Need Expo SDK 58 compatible versions | P06-D03 |
| PostGIS | Not required | No | B-tree bounding box | Free extension | None | Unverified on Lightsail | Engineering ADR |

**Verdict:** phase 06 local development needs **no expenditure**.

## 16. Production-only requirements

These stay pending until observed (copied into the [release readiness](release-readiness.md) checklist as one row, not closed by anything here): real FCM and APNs delivery with invalid-token cleanup observed; a development build and store-compliant permission texts; background geofencing field trial at 50 m on locked phones with missed, late and wrong-shop rates; battery observation; per-market and per-retailer flag rollout evidence; consent wording legal review; retention schedules for consent, delivery and proximity records; EU location assessment; the 10,000-recipient campaign load test alongside 10 QR per second; production time-zone database check for quiet hours; Amazon Location pricing if maps are adopted.

## 17. Owner decision register

Only genuine unresolved rules. Clearly approved items are not asked again. Routine engineering choices are listed at the end.

**Classes:** A before authorizing phase 06; B before a specific step; C before the device pilot; D before production; E safely deferrable.

### P06-D01. Phase packaging and local scope

- **Class:** A.
- **Existing requirement:** brief: foreground discovery, consent and preferences, reminder scheduler, campaign targeting, provider retry, invalid-token cleanup, staged flags, "pilot-only background geofencing adapter", merchant metrics. Handover known issues assign map search, invitation QR and mobile invitation screens to phase 06 without an owner decision. Opening hours are approved but unbuilt.
- **Ambiguity:** whether phase 06 is one phase with checkpoints; what the geofencing adapter means without native builds; whether opening-hours capture (a phase 02 surface), map search and invitation screens are in scope.
- **References:** [brief](phases/06-campaigns.md); [handover known issues](handover.md#known-issues-and-deferred-checks); business flow *Creating a loyalty program*.
- **Example:** a retailer cannot set "send only while my shop is open" if the shop has no hours.
- **Options:** (a) one phase, nine checkpoints ([section 18](#18-proposed-implementation-sequence)), each pushed and CI-verified for independent review; geofencing = port plus fake plus server rules, no native module; include opening hours; exclude maps and invitation screens. (b) Several separately authorized work packages. (c) (a) plus maps.
- **Advantages and disadvantages:** (a) keeps the approved roadmap and allows review at each checkpoint, but is a large phase; (b) gives tighter control at the cost of more owner decisions and re-reading; (c) needs an AWS account (cost).
- **Recommended:** (a).
- **Technical impact:** one ADR, a few migrations at checkpoints. **Business:** launch paths complete; background stays pilot. **Cost:** none. **Privacy:** none beyond the design. **Blocks:** authorization. **Deferrable:** no.

### P06-D02. Offer authoring

- **Class:** A.
- **Existing requirement:** Platinum "one-time promotion" by push, attachable at checkout; decision 41, D1 kept offers as synthetic fixtures and placed authoring nowhere; the First-purchase offer template is proposed for phase 06 (decision 41 (d) kept it proposed).
- **Ambiguity:** whether retailers can create offers in phase 06.
- **References:** [phase 04 readiness D1](phase-04-readiness.md); [templates](loyalty-templates.md#11-first-purchase-offer).
- **Example:** a Platinum café wants to push "free croissant for the first 30 customers this week"; without authoring only a synthetic offer exists.
- **Options:** (a) owner offer authoring (title, value, cap, branch allocation, dates, earns-loyalty, receipt rule) on the existing tables, Platinum only, plus campaign pushes; First-purchase template stays separate. (b) (a) plus the First-purchase offer template. (c) No authoring; campaigns are reminders only.
- **Advantages and disadvantages:** (a) makes campaigns meaningful with reuse of phase 04 checkout; (b) adds unresolved template questions (meaning of qualifying, returns); (c) leaves Platinum campaigns empty.
- **Recommended:** (a). **Technical:** offers API, moderation hook. **Business:** Platinum value. **Cost:** none. **Privacy:** none. **Blocks:** authorization (scope). **Deferrable:** template part yes.

### P06-D03. Mobile dependencies for phase 06

- **Class:** A.
- **Existing requirement:** new technologies need approval ([0001](../decisions/0001-technology-baseline.md)); decision 35 deferred prebuild to the first authorized development build.
- **Ambiguity:** which packages may be added for local work.
- **Example:** Discover needs the phone's position; push needs a token that Expo Go cannot provide.
- **Options:** (a) `expo-location` (foreground only) now; `expo-notifications` and `expo-task-manager` and a development build deferred to P06-D16; tab bar built without a navigation library. (b) (a) plus a navigation library (for example React Navigation). (c) All packages now, unused until a build.
- **Advantages and disadvantages:** (a) minimal and verifiable in Expo Go; (b) easier navigation code, one more dependency to maintain; (c) adds untested native config.
- **Recommended:** (a), with (b) acceptable if the owner prefers a standard navigator.
- **Technical:** lockfile change at the checkpoint. **Business:** none. **Cost:** none. **Privacy:** location permission text. **Blocks:** Discover in the app. **Deferrable:** no.

### P06-D04. Campaign roles

- **Class:** A.
- **Existing requirement:** cashiers have no campaign permissions; managers draft programs, the owner publishes with MFA.
- **Ambiguity:** who drafts and who schedules campaigns and offers.
- **Example:** a Hamra branch manager wants to remind lapsed members; may they send it?
- **Options:** (a) managers draft for their shops, owner schedules with MFA (mirrors programs). (b) Owner only. (c) Managers schedule for their shops.
- **Recommended:** (a). **Technical:** two capabilities. **Business:** consistent with programs. **Cost:** none. **Privacy:** none. **Blocks:** campaign API. **Deferrable:** no.

### P06-D05. Who is an eligible non-member

- **Class:** B (before audience targeting).
- **Existing requirement:** Platinum reaches "eligible nearby app users, including people who have never purchased"; R14 requires brand consent for nearby and campaign messages; consent is asked "on the brand page or immediately after enrollment".
- **Ambiguity:** conflict C2; whether "follow" is a separate state.
- **Example:** Rana has never bought from Olive Crumb but switched on its marketing on the brand page. Is she reachable? Is Karim, who only installed the app?
- **Options:** (a) eligible non-member = brand marketing consent without membership; "follow" is the consent switch. (b) Separate follow and consent. (c) Any app user (conflicts with R14).
- **Recommended:** (a). Karim sees offers only in Discover. **Technical:** one state. **Business:** smaller but lawful audience. **Cost:** none. **Privacy:** strongest. **Blocks:** targeting. **Deferrable:** until that step.
- **Answered by owner decision 61 (D7, D8): option (a)**, revision R29 ([section 24](#24-decision-61-addendum)).

### P06-D06. Whose local time

- **Class:** B (before quiet hours and caps).
- **Existing requirement:** "local quiet hours of 9 pm to 9 am"; "three per shopper local day".
- **Ambiguity:** shopper's zone or shop's zone; no customer zone stored.
- **Example:** a Beirut shopper travelling in Dubai at 21:30 Dubai (20:30 Beirut).
- **Options:** (a) the shopper's device zone reported at registration, falling back to the shop's zone; (b) always the shop's zone; (c) the market zone.
- **Recommended:** (a). **Technical:** zone column on devices. **Business:** respects the person. **Cost:** none. **Privacy:** a zone is coarse. **Blocks:** quiet-hour logic. **Deferrable:** until that step.

### P06-D07. Grouping and slot reservation

- **Class:** B (before the dispatcher's priority logic).
- **Existing requirement:** answer 5: count grouped notifications once, record exposure for every included brand; one per brand per day; reserve the third slot until later in the day for an underexposed brand.
- **Ambiguity:** whether a grouped alert consumes each included brand's daily slot; what "later in the day" and "underexposed" mean.
- **Example:** at 12:00 two brands qualify and are grouped; at 15:00 one of them qualifies again.
- **Options:** (a) grouped alert counts once toward three and consumes each included brand's slot; third slot held until 17:00 local for a brand not shown to this customer in the last 7 days, released to any eligible brand after that. (b) Grouped alert consumes only the 3/day count. (c) No reservation.
- **Recommended:** (a), times as pilot defaults. **Technical:** priority function. **Business:** fairness rule as approved. **Cost:** none. **Privacy:** exposure history kept briefly. **Blocks:** dispatcher. **Deferrable:** until that step.

### P06-D08. Inactivity intervals

- **Class:** B.
- **Existing requirement:** Basic after 30 days; Growth and Platinum choose the interval per program.
- **Ambiguity:** bounds; whether Basic's 30 days counts from the last purchase in that program.
- **Example:** a Growth bakery picks 1 day.
- **Options:** (a) from the last purchase in the program; Growth choices 7, 14, 30, 60 days; one inactivity reminder per inactive period. (b) Free number of days 7 to 90. (c) Repeat every interval.
- **Recommended:** (a). **Blocks:** reminder step. **Deferrable:** until then.

### P06-D09. Sending-hours precedence

- **Class:** B.
- **Existing requirement:** opening hours (Basic), retailer windows inside opening hours (Growth), quiet hours 9 pm to 9 am, Platinum campaign schedules.
- **Ambiguity:** conflict C4; may a Platinum campaign be delivered while the shop is closed?
- **Example:** a shop open 10:00 to 23:00 schedules a campaign at 22:00.
- **Options:** (a) all limits apply: a message is sent only inside opening hours (and the retailer window) and outside the shopper's quiet hours; a campaign may target any time but is delivered inside those limits or not at all within its window. (b) Campaigns ignore opening hours.
- **Recommended:** (a). **Blocks:** scheduler. **Deferrable:** until then.

### P06-D10. Report metrics per plan

- **Class:** B (before reports).
- **Existing requirement:** conflict C1.
- **Options:** (a) launch with the *Recommended plan features* sets plus expired and disputed for Basic (data exists); keep the expanded catalog's rates and costs as later. (b) Implement the expanded table now. (c) Plan table only.
- **Example:** may a Basic retailer see "rewards expired"?
- **Recommended:** (a). **Cost:** none. **Blocks:** reports. **Deferrable:** until then.

### P06-D11. First brand purchase

- **Class:** B.
- **Existing requirement:** "a first recorded purchase for the relevant brand".
- **Ambiguity:** fully returned first purchases; outage-claim purchases; manager corrections; a retailer with several brands.
- **Example:** Ali's first Cedar Cup purchase is returned the next day; he buys again a week later.
- **Options:** (a) first credited purchase (sale or approved outage claim) per customer and brand, ever; a later full return keeps it counted but flagged "returned" in reports; brands counted separately. (b) The first purchase not fully returned. (c) Sales only, excluding outage claims.
- **Recommended:** (a): stable, auditable, never rewritten. **Blocks:** attribution. **Deferrable:** until then.

### P06-D12. Campaign attribution

- **Class:** B.
- **Existing requirement:** "campaign-linked first purchases"; "track whether that person claims it at checkout"; a claim is evidence of redemption, not proof of incremental sales.
- **Ambiguity:** whether a purchase without redeeming the campaign's offer can be attributed (for example within N days of a push).
- **Example:** Maya gets a push on Monday and buys on Wednesday without the offer.
- **Options:** (a) redemption-linked only: a first brand purchase that redeems the campaign's offer. (b) Also a first brand purchase within 7 days of a delivered push, labeled "after notification". (c) Opened-push window.
- **Recommended:** (a), optionally showing (b) as a separate, clearly labeled count. **Blocks:** reports. **Deferrable:** until then.

### P06-D13. Campaign and offer moderation

- **Class:** B.
- **Existing requirement:** a reviewer approves the first public shop profile and first offer; later edits screened automatically, with human review when flagged.
- **Ambiguity:** no automated screening exists; campaign copy not named.
- **Options:** (a) every offer and campaign copy reviewed by a platform moderator until automated screening exists. (b) First per brand only. (c) No review of campaign copy.
- **Recommended:** (a) for the pilot. **Business:** staff time. **Blocks:** campaign scheduling. **Deferrable:** until then.

### P06-D14. Discovery visibility and public access

- **Class:** B.
- **Existing requirement:** discovery shows participating shops; freeze blocks campaigns and nearby alerts; `GET /v1/discovery` listed as public.
- **Ambiguity:** frozen or ended retailers; signed-out use.
- **Example:** a frozen retailer's shop near the shopper.
- **Options:** (a) discovery is public and lists active, approved shops of retailers whose benefits are active; frozen or ended retailers are hidden (members still see their wallet). (b) Show frozen shops labeled "not earning now". (c) Signed-in only.
- **Recommended:** (a). **Privacy:** the query point is not stored. **Blocks:** discovery. **Deferrable:** until then.

### P06-D15. Marketing channels

- **Class:** B.
- **Existing requirement:** push for app alerts; WhatsApp for verification; SES for transactional email; consent stores a channel.
- **Ambiguity:** whether marketing uses an in-app list, email or WhatsApp.
- **Options:** (a) push plus an in-app marketing list (the grouped alert "opens the list of eligible updates"); no WhatsApp or email marketing. (b) Add email. (c) Add WhatsApp (costly, tier-bound).
- **Recommended:** (a). **Cost:** none. **Blocks:** preferences model. **Deferrable:** until then.
- **Answered by owner decision 61 (D9, D10): option (a)**, revision R30 ([section 24](#24-decision-61-addendum)).

### P06-D16. First development build and push credentials

- **Class:** C.
- **Existing requirement:** decision 35 (prebuild and splash with the first authorized development build); push requires a build.
- **Options:** (a) Android-only development build via EAS free plan, a free Firebase project, no iOS; (b) local Gradle build on a non-Windows host; (c) defer to phase 08.
- **Recommended:** (a) when the owner authorizes device work. **Cost:** zero for Android; iOS needs the Apple membership. **Blocks:** push and geofence device evidence. **Deferrable:** yes, beyond phase 06.

### P06-D17. Background location and field trial

- **Class:** C.
- **Existing requirement:** pilot in one retail area on locked phones; measure missed, late, wrong-shop alerts; store policies.
- **Ambiguity:** devices, mall, cohort, thresholds, which markets (design open decision "which markets may run proximity pilots").
- **Recommended:** decide with the pilot plan; no background prompt at launch. **Deferrable:** yes.

### P06-D18. Retention of location, delivery and consent records

- **Class:** D. Legal periods; proposals: proximity visits deleted after the longest timer need; delivery records after reporting needs; consent history kept for the relationship plus a legal period. Nothing is deleted until confirmed. **Deferrable to production.**

### P06-D19. Consent wording and EU location assessment

- **Class:** D. Legal wording in English and Arabic; Article 3 assessment of location monitoring (launch answer 8). Synthetic wording v0 locally. **Deferrable to production.**

### P06-D20. Production push and maps providers

- **Class:** D. Qualify FCM/APNs live; decide whether Amazon Location is needed at launch and price it. **Deferrable to production.**

### P06-D21. Incrementality measurement

- **Class:** E. Holdout tests ("a later holdout test can estimate additional purchases"). Not launch scope.

### P06-D22. Flagging unusual issuing patterns

- **Class:** E. The handover places it in "phase 06 reports or an owner decision"; the brief does not name it. Recommended: keep out of phase 06 unless the owner adds it.

**Decisions required immediately (class A):** P06-D01 to P06-D04. **Can wait:** B until their step, C until the device pilot, D until production, E indefinitely.

**Recommended interpretations (not decisions, the owner may correct):** brand mute and consent withdrawal are separate records with the same effect; every-visit is bounded by the brand slot (C3); "Platinum shop" means a shop of a Platinum retailer (C10); consent offered on the claim result page and in the app (C9); campaigns editable until dispatch and cancellable without recalling delivered messages; a return is not a purchase for inactivity; report days in each shop's zone.

**Routine engineering choices (ADR, not owner decisions):** bounding-box geospatial query; no edge caching of discovery until a CDN exists; reservation and attempt schema; worker loops instead of the unused `jobs` table; token cleanup cadence; shortlist sizes; DST arithmetic; aggregate tables; flag storage; minimum count suppression in reports.

## 18. Proposed implementation sequence

**Proposed.** One coordinated phase with nine internal checkpoints, each pushed with green CI for independent review (P06-D01 (a)). Phases 07 and 08 untouched.

| # | Objective | Prerequisites | Modules and files | Database | Acceptance | Tests | Decisions | Evidence |
|---|---|---|---|---|---|---|---|---|
| 1 | ADR 0022, contracts updated | Authorization | `docs/decisions/0022-*.md`, [notifications](../product/notifications.md), [data and API](../architecture/data-api.md) | none | Reviewed design | — | A class | ADR commit |
| 2 | Foundations: plan features, flags, opening hours, customer devices and zone, consent and preference schema | 1 | domain `messaging/`, `plan-features.ts`, migration 0015 | New tables; opening hours | Upgrade from 0014 with data; guards | Schema integration, unit | D03, D06, D15 | CI run |
| 3 | Preferences API and screens | 2 | `apps/api/src/preferences`, app Preferences, web account | — | Consent grant and withdraw, mutes, device attach and detach, isolation | Integration, browser, component, emulator | D05 | CI, emulator screenshots |
| 4 | Discovery | 2 | `apps/api/src/discovery`, app Discover, tab shell | Coordinate index | Nearby and manual area, visibility rules, plans | Integration with density, plans, emulator with injected coordinates | D14, D03 | CI, query plans |
| 5 | Messaging engine and fake push | 2, 3 | worker `messaging.ts`, `packages/platform/src/push.ts` | reservations, attempts, timers, exposure | MSG-01, OPS-01, scenarios 1 to 17 | Staged races, crash test | D06, D07, D09 | CI |
| 6 | Reminders | 5 | planner rules | — | Inactivity, progress, near-completion, collection nudge under caps | Integration with fake clock, DST | D08 | CI |
| 7 | Campaigns and offer authoring | 5 | `apps/api/src/campaigns`, dashboard, console review | campaigns, versions | Draft, review, schedule, cancel, freeze, downgrade clamp | Integration, browser, authorization | D02, D04, D13 | CI |
| 8 | Proximity pilot adapter (fake only, flagged off) | 5 | `apps/api/src/proximity`, device shortlist logic | proximity visits | Every-visit, 30 minutes outside, late and duplicate events | Integration with synthetic events | D01 | CI |
| 9 | Reports and attribution; phase acceptance | 6, 7 | `apps/api/src/reports`, dashboard reports | aggregates | Plan-gated metrics, first-brand-purchase attribution, synthetic exclusion, isolation; demonstration | Integration, browser, Arabic | D10, D11, D12 | CI, status evidence, handover |

## 19. Existing defects and gaps found

No defect was corrected (decision 56).

| Item | Evidence | Severity | Impact | Route |
|---|---|---|---|---|
| Shop weekly opening hours never collected | Business flow *Creating a loyalty program*: "Collect the shop's time zone and weekly opening hours during location setup"; `shops` has `time_zone` only (0001, 0004); no `opening` reference in shop code | Medium for phase 06 (sending hours); none for accepted features | Basic and Growth sending-hour rules cannot run | Build in checkpoint 2 if P06-D01 (a) |
| No customer time zone or language stored | `users` has `display_name`, `status`, `is_synthetic` only | Medium for phase 06 | Quiet hours and the local day cannot be evaluated; message language unknown | Checkpoint 2 with P06-D06 |
| Plan-tier features not encoded | `plans` has prices only; no `plan_features` table despite [data and API](../architecture/data-api.md) listing one | Low until phase 06 | Radii, intervals and report gates have no source | Checkpoint 2 |
| `jobs` table unused | No query reads or writes it | Informational | None; documentation says "durable PostgreSQL queue" while the worker uses loops and the outbox | ADR note in checkpoint 1 |
| Stale status in `README.md` and the template matrix | README showed phase 05 "Not started"; the matrix showed collection "Not implemented" | Low (documentation) | Misleading summaries | **Corrected in this documentation change** (decision 56, D4) |

None blocks authorization.

## 20. Readiness verdict

1. **Entry conditions:** met; the consent system is correctly phase 06 scope.
2. **Architecture:** suitable without new infrastructure; PostGIS, brokers and analytics stores are not needed.
3. **Zero expenditure:** yes for all local work; devices and real push are later decisions.
4. **Before authorization:** P06-D01 to P06-D04.
5. **Blocking defects:** none; two earlier-phase data gaps are built inside the phase.
6. **Production:** every phase 05 and earlier blocker stays open; phase 06 adds the production-only items in [section 16](#16-production-only-requirements).

**Phase 06 implementation is not authorized** (decision 56, D8).

## 21. Decision 57 addendum

Added December 23, 2026 under owner decision 57 (checkpoint 1). Sections 1 to 20 above are unchanged.

**Approved** (decision 57):

| Item | Answer |
|---|---|
| D1 | This review accepted, subject to P06-R01 to P06-R04 |
| D2, D3 (P06-D01) | Option A. One phase of nine independently reviewed checkpoints. Opening-hours capture is in scope. Background geofencing is limited to a future flagged adapter, a fake and server rules. Map search and invitation screens are deferred. No real background tracking |
| D4 (P06-D02) | Option A. Platinum offer authoring on the phase 04 offer and redemption infrastructure. The first-purchase template stays deferred |
| D5 (P06-D03) | Option A. `expo-location` for future foreground discovery, not installed in checkpoint 1. `expo-notifications`, `expo-task-manager` and native builds deferred. No navigation framework, paid mapping service or PostGIS |
| D6 (P06-D04) | Option A. Cashiers have no campaign power; managers draft within their shops; owners draft and, with MFA, schedule or publish; moderation grants no publishing authority. Recorded as business-flow revision R25 |
| D7 | R14 and the foreground-discovery versus marketing distinction preserved |
| D8 | P06-R01 to P06-R04 resolved in [0022](../decisions/0022-discovery-campaigns-and-reporting.md), sections 5 to 8 |
| D9 | The broken `data-api.md#paged-lists` anchor corrected (a `Paged lists` heading) |
| D10, D13 | Zero expenditure, the stack, privacy and device-testing restrictions preserved. Every other decision stays pending. Phases 07 and 08 are not authorized |
| D11, D12 | Checkpoint 1 only. Checkpoint 2 needs independent review and owner approval |

**Corrections to this review's proposals** (in 0022, proposed):

- Section 8's reservation states omitted the `sending` state used in section 10. They are replaced by three state machines: reservation, dispatch and attempt ([0022, section 7](../decisions/0022-discovery-campaigns-and-reporting.md#7-state-machines-p06-r03)).
- Section 10's dispatch recheck locked only the reservation or campaign. It is replaced by the customer anchor and a full lock order ([0022, section 6](../decisions/0022-discovery-campaigns-and-reporting.md#6-concurrency-and-the-dispatch-commit-point-p06-r02)).
- Section 14's MSG-01 expected a timer advance for a suppressed message. A suppressed or withheld notification advances no timer ([0022, 7.7](../decisions/0022-discovery-campaigns-and-reporting.md#77-reminder-timers)).
- Customer zones are no longer a device column only ([0022, section 8](../decisions/0022-discovery-campaigns-and-reporting.md#8-time-zones-and-several-devices-p06-r04)).

**C2 is resolved without an owner decision.** Audience eligibility (whom a plan may address) and permission to send (brand consent, R14) are separate, and both are required ([notifications](../product/notifications.md#eligibility-matrix-decision-57)). P06-D05 keeps only the follow-versus-consent question and the exact non-member bounds.

**New questions** found while writing 0022. Both are class B:

- **P06-D23. Campaigns after a freeze ends inside their window.**
  - *Question:* do frozen runs resume, and what happens to the reservations suppressed during the freeze?
  - *Example:* a Platinum café's week-long campaign; the retailer is frozen on Tuesday and pays on Wednesday.
  - *Options:* (a) suppressed reservations stay suppressed and later runs proceed (no catch-up burst); (b) pending reservations are deferred during the freeze and resume; (c) the campaign is disabled and must be scheduled again.
  - *Recommended:* (a). Needed before checkpoint 7.
- **P06-D24. Campaign and offer copy languages.**
  - *Question:* must a retailer supply both English and Arabic copy, and what does a customer whose language is missing see?
  - *Options:* (a) both required before scheduling; (b) at least one, with the other language falling back to it; (c) the brand's market language only.
  - *Recommended:* (a) for the pilot markets. Needed before checkpoint 7.

**Decisions needed before each checkpoint:** [0022, section 16](../decisions/0022-discovery-campaigns-and-reporting.md#16-implementation-sequence). None is mandatory before checkpoint 2. P06-D08 is needed only if the Growth and Platinum inactivity choices are seeded then.

## 22. Decision 58 addendum

Added December 23, 2026 under owner decision 58, the checkpoint 1 corrective pass. Sections 1 to 21 above are unchanged.

- **Approved:**
  - P06-01 to P06-04 are corrected in [0022](../decisions/0022-discovery-campaigns-and-reporting.md#21-decision-58-corrections-and-consistency-matrix), together with the delivery-accounting principles ([notifications](../product/notifications.md#delivery-accounting-decision-58)).
  - Feature-flag administration by an explicit platform-administrator capability, with MFA, a reason and immutable history (P06-05, business-flow revision R26).
- **Still pending:** this register is unchanged. P06-D23, P06-D24 and every other open decision stay pending (D8). No new owner question was found.
- **P06-D06 refined, not answered.** The exposure-day invariants hold under every option: days never overlap, none is shorter than 23 hours, and an open day keeps its zone ([0022, 8.4](../decisions/0022-discovery-campaigns-and-reporting.md#84-exposure-day-transitions-p06-04)). The decision is still needed before checkpoint 5, not before checkpoint 2.
- **Checkpoint 2:** no owner decision is mandatory ([0022, 16.1](../decisions/0022-discovery-campaigns-and-reporting.md#161-checkpoint-2-prerequisite-review-decision-58)). It still needs independent acceptance of checkpoint 1 and the owner's authorization.

## 23. Decision 59 addendum

Owner decision 59 (December 23, 2026) accepted [ADR 0022](../decisions/0022-discovery-campaigns-and-reporting.md#22-decision-59-acceptance-and-time-zone-refinements) with the time-zone refinements, closed checkpoint 1 and authorized checkpoint 2. For this register: **P06-D06 is answered** (option (a), automatic device-based zones; the multiple-device question by D8, the receiving-device allowance check of [0022, 8.5](../decisions/0022-discovery-campaigns-and-reporting.md#85-three-coordinated-allowance-checks-p06-tz01-decision-59)); business-flow revision R27 records it. Every other decision of the register and its addenda stays pending (D18). The gating of section 16 of 0022 is unchanged: P06-D05 and P06-D15 before checkpoint 3. This review is otherwise kept unchanged as the historical record.

## 24. Decision 61 addendum

Owner decision 61 (December 23, 2026) accepted and closed checkpoint 2 and authorized checkpoint 3. For this register: **P06-D05 is answered** (option (a): explicitly opting into a brand's marketing is following it, with no separate follow state and no membership or purchase needed; nothing else grants consent; revision R29) and **P06-D15 is answered** (option (a): push and the in-app updates list only, no email, WhatsApp or SMS marketing, transactional communications separate; revision R30). Durable recovery of unconfirmed flag changes and opening-hours saves is a production requirement (D6). Every other decision of the register and its addenda stays pending; before checkpoint 4 the gating of [0022, section 16](../decisions/0022-discovery-campaigns-and-reporting.md#16-implementation-sequence) asks for P06-D14 (discovery without signing in). This review is otherwise kept unchanged as the historical record.

## 25. Decision 70 addendum

Recorded December 28, 2026 under owner decision 70, D12.

- **P06-D24 keeps its meaning:** the languages of a retailer's campaign and offer copy, needed before checkpoint 7. Decision 69 had named it by mistake for the question below.
- **Open, not decided: which language a message uses when one customer has several phones in different languages.** Each phone reports its own language, and the customer's messaging profile holds the last one reported ([data and API](../architecture/data-api.md)). *Example:* a customer keeps the phone in Arabic and a tablet in English; opening the tablet makes English the stored language of every later message. *Possible answers:* the last report, as today; the receiving device's own language; a choice in the preferences. For the messaging engine, before checkpoint 5. Nothing is sent today, and decision 70 changes nothing about it: the app only stops reporting a language it merely guesses.
