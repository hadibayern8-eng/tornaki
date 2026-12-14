# Review notes · Astra Stages A and B against the current repository

**Status:** reference notes for reviewing the [Stage A and B concepts](README.md). They record where the concepts and Astra's review differ from the repository at import. They add no product rule and record no owner decision. Wherever they differ, the authoritative documents linked below govern. The original package is unchanged: the PDF still describes the revision Astra reviewed, and [sources.json](stages-a-b/sources.json) still pins that commit.

Written December 14, 2026, at import. Repository revision `14d8a0ebcd09462e4cf99aba84761d2b63ae008a`.

## Source baseline

Astra reviewed `main` at `819509308648912cb8018d0312f39af935d7892b` (December 12, 2026, 10:52 Beirut time). Eight commits have landed since:

| Commit | Change |
|---|---|
| `de4b058` | Phase 03 independent-review corrections and owner decision 14 (R11, bank-transfer payment date). Visit card support added to the mobile tile view logic. |
| `91db701` | Evidence for those corrections |
| `54f80c2` | Phase 03 final corrections, owner decisions 15 (R12, renewal timing) and 16 (R13, inclusive Visit card minimum), migration `0008_phase03_closure` |
| `95dcc67` | Evidence for the final corrections |
| `752ac1b` | Compensation for paid time after a late renewal capture |
| `34e0587` | Evidence; the accepted phase 03 baseline |
| `f9e0854` | Formal phase 03 closure (December 13, 2026) |
| `14d8a0e` | Owner decision 17 (Logo A) and the brand asset import |

So the PDF's statements about repository evidence, web typography, the program implementation and source paths (pages 19, 21, 23 and 24) describe `8195093`, not necessarily the current code. Current state: [status](../../delivery/status.md) and [handover](../../delivery/handover.md).

## Approved Logo A

Every concept uses the earlier typeset "tornaki." wordmark: the app headers, the PDF and the viewer header. The approved identity is now **Logo A, "The Return"** ([owner decision 17](../../delivery/status.md#owner-decisions--december-13-2026)).

Revised designs must use:

- the canonical artwork in [docs/brand/masters/](../../brand/masters/)
- the prepared mobile files in `apps/mobile/assets/brand/` (for example, `header-primary.png` and `header-reverse.png` for in-app headers)
- the [brand guidelines](../../brand/guidelines.md)

The Stage A and B originals are **not** edited to swap the logo. Concept C's round "t." seal is a decorative motif, not Logo A's symbol, and is not approved artwork.

## Three Basic templates

On page 21 Astra raises Visit card support as open: at `8195093` the mobile tile union exposed only stamps and points. **That has since been resolved.** All three Basic templates are supported, both in the program builder and in the read-only cashier tiles:

- Item stamp card
- Visit card
- Spend target

The definitions are in the [business flow: program template catalog](../../product/business-flow.md#program-template-catalog). The Visit card threshold, comparison, currency and inputs are represented as recorded in [phase 03 states](../phase-03-states.md#cashier-program-tiles-mobile-english-and-arabic).

## Inclusive Visit card minimum

Owner decision 16 (revision R13): spend **greater than or equal to** the published minimum qualifies. With a $5.00 minimum, a $5.00 transaction earns a visit and $4.99 does not. The current tile copy reads "1 visit per purchase of {min} or more" in English and "زيارة واحدة لكل عملية شراء بقيمة {min} أو أكثر" in Arabic (`packages/i18n/src/programs.ts`). Concept B-5 abbreviates this as "$5+". Any revised copy must keep the inclusive meaning unambiguous in both languages. Page 21's "above a published minimum" wording is superseded.

## Program-specific purchase inputs

The selection contract now separates **transaction-wide facts** (currency and total transaction spend) from **program-specific qualifying inputs** (each program's own item count or eligible spend). Nothing program-specific is shared by the server. A value can be reused only where the tile metadata says so (`scope`, `reuseKey`). Sources:

- [0015, decision 13](../../decisions/0015-historical-entitlement-and-ledger-integrity.md#final-corrections-migration-0008)
- [data and API: program selection inputs](../../architecture/data-api.md#program-selection-inputs)
- [0015: how phase 04 uses this](../../decisions/0015-historical-entitlement-and-ledger-integrity.md#how-phase-04-uses-this)

When reviewing later cashier and checkout designs:

- Never imply that one item quantity or eligible-spend amount applies to unrelated programs.
- Concept 6 summarizes the sample sale as "2 coffees · US$8.00 · Coffee card + Bakery visits · Shared". Under the current contract, "2 coffees" is the Coffee card's own item count, and US$8.00 is the transaction total that the Visit card compares with its minimum. A checkout design must show which input belongs to which program, and ask only for the inputs each selected program needs.
- The concepts show program selection (screen 5) and the issued code (screen 6), but no input-entry step between them. That step is undesigned.

## Financial and loyalty rules

The current authoritative billing, historical entitlement, program-version and ledger rules supersede any older assumption in the review:

- [billing](../../product/billing.md)
- [0014](../../decisions/0014-programs-and-loyalty-ledger.md)
- [0015](../../decisions/0015-historical-entitlement-and-ledger-integrity.md)
- [checkout rules](../../product/checkout-rules.md)

Designs must keep these states distinct. None of them may be shown as another:

| State | Meaning, from the authoritative documents |
|---|---|
| Payment approval | A capped offer is approved and holds its slot: "Offer approved · awaiting payment". Not yet paid. |
| Payment confirmation | The cashier confirms payment against the POS receipt, or a verified integration does |
| Purchase settlement | The only event that releases usable purchase credit |
| Customer claim | The shopper scans and claims. The first successful claim enrolls them. A private pending claim survives until the earlier of 24 hours or program end. |
| Earned progress | Ledger entries for each credited program, bound to the program version in force at the purchase time |
| Reward collection | A separate flow: short code, cashier verification, then the customer scans the one-use collection QR |

Astra's text is broadly consistent with these rules. Page 17 says "usable progress requires settlement", and page 2 says no increase is shown while the code is waiting. Concept 6 reads "Credit follows confirmed payment". In the flow, credit is released at settlement, so final copy must use the approved wording for each state.

## Typography

Astra proposes editorial headings (Libre Baskerville Bold and Noto Naskh Arabic Bold) with native functional text (PDF page 19, option 2). It also gives a provisional size scale and line heights. The PDF maps its three options to the concepts: B is system roles throughout (option 1), C explores editorial headings (option 2), and A previews the website families (option 3).

**This is a proposal, not an approved change.** [0012](../../decisions/0012-web-typography-and-spacing-tokens.md) stays in force: system font stacks on mobile, with self-hosted fonts on the public website only. The web fonts in `apps/web/public/fonts/` are not mobile assets. Changing this needs an owner decision, an amendment to 0012, licensed native font builds and device verification.

## Navigation and creative direction

Astra recommends combining:

- direction A's customer visual direction, with its prominent stamp card
- direction B's separate Scan action: four persistent destinations plus Scan, instead of A's five positions
- direction B's active and parked cashier queues near the active shop
- direction C's ticket motif, kept for earned rewards only

ChatGPT supports this combination as a recommendation. **The owner has not approved** the combined design, the navigation or the mobile typography, so no owner decision is recorded. Each of these is pending in [status](../../delivery/status.md#mobile-design-references--december-14-2026).

## Phase mapping

The concepts show features from several phases. Showing a feature in a mockup does not authorize building it early. Phases are in [status](../../delivery/status.md#implementation-phases), and their briefs are in [phases/](../../delivery/phases/04-checkout.md).

| Concept content | Phase | State |
|---|---|---|
| Sign-in, session, shop selection, roles | 01 · identity | Implemented; native devices pending |
| Program terms, cashier tiles (read-only), entitlement, ledger foundation | 03 · programs | **Closed** (December 13, 2026) |
| Purchase QR issue, edit and expiry; customer scanner and claim; active and parked sales; payment confirmation; settlement | 04 · checkout | **Not started; on hold** |
| Wallet with earned and ready-to-collect rewards, returns, reward collection ("Verify reward"), refusals | 05 · rewards | Not started |
| Discovery ("In Gemmayzeh", nearby shops), campaigns, notifications | 06 · campaigns | Not started |
| Operational recovery; device, store and pilot qualification | 07 and 08 | Not started |

Screens 4 and 6 (scanner and purchase QR), the active and parked queues, and "Verify reward" belong to phases 04 and 05. Choosing a design direction does not start phase 04, which needs separate owner authorization.

## Illustrative data and QR safety

See [README: illustrative content](README.md#illustrative-content). In short:

- The data is synthetic.
- The QR shapes are drawn, carry no payload and are marked as samples.
- The scanner backdrop is a crop of a project illustration, not a camera feed.
- None of it is used as a production asset, a static checkout code, a scanner test payload or evidence for credit.

## Notes on the PDF

- Page 21 says the mobile package declares no scanner or navigation stack. That is still true. Adding them needs its own authorization and a technology review ([0001](../../decisions/0001-technology-baseline.md)).
- Page 22 lists store obligations, such as in-app account deletion and a Google Play deletion page. They are Astra's reading of public guidance, recorded here for later qualification, not verified compliance.
- Pages 17 and 18 paraphrase checkout, collection and outage rules. The [business flow](../../product/business-flow.md) and [checkout rules](../../product/checkout-rules.md) remain the source.
