# 0001 · Technology baseline and stage classification

- **Status:** Accepted, because it restates the approved business flow. Individual rows keep their own status below.
- **Date:** December 10, 2026
- **Decider:** Owner, through approval of [business flow (4)](../product/business-flow.md). This record adds no new decisions.
- **Context:** The supplied materials mention many technologies, including some that appear only in historical reviews. A technology mentioned in discussion is not a launch requirement. This register classifies each one so later sessions don't promote a suggestion into scope.

Section names refer to the [business flow](../product/business-flow.md) unless noted otherwise. "Appendix" means its historical **Earlier business-flow wording and review record**, which does not govern.

## Container orchestration

The governing decision is staged, and Kubernetes is not part of it:

| Stage | Orchestration | Source |
|---|---|---|
| Launch (0 to about 100 paying retailers) | Docker containers for API and worker on **one Lightsail server, deployed with Docker Compose**. Images built in CI. | *Production release and recovery by stage*; *Languages, frameworks, and deployment* (Build and release row) |
| Growth (about 100 to 1,000) | Docker Compose on **two or three Lightsail servers** behind an Application Load Balancer with HTTPS targets | *Production release and recovery by stage* |
| Scale (about 1,000+, or a Gulf residency or chain SLA requirement) | **Amazon ECS on Fargate**, images in ECR pinned by digest, separate API and worker services, one-off migration task | *Production release and recovery by stage*; answer 15 of *Answers to the 17 review questions* |
| Not planned | **Kubernetes / EKS: deferred** | *Production reliability and security*: "Keep ClickHouse, Redshift and Kubernetes/EKS deferred." |

The same container images, standard PostgreSQL and IaC are used at every stage, so each move is a planned migration. The triggers for moving are in *Stage moves*.

## Approved for launch

"Conditional" means approved subject to the named proof or qualification. Until that is recorded, build it behind an adapter with a local fake.

| Area | Technology | Notes |
|---|---|---|
| Languages | TypeScript throughout | *Languages, frameworks, and deployment* |
| Mobile | React Native (one iOS and Android app for customers and cashiers); Swift and Kotlin native modules only where needed | Expo **development builds** are approved for the pilot on physical devices. The release toolchain is unresolved (below). |
| Web | Next.js and React with static export to S3 behind CloudFront: landing page, retailer dashboard and admin | |
| API and worker | Node.js and NestJS, modular REST API with OpenAPI; NestJS worker on a durable PostgreSQL queue | Modular monolith plus a separate worker process ([architecture](../architecture/overview.md)) |
| Database | Managed PostgreSQL with SQL migrations; Lightsail managed database (encrypted, 2 GB) at Launch | Outbox from day one |
| Wake-ups and limits | PostgreSQL LISTEN/NOTIFY for long-poll wake-ups; PostgreSQL-backed shared rate limits | Launch and Growth |
| Build and deploy | Git, GitHub, GitHub Actions, Docker, Docker Compose | One repository for mobile, web, API and worker |
| Edge | CloudFront flat-rate plan with AWS WAF and DDoS protection (Free, then Pro) | From Launch |
| Storage | S3: static web, private verification evidence, encrypted daily database dumps to Ireland in a separate account | |
| Identity | Amazon Cognito **Lite** with Google, Apple and Facebook sign-in and phone; Lambda custom WhatsApp challenge | Conditional on the Cognito proof of concept. The API-side adapter and platform sessions are built ([0005](0005-identity-sessions-and-phone-verification.md)). |
| Messaging | Meta WhatsApp Cloud API (phone verification); Firebase Cloud Messaging with APNs; Amazon SES on an authenticated subdomain; Microsoft 365 for four mailboxes | WhatsApp tier is unverified |
| Maps | Amazon Location Service Maps and Places | Storage rights for geocodes still to be priced |
| Observability and security | Grafana Cloud Pro (synthetic checks), CloudWatch, GuardDuty, CloudTrail, Firebase Crashlytics, OpenTelemetry request IDs; dependency and secret scanning | |
| Feature flags | Versioned flags scoped by market, retailer and plan | Required for pilot features |
| Region | AWS Frankfurt (eu-central-1) primary; Ireland (eu-west-1) for backup copies | Ireland becomes the recovery region at Scale |
| Payments | NetCommerce hosted checkout | Conditional: written terms and tests are not on file |
| Accounting | Odoo Accounting | Candidate; the accountant's existing tool is acceptable at Launch |

## Stage-gated (approved, not for Launch)

| Technology | Stage |
|---|---|
| Lightsail Application Load Balancer, high-availability PostgreSQL, on-demand staging copy | Growth |
| ECS Fargate, ECR, RDS PostgreSQL Multi-AZ (35-day PITR), Valkey for shared limits and wake-ups, zonal NAT, permanent staging account, Ireland recovery region | Scale |
| Contracted 24/7 operations provider | Scale, or when uptime is promised |

## Deferred

| Technology | Condition to revisit | Source |
|---|---|---|
| Kubernetes / EKS | Not planned | *Production reliability and security* |
| ClickHouse, Redshift, or another analytics store | When reporting competes with checkout | same |
| SQS and dedicated campaign workers, read replicas, table partitioning | When measured backlog, reporting load or table growth warrants it | *Implementation and operating decisions* (Scale) |
| Cognito native multi-region replication | When outage exposure justifies the cost | Answer 9 of *Prior decisions* |
| Redis | Not adopted. Valkey covers the Scale-stage need. | Answer 12 of the 17 review questions |
| Stripe UAE and a UAE entity | Gulf fallback candidate, to qualify before a Gulf launch | Answer 3 of *Launch answers* |
| SMS verification fallback | Not adopted. Measure WhatsApp exclusions by market first. | Answer 3 of *Prior decisions*; appendix suggested it |
| Aurora | Mentioned only in an appendix review; not adopted | Appendix, Review 2 |
| Database sharding (records split across independently operated databases) | Only after measured slow queries, index effectiveness, reporting load and ledger growth show that one database hits a limit that indexes, replicas and partitioning cannot fix. Any evaluation must handle shoppers whose one wallet spans several retailers. | Not in the business flow; classified by the technical pattern review, December 10, 2026 |
| Custom consistent hashing | No launch need. Load balancing and one-time QR processing already have simpler mechanisms. Revisit only for a self-operated distributed cache or a partitioned high-volume event stream. | same |

## Optional or candidate

| Technology | Status |
|---|---|
| Amazon Rekognition moderation labels | Candidate for the image screening queue |
| Playwright, React Native component tests, Maestro or equivalent, k6, a TypeScript unit runner | Selected in [0004](0004-testing-and-quality-tooling.md). Vitest is adopted in phase 00; each other tool is pinned in the phase that first uses it. Maestro 2.13.0 was adopted on December 14, 2026 (owner decision 26), with Expo Go on an Android emulator and on an iOS Simulator on standard GitHub-hosted macOS runners (owner decision 25; [0016](0016-mobile-end-to-end-testing.md)). |

## Unresolved

Decide each of these with its own decision record when the phase that needs it starts.

| Question | Where it stands | Needed by |
|---|---|---|
| IaC tool | Active text requires IaC but names no tool. The appendix suggested Terraform or AWS CDK. | Phase 07 (definitions can start earlier) |
| PostgreSQL connection pooling | **Partly decided in [0003](0003-database-access-and-migrations.md):** bounded in-process pools per process (API 10, worker 4 by default), with no external pooler. Still open: the production budget split between API and worker per stage, against the provisioned database. The appendix suggested PgBouncer. | Phase 07 |
| ~~PostgreSQL row-level security as a second isolation layer~~ | **Resolved in [0006](0006-tenant-isolation.md):** not adopted at Launch. Isolation is enforced by server-side assignment checks, composite tenant keys and isolation tests, with revisit conditions. | Phase 01 (done) |
| Geospatial extension (for example PostGIS) on the Launch database | Active text: "verify required geospatial extensions on the chosen database". Availability on the Lightsail managed database, high-availability Lightsail and RDS is unverified. Don't depend on it until it is verified on the stage's actual database. Fallback: a bounding-box B-tree with an exact distance check ([data and API](../architecture/data-api.md#indexes-and-uniqueness-for-checkout)). **Owner decision 57 (D5): no PostGIS installation in phase 06.** [0022](0022-discovery-campaigns-and-reporting.md#9-discovery-and-geolocation) (proposed) adopts the bounding box and sets measured criteria for reconsidering | Phase 06 (proposed in 0022) |
| ~~Runtime circuit breaker for provider calls~~ | **Resolved in [0007](0007-provider-failure-handling.md):** a per-process breaker (5 consecutive failures, open 30 seconds, one probe) for WhatsApp sends and the Cognito key fetch. Later providers add their rows there. | Phase 01 (done) |
| ~~Idempotency replay-record retention~~ | **Settled in phase 04** ([0017](0017-checkout-transactions.md), section 6): checkout records 30 days, with permanent guards behind them. Shift-start and billing records are kept; deleting them would first need a permanent guard for shift starts. | Done |
| Abuse rate-limit thresholds | **Partly resolved in [0008](0008-abuse-rate-limits.md):** sign-in, verification-send, code and MFA limits. Claim and redemption limits are still open. | Phase 04 (claims) |
| Edge caching of public discovery responses | Active text forbids caching authenticated traffic and claims but is silent on public discovery reads ([overview](../architecture/overview.md#edge-caching-and-load-balancing)). [0022](0022-discovery-campaigns-and-reporting.md) (proposed): not cached in phase 06; no CDN exists locally | Phase 06 (proposed in 0022) |
| Phase 06 mobile packages | **Owner decision 57 (D5):** `expo-location` approved for foreground discovery, installed only at the authorized checkpoint (4), not before. `expo-notifications`, `expo-task-manager` and native development builds stay deferred. No navigation framework; no paid mapping service | Phase 06, checkpoint 4 (`expo-location` only) |
| Mobile design foundations | **Owner decision 64 (D10 to D13, December 25, 2026):** `expo-font` (58.0.12), `react-native-svg` (15.16.0) and `react-native-safe-area-context` (5.11.1) approved and installed at the versions Expo SDK 58 names. `expo-haptics` stays deferred. No navigation, component or Storybook framework | Done |
| Mobile release toolchain and over-the-air updates | Active text: validate before selecting. The appendix suggested EAS Update. | Before the first store release: phase 07 at the latest, because phase 08 starts with release candidates |
| ~~ORM or query library, package manager, library versions~~ | **Resolved in phase 00:** pnpm workspace and versions in [0002](0002-workspace-and-toolchain.md); Kysely over `pg` with SQL migrations in [0003](0003-database-access-and-migrations.md) | Phase 00 (done) |
| Help-desk and status-page vendors | Budgeted as free plans; no vendor named | Phase 07 |

## Consequences

Implementing anything in **Deferred**, **Optional** or **Unresolved** requires a decision record first. Changing a stage assignment needs an owner-approved change to the business flow.
