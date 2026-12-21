# Interaction and interface contract

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Ship English and Arabic for core journeys. Use locale catalogs, document direction, logical spacing and consistent number/currency formatting. **Numerals (owner decision 22, December 14, 2026):** display Western digits 0-9 for every number in both languages: amounts, quantities and progress, totals, eligible spend, dates and times, countdowns, verification codes, phone numbers, receipt references and transaction identifiers. Accept Arabic-Indic digits as input and normalize them before exact validation and minor-unit conversion; keep meaningful leading zeros; never silently reinterpret ambiguous input; keep locale separators only where parsing stays unambiguous under the currency contracts; isolate Latin runs inside Arabic text; keep merchant names as published. Monetary input follows the [monetary input contract](../architecture/coding.md#monetary-input) (owner decision 32): the field's locale and currency set the separators, and refused amounts are explained beside the field, keeping the typed text. Test Arabic dates, long translations, mixed-direction receipt references, QR countdowns, phone entry, and keyboard navigation. Never mirror QR codes. Define reusable tokens for spacing, typography, status, focus, surfaces and destructive actions. Show status with text as well as color. Prefer one primary action per checkout state.

| Surface | Minimum screens and interaction |
|---|---|
| Public web | Landing, three plans with launch/pilot labels, term/add-shop calculator, supported market notice, registration, privacy/help/deletion |
| Retailer | Setup checklist, billing availability, brand verification, map/floor/unit, evidence progress and resubmission, shop assignments, cashier invitations, program builder, preview/publish, campaign scheduling, reports and subscription actions |
| Cashier | Accept invite, shop switch, program tiles, quantity/spend entry, editable five-minute QR, pending claim, park/resume, awaiting payment, confirm paid, void and return to tiles; separate collection verification |
| Customer mobile and claim web | Authenticate or resume private link, verify limited offer, choose compatible programs, progress and badge history, reward short code, scan to collect, refusal/appeal, privacy and marketing controls |
| Platform operations | Verification/moderation queue, case detail with scoped evidence, decision/reason and resubmission; complaint escalation, finance exceptions, action history |

**Phase 04 corrective pass (owner decision 42).**

| Screen | States and rules |
|---|---|
| Outage review (web, shop manager) | Tabs **To review** (default), **With support** and **Decided**; Previous and Next; loading, empty text per tab, error with Try again; a shop picker for a manager of several shops. Each claim shows its online purchases with a state in words, and one reason when Approve is not possible. A contested claim offers only **Send to support** |
| Outage review, choice | **Review**, enter what the POS shows, **Check what it earns**. With several options nothing is preselected and **Approve credit** waits for the customer's recorded choice; changing a value clears it |
| Outage review, potentially related purchases | Its own titled section once a claim is opened, apart from the purchases matched by receipt, with a sentence saying they are possible matches to compare with the POS. No action but Previous and Next. Loading, empty and retry states; a failure never stops the review |
| Outage claim (shopper) | The shop is picked from pages of 20 with a name filter; the chosen shop stays shown above the list. While it is unknown whether a claim arrived, the form is locked with **Try again** (primary) and **Change the details instead** |
| Unknown outcome of a purchase claim or a manager's decision | A warning says what is unknown and that trying again never counts twice; **Try again** is the only action, and the choice or fields are locked. The manager's warning names the decision |
| Shopper pages, account changed or unconfirmed | Another account: one sentence says the page was cleared. A resumed tab without a connection: the content is hidden, with the reason and **Try again** |
| Shift close (app, shop manager) | Reference, state, time and receipt of each unresolved sale; **Show more**; opening one gives the existing actions and **Back to shift close**; failure keeps the loaded sales with Try again. Cashiers do not see it |
| Purchase credited through an outage claim (app) | One sentence saying so, and **Done**. No Edit, new QR or Void |
| Cashier, offer pending | **Park sale** only where the shop's setting allows it; otherwise a line says to wait or finish without the offer |
| Brands and shops (web, owner) | **Can staff suspend a bill in this shop's POS?**: Not confirmed yet, Yes, No; in the add-shop form and on each shop |

Test the entire handoff from paper receipt/QR to cashier and customer screens. An anonymous claim cannot show “discount applied”. After a lost response show a recoverable pending status, never a second charge or redemption button. Distinguish “offer unavailable” from “purchase credit still available”. On blackout show receipt instructions and eligibility window. On program creation preview customer terms including exact local cutoff, currency, return treatment and participating shops. On subscription pages show today's charge, term credit, next renewal and scheduled changes together.

For each phase deliver a screen-state matrix for happy, loading, empty, denied, expired, offline and retry states wherever meaningful. Review narrow mobile, tablet shop phone, desktop dashboard and Arabic RTL using the same synthetic scenarios. Avoid placeholder success, invented product guarantees and unsupported background-location promises.
