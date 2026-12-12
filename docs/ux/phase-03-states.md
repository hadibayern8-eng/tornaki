# Phase 03 screen states

> **Authority.** Derived from [screens](screens.md), [UI patterns](ui-patterns.md) and [colors](colors.md) for the phase 03 screens. Business rules: [business flow](../product/business-flow.md), **Creating a loyalty program** and **Cashier checkout**.

These are the states the [screens contract](screens.md) asks each phase to cover, for the retailer **Loyalty programs** page (web) and the cashier **program tiles** (mobile). Every state shows its status as text as well as color.

## Retailer: Loyalty programs (web, English and Arabic)

| State | What the user sees | Evidence |
|---|---|---|
| Loading | "Loading…" in the page body | Builder and list are fetched together |
| Empty | "No programs yet." and **New program** (disabled without a brand) | — |
| List | Each program shows its name, a phase chip (Draft Neutral, Scheduled Info, Live Success, Ended Neutral) and its brand. Scheduled programs show the start date; the others show the end date. | `prog.phase.*` |
| Contact details pending (owner) | Email and mobile chips: Warning "Not verified", Success "Verified". The email has **Send a code**, then a code field. The mobile has a number field, **Send a WhatsApp code**, then a code field. | [en-desktop-builder.png](screenshots/phase-03/en-desktop-builder.png); the journey verifies both through the UI |
| Template choice | **New program** first shows three radio cards, one per Basic template the plan offers: Item Stamp Card ("Reward qualifying item purchases"), Visit Card ("Reward qualifying transactions") and Spend Target ("Reward eligible spending"), each with a short example and a decorative icon from the shared set. Choosing one opens the builder; a chip names the template, with **Change template** for a new program. Advanced templates are not shown. Keyboard: arrow keys move between the radios; focus is outlined on the whole card. | [en-desktop-templates.png](screenshots/phase-03/en-desktop-templates.png), [ar-mobile-templates.png](screenshots/phase-03/ar-mobile-templates.png) |
| Builder | Three numbered steps: **1. Earning conditions** shows only the chosen template's inputs (stamp card: qualifying item, stamps per item, stamps needed; visit card: currency, minimum spend in one transaction with the note that exactly the minimum counts, visits needed; spend target: currency, spend per earning unit, points per unit, points needed); **2. Reward and participating shops**; **3. Dates and closing time** with the latest end date allowed by the paid term (Info; the end-date field's maximum). A customer terms preview beside the form (below it on narrow screens) lists the earning rule (with the qualifying item, the inclusive visit minimum, or the whole-unit rule and that points stay in this program), reward, the one-reward rule, the window with the local cutoff and zone, the shops, the sharing or exclusive rule and the return treatment. | [en-desktop-visit-card.png](screenshots/phase-03/en-desktop-visit-card.png), [en-desktop-builder.png](screenshots/phase-03/en-desktop-builder.png), [ar-mobile-builder.png](screenshots/phase-03/ar-mobile-builder.png) |
| Manager scope | The builder lists only the manager's shops. There is no contact card and no **Publish** button. | [ar-mobile-detail.png](screenshots/phase-03/ar-mobile-detail.png) |
| Denied | The server's message, in the page language, next to the action. Examples: cross-brand shops; contact or verification required; beyond the paid term, with the latest date filled in; a stale draft (reload); frozen benefits. | `error.*` keys in `packages/i18n/src/programs.ts` |
| Published detail | The terms preview, the latest allowed end date, version history, and the extension and correction forms (owner only, while not ended) | [en-desktop-detail.png](screenshots/phase-03/en-desktop-detail.png) |
| Extension review | Current and new deadlines in the program's zone, and the outcome (allowed, shortening, ended, beyond the paid term, a participating shop no longer covered, plan benefits paused), the same checks the extension applies, before **Confirm extension**. A date before the current end cannot be submitted (field minimum). | [en-desktop-extension.png](screenshots/phase-03/en-desktop-extension.png) |
| Retry after interruption | Every action shows its error next to it and can be repeated. Publication and extension are idempotent on the server, so a repeat after a lost response is safe. | API tests |
| Arabic (RTL) | The layout mirrors. Dates, times and zone names stay left to right inside Arabic text (Unicode isolates). Digits are Latin, as elsewhere in the dashboard. | [ar-mobile-builder.png](screenshots/phase-03/ar-mobile-builder.png) |
| Narrow screen | The navigation is a horizontal strip that scrolls the current section into view. The builder and preview stack. No horizontal overflow at the Pixel 7 width. | `programs.spec.ts` |

## Cashier: program tiles (mobile, English and Arabic)

| State | What the cashier sees |
|---|---|
| Loading | Spinner and "Loading programs…" (polite live region) |
| No assignment | "You have no active shop assignment." |
| Choose shop | One button per assigned shop, with its retailer; with a single shop, it opens directly |
| Tiles | One tile per live program at the shop: emblem, name, status badge (Available Success, Frozen Error, Inactive Neutral), earning rule (with the qualifying item, or "1 visit per purchase of $5 or more": the minimum is inclusive, revision R13), what to enter at checkout ("Enter: number of coffee cup", "Enter: purchase total (USD)", "Enter: eligible spend (USD)"), reward, "Exclusive" when applicable, and the end in the program's zone. Frozen and inactive tiles are marked disabled. The tile data also says, for phase 04's purchase form, whether a value is asked once for the transaction (the total) or for this program only (its qualifying items or eligible spend), and when a value already entered for another program applies (the same total for every Visit card; the same quantity only for stamp cards with an identical qualifying item). Nothing about this is rendered in phase 03. |
| Empty | "No live programs at this shop." |
| Error | The localized server message and **Try again**; the request repeats |
| Later | "Purchase QR codes arrive in a later release." No tile is actionable in phase 03 |

**Verification status.** The view logic is tested in English and Arabic (`apps/mobile/test/cashier-tiles.test.ts`). Rendering on iOS and Android devices or simulators has **not** been observed and is **pending**, as are React Native component tests (phase 04, [0004](../decisions/0004-testing-and-quality-tooling.md)).
