# Remaining differences

What still differs from Astra on the wallet, past programs and program details, and why. *Approved* names the decision. *Temporary* is approved until the point named, where it is decided again. *Not approved* waits for the owner. Decision 66A (December 27, 2026) ruled on 6 to 18 and decision 66B (the same day) on 22; the numbers are unchanged. C1 was accepted with these differences by [decision 67](../decision-67/README.md#2-acceptance-of-stage-c1); *temporary* and *open* items stay as they are. Boards: [decision 66](visual-comparison.md), [decision 66A](../decision-66a/visual-comparison.md), [decision 66B](../decision-66b/visual-comparison.md).

## Approved

| # | Difference | By |
|---|---|---|
| 1 | No **Scan purchase** button: the app has no camera scanner, and a button that does nothing is not drawn. The customer scans with the phone's camera, as before | Business flow; native scanner deferred (decision 63 plan, stage B) |
| 2 | The bar shows Wallet, Notices, Account | Decisions 65 and 66 (D6), until Home and Profile exist |
| 3 | A language link stands in the header | Decisions 64A (D9), 65A (D4), until Profile exists |
| 4 | Cards also show the reward and the end date, so they are taller | Decision 66 (D8: reward, status and expiry on each card) |
| 5 | No photographs | Decision 66 (D5) |

## Approved by decision 66A (D5)

| # | Difference | Reason |
|---|---|---|
| 7 | Near, extended, ended and retailer paused are told **on the program page**, above the terms. Astra draws each as a page with one message | The customer needs the card, the date and the terms at the same moment |
| 8 | The published terms are complete and longer than Astra's summary | They are the wording the retailer approved at publication; shortening them would change a promise |
| 9 | *Participating shops* is one row. Astra shows a row and a button that do the same | One way is enough; the page stays short |
| 11 | *It holds no money* stays, as a small line at the end | Decision 51 requires the statement |
| 12 | Past rows name the program and the year | Two programs of one brand would otherwise look the same |
| 13 | A stamp card with more than ten stamps uses a bar | Dots would become too small to count. Astra draws none above ten |
| 14 | A refresh that fails keeps the cards under the message | Astra's text says that earlier values may be stale, so they must be visible. **Condition of the approval:** a clear warning, visible wherever the customer had scrolled ([how](../decision-66a/README.md#the-warning-over-old-information)) |
| 16 | Amounts in English are written `$5`, not `US$5` | The format used on every other screen and in the website |
| 17 | The *Rewards & past cards* row is 62 high; Astra's is 72 | It uses the shared row already used on every other list |

## Approved by decision 66B (D5)

| # | Difference | Reason |
|---|---|---|
| 22 | After a failed refresh, **Try again** stands directly under the warning, in English and Arabic. Astra draws it at the bottom of the page. *Refresh* stays at the bottom | New in decision 66A. The warning is brought to the customer, who may be at the end of a long wallet; its way out must be beside it |

## Temporary, approved by decision 66A (D5, D6)

| # | Difference | Reason | Decided again |
|---|---|---|---|
| 6 | **Refresh** takes the place of *Scan purchase* on the wallet | The wallet must offer a way to read again; it already did | When the app gets its scanner |
| 10 | Ready and paused rewards are listed under the cards as well | They were one touch away before | Kept until Home exists (decision 68, C2-D02) |
| 15 | Coming back from **History** opens the wallet at its top, read again. Coming back from a program or past programs keeps the place | History is an area of its own, as before | C6 |
| 18 | Programs with a **bag, heart, leaf or scissors** emblem show the shop icon | Astra drew no icon for them | When Astra delivers the [four icons](#four-icons-for-astra) |

## Not approved

None. The last one, 22, was approved by decision 66B.

## Open

| # | Item | Who |
|---|---|---|
| 19 | *Not started yet* cannot be reached: nobody has progress in a program before it starts. The text exists; it has no picture | None needed |
| 21 | Reward, code, report, history, notices, account and preferences keep their earlier look | Reward and code: [decision 68](../decision-68/README.md). The others: C3 to C7, not authorized |

## Four icons for Astra

Decision 66A, D7. A later design requirement at no cost: nobody outside is contacted, no icon is bought, no other icon library is added.

| Icon | Emblem in the program | Must match |
|---|---|---|
| Bag, heart, leaf, scissors | `bag`, `heart`, `leaf`, `scissors` | The approved set: same grid, line weight, corners and one colour, legible at the size on a card |

When they arrive: add the drawings to the shared icon set, name them in `EMBLEMS` ([program-text.ts](../../../../apps/mobile/src/wallet/program-text.ts)), and take new pictures of the cards.

## Wording of the published terms, later

Decision 66A, D8. The terms say `1 stamp(s)`, `1 point(s)` in English and `ختم/أختام` in Arabic. The text is shared with the website and shown to retailers before they publish, so it is **not** changed here. A separate change must give both languages their real plural forms (Arabic: one, two, few, many, other) on the website and in the app together, without changing the meaning of published terms. The time zone inside those terms is a separate matter and is [corrected by decision 66B](../decision-66b/README.md#c1-r02-the-time-zone-in-arabic).
