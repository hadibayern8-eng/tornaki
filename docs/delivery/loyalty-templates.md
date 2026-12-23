# Loyalty-template implementation matrix

Prepared December 16, 2026 under owner decision 40, from `02f6c00`. This is the one authoritative record of **how far each catalog template is built and when the rest is proposed**. The product rules stay in the [business flow: program template catalog](../product/business-flow.md#program-template-catalog); this file links to them and never restates them as new rules. Implementation evidence is in [status](status.md). Update this file in the same change that moves any template forward.

Nothing here authorizes implementation. Every row marked **proposed** needs the owner's approval before it is scheduled.

## Status vocabulary

| Status | Meaning |
|---|---|
| Implemented | Code on `main`, with recorded test evidence |
| Partially implemented | Some layers below are implemented; others are not |
| Not implemented | No code exists |
| Approved future scope | In the active business flow, with no implementation yet |
| Proposed scheduling, owner approval required | A suggested phase or milestone; nothing approved |
| Blocked pending business decision | Cannot be specified until the owner answers a named question |
| Pilot-only | The business flow places it in a pilot, behind feature flags, after reliable checkout and demonstrated demand |

Each template is assessed on eight layers. Approved concept: the business flow describes it. Domain mechanic: a pure earning rule in `packages/domain`. Dashboard template: the builder offers it. Plan capability: a plan may publish it (`PLAN_MECHANICS`, `templatesForPlan`). Earning calculation: the ledger computes and records credit (`apps/api/src/loyalty/ledger.ts`). Checkout journey: a real purchase reaches the ledger. Collection journey: the customer collects the reward. Release-qualified: passed the [release-readiness](release-readiness.md) gates.

## Catalog verified against the repository

The active catalog has exactly **11** templates: Basic 3, Growth 5, Platinum 3. Growth and Platinum inherit the lower tiers ([business flow: expanded feature recommendations](../product/business-flow.md#expanded-feature-recommendations--december-8-2026)). VIP status and birthday benefits are later options under *Delivery priorities*, **not catalog templates**, and are not counted.

The repository implements only the three Basic templates, confirmed in:
- `packages/domain/src/programs/templates.ts`: `PROGRAM_TEMPLATES` has `item_stamp_card`, `visit_card` and `spend_target`, all `tier: 'basic'`. Its comment lists the eight advanced templates as deliberately absent.
- `PROGRAM_MECHANICS` and `PLAN_MECHANICS` in `terms.ts`: `stamps`, `visits` and `points` for every plan.
- Migration 0007: `programs_mechanic_check` allows only these three.
- The builder and the API's `program-builder` route expose these three templates.
- `templates.int.test.ts` tests these three.

No advanced mechanic, table, route or screen exists.

## Summary

| # | Template | ID | Tier | Concept | Domain, earning calculation | Builder and plan | Checkout | Collection | Release | Overall | Scheduling |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Item stamp card | `item_stamp_card` (`stamps`) | Basic | Approved | Implemented | Implemented, every plan | Implemented (phase 04, accepted by owner decision 50) | Implemented (phase 05, accepted by owner decision 56) | Not qualified | **Partially implemented** | Approved: phases 04, 05, 06, 08 |
| 2 | Visit card | `visit_card` (`visits`) | Basic | Approved (R13, R15) | Implemented | Implemented, every plan | Implemented (phase 04, accepted by owner decision 50) | Implemented (phase 05, accepted by owner decision 56) | Not qualified | **Partially implemented** | Approved: phases 04, 05, 06, 08 |
| 3 | Spend target | `spend_target` (`points`) | Basic | Approved (R15) | Implemented | Implemented, every plan | Implemented (phase 04, accepted by owner decision 50) | Implemented (phase 05, accepted by owner decision 56) | Not qualified | **Partially implemented** | Approved: phases 04, 05, 06, 08 |
| 4 | Category discovery | none | Growth | Approved future scope | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented** | Proposed: milestone G (after phase 05) |
| 5 | Quiet-hours points | none | Growth | Approved future scope | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented** | Proposed: milestone G |
| 6 | Return-visit challenge | none | Growth | Approved future scope | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented** | Proposed: milestone G |
| 7 | Reward choice | none | Growth | Approved future scope | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented** | Proposed: milestone G |
| 8 | Completion wheel | none | Growth | Approved concept, **pilot-only** | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented; blocked pending business decision** | Proposed: pilot milestone P |
| 9 | Branch passport | none | Platinum | Approved concept, **pilot-only** | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented** | Proposed: pilot milestone P |
| 10 | Referral | none | Platinum | "Later option", **pilot-only** | Not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented; blocked pending business decision** | Proposed: pilot milestone P, last |
| 11 | First-purchase offer | none | Platinum | Approved; capped offers are a launch priority | Generic capped-offer checkout: implemented in phase 04 with synthetic offers. First-purchase eligibility: not implemented | Not implemented | Not implemented | Not implemented | Not qualified | **Not implemented; partly blocked pending business decision** | Capped-offer infrastructure: approved, phase 04. Template: proposed, phase 06 |

"Not qualified" means no template has passed release readiness: none can earn from a real purchase, and the [retailer-programs gates](release-readiness.md) (real email and WhatsApp, cashier tiles on devices, production time-zone data, scheduled reconciliation) are open.

## Proposed milestones (owner approval required)

The approved phase sequence is unchanged. Phases 04 to 08 keep their briefs. These are proposals for the templates the briefs do not name.

| Milestone | Contents | Why there | Status |
|---|---|---|---|
| Phase 04 (approved) | Checkout for the three Basic templates and the **generic** capped-offer infrastructure | Phase brief | Implemented under owner decision 41; accepted and closed by owner decision 50 |
| Phase 05 (approved) | Returns, reversals, collection, history for the Basic templates | Phase brief | Implemented under owner decision 51; accepted and closed by owner decision 56 |
| Phase 06 (approved) | Reports, reminders and consent, campaign targeting, first-brand-purchase attribution | Phase brief (its acceptance names "correct first-brand-purchase attribution") | Approved, not started; [readiness review](phase-06-readiness.md) delivered (decision 56), implementation not authorized; offer authoring and this template's placement are [P06-D02](phase-06-readiness.md#p06-d02-offer-authoring) |
| Phase 06 (proposed addition) | The **First-purchase offer** template: authoring, first-purchase eligibility, campaign attribution | Depends on phase 04 offers and on the purchase history and attribution phase 06 builds | **Proposed: owner approval required** |
| **Milestone G** (new, proposed) | Category discovery, quiet-hours points, return-visit challenge, reward choice | Each needs checkout (04) and the return semantics (05); reward choice needs collection (05). The business flow launches with Basic earning only, so these are not launch commitments. The owner decides whether G precedes the paid pilot (between 06 and 08) or follows it | **Proposed: owner approval required** |
| **Milestone P** (new, proposed) | Completion wheel, branch passport, referral | The business flow pilots them "after checkout works reliably and retailer demand is demonstrated", behind versioned flags scoped by market, retailer and plan | **Proposed: owner approval required**, after the phase 08 pilot evidence |

## What affects phase 04, and what does not

Genuine forward-compatibility requirements for phase 04. Each is already implied by an approved contract and costs little:

1. The sale records each program's purchase inputs and the sharing or exclusive selection as validated per-program data (the `PurchaseInputs` shape and the ledger's `earning_inputs`), not as one column per Basic input kind. Later templates then add inputs without reshaping sales.
2. The sale records the server's purchase instant, shop and cashier, and the claim passes that instant to `recordEarning` as `occurredAt`. Quiet-hours, return-visit and outage credit all evaluate at the original time.
3. Every earning goes through `recordEarning` and `earnedUnits`, one earn entry per program and sale. New mechanics then extend the domain function and the ledger, not checkout.
4. The capped-offer model (offer, branch allocation under a global ceiling, redemption once per verified number, staff exclusion) is independent of how an offer is authored. First-purchase eligibility can then be added as one more eligibility check.

Not needed in phase 04, and not to be built speculatively: category catalogs, schedule multipliers, distinct-date or distinct-branch sets, reward-option tables, wheel prizes and odds, referral codes or attribution.

## Shared infrastructure (implemented in phase 03, reused by every template)

These parts exist and are tested. Contracts: [data and API: programs](../architecture/data-api.md#programs-contact-details-and-cashier-tiles-api), [0014](../decisions/0014-programs-and-loyalty-ledger.md), [0015](../decisions/0015-historical-entitlement-and-ledger-integrity.md).
- **Programs:** owner publication with MFA, manager drafts, one brand per program, same-brand participating shops, one zone and local cutoff, paid-coverage limit, extension without lost progress, immutable published terms, versions with complete snapshots.
- **Ledger:** `recordEarning` (version in force at `occurredAt`, historical entitlement, one earning per program and source, stored original result); `reverseEntry` (part or all of an entry, once per source); `adjustProgress`. A progress row per customer and program; one reward per customer and program; `reconcileProgress`.
- **Selection:** program-specific `PurchaseInputs`, the sharing set and exclusive choices, `reuseKey`.
- **Tiles:** `GET /v1/shops/{id}/program-tiles` and the selection preview. The mobile cashier tiles are read-only.
- **Entitlement:** plan mechanics, subscription freeze, shop coverage. **Money:** integer minor units, `parseMoneyInput`, R15.
- **Not yet existing** (December 16 assessment): sales, QR tokens, claims, offers, redemptions, collection, returns, reminders, reports. No route records credit. *Since then, phase 04 (closed by decision 50) built sales, QR tokens, claims, synthetic offers and redemptions, and phase 05 (closed by decision 56) built returns and collection for the Basic templates; the "Missing" lines in the template sections below record the December 16 assessment. Reminders and reports remain phase 06 ([readiness](phase-06-readiness.md)).*

## Basic templates

### 1. Item stamp card (`item_stamp_card`, mechanic `stamps`)

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): ten qualifying items unlock one reward; three on one receipt earn three stamps.
- **Implemented:** published qualifying-item definition, required on new programs. Stamps per item 1 to 10, threshold up to 1,000,000. Quantity = this program's item count × stamps per item. Several qualifying items on one receipt earn together, once per program and sale (unique earn index). The `reuseKey` offers a count again only for an identical, normalized qualifying-item definition. Sharing and exclusive selection. A fixed reward may use USD or LBP (R15). Evidence: `templates.int.test.ts`, `phase03-closure.test.ts` (coffee versus sandwich), `programs.int.test.ts`, `ledger-integrity.int.test.ts`.
- **Missing:** partial returns (05); collection (05); reports and reminders (06).
- **Cashier inputs:** this program's qualifying item count; the receipt reference where the checkout rules require one.
- **Customer:** scan, sign in or resume, choose between the sharing set and any exclusive program, see progress.
- **Reward:** one item or discount at the threshold, once per customer per program; short code and collection QR (05).
- **Checkout dependencies:** sale with per-program inputs; the claim calls `recordEarning` with `programEarningInputs`.
- **Return dependencies:** a partial return reverses the returned items' stamps (`reverseEntry` with a partial quantity); the published honor or pause policy for an uncollected reward; a manager case for a collected one (05).
- **Campaign, reporting, consent:** Basic reports (members, completions, collected; 06). Inactivity and nearby reminders need brand marketing consent (R14, 06).
- **Database and API today:** `programs.qualifying_item`, `stamps_per_item`; ledger tables; tiles input `item_quantity`.
- **Additional capabilities expected:** none beyond the phases above.
- **Outstanding business decisions:** none.
- **Proposed acceptance:** three items on one receipt credit three times the stamps per item once; a retry credits nothing more; a stamp card with a different item gets nothing; returning one item moves 7/10 to 6/10 (LED-01); an exclusive choice credits only the chosen program.
- **Tests:** existing, as above. Future: QR-03, QR-04, LED-01, RWD-01, UX-01.
- **Release prerequisites:** the [retailer-programs gates](release-readiness.md); cashier and customer screens on devices in English and Arabic.

### 2. Visit card (`visit_card`, mechanic `visits`)

- **Rule:** [catalog and revision R13](../product/business-flow.md#program-template-catalog). The published minimum is inclusive. One qualifying transaction earns one visit, whatever its item count. Separate legitimate transactions on one day may each qualify. The same transaction never credits the program twice. A distinct-day condition is a separate advanced mechanic (template 6). R15: a fixed discount uses the program's spend currency.
- **Implemented:** `earnedUnits` compares the transaction spend in exact minor units, inclusively, in the program currency (`currency_mismatch` otherwise). One earning per program and sale. The transaction total is entered once and shared by every Visit card at the shop (`reuseKey` `transaction_spend:<currency>`). R15 is enforced on draft, update and publication. Evidence: `templates.int.test.ts` (inclusive boundary, same-day visits, duplicate transactions), `phase03-closure.test.ts` (the decision 16 table), `reward-currency.test.ts`, `program-r15.test.ts`.
- **Missing:** returns, collection, reports.
- **Cashier inputs:** the transaction's verified total and its currency, once per transaction.
- **Customer:** as template 1.
- **Reward:** as template 1; a fixed discount in the spend currency.
- **Checkout dependencies:** the transaction total on the sale; each Visit card judged against its own minimum.
- **Return dependencies:** the business flow says the items kept continue to count under each program's rules. A partial return that brings the kept spend below the minimum therefore reverses that visit. Phase 05 implements this; it is derived, not a new rule.
- **Campaign, reporting, consent:** as template 1; Growth adds repeat-visit reports (06).
- **Database and API today:** `programs.min_spend_minor`, `spend_currency`; tiles input `transaction_spend` with `minimumInclusive: true`.
- **Outstanding business decisions:** none. Published mixed-currency programs are honored (decision 36); none exist locally.
- **Proposed acceptance:** $4.99 earns nothing and $5.00 earns one visit against a $5.00 minimum; two receipts the same day earn two visits; replaying one receipt earns one; an LBP total never credits a USD card.
- **Tests:** existing, as above. Future: QR-01 to QR-04, LED-01, UX-01.
- **Release prerequisites:** as template 1.

### 3. Spend target (`spend_target`, mechanic `points`)

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): points per eligible spend unit; the threshold unlocks the published reward; points belong to that program. *Recommended launch decisions* ("How do points work?"): returns reverse the original award. R15 for a fixed discount.
- **Implemented:** points per full earning unit by exact BigInt division (whole units only), a quantity bound, the program's own eligible spend (never reused for another program: `reuseKey` null), one named reward at the threshold, R15. Evidence: `templates.int.test.ts` (whole-unit points), `ledger-integrity.int.test.ts` (the largest LBP purchases, overflow rollback), `exact-values.test.ts`.
- **Missing:** returns, collection, reports.
- **Cashier inputs:** this program's eligible spend and the transaction currency.
- **Customer, reward:** as template 1; one named reward per program.
- **Checkout dependencies:** per-program eligible spend on the sale.
- **Return dependencies:** recompute the points on the kept eligible spend and reverse the difference (partial `reverseEntry`, 05).
- **Campaign, reporting, consent:** as template 1.
- **Database and API today:** `unit_minor`, `points_per_unit`, `spend_currency`; tiles input `eligible_spend`.
- **Outstanding business decisions:** none. The published rounding is "whole earning units", accepted in phase 03.
- **Proposed acceptance:** $12.99 at one point per $1 earns 12; a retry earns nothing more; returning $5.00 of it removes 5; another spend target's spend never credits this one.
- **Tests:** existing, as above. Future: QR-03, QR-04, LED-01, DB-01.
- **Release prerequisites:** as template 1.

## Growth templates

All four need new domain mechanics (a `PROGRAM_MECHANICS` value, an `earnedUnits` branch, a database check), builder and tile support, and their plan capability. None is a launch commitment: the business flow launches with Basic earning rules.

### 4. Category discovery

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): buy from each of the selected categories during the program; two items in one category complete one condition. *Checkout and measurement*: enable category rules only where the cashier selects from a short, maintained product list or a POS supplies item data.
- **Reusable:** programs, versions, ledger, selection, tiles.
- **Missing domain logic:** a per-retailer maintained category list; the set of categories a customer has completed (distinct, not counted twice); completion when all are done. Progress is a set, not a single balance: the earning must know which categories were already credited.
- **Cashier inputs:** the purchased categories, picked from the maintained list; or POS item data (POS imports are a pilot candidate).
- **Customer:** see the completed and missing categories.
- **Reward:** as template 1.
- **Checkout dependencies:** per-program category inputs on the sale (requirement 1 above).
- **Return dependencies:** a return of the only purchase in a category reopens that category; another unreturned purchase in it keeps it complete.
- **Campaign, reporting, consent:** Growth reports and near-completion reminders (R14 consent).
- **Database and API to add:** a category catalog per retailer or brand, category inputs, a distinct-completion record.
- **Outstanding business decisions:** who maintains the category list (owner, manager), how many categories at most, whether a list may change after publication (published terms are immutable, so probably not), and whether POS item data is in scope.
- **Proposed acceptance:** two items in one category earn one condition; both categories complete the program once; returning the only item of a category reopens it.
- **Tests:** new domain and ledger tests; LED-01 style return scenario.
- **Prerequisites:** checkout (04), returns (05), the business decisions above. **Proposed milestone G.**

### 5. Quiet-hours points

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): for example double points on Tuesday afternoons toward the same threshold; the multiplier ends on schedule.
- **Reusable:** the spend-target mechanic, the program zone and cutoff helpers (`zoned-time.ts`), versioned terms, historical evaluation at `occurredAt`.
- **Missing domain logic:** a published weekly schedule in the program's zone and a multiplier applied to the earned points; boundary rules at the window's start and end (inclusive or exclusive).
- **Cashier inputs:** as template 3; the server's purchase time decides the multiplier, never the client's clock.
- **Customer:** the schedule in the terms; the points earned.
- **Reward:** as template 3.
- **Checkout dependencies:** requirement 2 above.
- **Return dependencies:** a return reverses the points awarded under the rule that applied at the original purchase, never the rule in force on the return day.
- **Campaign, reporting, consent:** Growth reminders for the window need marketing consent (R14).
- **Database and API to add:** schedule and multiplier columns in the terms snapshot.
- **Outstanding business decisions:** the allowed multipliers (the business flow gives "double" only as an example), the window granularity, and whether a window may cross midnight. No limit is approved; none is invented here.
- **Proposed acceptance:** a purchase one millisecond before the window earns base points, one at its start earns the multiplied points; a return later reverses the multiplied amount; DST transitions in the program zone.
- **Prerequisites:** 04, 05, the decisions above. **Proposed milestone G.**

### 6. Return-visit challenge

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): buy on three different days within the published dates; three receipts on the same day count for one day. It is separate from the Visit card (R13).
- **Reusable:** zone helpers, the program window, versions, ledger.
- **Missing domain logic:** distinct local shopping dates in the program's zone, counted once each; a second receipt the same day earns nothing.
- **Cashier inputs:** the transaction (a qualifying minimum, if the program publishes one).
- **Customer:** days completed and remaining.
- **Reward:** as template 1.
- **Checkout dependencies:** requirement 2 above.
- **Return dependencies:** returning the only purchase of a day removes that day; another unreturned purchase that day keeps it.
- **Campaign, reporting, consent:** repeat-visit reports; reminders under R14.
- **Database and API to add:** a distinct-date record per customer and program.
- **Outstanding business decisions:** whether a minimum spend applies, as for the Visit card; whether the local cutoff ends the program's last day (the program window rules suggest yes).
- **Proposed acceptance:** three receipts on one day give one day; purchases at 23:59 and 00:00 local count as two days; the last day ends at the published cutoff; a return of the only receipt of a day reopens it.
- **Prerequisites:** 04, 05. **Proposed milestone G.**

### 7. Reward choice

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): on completion choose, for example, a free drink or a discount; choosing and collecting one closes the entitlement.
- **Reusable:** every Basic earning mechanic; `program_rewards` (one reward per customer and program).
- **Missing domain logic:** several published reward options per program; the selection state of the one entitlement; refusing a second option once one is chosen and collected.
- **Cashier inputs:** at collection, the short code shows the chosen option.
- **Customer:** choose an option, before or at collection.
- **Reward:** exactly one option is collected; the choice and collection are audited.
- **Checkout dependencies:** none beyond 04.
- **Return dependencies:** the existing honor or pause policy (05).
- **Campaign, reporting, consent:** reports by option.
- **Database and API to add:** reward options in the terms snapshot; the chosen option on the reward.
- **Outstanding business decisions:** whether the choice can change before collection; what happens when a chosen item is out of stock (a substitution policy); whether options may differ in value or currency (R15 applies to fixed discounts on spend programs).
- **Proposed acceptance:** two concurrent collections of different options collect one; a chosen option is shown to the cashier; an expired reward cannot be chosen.
- **Prerequisites:** collection (05). **Proposed milestone G.**

### 8. Completion wheel (pilot)

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): meeting the condition unlocks one spin; the wheel assigns one available prize and records the outcome; **define prize availability and substitution before release**. *How does the wheel work?*: published prize availability, an explicit collection deadline, atomic inventory reservation, the original outcome replayed on retry, release only after operational and jurisdiction-specific promotion review. Pilot in the plan feature table; versioned flags.
- **Reusable:** completion from any Basic mechanic; idempotency and claim-first conventions; atomic allocation patterns from the phase 04 capped offers.
- **Missing domain logic:** one spin per completion; the recorded prize allocation; prize inventory with atomic reservation; an outcome replayed on retry; substitution; a collection deadline.
- **Cashier inputs:** none for the spin; at collection, the prize won.
- **Customer:** one spin; the result; collection.
- **Reward:** the allocated prize, collected once; support history.
- **Checkout dependencies:** completion through checkout (04).
- **Return dependencies:** what a return after the spin does to the prize: undecided.
- **Campaign, reporting, consent:** prize-cost reports.
- **Database and API to add:** prizes, inventory, spin outcomes.
- **Outstanding business decisions (blocking):** prize availability and substitution (required by the business flow before release); the prize-selection method and any odds; the legal and promotional qualification per jurisdiction; returns after a spin. **Nothing about odds, selection or gambling policy is assumed here.**
- **Proposed acceptance:** to be written once the decisions exist; at least one spin per completion under concurrency and a replayed outcome on retry.
- **Prerequisites:** reliable checkout, demonstrated demand, flags, legal review. **Proposed pilot milestone P.**

## Platinum templates

### 9. Branch passport (pilot)

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): one qualifying purchase at each of the selected shops of one brand earns one gift; other brands keep their own progress. Pilot in the plan feature table.
- **Reusable:** same-brand participating shops (database-enforced), brand isolation, shop coverage, the ledger's shop on each entry.
- **Missing domain logic:** the set of distinct participating shops a customer has bought at; completion when all are covered.
- **Cashier inputs:** the transaction at the selected shop (the shop comes from the shift, never the client).
- **Customer:** the shops visited and remaining.
- **Reward:** as template 1.
- **Checkout dependencies:** the sale's shop (requirement 2 above).
- **Return dependencies:** returning the only purchase at a shop removes that shop.
- **Campaign, reporting, consent:** branch comparison reports.
- **Subscription:** every selected shop must stay covered; a shop removed from the subscription is a published-terms question: published participating shops are fixed.
- **Database and API to add:** a distinct-shop record per customer and program.
- **Outstanding business decisions:** what happens when a selected shop leaves the subscription or closes during the program (a customer could no longer complete it); whether a minimum spend applies.
- **Proposed acceptance:** two purchases at shop A and one at shop B complete a two-shop passport once; a purchase at another brand's shop never counts.
- **Prerequisites:** reliable checkout, flags, demand. **Proposed pilot milestone P.**

### 10. Referral (later option, pilot)

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): a later option; a referral qualifies after the invited customer's first verified brand purchase; **define returns and self-referral handling before launch**. Pilot candidate under *Delivery priorities*.
- **Reusable:** verified phones (one active identity per number), identity linking rules, the ledger.
- **Missing domain logic:** referral attribution, the referred customer's first verified brand purchase, self-referral prevention, abuse controls, the referrer's reward.
- **Cashier inputs:** none beyond the purchase.
- **Customer:** invite; see the status of invitations.
- **Reward:** for the referrer, and possibly the referred: undecided.
- **Checkout dependencies:** a "first verified brand purchase" fact from checkout (the same fact template 11 needs).
- **Return dependencies:** undecided (required before launch by the business flow).
- **Campaign, reporting, consent, privacy:** inviting someone shares their contact with the platform. That needs a privacy assessment and lawful basis, and it must not bypass marketing consent (R14).
- **Outstanding business decisions (blocking):** incentive amounts and recipients, eligibility, self-referral and household rules, return handling, abuse thresholds, privacy basis. **None is assumed here.**
- **Prerequisites:** checkout, the first-purchase fact, privacy review, flags. **Proposed pilot milestone P, last.**

### 11. First-purchase offer

- **Rule:** [catalog](../product/business-flow.md#program-template-catalog): publish a gift-with-purchase for the first 30 qualifying claims; show availability; stop issuing once allocated; honor issued claims through their collection period. [Customer signup and checkout](../product/business-flow.md#customer-signup-and-checkout) and [checkout rules](../product/checkout-rules.md) items 3 to 5: capped offers need sign-in and a verified WhatsApp number, once per number, staff exclusion, atomic stock, approval holding the slot, Confirm paid, void releasing it once. Platinum audiences and reports: "brand-scoped first-purchase campaigns", "campaign-linked first purchases" (*Expanded feature recommendations*, *Checkout and measurement*). A new customer in Platinum reports is "a first recorded purchase for the relevant brand" (*Research and proposed launch pricing*).
- **Two layers, kept apart:**
  - **Generic capped-offer checkout (approved, phase 04):** verified identity, atomic allocation under a global ceiling and branch allocation, once per verified number, staff exclusion, approval · awaiting payment, Confirm paid, void, finish without offer, park and resume. QR-01, QR-02 and PRV-01.
  - **The First-purchase offer template (not authorized by phase 04):** first-brand-purchase eligibility, campaign authoring, availability display to shoppers, campaign attribution and reporting. Phase 06 builds purchase history, targeting and first-brand-purchase attribution, so this layer is **proposed for phase 06** and needs owner approval.
- **Reusable today:** verified phones, staff assignments (for exclusion), the PostgreSQL rate limiter, outbox, audit. Nothing for offers exists yet.
- **Cashier inputs:** attach the offer to the purchase QR; the receipt reference, which capped offers require in the pilot.
- **Customer:** sign in, verify WhatsApp, confirm, see availability and the outcome.
- **Reward:** the gift with purchase, collected within the offer's stated collection period.
- **Return dependencies:** what a return does to a redeemed first-purchase gift: undecided.
- **Outstanding business decisions:**
  - Does "qualifying" restrict the offer to customers with no earlier recorded purchase at the brand, or is it simply the first 30 claims? The catalog text allows both readings.
  - If it is restricted, what counts as an earlier purchase (any platform-recorded purchase at the brand, at any shop, ever)?
  - What happens on a return of the purchase?
  - Do purchases using the offer also earn loyalty credit? The retailer decides per offer (business flow); the default needs confirming.
- **Proposed acceptance:** QR-01 (two phones race for the last slot; one allocation); a second claim from the same verified number is refused; staff are excluded; a void frees a slot once (QR-02); with first-purchase eligibility (if approved), an earlier brand purchase is refused.
- **Prerequisites:** phase 04 capped-offer infrastructure; phase 06 attribution; WhatsApp tier and template evidence; the PRV-01 degraded behavior.

## Owner decisions collected from this matrix

None blocks phase 04. They are needed before their template is specified:
1. Approve or amend the proposed milestones: First-purchase offer in phase 06; milestone G; pilot milestone P.
2. First-purchase offer: the meaning of "qualifying", returns, the loyalty-credit default.
3. Category discovery: list ownership, size, mutability; POS item data.
4. Quiet-hours points: allowed multipliers, window granularity, crossing midnight.
5. Return-visit challenge: minimum spend.
6. Reward choice: changing a choice, stock substitution, option value rules.
7. Completion wheel: prize availability, substitution, selection method, jurisdictional review, returns.
8. Branch passport: a selected shop leaving or closing.
9. Referral: incentives, eligibility, self-referral, returns, abuse thresholds, privacy basis.
