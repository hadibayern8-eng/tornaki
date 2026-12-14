# Product baseline provenance

This file records which business-flow revision Tornaki builds against and how to replace it.

| Field | Value |
|---|---|
| Authoritative document | [business-flow.md](business-flow.md) |
| Original filename | `Loyalty_Business_Flow_2026-12-10 (4).md` (in `product/` of `Loyalty_Claude_Code_Implementation_Pack.zip`) |
| Owner's reference | `Loyalty_business_flow_2026-12-10(4).md`: same date and revision number; no other revision was supplied |
| Edition date | December 10, 2026, revision (4) |
| SHA-256 of the original bytes | `6a5562ec2ee4bd8e44c481a71643b9a15ed33f256c2fdcecbb6eed78678ecf36` (checked on import and matches the pack's record) |
| Imported | December 10, 2026; only the title and import note were added |

The dated (4) edition includes explicit POS **Confirm paid**, outage receipt recovery, stage-specific regional recovery and low-volume operating coverage. Its historical appendix preserves alternatives.

## Approved revisions

The imported original keeps its provenance and hash above. Owner-approved changes to business rules are recorded here, separately from the original. The wording before each revision is in Git history.

| Revision | Date and approver | Section changed | Change |
|---|---|---|---|
| R1 | December 10, 2026, project owner | **Retailer permissions and cashier invitations** | The cashier role sentence now lists the approved cashier actions, within active retailer and shop assignments enforced server-side: issue authorized purchase and reward-collection QR codes; confirm payment within the authorized shop and checkout workflow; void the cashier's own unsettled sales where permitted; verify reward short codes within the authorized scope. No managerial, financial or campaign permissions. Same-shop manager permissions and the detailed checkout rules are unchanged. This resolves conflict C4 in the [import report](../delivery/import-report.md#conflicts-and-resolutions). |

| R2 | December 11, 2026, project owner (owner decision 4) | **Retailer account and subscription** | The open sentence "The exact official papers accepted for business verification remain open" is replaced by the approved country-specific verification policy: commercial registration or equivalent, proof of authority to represent, representative's government ID (subject to privacy and legal review), tax registration where applicable, shop address and location per shop, brand ownership or authorization where applicable. Manual review by authorized reviewers with pending, approved, additional-information, rejected-with-reason and resubmission states. Business and shop verification are separate. Lebanese document names and legal validity stay subject to local legal validation before paid launch. Shop approval, activation, rejection and refund rules unchanged. |
| R3 | December 11, 2026, project owner (owner decision 5) | **Subscription experience** | New paragraphs on uncertain automatic renewal payments: 72-hour confirmation grace, provider lookups at 15 min/1 h/6 h/24 h, finance escalation after 24 h with a two-business-day target, freeze at 72 h, term start on the original renewal date when captured on time, proportional noncash credit when wrongly frozen, no further charge for the invoice while uncertain, duplicate refunds, notifications, dual-control finance resolution, audit and accounting on confirmed settlement. Supersedes the [proposal](proposals/uncertain-renewal-payment.md). |
| R4 | December 11, 2026, project owner (owner decision 7) | **Retailer permissions and cashier invitations** | A shop manager may revoke cashier assignments at their own actively assigned shop, with a reason and audit; never another shop, retailer, manager or owner. Effective on every device at the next protected request; history stays with the original cashier; other assignments stay active. Owner permissions and MFA unchanged. |

| R5 | December 11, 2026, project owner (owner decision 11) | **Retailer account and subscription**; recommended flow row *Set up the first shop* | **Policy change, superseding the earlier rule** that the first paid term began on first-shop approval (the BRF "billing begins June 4" example). Approval now makes the retailer eligible to pay; the first term starts on the verified successful payment date and benefits activate only on confirmed settlement; full purchased duration; paid-through from the payment date; no grace for an unpaid initial subscription. New example: approved January 1, paid January 21, term January 21 to February 21. |
| R6 | December 11, 2026, project owner (owner decision 8) | **Subscription experience** | Clarifies R3 rule 11: compensation = net eligible charge (excluding tax, after discounts) × exact unavailable duration ÷ paid service duration, rounded once half up; inside paid coverage only; no duplicate periods; finance proposer and a different approver. Example: $60 for 30 days, frozen 2 days, $4. |
| R7 | December 11, 2026, project owner (owner decision 9) | **Subscription experience** | Clarifies the rejected-shop refund after an upgrade: refund by original funding source (cash to the original method, account credit restored as credit), minus value already returned; never above the remaining eligible value; dual control for upgrades or mixed funding. |
| R8 | December 11, 2026, project owner (owner decision 10) | **Subscription experience** | Clarifies retries after a late failure confirmation: thresholds unchanged (24 h, 72 h), at most two, no bunching of overdue retries, only one overdue retry when both thresholds passed during uncertainty, no restart, no extra grace. |
| R9 | December 11, 2026, project owner (owner decision 12) | **Subscription experience** | Clarifies a term extension with a scheduled shop removal: keep the shop (removal cancelled, extension covers it) or confirm the removal (extension for the remaining shops), shown before confirmation; never charge beyond a confirmed removal date. |
| R10 | December 11, 2026, project owner (owner decision 13) | **Subscription experience** | Approves the implemented allocation of a mixed card and account-credit payment: in proportion to the eligible invoice-line balances, deterministic largest remainder, exact reconciliation to the original value; unused upgrade credit to its original shop first; original funding sources traced through upgrades and refunds; refunds of only the remaining eligible value to those sources; dual finance approval for complex refunds unchanged. Credit-first allocation was not chosen. |
| R11 | December 12, 2026, project owner (owner decision 14) | **Subscription experience** | Bank-transfer payment date: the term is calculated from the verified cleared-funds value date (not the approval date, not the initiation date); benefits only after authorized finance reconciliation; dual approval kept; value date and approval time stored separately; invalid or future value dates rejected, never replaced by the approval date; an initial subscription never dated before payment eligibility; on-time renewal, late renewal, upgrade and extension rules unchanged; one settlement per bank reference; R6 compensation for an administrative delay, with a named proposer and a different approver. Example: cleared January 1, approved January 3, benefits from approval, paid through April 1. The date and time-zone convention (the value date's local midnight in the market zone) is in [billing](billing.md#bank-transfers-revision-r11). |

| R12 | December 12, 2026, project owner (owner decision 15, option B) | **Subscription experience** | Renewal timing by the actual successful payment date: a verified capture at or before the original renewal deadline keeps the original renewal date, even with a late confirmation; a capture after it (a late original attempt, a late platform worker, a retry after definitive failure, a late manual payment) starts a new full term at the capture; a verified bank payment uses its approved cleared-funds value date (R11). Notification, webhook, worker, reconciliation and approval times never replace the payment time. The 72-hour confirmation grace from the original deadline governs only temporary benefit availability; existing lookup, escalation and retry schedules unchanged. No compensation for the unpaid gap before a genuinely late payment. Supersedes the unapproved phase 02 reading "captured within 72 hours of when the platform made the attempt". |
| R13 | December 12, 2026, project owner (owner decision 16) | **Program template catalog** (Visit card) | The Visit card minimum is inclusive: a transaction qualifies when its eligible transaction spend is greater than or equal to the published minimum ($4.99 against $5.00: no visit; $5.00, $5.01, $50.00: one visit). Replaces "above a published minimum". One visit per qualifying transaction, item quantity irrelevant, separate same-day transactions may each qualify, one credit per transaction and program, matching currency, integer minor units, no distinct-day condition, one reward per customer per program. |

| R14 | December 14, 2026, project owner (owner decision 23) | **Notifications and promotional offers** | Brand-specific marketing consent, off by default, is required for every nontransactional message: promotional and campaign messages, inactivity, progress-based and near-completion reminders, nearby shop and program reminders, and unsolicited pickup and collection nudges. Authentication and verification, factual receipts, factual reward-earned confirmations, requested pickup confirmations and complaint responses are separate and carry no promotional content. Consent records, withdrawal, quiet hours, limits, eligibility, OS permission, the proximity pilot, expiry and freeze rules unchanged; marketing off never removes earned rights or transaction information. Approved policy; not implemented (phase 06). |

Revisions R6 to R10 clarify approved rules; R5 deliberately changes one. R11 settles a question left open by phase 02: that code intended the value date, but a defect dated bank transfers at the approval. R12 settles owner decision 15: it replaces a reading of R3 introduced at the phase 02 closure that was never approved. R13 confirms the inclusive reading the implementation already used.

Owner decision 6 (December 11, 2026) approved the landing page's visual direction and hero copy. It does not change the business flow; it is recorded in [landing/design.md](../landing/design.md).

R14 clarifies who may receive which reminder; it is approved policy for phase 06 and is not implemented.

Owner decisions of December 14, 2026 that did not change the business flow: decision 21 keeps the two scoped `.gitattributes` exceptions that preserve imported CSV assets byte for byte ([status](../delivery/status.md#owner-decisions--december-14-2026)); decision 22 sets Western digits 0-9 for every displayed number in English and Arabic ([screens](../ux/screens.md)).

Owner decisions of December 10, 2026 that did not change the business flow: the color palette in [colors.md](../ux/colors.md) is approved without value changes (C3), and launch languages are English and Arabic with full right-to-left support, with French deferred (C2). The business flow already named English and Arabic.

## Which parts govern

The sections from the top through **Verification before paid launch** govern business behavior. Everything under **Earlier business-flow wording and review record** is historical, including the Lightsail comparison it contains. Items the active text labels *recommended*, *provisional*, *candidate* or *pilot* keep that status. They do not become launch commitments by being implemented.

## Revising the baseline

When the owner approves a change to a business rule:

1. Edit [business-flow.md](business-flow.md) in place in the same change that relies on it. Git history holds the earlier wording. Do not add files named FINAL, v2, latest or similar.
2. Update the table above with the date and a one-line summary of the change in the commit message.
3. Review the derived contracts, tests and phase acceptance criteria that depend on the changed rule (see [docs/README.md](../README.md)) and update them in the same change.

Record engineering decisions separately from changes to product rules, in [docs/decisions/](../decisions/README.md).
