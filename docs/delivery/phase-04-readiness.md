# Pre-phase 04 readiness review

Prepared December 16, 2026 under owner decision 40, at `02f6c00` plus the MI-05 and MI-06 corrections. It answers one question: **can phase 04 begin safely once the owner authorizes it?** It does not start phase 04, and it does not assess phase 04 completion, production, paid launch, store or device qualification, or the advanced templates. Those are separate milestones ([release readiness](release-readiness.md), [template matrix](loyalty-templates.md)).

The phase brief is [phases/04-checkout.md](phases/04-checkout.md); its scope and entry condition are unchanged. Proposals below are marked as such and need the owner's approval.

> **Outcome.** The owner accepted this review and authorized phase 04 as decision 41. D1 to D5 are answered there ([status](status.md#owner-decisions--december-16-2026)). The text below is the review as delivered.

## Recommendation

**Ready, subject to named owner decisions.**

- The approved entry condition, *program publication and transactional progress pass*, is met. The evidence is below.
- No demonstrated defect blocks a safe start.
- Five owner decisions (D1 to D5 below) shape parts of phase 04. They should be answered when phase 04 is authorized, or before the step that needs them. None stops the first steps (ADRs, the checkout schema, ordinary claims).

Green CI was not the basis for this conclusion. Each entry requirement was traced to code and tests, and the program and ledger suites were rerun on the current tree.

## 1. Entry condition: program publication and transactional progress

Phase 03 was accepted on December 13, 2026 at `34e0587` ([closure](status.md#phase-03-closure--december-13-2026)). Later corrections touching programs (MI-01, MI-02, R15, MI-04) are each CI-green, and the program code has not changed since `3708ebf`. CI on `02f6c00`: [run 49841670967](https://github.com/hadibayern8-eng/tornaki/actions/runs/49841670967), green.

**Confirmation run for this review** (local PostgreSQL 17, built API, current tree): `programs.int`, `programs-api.int`, `templates.int`, `ledger-integrity.int`, `phase03-closure-schema.int` and `bank-transfer-amount.int`, **6 files, 57 tests passed**.

| Requirement | Implementation | Evidence |
|---|---|---|
| Owner publication (MFA) | `ProgramsService.publish`; `POST …/publish` | `programs.int`, `programs-api.int` |
| Manager drafts and editing, own shops only | `program.draft` capability; `PUT` with `draftRevision` (MI-01 CORS) | `programs.int`, `programs-api.int`, `programs.spec.ts` (Arabic manager) |
| Same-brand participating shops | Composite keys `(retailer_id, brand_id, id)`; `cross_brand_shops` | `programs.int` (service and database) |
| Subscription entitlement and coverage | `loadEffectiveEntitlement`, `shop_not_covered`, paid-through limit, freeze | `programs.int`, `templates.int` |
| Schedule and zone | One IANA zone, local cutoff, DST | `programs.test.ts`, `programs.int` (cutoff to the millisecond) |
| Immutable published versions | Triggers; complete snapshots (0008) | `phase03-closure-schema.int`, `ledger-integrity.int` |
| Exact money and R15 | Integer minor units, `parseMoneyInput`, `rewardCurrencyMismatch` | `reward-currency.test.ts`, `program-r15.test.ts`, `programs-api.int` |
| Ledger uniqueness | One earning per program and source; one reversal and adjustment per source | `ledger-integrity.int` (concurrent duplicates) |
| Transactional progress | `recordEarning` updates the progress row and reward in the caller's transaction; `reconcileProgress` | `ledger-integrity.int`, `programs.int` |
| Extension without lost progress | `decideExtension`; versions; reward kept | `programs.int`, `templates.int` |
| Reward without duplicate entitlement | Unique `program_rewards(program_id, customer_id)` | `programs.int`, `ledger-integrity.int` |
| Sharing and exclusive selection | `selection.ts`; `POST …/program-selection` | `programs.test.ts` (three programs), `templates.int` |
| Cashier tiles | `GET …/program-tiles`; mobile `CashierTiles.tsx` | `programs-api.int`; Android emulator (December 15) |
| Authorization and revocation | In-transaction assignment and session locks ([0006](../decisions/0006-tenant-isolation.md)) | `identity.int`, `review-corrections.int`, `shift-idempotency.int` |
| Tenant isolation | Server-side scope, composite keys, same 403 for foreign and missing | `identity.int`, `programs-api.int` (no existence oracle) |

No route records credit yet; phase 04 claims call the ledger inside their own transaction ([data and API](../architecture/data-api.md#program-selection-inputs)). That is by design, not a gap.

## 2. Corrections since phase 03

| Item | State | Limits that stay open | Relevance to phase 04 |
|---|---|---|---|
| Mobile testing infrastructure (decisions 25, 26, 28) | Accepted | iOS simulator testing deferred (37 (c) to 40) | Maestro flows for cashier screens on Android |
| Mobile design revision 01 (decision 27) | Accepted as the design reference | Proposed measurements and Astra's open decisions not approved | Phase 04 frames (`CSH-04`, `CUS-04`, `WEB-04`) |
| Arabic RTL (29) | Accepted | iOS signed-in states, devices, screen readers | New cashier screens must use `text-direction.ts` |
| Language switching (30, 32 (a)) | Accepted | iOS with a backend | New flows follow the React-free flow pattern |
| Sign-out security ST-01 to ST-03 (31, 32 (b)); ST-05, ST-06 (36, 37 (a)) | Accepted within limits | Real Keychain and Keystore failures; devices | Checkout calls go through the one credential owner |
| Logo A (34 (c), 35 (a)) | Accepted within limits | Splash, standalone icons, trademark and licences | None |
| Money input (32, 33, 34 (a)) | Accepted | Optional relaxations (handover) | Checkout amount entry must use `parseMoneyInput` with the field's locale |
| R15 (35 (e), 36 (a)) | Accepted | None | Tiles and claims read the published terms |
| ST-04 (37 (b), 38 (a)); ST-07 to ST-09 (38 (b), 39 (a)) | Accepted | No persistent operation queue; web guard per page; `Math.random` fallback | **Reference implementation** of claim-first idempotency and the lock order |
| MI-03, MI-04 (39 (b)) | **Accepted by decision 40** | Chromium only | Integer fields of checkout use `parseIntegerInput` |
| MI-05, MI-06 (40) | **Implemented December 16, 2026; awaiting the owner's acceptance** | Chromium only | None |

## 3. Phase 04 scope and dependency map

Scope, from the brief and the [checkout rules](../product/checkout-rules.md): purchase QR issue, edit and expiry; shopper scan; mobile-web fallback; pending claim through signup; capped-offer verified identity; sharing and exclusive selection; park and resume; payment confirmation; void; no-offer settlement; long polling; reconciled receipt; PostgreSQL notification with committed-state re-read; outage receipt claims through manager review.

| Layer | Exists and is reused | Must be built in phase 04 |
|---|---|---|
| Domain (`packages/domain`) | `PurchaseInputs`, `programEarningInputs`, `earnedUnits`, selection, zones, `parseMoneyInput`, `parseIntegerInput`, permissions (`qr.purchase.issue`, payment, void capabilities are already defined) | Sale state machine (issued, scanned, pending claim, approved · awaiting payment, settled, voided, expired, closed without offer); QR first-scan and claim deadlines (5 minutes; earlier of 24 hours and program end); parking (10 minutes or earlier offer expiry); receipt rules (capped offers and offers of US$25 or more); outage window (48 hours) |
| Database | Programs, versions, ledger, progress, rewards; `idempotency_records`; `audit_events`; `outbox`; `jobs`; `rate_limit_counters`; `verified_phones`; `role_assignments`; `sessions` | One forward-only migration with the tables and constraints in [data and API: indexes and uniqueness](../architecture/data-api.md#indexes-and-uniqueness-for-checkout): sales, QR tokens (digests), claims and pending claims, offers, branch inventory, redemptions, receipt references, outage claims |
| API (`apps/api`) | Session guard, `AuthorizationService`, `lockActive` and `lockActiveForChange`, the ledger, tiles, selection preview, the rate limiter, audit | A checkout module: the routes in [data and API: API families](../architecture/data-api.md#api-families) (sales and QR; claims; status long poll; park, confirm-paid, void, finish-without-offer; outage claims and manager review) |
| Wake-ups | None (no `LISTEN`/`NOTIFY` exists) | A listener connection per API process, notify after commit, re-read by status version ([0001](../decisions/0001-technology-baseline.md): approved for Launch and Growth) |
| Worker (`apps/worker`) | Durable jobs, outbox dispatch, housekeeping | Sweeps for QR first-scan expiry, pending-claim expiry and parking expiry; outbox events for the cashier wake-up and reward notices |
| Providers | Fake WhatsApp with failure numbers 0190 to 0193, breaker ([0007](../decisions/0007-provider-failure-handling.md)); local evidence store and scanner ([0011](../decisions/0011-verification-evidence-storage.md)) | PRV-01 behavior at claim time; storage for outage proof (decision D4) |
| Web (`apps/web`, static export) | Sign-in (fake personas, phone), session client, the shift coordinator pattern, i18n | Mobile-web claim and resume pages (private link, sign-in handoff, exclusive choice, verified-offer step, receipt), English and Arabic; manager outage review |
| Mobile (`apps/mobile`, Expo Go) | Sign-in, credential owner, cashier panel, shop selection, tiles, operation IDs, React-free flows | Cashier issue, QR display and countdown, edit, pending, park and resume, awaiting payment, Confirm paid, void, status polling; component tests ([0004](../decisions/0004-testing-and-quality-tooling.md)) |
| Tests | Integration harness with in-transaction staging and `pg_stat_activity` (ST-07); Playwright; Maestro on the Android emulator; synthetic tenants and personas | QR-01 to QR-04, OUT-01, DB-01, PRV-01 (section 5) |

Today the app holds no camera, QR-rendering or deep-link library or configuration (`apps/mobile/package.json`, `app.json`). See D2.

## 4. Decisions relevant to phase 04

### Already approved (implement as written)

QR five-minute first-scan window, edit invalidating the old token, a fresh scan or camera re-read never creating a purchase; one claim; enrollment on the first claim; the private pending claim until the earlier of 24 hours or program end, with the cashier released at once; capped offers need sign-in and a verified WhatsApp number, once per number, staff exclusion, branch limits and stock, atomically, and no slot on an anonymous scan; parking only where the shop's POS can suspend the bill, 10 minutes or earlier offer expiry; **Offer approved · awaiting payment** holds the slot; Confirm paid or a verified POS event settles; void by the issuing cashier or a same-shop manager, reversing provisional credit and freeing the slot once; retries read committed state; one final state when confirm and void race; manager reconciliation at shift close; outage receipts within 48 hours, matched by a manager, deduplicated by retailer, location, business date, till and receipt reference, ordinary loyalty only, evaluated at the original time; the 25-second long poll with notification and re-read; receipts required for capped offers and for offers of US$25 or more in the pilot. Sources: [business flow](../product/business-flow.md#cashier-checkout), [checkout rules](../product/checkout-rules.md), [data and API](../architecture/data-api.md#checkout-transactions).

### Delegated to Claude (settle by ADR in phase 04, within the contracts)

| Matter | Constraint it must meet |
|---|---|
| Replay-record retention, including shift-start records | At least the 24-hour claim window and shift-close reconciliation; permanent uniqueness guards stay ([0001](../decisions/0001-technology-baseline.md#unresolved)) |
| Claim and redemption rate limits | Added to `rate-limit.ts` and [0008](../decisions/0008-abuse-rate-limits.md) as pilot defaults |
| Operation keys and request fingerprints | [Coding: idempotent operations](../architecture/coding.md#idempotent-operations): claim first, one key per logical action, hash binding, never a credential |
| QR token format | High-entropy, single-use, expiring; only the digest stored; never in telemetry URLs; claim links redacted at every log boundary ([security](../security/security-privacy.md)) |
| Lock order for sales, offers and inventory | [0006](../decisions/0006-tenant-isolation.md) rules: assignment and other authorization rows first, the session last; lock in the mode the update needs; nothing holding a session waits on a stronger-than-share user lock; inventory rows in a fixed order |
| Listener connection and long-poll mechanics | One listener per API process outside the bounded pool ([0003](../decisions/0003-database-access-and-migrations.md)); version check on timeout and reconnect |
| Business date for receipts | The shop's local date in its zone |

### Contract wording to reconcile in the phase 04 ADR (found in this review)

- [Data and API: idempotent retries](../architecture/data-api.md#idempotent-retries-and-receipts) says a same-key request still running gets **409 in progress**. The claim-first convention makes it **wait** for the first transaction (as the shift start does). Both are safe. The ADR picks one per command and corrects the contract.
- The same section says a replay returns **the recorded response**. The shift start returns **present state** so that permissions are never stale. For checkout, QR-04 requires the shopper's original receipt (same transaction, programs, progress), so a stored receipt is right there, after the current authorization and session checks. Cashier status must always be read live. The ADR records this split.
- The billing `withIdempotency` helper is not claim-first and is not to be reused for checkout ([coding](../architecture/coding.md#idempotent-operations)). It is not changed here.

### Owner decisions (material; recommendation given, nothing assumed)

| ID | Question | Options and implications | Recommendation | When |
|---|---|---|---|---|
| D1 | **Where do the capped offers that phase 04 checks out come from?** No offer authoring exists, and the brief names none. | (a) Phase 04 builds checkout only; offers are synthetic fixtures; authoring comes with campaigns in phase 06. This keeps the brief's scope, and QR-01 and QR-02 can run, but there is no retailer-visible offer until 06. (b) Phase 04 adds a minimal owner offer API (cap, branch allocation, dates, earns-loyalty flag, receipt requirement), Platinum only. Retailers get offers sooner, at the cost of a larger phase 04 and overlap with 06. | (a) | At phase 04 authorization |
| D2 | **New mobile dependencies.** The cashier must display a QR code; an in-app shopper scan needs the camera; native claim links need a scheme and associated domains, which only a standalone build can verify (deferred by decision 35 (d)). | Approve (i) a QR-rendering library for the cashier app (required to issue a QR at all), (ii) `expo-camera` for an in-app shopper scan (optional: the acceptance walks a **mobile-web** shopper, scanning with the phone's own camera), (iii) the React Native component-test library already selected in [0004](../decisions/0004-testing-and-quality-tooling.md). Universal and App Links wait for the first authorized development build. | Approve (i) and (iii); defer (ii) and native links; the mobile-web claim is the verified phase 04 shopper path | At phase 04 authorization |
| D3 | **Till identity for receipt deduplication.** The business flow deduplicates by till, but no till exists in the data model or the cashier flow. | (a) An optional till field typed with the receipt reference; the key is (retailer, shop, business date, till or none, receipt reference). (b) Tills configured per shop by the owner. (c) No till; the shop is the till. | (a) | Before the outage-claim step; may be decided during phase 04 |
| D4 | **Outage proof of purchase: storage and retention (privacy).** A receipt photo is personal data; the security contract forbids logging receipt photos, and no retention period is set. | (a) Reuse the private evidence store ([0011](../decisions/0011-verification-evidence-storage.md)) with deletion a set time after the manager's decision, subject to legal review. (b) Accept no image: shop, time and receipt reference only. | (a), with 90 days after the decision as a placeholder for legal confirmation; until confirmed, record it as provisional | Before the outage-claim step (OUT-01); recorded in the handover |
| D5 | **The local-currency receipt threshold.** The pilot needs a receipt for offers worth "US$25 or a published local-currency equivalent". No LBP equivalent is published. | (a) The owner publishes an LBP figure per market. (b) Require a receipt for every LBP offer until one is published. | (b) until (a) is decided | Before LBP offers are attached at checkout |

### Blocking phase 04 from beginning

None. D1 and D2 change what is built and should be settled at authorization. D3 to D5 can be settled during phase 04, before the steps named.

## 5. Testing readiness

Phase ownership is consistent with the [test strategy](../testing/test-strategy.md): QR-01 to QR-03 and OUT-01 (brief), QR-04 and DB-01 (phase 04), PRV-01 (phases 01 and 04). **None of these can pass yet: the features do not exist.**

| Scenario | Facility | Prerequisite |
|---|---|---|
| QR-01: concurrent last-offer allocation | Integration races staged in the transaction (ST-07 pattern), `pg_stat_activity`; two synthetic customers with verified phones | D1 (offer source); offer, inventory and redemption tables |
| QR-02: lost settlement acknowledgement and competing void | Same, plus a dropped-response transport (ST-04 pattern) | Sale versioning; confirm and void |
| QR-03: mobile-web claim, late signup, QR edit and expiry | Playwright (mobile project), the fake clock, the newcomer persona | Web claim pages; pending claims; the sign-in budget below |
| QR-04: same-operation replay and second-shopper protection | Built-API integration; camera re-read through the token digest | Claim idempotency and the receipt replay (section 4) |
| OUT-01: duplicate outage receipt; post-expiry reward | Integration with the fake clock | D3 and D4; manager review |
| DB-01: query plans and uniqueness under concurrency | `EXPLAIN` against seeded volume; concurrent inserts | The checkout migration; a seeding script |
| PRV-01 (phase 04 part) | Fake WhatsApp numbers 0190 to 0193 | Capped offers and verified identity |

**Practical approach.** Domain rules as unit tests; every race in PostgreSQL integration through the built API, staged with locks rather than sleeps; one shopper journey (mobile web, English and Arabic) and one manager review journey in Playwright; cashier issue, countdown, park, confirm and void as Maestro flows on the Android emulator against the local API (as in ST-04) plus component tests; the existing CI as the gate.
- **Sign-in budget:** the browser suite shares one address's limit of 30 sign-ins per 10 minutes, and it already uses most of it. New journeys must reuse sign-ins (as decisions 38 and 39 did).
- **Still pending after phase 04, whatever passes:** iOS (deferred; decisions 37 (c) to 40); physical devices: camera scanning, QR legibility on real screens, Universal and App Links, background and foreground of long polls, secure storage, VoiceOver and TalkBack; Safari and Firefox; real WhatsApp and Cognito; the load target (10 QR issues per second for 15 minutes with a 10,000-recipient campaign). Release acceptance keeps these as open gates.

## 6. Security and architecture readiness

Ready, with no missing prerequisite:
- **Session authorization, staff assignments and revocation, tenant isolation:** implemented and tested ([0006](../decisions/0006-tenant-isolation.md), AUTH-01). Each checkout write uses `AuthorizationService` with a named capability inside its transaction.
- **Shift identity:** the cashier's selected shop is server-side (`sessions`) and serialized (ST-04, ST-07). Every QR belongs to it.
- **Claim-first idempotency and lock order:** a reference implementation exists (`StaffService.startShift`). Phase 04 must not take a shared lock it later upgrades, must keep authorization inside the transaction, and must not return stale protected data on replay.
- **Exact money and program versions:** `parseMoneyInput`, `recordEarning` at `occurredAt`, R15.
- **Uniqueness guards:** the ledger's; checkout adds its own in its migration.
- **Credentials:** the mobile credential owner (ST-01 to ST-06) and web cookies with CSRF.
- **Providers, audit, outbox:** adapters with fakes, the breaker, the outbox with dead-letter state, audit without payloads.

Prerequisites to keep in view (not blockers): the user-disable lock rule in 0006 (no such procedure exists yet); `LISTEN` connections count against the database connection budget; claim links must be redacted in logs and telemetry from the first line of phase 04 code.

## 7. Outstanding requirements register

Owners: **Owner** (product decisions and acceptance), **Claude** (implementation in an authorized assignment), **Finance**, **Legal** (advisers), **Astra** (design), **Tech lead** (operations). Details of each known issue stay in the [handover](handover.md#known-issues-and-deferred-checks); this register classifies them.

### A. Blocks starting phase 04

None demonstrated.

### B. Must be addressed during phase 04

| Item | Owner | Evidence required |
|---|---|---|
| D1 to D5 (section 4) | Owner | Decision recorded in status |
| ADRs: replay retention (including shift records), claim and redemption limits, QR token, lock order, long poll, the in-progress and replay wording | Claude | ADRs; contract updates |
| QR-01 to QR-04, OUT-01, DB-01, PRV-01 | Claude | Integration, browser and Android evidence; query plans |
| Checkout amount entry with `parseMoneyInput` in the field's locale | Claude | Tests in both languages |
| React Native component tests ([0004](../decisions/0004-testing-and-quality-tooling.md)) | Claude, after D2 (iii) | Test run |
| Mobile shift and cashier checkout screens (handover: "mobile invitation and shift screens", phases 04 and 06) | Claude | Android emulator evidence |
| Cosmetic: invoice references wrap on narrow screens; the terms preview shows "Reward: ." before a reward is typed (handover: "UX pass in phase 04") | Claude | Screenshots |

### C. Later implementation phases

| Item | Phase | Owner |
|---|---|---|
| Returns and corrections, collection QR and short code, complaints and escalation, history, deletion intake, staff-access audit; LED-01, RWD-01 | 05 | Claude |
| Discovery, consent and preferences (R14), reminders, campaigns, reports, staged feature flags, first-brand-purchase attribution; MSG-01, OPS-01; geospatial decision; edge caching; map search and invitation QR | 06 | Claude; Owner for campaign rules |
| First-purchase offer template (proposed phase 06); Growth templates (proposed milestone G); wheel, branch passport, referral (proposed pilot milestone P) | [Template matrix](loyalty-templates.md) | Owner to schedule |
| Deployment, monitoring, restore, IaC, connection budget, managed PostgreSQL version, mobile release toolchain, help desk and status page; OPS-02 | 07 | Tech lead, Claude |
| End-to-end qualification, devices, load, retailer acceptance | 08 | Owner, Claude |
| Evidence retention sweep (90 days after closure) | After legal confirmation | Legal, Claude |
| A user-disable procedure must follow the 0006 lock rule | Whichever phase adds it | Claude |

### D. Before public or paid launch

| Item | Owner | Evidence required |
|---|---|---|
| Real providers: NetCommerce terms and sandbox, WhatsApp verification and tier, Cognito proof of concept, SES, Odoo or the accountant's tool | Finance, Tech lead | [Release readiness](release-readiness.md) rows |
| Interrupted refund recovery (production release blocker) | Claude, with the qualified gateway | Crash-injection tests in the sandbox |
| Finance validation: Lebanese tax rate, holiday calendar, bank value-date convention, market-calendar terms, compensation arithmetic, R12 worker latency | Finance | Written confirmation |
| Legal: Lebanese document names, representative IDs, retention schedules, consumer and retailer terms, privacy notices, EU readiness, account deletion wording | Legal, Owner | Signed review |
| Production deployment and recovery drills, backups, restore timing, paging | Tech lead | Drill records |
| Physical devices: QR, deep links, push, geofence, Keychain and Keystore failures, cashier tiles, VoiceOver and TalkBack, Dynamic Type; iOS signed-in states | Owner (authorization), Claude | Device records |
| Store compliance; launcher, adaptive and themed icons; native splash (decision 35 (d)) | Owner, Astra | Standalone build and store review |
| Logo A trademark clearance, written copyright assignment, typeface licence | Owner (legal) | Documents on file |
| Landing: replace the hero photograph (decision 35 (b)); stamp artwork; AI imagery terms; font licences served | Owner, Astra | Replaced assets |
| Safari and Firefox; screen readers on the web | Claude | Browser records |
| Load: 10 QR issues per second for 15 minutes with a 10,000-recipient campaign; zero lost or duplicate confirmed purchases | Tech lead | Load report |
| Security qualification: penetration test, key rotation (`VERIFICATION_CODE_KEYS`), first real administrator bootstrap | Tech lead | Reports |
| Field trials for nearby alerts | Owner | Trial records |
| Repository privacy (decision 24, deferred) | Owner | Decision |

### E. Optional improvements and technical debt

| Item | Owner | Note |
|---|---|---|
| Major-unit finance amount entry (needs the invoice currency first) | Owner | Separate proposal |
| Relaxing the money grammar's conservative refusals; mixed digit sets | Owner | Optional |
| A persistent revocation retry or operation queue on mobile | Owner | Not authorized |
| A secure random source for the app's fallback operation key | Claude | Only without a new dependency |
| iOS smoke workflow hardening (SpringBoard wait) | Owner | Needs its own authorization |
| Program drafts have no idempotency key (a double submit creates two drafts) | Claude | Harmless today |
| The subscription page's count and term inputs (native number and select), not assessed | Claude | Found under decision 39 |
| `pnpm audit`: 2 moderate `minimatch` advisories through Expo | Tech lead | Recheck on the next Expo patch |

## 8. Proposed phase 04 implementation sequence

A proposal for the owner. The brief's scope is unchanged, and the order follows dependencies.

1. **Authorization and decisions.** The owner authorizes phase 04 and answers D1 and D2. D3 to D5 follow before their steps.
2. **ADRs.** Checkout data model and lock order; replay retention; claim and redemption limits; QR token and claim link; long-poll wake-ups; the contract wording in section 4.
3. **Schema.** One forward-only migration with every constraint in the checkout index table. DB-01 uniqueness tests first, plans against seeded volume.
4. **Domain.** Sale state machine, deadlines, receipt rules, exact inputs. Unit tests.
5. **Cashier API.** Create sale and issue QR, edit, regenerate after expiry, status long poll with notify and re-read.
6. **Ordinary claim.** Claim, enrollment, ledger, sharing and exclusive choice, pending claim through signup, rescan semantics. QR-03, QR-04.
7. **Settlement.** Park and resume (where the shop's POS qualifies), Confirm paid, void, finish without offer, shift-close reconciliation. QR-02.
8. **Capped offers.** Verified identity, allocation, staff exclusion, PRV-01 degraded behavior. QR-01.
9. **Outage claims** and manager review. OUT-01.
10. **Clients.** Web claim pages (English and Arabic), cashier app screens with component tests and Maestro flows, manager review.
11. **Worker sweeps** and outbox events.
12. **Evidence and handover.** CI, status, handover, demonstration commands.

## 9. Acceptance of this review

- **Entry condition:** independently confirmed (section 1).
- **Blockers:** none (section 7 A).
- **Owner decisions:** D1 to D5, plus the template milestones in the [matrix](loyalty-templates.md#owner-decisions-collected-from-this-matrix).
- **Phase 04:** remains **not started and on hold** until the owner authorizes it separately.
