# Phase 05 readiness review

Prepared December 22, 2026 under owner decision 50 (D5), at `0b8f549`, the accepted phase 04 baseline. It answers one question: **can phase 05 begin safely once the owner authorizes it, and what must the owner decide first?** It does not start phase 05 and adds no feature, code, migration, test or business rule (decision 50, D6). Production, paid launch, store and device qualification are separate milestones ([release readiness](release-readiness.md)).

**Superseded where decision 51 differs.** Owner decision 51 (December 22, 2026) approved the register below with modifications: D7 (customer confirmation always records collection; no cashier attestation), D8 (the QR ends at the earlier of five minutes and the deadline) and D14 (the Expo app's customer screens are mandatory in phase 05, with the web functions). Decision 51 governs; this review stays as the record of the assessment ([status](status.md#owner-decisions--december-22-2026), [0021](../decisions/0021-returns-rewards-complaints.md)).

The phase brief is [phases/05-rewards.md](phases/05-rewards.md); its scope and entry condition are unchanged. Everything marked *proposed* below needs the owner's approval. Decision identifiers here (P05-D1 and so on) are working labels, not owner decision numbers.

## 1. Executive summary

**Verdict: ready subject to specific owner decisions** ([section 17](#17-readiness-verdict)).

- **Entry condition met.** "A purchase can settle exactly once end to end" is demonstrated by the accepted phase 04 implementation, its database guards and its race tests, on the final CI run ([section 2](#2-phase-04-closure-and-the-phase-05-entry-condition)).
- **Strong foundations exist.** The ledger already reverses part of an earning entry once per source and never beyond what remains (`reverseEntry`), records manager adjustments with reasons (`adjustProgress`), and keeps one reward per customer and program. Each program already stores its published return policy (`honor_until_deadline` or `pause_until_requalified`). Every credited purchase keeps its per-program inputs and ledger entry (`sale_credits`). Claim-first idempotency, the lock order, keyset pages, the in-app notice and the post-expiry seven-day deadline are reusable.
- **Nothing customer-facing for phase 05 exists yet.** No return, correction, collection, short code, collection QR, complaint, wallet, history list, support role, deletion intake or staff-read audit is implemented. The reward row has a single state (`earned`). The mobile app has no customer screens at all.
- **No technical blocker.** Three technical prerequisites must be built inside phase 05: a `return` ledger source, reward states beyond `earned`, and an append-only guard on `audit_events` (today the application could edit or delete audit rows).
- **Sixteen owner decisions** shape phase 05 ([section 15](#15-owner-decision-register)): fourteen each block one step, two can safely wait. None blocks the first steps (ADR, schema, domain rules, staff-read audit).

## 2. Phase 04 closure and the phase 05 entry condition

### Phase 04 closure

Owner decision 50 formally accepted and closed phase 04 on December 22, 2026 at `0b8f5492e784f41f3d2121c8b02bd5615e928572` ([status: phase 04 closure](status.md#phase-04-closure--december-22-2026)). Final CI: [run 51003011753](https://github.com/hadibayern8-eng/tornaki/actions/runs/51003011753), all five jobs green; unit 1,512, component 14, PostgreSQL integration 454, browser 117 (2,097 passed), 69 documented browser skips; production audit 0 high, 0 critical, 2 documented moderate; full-history secret scan 111 commits, no leaks. These counts were read from the run's own log for this review. This is **development acceptance with fake providers**, not production readiness.

### Entry condition: a purchase can settle exactly once end to end

Evidence was reused from the accepted phase 04 record; the phase 04 suites were not rerun ([acceptance evidence](status.md#acceptance-evidence-for-the-phase-04-review), [acceptance scenarios](status.md#acceptance-scenarios)).

| Aspect | Implementation | Evidence |
|---|---|---|
| Final state of a purchase | An ordinary purchase is final at `claimed` (credit recorded in the claim's transaction); a promotional one at `settled` (credit recorded only by Confirm paid). `sales_progression_guard` refuses any change to a final sale and any skipped version ([0009_checkout.sql](../../db/migrations/0009_checkout.sql#L159)) | `checkout-schema.int` |
| Transaction boundary | Confirm paid is one transaction: authorization, operation claim, session, sale lock, receipt identity, redemption, `recordEarning` per credit, sale settled, audit ([settlement.service.ts](../../apps/api/src/checkout/settlement.service.ts#L38)). The ordinary claim is one transaction: operation, session, sale, pending claim, ledger ([claims.service.ts](../../apps/api/src/checkout/claims.service.ts#L274)) | `checkout.int`, `checkout-offers.int` |
| Lock order | Assignment `FOR SHARE`, operation claim, session `FOR SHARE`, sale `FOR UPDATE` with `expectedVersion` ([sale-command.ts](../../apps/api/src/checkout/sale-command.ts#L41)); then program `FOR SHARE`, progress row ([ledger.ts](../../apps/api/src/loyalty/ledger.ts#L36)) | `checkout-races.int` (held row locks, `pg_stat_activity`) |
| Database protection | Unique claim per sale, pending claim and token; immutable `claims`; one earning per program and source (`ledger_entries_earn_once_idx`); one credit row per ledger entry (`sale_credits_entry_idx`); permanent `sales_create_key`; credited-receipt identity unique | DB-01 (20,000 sales, raced duplicates refused) |
| Idempotency and replay | Claim-first `claimOperation` ([operations.ts](../../apps/api/src/checkout/operations.ts#L48)); a cashier replay re-reads the live sale; a shopper replay returns the immutable receipt; the ledger returns its stored original result (`ledger_operations`) | QR-02, QR-04 |
| Concurrency | Confirm paid racing Void gives one final state; concurrent last-slot claims give one allocation; revocation, sign-out and refresh during Confirm paid | QR-01, QR-02, `checkout-races.int` |
| Settlement and ledger consistency | `sale_credits` moves `provisional` to `credited` with its ledger entry in the settling transaction; `reconcileProgress` checks progress against the ledger | `checkout-offers.int`, `ledger-integrity.int` |

**Assessment: met.** No concrete unresolved dependency blocks phase 05 from it. Two facts phase 05 must design around: a final sale row can never change again, so returns need their own records; and an ordinary purchase has no separate settlement step (claimed is final).

## 3. Requirements traceability matrix

Sources: business flow [Returns and reward eligibility](../product/business-flow.md#returns-and-reward-eligibility), [Completion, collection, and history](../product/business-flow.md#completion-collection-and-history), [Refused reward and support](../product/business-flow.md#refused-reward-and-support), [Cashier checkout](../product/business-flow.md#cashier-checkout), [Subscription experience](../product/business-flow.md#subscription-experience) (freeze), [Production reliability and security](../product/business-flow.md#production-reliability-and-security) (account deletion), and the contracts [checkout rules](../product/checkout-rules.md) (rules 6 to 8), [roles](../product/roles-permissions.md), [security](../security/security-privacy.md), [data and API](../architecture/data-api.md), [test strategy](../testing/test-strategy.md). "Exists" means implemented and verified in phase 03 or 04.

### A. Full and partial returns

| ID | Requirement and source | Exists | Missing | Roles | Acceptance criteria | Open decision |
|---|---|---|---|---|---|---|
| RET-01 | Find the original purchase by platform reference or POS receipt reference ("Use both references for returns and dispute lookup", Cashier checkout) | `sales.reference`, `receipt_reference`, `till_id`, `business_date`; `GET …/sales/by-reference/{reference}` returns any sale of the shop by platform reference, as the cashier view, under `qr.purchase.issue` ([sales.service.ts](../../apps/api/src/checkout/sales.service.ts#L621)) | A manager lookup by POS receipt reference too, showing credited programs and what remains returnable; outage-credited purchases; staff-read audit | Shop manager | Finds own-shop purchases by either reference; another shop's or retailer's purchase is indistinguishable from a missing one | P05-D2 |
| RET-02 | Record a full or partial return against the original purchase (checkout rule 6; business flow) | `sale_credits` (per-program inputs, quantity, ledger entry); outage claims' ledger entries | Return records separate from the immutable sale; return lines per program | Shop manager | A full return reverses every credited program's entry completely; a partial return reverses only the returned part | P05-D1, P05-D3 |
| RET-03 | Several partial returns against one purchase; never more than was bought | `reverseEntry` sums every earlier reversal of the entry under the progress lock and refuses `reversal_exceeds_entry` ([ledger.ts](../../apps/api/src/loyalty/ledger.ts#L508)) | Remaining returnable quantity and spend per program, shown to the manager | Shop manager | Two returns of 1 item each from 3 stamps leave 1; a third return of 2 is refused with nothing written | — |
| RET-04 | Items kept keep counting under each program's rules | Template matrix's derived return rules ([loyalty templates](loyalty-templates.md)) | Domain function: recompute what the kept inputs earn under the **original** version and reverse the difference | — | Stamp: 1 cup of 3 returned removes `stampsPerItem`. Points: $12.99 earned 12, $5.00 returned leaves 7. Visit: kept spend below the minimum removes the visit | Interpretation I1 |
| RET-05 | Reverse the original award, judged under the rule that applied ("Returns reverse the original award", Recommended launch decisions) | Reversal keeps the original entry's version ([ledger.ts](../../apps/api/src/loyalty/ledger.ts#L569)) | `return` as a ledger source kind | — | The reversal references the original entry and version; a later correction or extension of the program changes nothing | — |
| RET-06 | Shared programs credit and reverse once across participating shops (Christmas Royal example; LED-01) | One progress row per customer and program; reversal stays in the original's program and customer (foreign key) | — | — | LED-01 | — |
| RET-07 | Brand and retailer isolation | Composite tenant keys; programs of one brand | Return and lookup scoped to the manager's shop | — | A Guerlain return never touches Dior progress; another retailer's purchase answers like a missing one | — |
| RET-08 | No duplicate return | Claim-first operations; reversal unique per entry and source | Permanent return operation key (like `sales_create_key`) | Shop manager | A retry or double click records one return; same key with another body is refused | — |
| RET-09 | Corrections carry reasons and appear in history (checkout rule 6; Cashier checkout: "The manager corrects the purchase and records the reason") | `adjustProgress` with reason, once per source ([ledger.ts](../../apps/api/src/loyalty/ledger.ts#L615)); `sale.correct` capability defined | Correction command bound to a purchase; customer-visible history line | Shop manager | Customer and manager see the same correction and reason | P05-D5 |
| RET-10 | Currency rules (R15; exact minor units) | `parseMoneyInput`, `programEarningInputs`, R15 enforcement | Returned spend entered in the program's currency only | Shop manager | Arabic and English entry; no conversion | — |
| RET-11 | Authorization and audit: "After settlement only a manager can record a return"; "Require receipt/reason" (roles) | `sale.return` and `sale.correct` capabilities (manager only); in-transaction assignment and session checks | Commands using them | Shop manager | Cashier, owner and other shops refused; every return audited | P05-D2, P05-D3 |
| RET-12 | Tornaki records the return; the refund itself happens in the retailer's POS | Business flow keeps card and payment data out; no POS integration exists | Clear wording on every return screen | — | No money moves in Tornaki; no payment, refund or stored value is created | — |
| RET-13 | Returns of promotional (capped-offer) purchases | `redemptions` (settled), offer stock | Rule for the offer slot and once-per-number entitlement after a return | Shop manager | Per P05-D4 | P05-D4 |

### B. Reward eligibility after returns

| ID | Requirement and source | Exists | Missing | Acceptance criteria | Open decision |
|---|---|---|---|---|---|
| ELG-01 | Recalculate progress in every still-in-progress program the purchase credited (business flow) | Ledger reversal updates progress in the same transaction | Program-open check at the return instant | A return touches each credited program once | P05-D1 |
| ELG-02 | Honor policy: an uncollected reward stays collectable until its original deadline | `programs.return_policy` stored, immutable after publication | Policy application after a reversal | 10/10 to 9/10 under honor: reward still collectable | — |
| ELG-03 | Pause policy: collection paused until the customer qualifies again within the program dates | Same | Reward state `paused`; resume when the balance is back at the threshold before the program ends | 10 to 9, buy 1, back to 10: collectable again; program ends while paused: expired | Interpretation I2 |
| ELG-04 | Return after collection below the threshold: link the return to the collected reward and open a manager case | — | Review case, manager resolution with reason | Case opened once per return and reward; manager records the resolution | P05-D6 |
| ELG-05 | Several programs affected by one return each apply their own policy | Per-program credits | Per-program policy application | Two programs, honor and pause, behave independently | — |
| ELG-06 | Program expiry, subscription freeze and expiry leave history and earned rewards as approved ("A freeze does not extend program dates or reopen expired rewards") | `program_progress.completed_at` set once; badge kept; `individual_collect_until` | Derived expiry state | A reversal never removes the badge or completion time | — |
| ELG-07 | Immutable history | Append-only ledger entries, versions, operations (triggers) | — | No ledger row is updated or deleted | — |

### C. Reward collection

| ID | Requirement and source | Exists | Missing | Roles | Acceptance criteria | Open decision |
|---|---|---|---|---|---|---|
| COL-01 | Reward states: earned (awaiting collection), collected, expired; plus paused and under complaint from the rules above | `program_rewards.status` allows only `earned` ([0006](../../db/migrations/0006_programs_ledger.sql#L213)) | States, timestamps, actor and shop of collection | — | Each transition audited; expiry derived from the clock, never from a late worker | — |
| COL-02 | Collection deadline shown when earned: the program's end, or an individual deadline (post-expiry outage credit, upheld complaint) | `individual_collect_until`, `postExpiryCollectionDeadline` ([deadlines.ts](../../packages/domain/src/checkout/deadlines.ts#L67)) | One `collectionDeadline(reward, program)` rule | — | Shown in English and Arabic with the zone's local time | P05-D9 |
| COL-03 | Customer shows a short code; cashier enters it in the program tile and sees the exact reward to hand over | `reward.verify_code` capability (cashier, manager); program tiles | Short code issue and verification, rate limits | Customer, cashier | Correct code at a participating shop shows the reward without the customer's identity; wrong shop, brand or retailer answers like a wrong code | P05-D7 |
| COL-04 | Cashier displays a single-use collection QR valid five minutes; the customer scans it to confirm receipt | `qr.collection.issue` capability; QR rendering (`qrcode-generator`, `QrCode.tsx`); purchase-token pattern (32 random bytes, digest only, link fragment) | Collection tokens, confirmation command | Cashier, customer | Confirmation consumes the token once and records one collection per reward | P05-D7, P05-D14 |
| COL-05 | Expiry permits reissue up to the collection deadline | — | Reissue invalidating the previous token | Cashier | Fresh QR before the deadline; none after it | P05-D8 |
| COL-06 | Collection at any participating shop of the program, also during a freeze ("collection-only access") | Tiles show `frozen`; purchase QR refused when frozen | Collection allowed while frozen; refused at non-participating shops | Cashier | RWD-01 and freeze test | Interpretation I6 |
| COL-07 | Simultaneous attempts, lost answers, duplicate submissions | Claim-first operations, row locks | Reward row lock; unique collection per reward (data and API index table) | — | Two cashiers, two devices: one collection; lost answer recovers the outcome | — |
| COL-08 | Cancellation or a failed collection | — | Explicit cancel of a live collection QR | Cashier | Cancelled QR refused; reward still collectable | P05-D7 |
| COL-09 | Collection after program expiry only within an individual window | `individual_collect_until` | Same rule as COL-02 | Cashier | Refused after the deadline; allowed inside an upheld or outage window | — |
| COL-10 | Fraud protections: issuing cashier cannot confirm their own collection; codes and QRs are single use and short-lived; rate limits | Self-claim refusal pattern; rate limiter | Same rules for collection | — | Self-confirmation refused; brute-forcing short codes throttled | — |

### D. Customer wallet and history

The wallet is the customer's view of their **loyalty records**: active programs and progress, earned, collected and expired rewards, badges, purchases, returns, corrections and complaints. It holds no money, balance or stored value: the business flow keeps "spendable wallets" a separate product to evaluate later (Recommended launch decisions, "How do points work?").

| ID | Requirement and source | Exists | Missing | Acceptance criteria | Open decision |
|---|---|---|---|---|---|
| WAL-01 | Progress in active programs, grouped by brand and retailer | `program_progress`; `currentProgress` | `GET /v1/me/wallet` (route family named in [data and API](../architecture/data-api.md#api-families)) | Only the signed-in customer's own records | P05-D14 |
| WAL-02 | Earned, collected and expired rewards with deadlines and badges | `program_rewards`, `completed_at` | Reward views and states | Badge stays after expiry; incomplete programs show their final progress (8/10) | — |
| WAL-03 | Purchase and receipt history with returns and corrections | `GET /v1/me/purchases/{saleId}` (one purchase), `GET /v1/me/outage-claims`; `claims_customer_idx` | Paged history list; history index `ledger_entries(customer_id, …)` (planned for phase 05 in data and API) | Keyset pages; a return and a correction appear with their reasons | — |
| WAL-04 | Complaint status visible to the customer | — | Complaint views | Status and next deadline in both languages | — |
| WAL-05 | Retailer history for managers ("so the customer, manager and support agent see the same history", Promotional sale settlement) | `GET …/sales` (open and reconciliation lists only) | Shop purchase history with returns, corrections and collections | Same facts as the customer's view, within the manager's shop | P05-D12 |
| WAL-06 | English and Arabic, Western digits (decision 22), RTL | i18n packages, `text-direction.ts`, `ltr.tsx` | New catalogs | UX-01 for each new journey | — |
| WAL-07 | Retention: minimal history kept 24 months after program close (proposed default, Answers to the 17 review questions, 6) | — | Nothing to delete in phase 05 | No deletion job is added | P05-D16 |

### E. Refused rewards and complaints

| ID | Requirement and source | Exists | Missing | Roles | Acceptance criteria | Open decision |
|---|---|---|---|---|---|---|
| CMP-01 | Customer reports a refusal from the reward record | `dispute.respond` capability (manager) | Complaint filing, one open complaint per reward | Customer | Duplicate filing returns the open case | P05-D11 |
| CMP-02 | Manager's first response within 24 elapsed hours of filing, weekends included | — | First-response due time; response command | Shop manager | Response at 23:59:59.999 counts; nothing extends it | P05-D10 |
| CMP-03 | Missed deadline escalates automatically to platform support | Worker, jobs, outbox, sweeps with conditional updates | Escalation sweep; support queue | Worker; support | Escalated once at the due instant, whatever the weekday (RWD-01) | P05-D13 |
| CMP-04 | Investigation may continue after a timely first response; the customer can escalate an unresolved case | — | Customer escalation | Customer | Escalation available while unresolved | P05-D10 |
| CMP-05 | Subscription expiry with a complaint open: support takes over immediately, even inside the 24 hours | Effective entitlement (`lapsed`), [effective.ts](../../packages/billing/src/effective.ts) | Takeover at expiry (sweep and check on read) | Worker; support | Takeover at the coverage end; case history kept | Interpretation I3 |
| CMP-06 | A freeze preserves open disputes; customers keep complaints during a freeze | Freeze blocks earning, publishing, campaigns and alerts only | Complaint commands ignore the freeze | All | Dispute status survives a freeze (brief) | — |
| CMP-07 | Upheld before expiry: seven calendar days to collect from the pickup notice; support coordinates pickup when the subscription expired | In-app notice and the post-expiry deadline pattern (phase 04) | `pickup_available` notice; individual deadline | Manager or support | Deadline set once from the confirmed notice, never shortened | P05-D9 |
| CMP-08 | Reward expiry during an investigation | — | Complaint survives expiry; uphold grants the window | — | Expired, then upheld: collectable for seven days | — |
| CMP-09 | Customer notices are transactional (R14: "complaint responses and resolution notices", "requested pickup confirmations") | `customer_notices` (kind `reward_ready` only) | More notice kinds | — | No promotional content; sent without marketing consent | — |
| CMP-10 | Auditability and abuse protection | `audit_events`; rate limiter | Append-only actions per case; limits per customer | — | Every action audited; filing rate-limited | — |
| CMP-11 | Distinct from outage receipt disputes (R19, Support Supervisor, deferred by decision 44, D7) | Outage cases go `needs_support` uncredited | Nothing: phase 05 must not build R19 | — | No reward complaint reaches the outage queue and vice versa | P05-D13 |

### F. Customer deletion requests

| ID | Requirement and source | Exists | Missing | Acceptance criteria | Open decision |
|---|---|---|---|---|---|
| DEL-01 | In-app deletion request and a public web request page (Production reliability and security: Account deletion) | Public page `legal/account-deletion` with placeholder text ([page.tsx](../../apps/web/app/%5Blocale%5D/legal/%5Bpage%5D/page.tsx)); sessions, `revoke-all` | Intake record, status, confirmation | One open request per customer; repeat returns it | P05-D15 |
| DEL-02 | Verify the requester | Sign-in by phone code or provider; recent-sign-in rule used for linking | Verification step | Only the account holder can file or see it | P05-D15 |
| DEL-03 | Show what is pending: rewards, open purchases, open complaints | Data exists | Pre-deletion summary | Customer sees what would be lost | — |
| DEL-04 | Retain required records; never delete irreversibly in phase 05 | Every foreign key to `users` blocks deleting the user (`ON DELETE RESTRICT` or the default `NO ACTION`); ledger, versions and claims append-only | Processing (anonymization) deferred to legal confirmation | No row deleted or anonymized; the request stays pending processing | P05-D16 |

### G. Staff-access audit

| ID | Requirement and source | Exists | Missing | Acceptance criteria | Open decision |
|---|---|---|---|---|---|
| AUD-01 | Log privileged access without copying sensitive payloads (security) | Evidence reads and refusals audited (`evidence.accessed`, `outage_evidence.accessed`); no payloads in audit | Audit of staff reads of customer-linked records: return lookup, shop history, complaint case, support case, deletion request | Each such read writes one event with actor, subject, shop, record ID; no content | — |
| AUD-02 | Audit integrity | `audit_events` has **no** append-only guard ([0002_identity.sql](../../db/migrations/0002_identity.sql#L166)); `append_only_guard()` exists since 0006 | Update, delete and truncate refused on `audit_events` | Direct SQL update or delete refused | — |
| AUD-03 | Least exposure by role | Cashiers never see the shopper's identity; outage reviews show no online shopper | Rule for complaint and return screens | Per P05-D12 | P05-D12 |
| AUD-04 | MFA where approved | Owners and platform staff (every platform capability) | Support capabilities behind MFA | Support without MFA refused | — |
| AUD-05 | Cross-tenant isolation; no existence oracle | Same 403 for foreign and missing; composite keys | Same for every new route | Tenant tests for every new route | — |
| AUD-06 | Audit retention | Kept indefinitely today | Legal schedule | Nothing deleted | P05-D16 |

## 4. Existing implementation inventory

| Area | Reusable today | Where |
|---|---|---|
| Authentication and account continuity | Revocable sessions, single-flight refresh, `X-Tornaki-Account` (`account_changed`), resumed-page checks | `apps/api/src/auth`, `apps/web/lib/session-client.ts`, `use-account.ts`, `account-presence.ts`; [0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5 |
| Retailer and staff authorization | Named capabilities including `sale.return`, `sale.correct`, `qr.collection.issue`, `reward.verify_code`, `dispute.respond` | [permissions.ts](../../packages/domain/src/permissions.ts); `AuthorizationService`; [0006](../decisions/0006-tenant-isolation.md) |
| Platform staff | Roles, MFA, dual control, conflict refusal; no support role | [platform-permissions.ts](../../packages/domain/src/platform-permissions.ts); [0009](../decisions/0009-platform-staff-and-privileged-access.md) |
| Shops, brands, multi-location programs | Composite keys, fixed participating shops, one zone per program | `apps/api/src/loyalty`, [0014](../decisions/0014-programs-and-loyalty-ledger.md) |
| Program versions and return policy | Append-only versions, complete snapshots, `return_policy` immutable once published | [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md) |
| Eligibility and entitlement | `loadHistoricalEntitlement` (at the purchase instant), `loadEffectiveEntitlement` (now) | `packages/billing/src/history.ts`, `effective.ts` |
| Ledger and progress | `recordEarning`, `reverseEntry`, `adjustProgress`, `currentProgress`, `reconcileProgress`; stored original results | [ledger.ts](../../apps/api/src/loyalty/ledger.ts) |
| Rewards and deadlines | One reward row per program and customer; `individual_collect_until`; reward-ready notice | `program_rewards`; [checkout worker](../../apps/worker/src/checkout.ts#L196) |
| Checkout and settlement | Sales, claims (immutable receipts), `sale_credits`, redemptions, receipts | `apps/api/src/checkout` |
| Receipt reconciliation | Receipt identity with optional till, outage matching | `receipts.ts`, `outage-matching.ts` |
| Purchase history | One purchase and outage claims for the customer; open and shift-close lists for staff | `checkout.controller.ts` |
| Support and administration | Verification, moderation and finance consoles; outage cases wait `needs_support` | `apps/web/components/dashboard/admin*.tsx` |
| Subscription expiry and freeze | Effective states including `lapsed`, `frozen` from the clock | `packages/domain/src/billing/effective.ts` |
| Audit | `audit_events`, `writeAudit`, evidence-read events | `apps/api/src/audit.ts` |
| Evidence storage | Private store, quarantine, scanner fakes, bounded proof places | [0011](../decisions/0011-verification-evidence-storage.md), [0020](../decisions/0020-proof-capacity-and-related-purchases.md) |
| Notifications and worker | Outbox, durable jobs, sweeps with `FOR UPDATE SKIP LOCKED`, in-app notices | `apps/worker/src` |
| Mobile and web navigation | Cashier panel, tiles, checkout screen; web claim, outage, dashboard and console pages | `apps/mobile/src`, `apps/web/app/[locale]` |
| API and database contracts | OpenAPI rules, `{code, message}` errors, keyset pages, claim-first keys | [data and API](../architecture/data-api.md), [coding](../architecture/coding.md) |

## 5. Missing functionality

1. Return and correction records, lookup of final purchases, the `return` ledger source, remaining returnable quantities.
2. Reward states (paused, collected, expired, under complaint), the return policy's effect, the post-collection review case.
3. Short codes, collection tokens and confirmation, reissue, cancel, collection during a freeze.
4. Wallet and history read models with pages; a manager's shop history; the customer-history index.
5. Complaints: filing, first response, 24-hour escalation, customer escalation, support takeover at expiry, resolution, the seven-day window, notices.
6. A platform support role for reward complaints, its queue and case screen.
7. Deletion intake (app and web), pending-items summary, status.
8. Staff-read audit events and the append-only guard on `audit_events`.
9. Customer screens: the app has none; the web has claim and outage pages only.
10. Cashier collection screens; manager returns, corrections, reviews and complaints screens; the console's support and deletion views.

## 6. Business-flow examples

Synthetic names from the business flow. Dior A and Dior B share **Christmas Royal** (10 stamps, one per cup). Guerlain runs its own 5-visit card ($20 minimum).

| # | Situation | Expected result under the approved rules |
|---|---|---|
| 1 | Layla buys 4 cups at Dior A and 4 at Dior B (8/10), then 3 cups at Dior A (11/10, reward earned). Same day she buys at Guerlain ($25, visit 1/5) | One Christmas Royal progress row; Guerlain separate |
| 2 | She returns 1 cup of the last 3 to the Dior A manager | Christmas Royal 11 to 10; still at the threshold, so the reward is unaffected; Guerlain unchanged (LED-01) |
| 3 | She returns a second cup | 10 to 9. **Honor:** reward still collectable until the program ends. **Pause:** collection paused; one more cup at Dior A or B before the end makes it collectable again |
| 4 | She already collected the reward, then returns a cup | Progress 10 to 9; the return is linked to the collected reward and a manager case opens; the manager records a resolution (P05-D6) |
| 5 | Guerlain purchase of $25 with $10 returned | Kept spend $15 is below the $20 minimum: the visit is reversed (derived rule, I1) |
| 6 | Collection at Dior B: she shows her short code, the cashier sees "1 free Christmas Royal gift", hands it over, shows a collection QR; she scans it | One collection recorded at Dior B; a second scan or another cashier's attempt gets "already collected" |
| 7 | The collection QR expires before she scans | The cashier issues a fresh QR; allowed until the collection deadline |
| 8 | Dior A refuses the reward on Friday 18:00 two days before the program ends; she reports it at 18:05 | Manager must respond by Saturday 18:05 (elapsed hours). Silent manager: escalated to support at Saturday 18:05. Upheld Monday: she gets seven calendar days from the pickup notice, although the program ended Sunday (RWD-01) |
| 9 | The retailer's subscription lapses Tuesday with her complaint open since Monday | Support takes over Tuesday at the coverage end, inside the manager's 24 hours |
| 10 | The account is frozen for a failed renewal while her complaint is open | The complaint and its status continue; earning stops; collection-only access continues |

## 7. Proposed architecture

*Proposed.* One modular API and one worker, as today; no new service, store or infrastructure. Each module owns its writes; the ledger stays the only writer of ledger entries and progress. Every write is one transaction with its audit event, operation record and outbox events, and no network call inside it.

| Module (proposed location) | Responsibility | Reuses | Depends on | Boundary with phases 03 and 04 | Necessary |
|---|---|---|---|---|---|
| `packages/domain/src/returns/` | What the kept inputs earn and how much to reverse, per template, under the original version | `earnedUnits`, `programEarningInputs`, `parseMoneyInput` | Programs domain | Pure functions; no change to earning rules | Yes |
| `packages/domain/src/rewards/` | Reward state transitions, collection deadline, upheld window, short-code format, complaint deadlines and transitions | `postExpiryCollectionDeadline`, zoned time | — | Extends the phase 04 deadline helpers without changing them | Yes |
| `apps/api/src/loyalty/` (extended) | `reverseEntry` accepts the `return` source; reward state changes caused by balance changes (pause, requalify) in the same transaction as the entry | `applyToProgress`, `reconcileProgress` | Rewards domain | Narrow extension of the phase 03 ledger; earning unchanged | Yes |
| `apps/api/src/returns/` | Purchase lookup for returns, return and correction commands, post-collection review case | `claimOperation`, `AuthorizationService`, `sale_credits`, ledger | Ledger, rewards domain | Reads sales and outage claims; never updates a final sale | Yes |
| `apps/api/src/rewards/` | Short-code verification, collection QR issue, reissue, cancel and confirmation | QR token pattern ([secrets.ts](../../apps/api/src/checkout/secrets.ts)), rate limiter, tiles | Ledger (reads), entitlement | Separate from purchase QRs and their tables | Yes |
| `apps/api/src/complaints/` | Filing, manager response, customer escalation, support queue and decisions, pickup windows | Platform authorization, keyset pages, notices | Rewards, billing effective state | No link to outage claims or R19 | Yes |
| `apps/api/src/wallet/` | Read models: customer wallet and history, manager shop history | `currentProgress`, claims receipts, pagination | Ledger, rewards, complaints (reads) | Replaces nothing; `GET /v1/me/purchases/{id}` stays | Yes |
| `apps/api/src/privacy/` | Deletion intake; the staff-read audit helper used by every module above | Sessions, audit | — | Intake only; no deletion | Yes |
| `apps/worker/src/rewards.ts` | Complaint escalation sweep, support takeover at subscription expiry, notice delivery for the new kinds | Phase 04 sweep and notice patterns | Complaints, notices | Beside `checkout.ts`; same concurrency bounds | Yes |
| `packages/contracts`, `packages/i18n` | Request schemas; English and Arabic catalogs (`returns`, `rewards`, `complaints`, `privacy`) | Existing patterns | — | Additive | Yes |
| Web (`apps/web`) | Manager returns, corrections, reviews and complaints; customer wallet, history, collection confirmation, complaints and deletion request; console support queue | Dashboard shell, keyset lists, `pending-operation.ts`, account gate | API | New pages and components only | Yes (customer part per P05-D14) |
| Mobile (`apps/mobile`) | Cashier: short code from the tile, reward shown, collection QR with countdown, reissue, cancel. Customer: per P05-D14 | `checkout-flow.ts` pattern, `QrCode.tsx`, operation IDs, credential owner | API | New flow and screen; tiles gain one action | Cashier yes; customer per P05-D14 |
| A separate support or deletion service, a cache, a queue product | — | — | — | — | **No** |

**Lock order (proposed for the ADR).** Authorization rows `FOR SHARE`, operation claim, session `FOR SHARE`; then the purchase (sale or outage claim) `FOR SHARE` or the return aggregate; then program `FOR SHARE`, progress `FOR UPDATE`, reward `FOR UPDATE`, complaint `FOR UPDATE`. Collection and complaint commands start at the reward. Nothing that holds a later row waits on an earlier one, consistent with [0006](../decisions/0006-tenant-isolation.md).

**Expiry by the clock.** As for subscriptions, a reward's expiry and a token's expiry are computed from the clock on every read and command; sweeps only tidy stored status and send notices, so a late worker never extends or shortens a right.

## 8. Database and ledger requirements

*Proposed*, one forward-only migration (next number `0013`), additive; 0001 to 0012 untouched.

| Change | Purpose and constraints |
|---|---|
| `ledger_entries.source_kind` gains `return` | A reversal's source is the return; `ledger_entries_reversal_once_idx` already makes it once per entry and return |
| `purchase_returns` | Retailer, shop, the purchase (sale or outage claim, exactly one), recorded by, reason, POS reference per P05-D3, permanent operation key unique per actor, time. Composite tenant keys; append-only |
| `purchase_return_lines` | Per program: returned inputs, reversed quantity, ledger entry (unique). Remaining quantity is derived from the ledger under the progress lock (`reverseEntry` already refuses more) |
| `program_rewards` | States beyond `earned` (paused, collected, under complaint; expired derived), collected at, shop and cashier, upheld window; guards: a collected reward never changes state again; `individual_collect_until` never shortened (existing rule) |
| `reward_codes` | Short code digest per open reward, unique among open rewards of a retailer; rotation on reissue |
| `collection_tokens` | Token digest unique; at most one live token per reward (partial unique); deadline; consumed once |
| `reward_collections` | One per reward (unique `reward_id`, as the [index table](../architecture/data-api.md#indexes-and-uniqueness-for-checkout) requires) |
| `reward_reviews` | Return-after-collection case: return, reward, status, resolution, reason, manager |
| `complaints`, `complaint_actions` | One open complaint per reward (partial unique); filed at, first-response due, responded, escalated (cause), owner (shop or support), resolution, upheld window; actions append-only |
| `customer_notices.kind` | Adds pickup-available, complaint-response, complaint-resolved and return-recorded kinds (transactional) |
| `deletion_requests` | One open request per user (partial unique), channel, verification, status; nothing deleted |
| Platform staff | A support role and its capabilities (per P05-D13) |
| `audit_events` | Append-only guard (update, delete, truncate refused) and an index for staff-read queries by subject |
| Indexes | Customer history `ledger_entries(customer_id, recorded_at, id)`; complaints due `(first_response_due_at)` where awaiting first response; support queue; shop history; each with a DB-01 plan |

Ledger rules kept: entries immutable; reversals reference originals; progress equals the ledger sum (`reconcileProgress`); completion and the badge happen once; a reversal never removes a reward row.

## 9. Security and privacy assessment

| Topic | Assessment | Required in phase 05 |
|---|---|---|
| Tenant isolation | Composite keys and server-side scope are proven (AUTH-01, `identity.int`) | Every new route gets foreign-tenant and missing-record tests with identical answers |
| Customer data minimization | Cashiers never see shopper identity; outage reviews name nobody | Short-code verification shows the reward only. Manager and support views follow P05-D12 |
| Short codes | A short code is guessable by design | Bound to an open reward and retailer, checked only at participating shops, rate-limited per cashier and shop, never logged |
| Collection tokens | Same threat as purchase tokens | 32 random bytes, digests only, link fragment, never in audit, logs or telemetry |
| Staff-read audit | Only evidence reads are audited today; audit rows are mutable | AUD-01 and AUD-02 from the first line of phase 05 code |
| MFA | Owners and platform staff only, by business rule | Support behind MFA; manager returns without MFA, as approved |
| Account replacement | One account per page (P04-13) | Every new web page names its account and clears on change; complaints and deletion forms keep nothing in browser storage |
| Deletion | Foreign keys to `users` block deleting a customer, so irreversible deletion cannot happen by accident | Intake only; processing waits for legal retention (P05-D16) |
| Evidence | Production storage and scanning deferred | No complaint uploads unless P05-D11 says otherwise |
| Notices | Transactional only | No promotional content (R14) |

## 10. Concurrency and recovery matrix

*Proposed protections*; nothing is implemented. "Staged" means races held with row locks and checked in `pg_stat_activity`, as in phase 04.

| Scenario | Authoritative outcome | Existing protection | Proposed protection | Idempotency and retry | Regression test | Open decision |
|---|---|---|---|---|---|---|
| Two managers return the same purchase | Both apply if the sum fits; otherwise the second is refused | Progress `FOR UPDATE`; `reversal_exceeds_entry` | Lock the purchase `FOR SHARE` then progress; remaining computed under the lock | Each return its own key; same key replays | Staged two-manager race | P05-D2 |
| Concurrent partial returns exceeding the quantity | One succeeds, the other `return_exceeds_purchase`, nothing written | Same | Same | Same | Staged; sum of reversals ≤ original | — |
| Return racing collection | Serialized: return first, then collection sees `paused` (pause) or proceeds (honor); collection first, then the return opens a review case | Progress lock | Return locks progress then reward; collection locks the reward | Both replayable | Staged both orders | P05-D6 |
| Two cashiers collect the same reward | One collection | — | Reward `FOR UPDATE`; unique collection per reward | Loser gets `already_collected` | Staged | — |
| Two devices scan one collection QR | One confirmation; the other `already_processed` without identity | Purchase-token pattern | Unique consumed token; one collection per reward | Same customer's retry returns the original confirmation | Built API, two clients | — |
| QR expiry during confirmation | The commit instant decides: before the expiry it counts, after it is refused | Exact deadlines (QR-03) | Deadline checked under the reward lock with the transaction's clock | Refused confirmation can be retried with a fresh QR | Fake clock, millisecond boundary | P05-D8 |
| Reissue racing confirmation of the old QR | One wins: a committed confirmation makes the reissue `already_collected`; a committed reissue invalidates the old token | Edit-invalidates pattern | Both lock the reward | Replays read live state | Staged both orders | — |
| Manager correction racing a return | Serialized on progress; each applies to the remaining quantity | Progress lock | Same | Own keys | Staged | P05-D5 |
| Reward expiring during a complaint | Expiry is by the clock; the complaint stays open; uphold grants the window | — | Complaint keeps its own state; uphold sets the deadline once | Uphold replayable | Fake clock | P05-D9 |
| Subscription expiry during complaint handling | Support owns the case from the coverage end; a manager response committed before it stands | Effective state by the clock | Owner check inside each command; takeover sweep is conditional | Sweep rerun changes nothing | Fake clock, response at the boundary | I3 |
| Duplicate escalation jobs | One escalation | Sweeps with `SKIP LOCKED` | Conditional update (`escalated_at IS NULL`); unique escalation action | Rerun no effect | Two workers | — |
| Delayed notifications | Rights never depend on worker latency; the seven days start at the confirmed notice | Phase 04 notice pattern | Same for new kinds; due times stored, not inferred from the notice | Notice unique per event and kind | Worker stopped then resumed | — |
| Lost network responses | The client recovers the committed outcome with the same key | Claim-first, `pending-operation.ts` | Same for every new command | Same key; never "in progress" | Lost-answer transport tests | — |
| Account replacement during a sensitive operation | The request runs under its own account or is refused | `X-Tornaki-Account`, page clearing | Same on every new page | Refused request changes nothing | Two accounts, one browser | — |
| Deletion request during an unresolved dispute | Intake accepted; complaint continues; nothing deleted | — | Intake records open items | One open request per user | Integration | P05-D15 |

## 11. Mobile, web and dashboard scope

| Surface | Screens (proposed) | Notes |
|---|---|---|
| Cashier app | Tile action **Verify reward code**; reward to hand over; collection QR with five-minute countdown; reissue; cancel; collected confirmation | Android emulator and component tests; frames `CSH-04-007` and the CUS-05 rewards frames of the [design reference](../ux/mobile/README.md) |
| Customer (per P05-D14) | Wallet (programs, rewards, badges); reward detail with short code and deadline; collection confirmation; history with returns and corrections; complaint filing and status; deletion request | Mobile web first is the verifiable path today; the app has no customer screens |
| Retailer dashboard (manager) | Find a purchase; record a return; correction; post-collection review cases; complaints (first response, resolution); shop history | English desktop and Arabic Pixel 7 journeys |
| Platform console (support) | Complaint queue (escalated, taken over), case detail, decision with reason, pickup coordination note | MFA; separate from verification, moderation and finance |
| Public web | Account-deletion page leads to the signed-in request | Legal text still pending |

Every surface: English and Arabic, Western digits, state matrix (happy, loading, empty, denied, expired, offline, retry), one primary action per state ([screens](../ux/screens.md), [UI patterns](../ux/ui-patterns.md), [colors](../ux/colors.md)).

## 12. Testing and acceptance plan

| Scenario | Level | Plan |
|---|---|---|
| **LED-01** | PostgreSQL integration (fake clock), built API | Earn at Dior A and B into one program; buy at Guerlain; return one item at Dior A; assert one reversal referencing the original entry and version, Dior progress once, Guerlain untouched, `reconcileProgress` clean; retry the return (same key), replay; another retailer's manager refused like a missing purchase |
| **RWD-01** | Integration (fake clock), worker | Collection QR expires; fresh QR before the deadline, refused after; refusal filed Friday evening near the program end; manager silent; escalation exactly 24 elapsed hours later on Saturday; support upholds; pickup notice; seven calendar days in the program zone; collection inside, refusal after |
| Reward and receipt history for both roles | Integration and browser | Customer wallet and history; manager shop history; same facts, own scope only |
| Return after collection | Integration | Review case opened once; manager resolution recorded; customer sees it |
| Open complaint when a retailer expires | Integration (fake clock) | Takeover at the coverage end inside the 24 hours; manager response refused after takeover |
| Dispute survives a freeze | Integration | Freeze; complaint continues; collection-only access works; purchase QR refused |
| Duplicate protection | Integration, DB-01 | Returns, collections, complaints and escalations raced; unique constraints refuse every duplicate; plans recorded |
| Tenant isolation and privacy | Integration | Every new route from another retailer, shop and customer; no existence oracle; staff-read events written |
| English and Arabic (UX-01) | Browser, component | Manager return and complaint journeys; customer wallet, collection and complaint journeys; console support case |
| Domain rules | Unit | Return arithmetic per template, deadlines, transitions, short-code format |
| Cashier collection | Component tests; Android emulator | Code entry, QR, countdown, reissue, cancel, lost answer, Arabic |

**Constraints.** The browser suite shares 30 sign-ins per address in 10 minutes; new journeys must reuse sign-ins. Races are staged with locks, never sleeps. **Deferred, whatever passes:** iOS simulator (decision 37 (c), kept by decision 50, D7), physical devices and phone cameras, Safari and Firefox, real push, WhatsApp and email delivery.

## 13. External dependencies

| Dependency | Phase 05 local approach | Classification |
|---|---|---|
| Real notification providers (push, WhatsApp, email) | In-app notices only; fakes | Production-release dependency |
| Production evidence storage and malware scanning | No complaint uploads (P05-D11 recommendation) | Production-release dependency, only if uploads are approved |
| Support operations and weekend coverage ("Budget weekend escalation coverage separately", Answers to the 17 review questions, 8) | Console queue for synthetic staff | Production-release dependency (staffing) |
| Legal retention schedules and deletion processing | Intake only; nothing deleted | Production-release dependency; P05-D16 |
| Published escalation and remedy terms ("following legal review", Retailer and customer experience) | Screens state facts only | Production-release dependency |
| POS or payment integration | None; returns are recorded manually; refunds stay in the POS | Out of scope; later roadmap |
| Future templates (reward choice, wheel, referral, category discovery) | Basic templates only | Later roadmap (proposed milestones in the [template matrix](loyalty-templates.md)) |
| Outage governance (R16, R18) and Support Supervisor (R19) | Untouched | Explicitly deferred (decision 44, D7) |

No paid service, cloud resource or external infrastructure is needed. Zero expenditure holds.

## 14. Deferred functionality

| Item | Why it is not in phase 05 |
|---|---|
| Support Supervisor and contested outage receipts (R19) | Deferred by decision 44, D7 |
| Outage declaration and claim windows (R16, R18) | Deferred, production-release dependency |
| Collection and pickup nudges, reminders, campaigns | Marketing (R14), phase 06 |
| Reports (collected, expired, disputed) and flagging repeated corrections | Phase 06 |
| Deletion processing, anonymization, backup deletion replay | Legal retention first |
| Monetary wallet, stored value, payments, refunds through Tornaki | Not approved (separate product) |
| In-app camera, Universal and App Links, native builds | Decision 41 D2 (ii), decision 35 |
| Several stored purchases on one phone | Decision 47, D6 |
| iOS simulator and physical devices | Decisions 37 (c), 50 D7 |
| Growth templates (reward choice and others) | Proposed milestone G |

**Capability classification.** (1) Already implemented and reusable: ledger reversal and adjustment, one reward per program, return policy storage, sales and credits, claim-first operations, notices, sweeps, effective and historical entitlement, QR token pattern, keyset pages. (2) Required for phase 05: sections 3 and 5. (3) Requires an owner decision: section 15. (4) Later roadmap phase: reminders, campaigns, reports, flags (06); deployment (07); qualification (08). (5) Production-release dependency: section 13. (6) Explicitly deferred: this section's table.

## 15. Owner decision register

Business decisions only. Questions already answered by the business flow or by owner decisions 1 to 50 are not asked again; where the rule is clear, Claude applies it and lists the interpretation at the end of this section so the owner can correct it. Nothing here is approved until the owner says so.

### Blocking a phase 05 step (answer before that step)

**P05-D1 · Returns after a program has ended.** The business flow recalculates "every still-in-progress program". *Example:* Christmas Royal ended July 15; on July 20 Layla returns a cup bought in it. Does her July progress change?
- (a) **Programs already ended are not recalculated.** The return is recorded and shown on the purchase; the ended program's history stays as it closed. *For:* literal reading, closed history stays closed, simplest. *Against:* the program record shows one cup more than she kept.
- (b) Reverse in every program, ended or not. *For:* exact records. *Against:* changes closed history and could affect rewards with an individual window.

*Recommended: (a).* Technical impact: one open-program check before each reversal. Blocks the returns step. Not safely deferrable beyond it.

**P05-D2 · Which managers may record a return.** *Example:* Layla bought at Dior A and brings the item back to Dior B, which takes it back in its POS.
- (a) **Only a manager of the shop where she bought.** *For:* matches the POS records and the roles rule "deny unrelated branches". *Against:* Dior B must ask Dior A.
- (b) A manager of any shop of the same retailer and brand that participates in a credited program. *For:* follows cross-store returns. *Against:* wider data access; harder to audit.
- (c) Any shop of the retailer. *Against:* crosses brands.

*Recommended: (a) for launch; (b) later if pilots need it.* Blocks the returns step.

**P05-D3 · What a return must record.** The roles matrix says "Require receipt/reason"; checkout captures a POS receipt "when available".
- (a) Reason only.
- (b) Reason and the POS return or refund reference, always.
- (c) **Reason always; the POS return reference required when the original purchase carries a receipt reference, optional otherwise.**

*Recommended: (c):* it follows both texts without blocking purchases recorded without a receipt. Blocks the returns step.

**P05-D4 · Returning a purchase that used a capped offer.** *Example:* Layla used a "first 30 buyers" discount, then returns everything.
- (a) **The offer slot and her once-per-number use stay consumed;** the return is linked to the redemption for reporting. *For:* the offer was given; no gaming by buy-return-buy. *Against:* the cap counts a returned sale.
- (b) The slot returns to stock, once. *Against:* abuse; changes reported redemptions.
- (c) The slot and her eligibility both return.

*Recommended: (a).* Blocks returns of promotional purchases only.

**P05-D5 · What a manager correction may change, and mistaken returns.** The business flow lets the manager "correct the purchase and record the reason"; it does not say how far.
- (a) Corrections can only reduce credit.
- (b) **The manager re-states the purchase's inputs (for example 2 cups instead of 3, or 3 instead of 2); Tornaki computes the difference under the original program version; corrections only while the program is open; a mistaken return is undone the same way, with a reason.** *For:* no free-form credit; same arithmetic as returns. *Against:* a manager can add credit up to what the restated purchase earns.
- (c) Any signed adjustment.

*Recommended: (b).* Blocks the corrections step.

**P05-D6 · Resolving a return after the reward was collected.** The manager "reviews the case and records the resolution"; the outcomes are not listed. *Example:* Layla collected her gift, then returned two cups.
- (a) **A recorded outcome only: "kept by the customer", "settled with the customer at the till" or "other", each with a reason; no change to the ledger, no penalty in Tornaki, the customer sees the outcome.**
- (b) As (a), plus blocking her from the program. *Against:* not in the business flow.

*Recommended: (a).* Blocks the review step only.

**P05-D7 · Handed over but never confirmed.** The order is: short code, handover, collection QR, customer scan. If Layla leaves without scanning, the reward stays available and could be collected again at Dior B.
- (a) Only the customer's scan records collection (as written). *Against:* double handover risk.
- (b) **Verifying the short code holds the reward for that shop for a few minutes; the cashier can then record "handed over, not confirmed", which marks it collected by cashier attestation, visibly, and the customer can report it through the complaint flow.** *For:* closes the double-collection gap; keeps a customer remedy. *Against:* trusts the cashier's attestation.
- (c) Verification itself marks it collected. *Against:* confirmation becomes meaningless.

*Recommended: (b).* Blocks the collection step.

**P05-D8 · Collection QR at the deadline.** *Example:* deadline 23:59; QR shown 23:57; Layla scans 23:59:30.
- (a) **A QR can be issued only before the deadline and then lives its full five minutes:** the handover happened in time.
- (b) The deadline also cuts the QR short.

*Recommended: (a).* Blocks the collection step.

**P05-D9 · Length of the pickup window after an upheld complaint.** "Seven calendar days ... starting when the app notifies them." *Example:* upheld 30 days before the program ends.
- (a) **The later of the program's deadline and seven days from the notice;** it never shortens a right she already had.
- (b) Exactly seven days, even if the program runs longer.

*Recommended: (a)* (launch answer 1 already protects upheld windows). Blocks complaint resolution.

**P05-D10 · Manager rejection and later escalation.** The manager may respond and investigate; the customer "can also escalate if the case remains unresolved". *Example:* the manager answers "we checked the POS, she had already received the gift" and closes the case.
- (a) **The manager may uphold or reject with a reason; after a rejection the customer may still escalate to support for 7 days, or until the reward's deadline if later.**
- (b) A manager can never close a case; only support closes rejected ones.
- (c) A manager's rejection is final.

*Recommended: (a).* Blocks the complaints step.

**P05-D12 · What customer details retailer staff see.** Cashiers see none today. Managers handling a return, a review or a complaint need to recognize the case.
- (a) **Case and purchase references, reward, times and shop only; no name or phone; any message goes through Tornaki's in-app notices; support sees a masked phone number.**
- (b) Display name as well.
- (c) Full phone number.

*Recommended: (a)*, with each staff read audited. Blocks the complaint, review and history screens.

**P05-D13 · Platform support for reward complaints in phase 05.** The business flow escalates to "platform support"; [status](status.md#deferred-phase-01-requirements) places "support staff for complaints" in phase 05; decision 44, D7 deferred only the Support Supervisor tooling for outage receipts.
- (a) **Build a minimal platform support role in phase 05, MFA, for reward complaints only (queue, case, uphold or reject with reason, pickup note); the Support Supervisor and outage receipts stay deferred.**
- (b) Defer support tooling; escalated cases wait unhandled.

*Recommended: (a);* RWD-01 cannot pass under (b). Staffing stays founder and team before 200 retailers (business flow). Blocks the escalation and support step.

**P05-D14 · Where customers see their wallet, collect and complain.** The app has no customer screens; the in-app camera is deferred (decision 41, D2 (ii)); the design reference places the wallet in the app.
- (a) **Mobile web first:** wallet, history, short code, collection confirmation (the phone's own camera opens the collection link, as for purchases), complaints and deletion request; the app's customer tabs later. *For:* the verified phase 04 path, no new dependency. *Against:* the app shows no wallet yet.
- (b) The app's customer tabs too (Home, Wallet, Profile), reading the same API, still without an in-app camera. *Against:* roughly doubles client work in phase 05.
- (c) The app with an in-app scanner. *Against:* a new dependency and device checks.

*Recommended: (a);* (b) as a follow-on assignment. Blocks the customer client step.

**P05-D15 · Deletion intake.** The business flow requires an in-app request and a public web page and asks the owner to "define verification, handling of open disputes".
- (a) **The customer must be signed in (the public page leads to sign-in); the request lists pending rewards and open complaints, asks for confirmation, is recorded and acknowledged; nothing is deleted, disabled or signed out until legal processing rules exist; open complaints continue.**
- (b) As (a), but the account is disabled at once. *Against:* removes access to rewards and complaints before anything is processed.
- (c) An unauthenticated form verified by support. *Against:* identity proofing work and risk.

*Recommended: (a).* Blocks the deletion step.

### Not blocking (safe defaults)

**P05-D11 · Attachments to complaints.** *Example:* Layla wants to upload a photo of the shelf. (a) **No uploads at launch; support can ask for more by message.** (b) Photo uploads through the private evidence store (production storage and scanning still deferred). *Recommended: (a).* Safe to defer.

**P05-D16 · Legal retention.** Retention of complaints, returns, staff-read audit events and deletion requests, and the processing of deletion requests. *Recommended:* keep everything until legal advisers confirm schedules (as decision 41 D4 did for proofs). Production-release dependency; not blocking.

### Interpretations Claude would apply (the owner may correct any)

| ID | Interpretation | Source |
|---|---|---|
| I1 | Partial returns recompute what the kept items or spend earn under the original version and reverse the difference: stamp items, points on kept spend, a visit removed when kept spend falls below the minimum | Business flow, Returns; [template matrix](loyalty-templates.md) (accepted, decision 41) |
| I2 | Pause: collection resumes when the balance is back at the threshold before the program ends; still one reward per program; a paused reward at the end expires | Business flow, Returns |
| I3 | "Subscription expires" means paid coverage ended without renewal or a cancellation took effect; a freeze is not expiry, and its complaints stay with the manager under the 24-hour escalation | Subscription experience; Refused reward and support |
| I4 | 24 elapsed hours from the committed filing time, weekends and holidays included; escalation records both the due time and the actual time | Refused reward and support |
| I5 | Seven calendar days in the program's zone from the confirmed in-app notice, as for post-expiry outage rewards | Phase 04 precedent ([0017](../decisions/0017-checkout-transactions.md)) |
| I6 | Collection at any participating shop of the program, also during a freeze; never at another brand | Christmas Royal example; Subscription experience |
| I7 | Pickup and complaint notices are transactional (R14); in-app locally | R14 |
| I8 | A reversal is recorded at the return time against the original entry, without re-judging eligibility | [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md) |
| I9 | The wallet holds loyalty records only; no monetary value | Recommended launch decisions |

### Routine implementation choices (not owner decisions)

Short-code length and alphabet; token format; table and route names; lock order; sweep intervals; page sizes; rate-limit values (recorded in [0008](../decisions/0008-abuse-rate-limits.md)); notice wording. Settled by a phase 05 ADR within the contracts.

## 16. Recommended implementation sequence within phase 05

*Proposed.* Each step ends with its tests.

1. **Authorization and decisions.** The owner authorizes phase 05 and answers P05-D13 and P05-D14 at authorization; the others before their steps.
2. **ADR 0021** (returns, rewards, complaints: data model, lock order, expiry by the clock, notices) and contract updates (data and API, security, test strategy, screens).
3. **Migration 0013** with every constraint in section 8, the `audit_events` guard and the indexes; DB-01 extended.
4. **Staff-read audit helper** used from the first route onward (AUD-01, AUD-02).
5. **Domain rules:** return arithmetic, reward states, deadlines, complaint timers.
6. **Returns and corrections** with the ledger `return` source and the return policy; post-collection review (P05-D1 to P05-D6). **LED-01.**
7. **Wallet and history** read models for the customer and the manager.
8. **Collection:** short code, QR, reissue, cancel, confirmation, freeze access (P05-D7, P05-D8).
9. **Complaints and support:** filing, response, escalation sweep, customer escalation, takeover at expiry, resolution and window (P05-D9, P05-D10, P05-D12, P05-D13). **RWD-01.**
10. **Deletion intake** (P05-D15).
11. **Clients:** cashier collection (component tests, Android emulator); manager pages; customer pages (per P05-D14); console support queue; English and Arabic.
12. **Evidence and handover:** CI, status, handover, demonstration.

**Roadmap notes.** (1) The [design reference](../ux/mobile/README.md) maps collection capture to an in-app scanner in phase 05, while decision 41, D2 (ii) deferred `expo-camera`: P05-D14 resolves it. (2) "Support tooling" deferred by decision 44, D7 concerns the Support Supervisor for outage receipts; reward-complaint support is phase 05 scope (P05-D13). (3) Flagging repeated corrections and dispute reports belong to phase 06. No other conflict was found.

## 17. Readiness verdict

**Ready subject to specific owner decisions.**

- Entry condition: met ([section 2](#2-phase-04-closure-and-the-phase-05-entry-condition)).
- Technical blockers: none. The three prerequisites (ledger `return` source, reward states, audit guard) are phase 05 work, not blockers.
- Owner decisions: P05-D13 and P05-D14 at authorization; P05-D1 to P05-D10, P05-D12 and P05-D15 before their steps; P05-D11 and P05-D16 can wait.
- **Phase 05 implementation remains unauthorized** until the owner reviews these findings and authorizes it (decision 50, D6).
