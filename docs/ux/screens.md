# Interaction and interface contract

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Ship English and Arabic for core journeys. Use locale catalogs, document direction, logical spacing and consistent number/currency formatting. Test Arabic dates, long translations, mixed-direction receipt references, QR countdowns, phone entry, and keyboard navigation. Never mirror QR codes. Define reusable tokens for spacing, typography, status, focus, surfaces and destructive actions. Show status with text as well as color. Prefer one primary action per checkout state.

| Surface | Minimum screens and interaction |
|---|---|
| Public web | Landing, three plans with launch/pilot labels, term/add-shop calculator, supported market notice, registration, privacy/help/deletion |
| Retailer | Setup checklist, billing availability, brand verification, map/floor/unit, evidence progress and resubmission, shop assignments, cashier invitations, program builder, preview/publish, campaign scheduling, reports and subscription actions |
| Cashier | Accept invite, shop switch, program tiles, quantity/spend entry, editable five-minute QR, pending claim, park/resume, awaiting payment, confirm paid, void and return to tiles; separate collection verification |
| Customer mobile and claim web | Authenticate or resume private link, verify limited offer, choose compatible programs, progress and badge history, reward short code, scan to collect, refusal/appeal, privacy and marketing controls |
| Platform operations | Verification/moderation queue, case detail with scoped evidence, decision/reason and resubmission; complaint escalation, finance exceptions, action history |

Test the entire handoff from paper receipt/QR to cashier and customer screens. An anonymous claim cannot show “discount applied”. After a lost response show a recoverable pending status, never a second charge or redemption button. Distinguish “offer unavailable” from “purchase credit still available”. On blackout show receipt instructions and eligibility window. On program creation preview customer terms including exact local cutoff, currency, return treatment and participating shops. On subscription pages show today's charge, term credit, next renewal and scheduled changes together.

For each phase deliver a screen-state matrix for happy, loading, empty, denied, expired, offline and retry states wherever meaningful. Review narrow mobile, tablet shop phone, desktop dashboard and Arabic RTL using the same synthetic scenarios. Avoid placeholder success, invented product guarantees and unsupported background-location promises.
