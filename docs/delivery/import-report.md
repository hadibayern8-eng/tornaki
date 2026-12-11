# Documentation import report

**Date:** December 10, 2026. **Scope:** the owner's "Phase 0", which imports the supplied materials and sets up the documentation system. No application code, dependencies, cloud resources or deployments were created.

## Supplied sources

| Source | Location | SHA-256 |
|---|---|---|
| `Loyalty_Claude_Code_Implementation_Pack.zip` (33 files) | Repository root, kept intact and ignored by Git | `1c99efe01d97bacca002d2a70e5d5332cb48bec2dfb221e1a203f90a83e18669` |
| `Tornaki_Colors.md` | Repository root, beside the ZIP; ignored by Git after import | — |
| `Tornaki_UI_Pattern_Recommendations.md` | Repository root, beside the ZIP; ignored by Git after import | — |

The ZIP was listed before extraction and extracted to a temporary staging folder outside the repository. The staging copy is not part of the repository.

**Business flow selection.** The owner named `Loyalty_business_flow_2026-12-10(4).md`. The only business-flow file supplied, inside the ZIP or beside it, is `product/Loyalty_Business_Flow_2026-12-10 (4).md`. It has the same date and revision number and differs only in capitalization and one space. Its SHA-256 matches the value recorded in the pack's `BASELINE.md`. No other revision was found, so no substitution was made.

## Mapping

| Source file (ZIP path unless noted) | Destination or disposition |
|---|---|
| `product/Loyalty_Business_Flow_2026-12-10 (4).md` | [product/business-flow.md](../product/business-flow.md): full text kept, with the title renamed to Tornaki and an import note added |
| `BASELINE.md` | [product/baseline.md](../product/baseline.md): rewritten as provenance plus the revision procedure; original hash and wording kept |
| `docs/billing.md` | [product/billing.md](../product/billing.md) |
| `docs/checkout.md` | [product/checkout-rules.md](../product/checkout-rules.md) |
| `docs/notifications.md` | [product/notifications.md](../product/notifications.md) |
| `docs/security.md` | [security/security-privacy.md](../security/security-privacy.md); its actor table moved verbatim to [product/roles-permissions.md](../product/roles-permissions.md) |
| `docs/architecture.md` | [architecture/overview.md](../architecture/overview.md) |
| `docs/data-api.md` | [architecture/data-api.md](../architecture/data-api.md) |
| `docs/providers.md` | [architecture/integrations.md](../architecture/integrations.md) |
| `docs/coding.md` | [architecture/coding.md](../architecture/coding.md) |
| `docs/ux-ui.md` | [ux/screens.md](../ux/screens.md) |
| `docs/testing.md` | [testing/test-strategy.md](../testing/test-strategy.md) |
| `docs/operations.md` | [operations/deployment-and-recovery.md](../operations/deployment-and-recovery.md) |
| `docs/release.md` | [delivery/release-readiness.md](release-readiness.md) |
| `phases/00-foundation.md` … `phases/08-pilot.md` (9 files) | [delivery/phases/](phases/00-foundation.md): "Read first" paths updated to links; other text unchanged |
| `STATUS.md` | [delivery/status.md](status.md): restructured to track approved, implemented and verified separately |
| `HANDOVER.md` | [delivery/handover.md](handover.md): current state added; the session-end checklist is kept |
| `START_HERE.md` | Merged. Its "where to find each decision" table became [docs/README.md](../README.md). Its prompts and skill list became the [tornaki-phase](../../.claude/skills/tornaki-phase/SKILL.md) skill and the index. Its rules on lockfiles, decision entries and not promoting deferred features went into [decisions/README.md](../decisions/README.md) and [CLAUDE.md](../../CLAUDE.md). Not kept as a file. |
| `CLAUDE.md` | Merged into the root [CLAUDE.md](../../CLAUDE.md): baseline authority, historical appendix, adapters, no real messages or charges, pending until observed, one phase at a time. Not kept as a file. |
| `.claude/skills/loyalty-*/SKILL.md` (6 files) | `.claude/skills/tornaki-*/SKILL.md`: renamed for Tornaki and paths updated; procedures unchanged. All six are relevant to phases 00 to 08. They contain no business rules, so rules stay in the docs. |
| `Tornaki_Colors.md` (beside the ZIP) | [ux/colors.md](../ux/colors.md): unchanged, with import notes added |
| `Tornaki_UI_Pattern_Recommendations.md` (beside the ZIP) | [ux/ui-patterns.md](../ux/ui-patterns.md): unchanged, with import notes added |

New files: [root README](../../README.md), [root CLAUDE.md](../../CLAUDE.md), [docs/README.md](../README.md), [roles-permissions.md](../product/roles-permissions.md), [decisions/README.md](../decisions/README.md), [decisions/0001-technology-baseline.md](../decisions/0001-technology-baseline.md), this report, `.gitignore` and `.gitattributes`.

Every derived contract now opens with an authority line naming the business flow as governing.

**Material not imported.** None. Every supplied file is either imported or merged with its unique content carried over. The historical appendix of the business flow is kept in full inside [business-flow.md](../product/business-flow.md).

## Duplicates and their single home

| Rule or content | Appears in | Authoritative home |
|---|---|---|
| All business rules (billing, checkout, notifications, permissions, recovery targets) | Business flow and the derived contracts, which restate rules as implementation guidance | [business-flow.md](../product/business-flow.md); contracts carry an authority line |
| Actor scope matrix | Pack `docs/security.md`; summarized in the business flow | [roles-permissions.md](../product/roles-permissions.md) |
| Staged deployment (Lightsail, then ECS) | Business flow, `architecture.md`, `operations.md` | Business flow; register in [0001](../decisions/0001-technology-baseline.md) |
| Color and status tokens | `colors.md`; `ux-ui.md` asks for reusable tokens | [colors.md](../ux/colors.md) for color; spacing and typography tokens are not yet defined |
| Documentation map and session rules | `START_HERE.md`, pack `CLAUDE.md` | [docs/README.md](../README.md) and the root [CLAUDE.md](../../CLAUDE.md) |
| Product revision record | `BASELINE.md`, the business-flow header | [baseline.md](../product/baseline.md) |

## Conflicts and resolutions

Business behavior follows the approved business flow. "Owner" means the item is escalated in the [handover](handover.md#outstanding-decisions-for-the-owner).

| ID | Conflict | Sources | Resolution |
|---|---|---|---|
| C1 | **Phase naming.** The owner's "Phase 0" is the documentation import; the pack's phase 00 is local foundation and CI. | Owner's request; `phases/00-foundation.md` | Kept the pack numbering; the import is recorded as a pre-phase in [status](status.md). **Confirmed by the owner, December 10, 2026:** Phase 0 is documentation and planning, and implementation phase 00 is local foundation and CI. |
| C2 | **Languages.** Colors lists English, Arabic and French; the business flow and `ux-ui.md` commit to Arabic and English. | `Tornaki_Colors.md` §intro; business flow *How are shoppers supported?* | Arabic and English only. **Confirmed by the owner, December 10, 2026:** English and Arabic at launch with full right-to-left support; French is deferred. |
| C3 | **Colors status.** The owner names colors.md as the source of truth; the file calls itself a "Proposed baseline for review". | Owner's request; `Tornaki_Colors.md` header | It is the authoritative home. **Approved by the owner, December 10, 2026,** with no value changes; the provisional status was removed from colors.md and the shared tokens. |
| C4 | **Cashier scope.** The permissions section limits cashiers to issuing purchase and collection QRs; the checkout sections let them Confirm paid, void before settlement and verify reward codes. | Business flow *Retailer permissions and cashier invitations* vs *Promotional sale settlement* and *Completion, collection, and history*; pack `security.md` | Followed the specific checkout rules in [roles-permissions.md](../product/roles-permissions.md). **Approved by the owner, December 10, 2026:** the business flow's permissions section was revised to match (revision R1 in [baseline](../product/baseline.md#approved-revisions)). |
| C5 | **Nearby radius slider** is marked "Launch" in UI patterns; background nearby alerts are pilot features. | `ui-patterns.md` §1; business flow *Notifications and promotional offers* | Business flow applies: build behind the pilot flag. Noted in [ui-patterns.md](../ux/ui-patterns.md#import-notes). |
| C6 | **Return to tiles.** UI patterns returns the cashier after server checkout confirmation; the business flow returns after the first scan for ordinary purchases and after settlement for promotional sales. | `ui-patterns.md` §3 Slide In; business flow *Customer signup and checkout* step 3 | Business flow applies. Noted in ui-patterns. |
| C7 | **Branch comparison charts** are suggested for the first retailer overview, but location comparison is a Growth-tier report. | `ui-patterns.md` §4; business flow *Recommended plan features for review* | Gate by plan. Noted in ui-patterns. |
| C8 | **Historical appendix proposals** (SMS fallback, 7 to 14 day post-program collection window, two-server Launch with a Lightsail load balancer, the December 9 budget, Redis, PgBouncer, Terraform or CDK, row-level security, Aurora) differ from or are absent in the active text. | Business flow appendix, Reviews 1 to 3 | Not adopted where the active text decides otherwise. Undecided technical items are listed as unresolved in [0001](../decisions/0001-technology-baseline.md#unresolved). |
| C9 | **Basic 50 m radius** is below Android's recommended 100 to 150 m geofence minimum. | Appendix Reviews 2 and 3; active text keeps 50 m as a pilot setting subject to field validation | Kept 50 m as a pilot setting. The field pilot decides; open risk. |

**Owner decisions of December 11, 2026.** Decision 4 closed the first open question below: business-verification documents (business-flow revision R2). Decision 5 closed P1, the uncertain renewal payment (revision R3; the proposal is superseded). Decision 6 approved the landing direction and copy, and the concept image `docs/landing/landing-concept.png` was uploaded. Decision 7 resolved shop-manager cashier revocation (revision R4). The exact Lebanese document names and their legal validity remain subject to local legal validation. Provenance: [baseline](../product/baseline.md#approved-revisions).

**Open business questions in the source.** The business flow itself leaves these open: the exact official papers accepted for business verification (closed by revision R2, December 11, 2026, subject to legal validation); NetCommerce merchant confirmation; WhatsApp live tier; EU Article 27 representative; Lebanese entity incorporation; country-specific retention for billing evidence; wheel prize availability and substitution; referral return and self-referral handling. They stay in the business flow. Only the first blocks an early phase (02), so it is listed in the handover.

## Coverage

| Area | Covered by | Gaps |
|---|---|---|
| Public landing page | Business flow *Retailer account and subscription* and *Launch scope*; [screens](../ux/screens.md) (Public web); [colors](../ux/colors.md) §3; [ui-patterns](../ux/ui-patterns.md) §2 | Exploratory visual direction added later in [landing/design.md](../landing/design.md), not approved for implementation. No approved landing copy, SEO or information architecture beyond the screen list. |
| Authenticated retailer portal | Business flow subscription, permissions and program sections; screens (Retailer); colors §6; ui-patterns §1, §4 | Spacing and typography tokens |
| iOS and Android customer app | Business flow signup, collection and history; screens; colors §4; [architecture](../architecture/overview.md) | Storefront and country list not yet published; release toolchain unresolved |
| Cashier QR workflow | Business flow *Cashier checkout*; [checkout rules](../product/checkout-rules.md); screens; colors §5 | — |
| Backend and database | [overview](../architecture/overview.md), [data-api](../architecture/data-api.md), [coding](../architecture/coding.md) | Concrete schema comes in the phases; ORM, pooling and row-level security unresolved |
| Subscriptions and payments | Business flow; [billing](../product/billing.md); [integrations](../architecture/integrations.md) | Gateway not qualified; tax and invoice formats need local advice |
| Support and disputes | Business flow *Refused reward and support*; checkout rules items 8 and 9; screens (Platform operations) | Customer support channel tooling and help-desk vendor not chosen |
| Security and privacy | [security-privacy](../security/security-privacy.md); [roles-permissions](../product/roles-permissions.md); business flow | Legal documents (terms, privacy notices, DPA) not supplied; data-flow inventory still to be written |
| Testing | [test-strategy](../testing/test-strategy.md); phase acceptance criteria | Tool versions chosen in phase 00 |
| AWS deployment | Business flow staged plan; [deployment-and-recovery](../operations/deployment-and-recovery.md); [0001](../decisions/0001-technology-baseline.md) | IaC tool unresolved; no deployment runbook yet (phase 07) |
| Monitoring | Business flow *Production monitoring and incident response*; deployment-and-recovery | Alert routing and on-call tool not named |
| Recovery | Business flow per-stage targets; deployment-and-recovery runbook order | Step-by-step restore runbook and drill records come in phase 07 |

## Technology classification check

Every technology mentioned in the sources is classified in [0001-technology-baseline.md](../decisions/0001-technology-baseline.md) as approved for launch, stage-gated, deferred, optional or unresolved, with the governing section. **Container orchestration** is Docker Compose on Lightsail at Launch and Growth, and ECS on Fargate at Scale. **Kubernetes/EKS is explicitly deferred** (business flow, *Production reliability and security*). Technologies that appear only in historical reviews, such as SMS fallback, Redis, Aurora, PgBouncer, Terraform or CDK, and row-level security, are not launch requirements.

## Technical pattern review · December 10, 2026

The owner supplied a 14-pattern table of distributed-systems techniques as review guidance. Each pattern was checked against the active business flow, which governs any difference. The table is not imported as a file. Where the business flow already decided a point, the technical home now states it. Recommendations that still need validation were added as open decisions. No conflict with the business flow was found, so [business-flow.md](../product/business-flow.md) is unchanged. One business-flow gap went to the owner (P1 below).

| # | Pattern | Status in Tornaki | Governing business-flow section | Authoritative technical home | Action in this review |
|---|---|---|---|---|---|
| 1 | Load balancing | Growth: ALB over two or three Lightsail servers. Scale: ALB over ECS tasks in two zones. Launch has one server and an outage window. | *Production release and recovery by stage* | [overview: edge, caching and load balancing](../architecture/overview.md#edge-caching-and-load-balancing) | Added a stage table with failure exposure and a no-session-affinity rule |
| 2 | CDN | CloudFront with WAF in front of the website and API from Launch | Launch answer 6 | [overview: edge, caching and load balancing](../architecture/overview.md#edge-caching-and-load-balancing) | Added origin restriction and the poll timeout rule |
| 3 | Caching | Static web assets at the edge from Launch; Valkey at Scale for limits and wake-ups only | Launch answer 6; prior answers 10 and 11 | [overview: edge, caching and load balancing](../architecture/overview.md#edge-caching-and-load-balancing) | Added what may and may not be cached and limited Valkey to its approved jobs. Discovery caching is open. |
| 4 | Rate limiting | WAF first layer; PostgreSQL shared limits at Launch and Growth; Valkey at Scale | Answer 12 of the 17 review questions; *Production reliability and security* | [overview: rate limits](../architecture/overview.md#rate-limits) | New section. Abuse limits are kept separate from marketing caps and campaign redemption limits. Thresholds are open. |
| 5 | Horizontal scaling | Growth adds servers; Scale runs independent API and worker services | *Production release and recovery by stage*; *Background jobs* row | [overview: scaling and worker capacity](../architecture/overview.md#scaling-and-worker-capacity) | Added stateless API, bounded worker concurrency and connection budget; dedicated campaign workers stay deferred |
| 6 | Indexing | Expected from Launch; exact indexes specified per phase and tested | *Database and reporting* row; *QR and billing integrity* | [data and API: indexes and uniqueness](../architecture/data-api.md#indexes-and-uniqueness-for-checkout) | Added checkout query and constraint table by phase, test DB-01, and a PostGIS candidate with fallback |
| 7 | Replication | Launch: backups, PITR and Ireland copies. Growth: HA PostgreSQL. Scale: RDS Multi-AZ and the Ireland recovery region. Read replicas deferred. | *Production release and recovery by stage*; *Recovery and monitoring* | [deployment and recovery: database redundancy](../operations/deployment-and-recovery.md#database-redundancy-by-stage) | Added a table separating backup, standby, recovery region and replica |
| 8 | Sharding | Deferred | Not mentioned | [0001: deferred](../decisions/0001-technology-baseline.md#deferred) | Added a row with its revisit condition, including wallets that span retailers |
| 9 | Consistent hashing | No custom launch requirement | Not mentioned | [0001: deferred](../decisions/0001-technology-baseline.md#deferred) | Added a row |
| 10 | Eventual consistency | Background work only; claim, credit and offer allocation are transactional | *Database and reporting* row; *Customer signup and checkout* | [overview: consistency boundaries](../architecture/overview.md#consistency-boundaries); [data and API: checkout transactions](../architecture/data-api.md#checkout-transactions) | Added the split between committed and derived work, and the contents of each checkout transaction |
| 11 | Message queues | PostgreSQL job queue and outbox from Launch; LISTEN/NOTIFY wake-ups; SQS deferred | *Background jobs* row; prior answer 10 | [overview: staged runtime](../architecture/overview.md#staged-runtime); [0001](../decisions/0001-technology-baseline.md#approved-for-launch) | Already covered; wake-up delivery on commit clarified under consistency boundaries |
| 12 | Idempotency | Required for checkout and billing from Launch | *Cashier checkout*; *Promotional sale settlement*; launch answer 1; prior answer 12 | [data and API: idempotent retries](../architecture/data-api.md#idempotent-retries-and-receipts); [billing: payment callbacks](../product/billing.md#payment-callbacks-duplicates-and-timeouts); [coding](../architecture/coding.md) | Added how a retry returns the original receipt and how duplicate or out-of-order callbacks apply once. Tests QR-04 and BILL-04. Replay retention is open. |
| 13 | Circuit breakers | ECS deployment circuit breaker at Scale (approved). Runtime provider breaker not decided. | *Production release and recovery by stage* (Scale); launch answer 4 | [deployment and recovery: release rollback](../operations/deployment-and-recovery.md#release-rollback-and-runtime-provider-failures); [integrations: provider failure behavior](../architecture/integrations.md#provider-failure-behavior) | Separated release rollback from provider failure. Documented WhatsApp-unavailable and payment-timeout behavior. Tests OPS-02, PRV-01 and BILL-04. The breaker mechanism is open. |
| 14 | Observability | Grafana Cloud, CloudWatch, Crashlytics and GuardDuty from Launch | *Production monitoring and incident response* | [deployment and recovery](../operations/deployment-and-recovery.md) (monitoring paragraph) | Added confirmation latency, replayed claims, oldest job, WhatsApp failures, connection use and per-provider failures |

**Open decisions from this review.** Technical items are in [0001 · unresolved](../decisions/0001-technology-baseline.md#unresolved): runtime provider circuit breaker (phase 01), abuse rate-limit thresholds (phases 01 and 04), idempotency replay retention (phase 04), edge caching of public discovery (phase 06), geospatial extension availability (expanded; phase 02 or 06), and the connection budget (expanded; phase 00 or 07).

**For the owner.** P1 (closed December 11, 2026 by revision R3): the benefits that apply while an automatic renewal's payment result is uncertain, and how long that state may last. See the [handover](handover.md#outstanding-decisions-for-the-owner) and [billing](../product/billing.md#payment-callbacks-duplicates-and-timeouts).

**Scope.** Documentation only. No code, dependencies, cloud resources or provider accounts were created. The new test scenarios are specified, not run.

## Verification performed

- The ZIP was listed before extraction. All 33 entries were extracted to a staging folder and accounted for in the mapping above.
- The business-flow SHA-256 matches the pack record. The imported file is identical to the original apart from the title line and the added import note.
- Every relative Markdown link under `docs/`, `README.md` and `CLAUDE.md` resolves to an existing file.
- `git status` shows only the new documentation, skills, `.gitignore` and `.gitattributes`. The ZIP and the two original source files are ignored. Nothing was committed or pushed.
