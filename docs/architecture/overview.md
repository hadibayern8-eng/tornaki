# Runtime architecture

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Use TypeScript for React Native mobile, Next.js web and NestJS API/worker. Native Swift/Kotlin modules are limited to device capabilities that require them. SQL migrations and managed PostgreSQL own the durable business state. The static landing page, retailer dashboard and internal administration web app use S3/CloudFront; the web claim screen shares the shopper identity. Keep public discovery media separate from private verification files.

| Project path | Responsibility | Status |
|---|---|---|
| apps/api | REST /v1, authorization, validation, transactional commands | Created in phase 00 |
| apps/worker | Outbox delivery, schedule execution, expiry, escalation, provider reconciliation | Created in phase 00 |
| apps/web | Landing, discovery/claim fallback, retailer dashboard and restricted platform console | Created in phase 00 (shell) |
| apps/mobile | Customer wallet/scanner and cashier tiles with server-enforced roles | Created in phase 00 (shell) |
| packages/contracts | Versioned wire schemas and generated clients, free of secrets or database handles | Created in phase 00; identity and session schemas in phase 01 |
| packages/domain | Pure earning, proration and eligibility rules shared by API and worker | Created in phase 01: phone normalization and the staff capability policy |
| packages/platform | Injected clock, environment guards and local adapters such as email | Created in phase 00; circuit breaker and WhatsApp code port in phase 01 |
| packages/db | Bounded pools, typed queries, the migration runner and fixtures ([0003](../decisions/0003-database-access-and-migrations.md)) | Created in phase 00; shared audit writer in phase 02 |
| packages/billing | Transactional billing engine shared by API and worker: quotes, invoices, settlement, renewals, refunds, finance, callbacks, outbox delivery, gateway and accounting ports with local fakes ([0010](../decisions/0010-billing-engine-and-payment-gateway.md)) | Created in phase 02 |
| packages/tokens | Shared color tokens from [colors](../ux/colors.md) | Created in phase 00; values approved December 10, 2026 |
| packages/i18n | English and Arabic message catalogs, text direction, digit handling | Created in phase 01 (sign-in) |
| db/migrations, db/seeds | Schema evolution and synthetic fixtures | Created in phase 00 |
| infra, tests | Versioned deployment definitions, integration tests and cross-client journeys | `tests/support` created in phase 00; `infra` in phase 07 |

Commands and environment variables for these paths are in [local development](../operations/local-development.md).

Use a modular monolith with separate worker process. Keep rules in server-side domain modules. Mobile and web may show a preview; the server decides entitlement and inventory when committing. Represent tenant as retailer, brand as retailer-scoped identity, shop as brand at one physical location. Selected locations share progress only within one retailer and one brand. Shopper identity spans retailers; never expose cross-retailer activity to a merchant.

## Staged runtime

Launch uses Docker Compose on Lightsail plus encrypted managed PostgreSQL, CloudFront/WAF, PostgreSQL-backed rate limits and LISTEN/NOTIFY. Growth adds redundant servers and HTTPS targets behind an Application Load Balancer; verify the actual regional budget. Scale uses ECS/Fargate, RDS Multi-AZ and Valkey. Keep an outbox from day one. A lost wake-up must be recoverable by reading committed sale status. Provide adapters for poll wake-ups and rate limits so the scale-stage infrastructure change preserves API behavior.

The move between stages follows the triggers in the business flow's *Stage moves*. Nothing below brings a later-stage component forward.

## Edge, caching and load balancing

Governing sections: business flow launch answer 6 (*API edge*), *Production release and recovery by stage*, and answer 12 of the 17 review questions.

| Stage | Request path | Failure exposure |
|---|---|---|
| Launch | CloudFront flat-rate plan with AWS WAF → one Lightsail server running the API and worker containers | Losing the server is an outage until restore from backup (about one hour). Cashiers follow the till outage procedure. |
| Growth | CloudFront with WAF → Lightsail Application Load Balancer with HTTPS targets → two or three servers. TLS on the load-balancer-to-instance hop. | Health checks take a failed server out of rotation. Target: zero lost confirmed purchases and recovery within five minutes after a host failure. |
| Scale | CloudFront with WAF → HTTPS ALB → ECS API tasks across two availability zones | As Growth, plus zone loss. Ireland becomes the recovery region after a tested drill. |

At every stage, restrict server or load-balancer ingress to CloudFront origin-facing addresses where supported, validate a rotated origin header and deny unmatched requests by default. Set CloudFront, load balancer and server timeouts above the 25-second long poll, and test them.

**What may be cached.**

- Edge-cache the statically exported web assets: landing page, dashboard and admin bundles, images and fonts. Content-hashed files can carry long cache lifetimes. Entry HTML documents use short lifetimes or an invalidation on release. These lifetimes are an implementation default, not a business rule.
- Never cache in CloudFront or in any shared cache: authenticated API responses, wallets and progress, claim links and claim results, sale status, redemptions, collection QRs or billing. Forward the authorization information the API needs. The business flow requires this ("disable caching of authenticated traffic and claims").
- Public discovery responses (`GET /v1/discovery`) are not edge-cached until that is decided. See [open decisions](../decisions/0001-technology-baseline.md#unresolved).
- Valkey exists only from Scale. Its approved jobs are shared rate-limit counters and long-poll wake-ups. It never holds purchase, ledger, entitlement or billing state and is not a general response cache. Any other use needs a decision record. PostgreSQL is the durable record at every stage.

**Stateless API.** Keep API instances stateless so that any server or task can handle a retry (business flow *Languages, frameworks, and deployment*, Backend row). Do not use session affinity at the load balancer.

## Rate limits

Two layers apply from Launch:

1. **Edge.** WAF managed baseline rules and route-specific rate controls.
2. **Shared server limits.** These cover sign-in, WhatsApp verification sends and resends, and claim and redemption attempts. They are stored in PostgreSQL at Launch and Growth so they hold across hosts. From Scale they move to Valkey behind the same adapter. Allocations and redemptions are always recorded in PostgreSQL. If Valkey fails, apply the degraded policy in the business flow's follow-up answer 11.

Keep abuse limits separate from business limits. They never share counters, keys or code paths:

- **Marketing frequency rules** are product rules in [notifications](../product/notifications.md). They include consent, quiet hours, reminder intervals, three marketing deliveries per shopper per local day and one per brand per day. They are stored durably and evaluated before dispatch. A nearby alert that passes the abuse limits still has to pass these rules.
- **Cashier and shop redemption limits** are campaign rules set before publication (business flow *Cashier checkout*). They are enforced inside the redemption transaction.

Thresholds for sign-in, verification sends, code checks and MFA are set in [0008](../decisions/0008-abuse-rate-limits.md). Claim and redemption thresholds are still [open](../decisions/0001-technology-baseline.md#unresolved), for phase 04.

**API modules (phase 01).** The API is one process; modules are folders under `apps/api/src`, wired in `app.module.ts`:

- `auth`: identity providers, sessions, the global guard, MFA and recovery contracts.
- `identity`: users, linked identities, phone verification.
- `authorization`: tenant and shop scope, staff assignments and shifts.

Phase 02 adds four more folders:
- `retail`: registration, brands, shops, evidence upload and submission.
- `billing`: subscription commands, the webhook receiver and the fake hosted checkout page.
- `platform`: staff authorization, review and moderation, finance, and staff administration.
- `authorization/invitation.*`.

The worker gains a billing loop (`apps/worker/src/billing.ts`) that processes stored callbacks, runs the renewal schedule and delivers the outbox. `packages/domain` gains the billing rules, the verification policy and the platform capabilities.

Rate limits and audit records are shared modules. Services are plain classes, so business rules stay out of controllers and can be tested against PostgreSQL directly.

**Phase 06 modules ([0022](../decisions/0022-discovery-campaigns-and-reporting.md#3-modules), accepted by owner decision 59).** No new service or infrastructure.

- **Implemented in checkpoint 2:** `packages/domain` gains the flag catalog and resolver (`flags.ts`), plan features (`billing/plan-features.ts`), opening hours (`retail/opening-hours.ts`) and the pure time rules (`messaging/`: exposure days, quiet hours, the three allowance checks, zone selection, schedules), with geographical zone and local-date helpers added to `programs/zoned-time.ts`. The API gains `platform/flags.service.ts` and `flags.controller.ts`, and `retail/opening-hours.service.ts`; the web console a **Feature flags** tab and the shop page an opening-hours section. `packages/messaging` is not created yet: nothing in checkpoint 2 needs shared transactional messaging code.
- **Implemented in checkpoint 3 (owner decision 61):** `packages/domain/src/messaging` gains consent and mute rules (`consent.ts`), the device registration outcome (`devices.ts`) and the clients' answer validation and desired-state commands (`answers.ts`). The API gains `apps/api/src/preferences` (the customer anchor lock `anchor.ts`, `devices.ts` with `detachSessionDevices`, which sign-out calls, `preferences.service.ts` and its controller). The web account gains a **Preferences** section; the app a **Preferences** tab, its installation identity, the notification adapter boundary and device registration (`DeviceReporter`). Decision 62 adds the clients' shared ordering of reads and answers (`preference-view.ts`). `packages/messaging` is still not created: the anchor and detachment helpers move there unchanged when the checkpoint 5 worker needs them ([0022, section 24](../decisions/0022-discovery-campaigns-and-reporting.md#24-decision-61-checkpoint-3-consent-preferences-and-devices)).
- **Accepted, later checkpoints:**

  - **New API folders:** `preferences`, `discovery`, `campaigns` (with offer authoring), `proximity` (flagged off) and `reports`.
  - **A new shared package, `packages/messaging`**, used by the API and the worker as `packages/billing` is. It holds the customer anchor lock, device detachment, eligibility loaders, and the planner and dispatch transactions.
  - **Worker loops:** `apps/worker/src/messaging/` (planner, dispatcher, reconciler) and `reports.ts` (projector).
  - **The push port** is in `packages/platform`.
- **Customer-scoped coordination.** Every change to a customer's marketing eligibility, and every dispatch decision for that customer, serializes on one row per customer: `customer_messaging_profiles`. Ordinary purchases get no new lock.
- **Queues.** The `jobs` table stays unused. Durable work lives on reservation, attempt and run rows with due times, like every existing loop.

## Scaling and worker capacity

- **Launch.** One server runs the API and worker containers. Capacity grows by server size, from 2 GB to 4 GB.
- **Growth.** Add servers behind the load balancer and roll releases one instance at a time.
- **Scale.** Run the API and worker as independent ECS services with separate task roles and scaling policies, sized from measured peaks. Adding worker tasks for a large campaign must not starve checkout.
- **Every stage.** Bound worker concurrency and the database connections of each process so that campaign delivery cannot exhaust checkout capacity (business flow *Background jobs* row and *Data and operations*). The connection budget and pooling approach are [unresolved](../decisions/0001-technology-baseline.md#unresolved).
- **Deferred.** A dedicated campaign-worker service, SQS, read replicas, table partitioning, sharding and custom consistent hashing are deferred. Each needs measured evidence and a decision record first (see [0001](../decisions/0001-technology-baseline.md#deferred)).

## Consistency boundaries

**Committed before the client sees success.** The following are committed in one PostgreSQL transaction per command: QR token consumption, the claim, loyalty ledger entries and progress, reward issue, offer eligibility and stock allocation, settlement and void, collection confirmation, and subscription entitlement and credit allocation. The contents of each checkout transaction are listed in [data and API: checkout transactions](data-api.md#checkout-transactions).

**Derived after commit.** The following follow asynchronously through the outbox and the job queue:

- the cashier's long-poll wake-up, which the client recovers by re-reading committed status
- push, WhatsApp and email delivery, and reminders
- retailer reports and campaign metrics
- posting to accounting
- provider reconciliation

A delayed or failed notification never decides whether credit or a reward was earned. Reports may be computed from projections that lag behind the ledger. They never feed eligibility decisions. Marketing notifications are at most once after an uncertain provider result; exactly-once external delivery is not claimed ([0022](../decisions/0022-discovery-campaigns-and-reporting.md#62-the-dispatch-commit-point)).

**Wake-ups.** At Launch and Growth, issue `NOTIFY` inside the committing transaction. PostgreSQL delivers it only if the transaction commits. Alternatively, publish it from the outbox after commit. The waiting request subscribes and then re-reads status. A missed wake-up is recovered by the version check on timeout or reconnect. From Scale, Valkey carries the wake-up and the outbox provides retries.
