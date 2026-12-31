# Records and data of History

What each record means, where its data lies, and what a customer may see. Back to the [record](README.md).

## 1. The eight kinds of record

`GET /v1/me/history`: the customer's own records only, from all shops, newest first, up to 50 a page (the app asks for 20). Each has `kind`, `id`, `at`, `shop`, `program`, `detail`, `reference`; what does not apply is empty.

| Kind | Meaning | Table, and what `id` is | Time shown | Shop, program | `detail`, reference | Can open today? | Where it should lead |
|---|---|---|---|---|---|---|---|
| `purchase` | The customer scanned a purchase | `claims`; **the purchase** | The scan | Shop | Ordinary or offer; Tornaki's | The server: **yes**. The app: no | The purchase |
| `outage_purchase` | A receipt approved after an outage | `outage_claims`; the receipt sent in | The manager's decision (F06) | Shop | *approved*; the shop's receipt | No | The purchase, read from there |
| `return` | Return, in part or whole | `purchase_changes`; the change | Recorded | Shop | The reason; the purchase's, empty after an outage | No | The change, and on to the purchase |
| `correction` | A manager corrected a purchase | As above | Recorded | Shop | As above | No | As above |
| `return_correction` | A manager corrected a return | As above | Recorded | Shop | As above | No | As above |
| `reward_earned` | The target was reached | `program_rewards`; **the reward** | Earned | Program | What the reward is | `GET /v1/me/rewards/{id}`: **yes** | The reward's page (C2) |
| `reward_collected` | The customer confirmed the pickup | `program_rewards`; the **pickup**, not the reward | Collected | Both | What the reward is | No: the reward's number is not returned | The reward's page |
| `complaint` | A report about a reward | `reward_complaints`; **the report** | Filed | Both | Its state **now**; its reference | `GET /v1/me/complaints/{id}`: **yes** | The report's page |

**The numbers must not be confused.** Only a `purchase` can be opened at `GET /v1/me/purchases/{id}`. The numbers of six other kinds, tried there, were all refused as unknown (seen; no `reward_collected` was among the data).

### Recorded elsewhere, not in History

| Event | Where the customer sees it | Should it join? |
|---|---|---|
| Payment confirmed, purchase cancelled | Nowhere in the app | As the state of its purchase, not as a record of its own ([C6-D01](owner-decisions.md#c6-d01)) |
| Reward paused, usable again, kept | The reward's page; a notice for the first two | On the page of the return that caused it |
| Review after a collected reward, and its end | The reward's page; a notice at the end | The same |
| Reward or program expired | The reward's page, Past programs | No: nobody did anything |
| Receipt waiting for the manager, or refused | The website | No, with the form ([C6-D09](owner-decisions.md#c6-d09)) |
| Notices, messages from shops, sign-in methods | Their own pages | No |

## 2. Data for the details

**A** returned by History today · **B** returned by an existing address · **C** stored, not returned to the customer · **D** not stored, or not always · **E** not for the customer.

| Data | Class | Where, and what to know |
|---|---|---|
| Kind, moment, shop, Tornaki's reference, reason of a change | A | — |
| Names of shop and programs at the purchase, quantity earned, balance and target then | B | The receipt in `claims`, never changed afterwards |
| Paid, waiting, cancelled | B | `sales.status`, for purchases only |
| Offer: title and value | B | The receipt |
| Version of the terms | B | The receipt |
| The shop's time zone | C | `shops.time_zone` |
| Business date; receipt of the shop, till | C | `sales`, `outage_claims`; the receipt only if entered |
| Number of items, eligible spend, purchase amount | C, **partly D** | `sales.inputs`. The amount is asked for only when a program needs it |
| Time of purchase after an outage | C | `outage_claims.purchased_at` |
| Which purchase a change belongs to; whether all was returned; which return was corrected | C | `purchase_changes` |
| Items or spend returned; what the purchase counted before and after | C | `purchase_change_lines` |
| **Balance after each step** | C | `ledger_operations.balance_after`; before = after minus the step |
| What it did to a reward | C | `purchase_change_lines.reward_effect`, `reward_cases` |
| **Original terms**, shops and end | C | `program_versions`, never changed afterwards |
| Date and number of the refund at the till | C | Leave out ([C6-D05](owner-decisions.md#c6-d05)) |
| Balance around a change of a program that had ended | **D** | No step was written. Show that it did not count any more |
| Prices of items; a refund in money; the amount of a stamp purchase that was not asked for | **D** | Never to be guessed |
| Who recorded, approved, cancelled; the cashier; why it was cancelled at the till | **E** | — |
| Operation keys, checksums, QR tokens, pickup codes, receipt photographs, notes of support | **E** | — |

**Is that enough?** Yes. Every line of Astra's pages can be shown truthfully from stored data, except the amount where nobody entered it, and the balance where a program had ended.

## 3. Money and loyalty

**Original and present stay apart.** The receipt is never written again; each later step is a record of its own; nothing is calculated from today's settings.

*Seen in the test data:*

| Step | What the purchase counts | Balance after it |
|---|---|---|
| Purchase SH49N4TU, two cups | 2 | 4 |
| Another purchase, later | 8 | 12 |
| One cup returned | 2 → 1 | 11 |
| The return corrected: the cup was kept | 1 → 2 | 12 |

So the page of the return says: *1 cup returned. This purchase now counts 1 stamp. Your balance went from 12 to 11.* It does **not** say *from 4 to 3*: another purchase lay between. That is why the number must come from the step itself, not from the receipt.

| Rule for C6 | Why |
|---|---|
| The receipt first, unchanged, under *At the purchase*; changes below it, in their order; then *Counts now* | [Business flow](../../../product/business-flow.md): one history for customer, manager and support |
| The server gives before, step and after. The app never adds up | One calculation, in one place |
| Balances are stamps, visits or points, with a sign written as + or −. Money stands apart, always with its currency | Points of a dollar program are not dollars; a reward worth LBP is not spend in USD |
| Whole numbers from the smallest unit, at most 2^53 − 1; USD two places, LBP none; the existing formatter | [`spend.ts`](../../../../packages/domain/src/programs/spend.ts); no arithmetic with fractions |
| Names, targets, rewards and rules from the version at the purchase | `program_versions`, receipt |
| *Provisional* until paid; a cancelled purchase counted nothing | [Checkout rules](../../../product/checkout-rules.md) |

An approved interpretation (I9) says that the wallet's answers hold loyalty records and no money, while the answer about a purchase already names the value of an offer. Whether the page may show the purchase amount is therefore a question for the owner: [C6-D03](owner-decisions.md#c6-d03).

## 4. Times and dates

| | |
|---|---|
| **Stored** | Every moment in UTC, to the microsecond; returned to the millisecond. Business dates as plain dates of the shop. The shop's zone as a name such as Asia/Beirut |
| **Rule** | UTC is the business clock ([business flow](../../../product/business-flow.md), R27). The wallet shows a program's end in the program's zone, and the reward's page names its zone. **No rule says which zone History uses** |
| **Today** | The phone's, unsaid (F03) |
| **Proposed** | The shop's zone, with its name on the details, as Astra draws. For *Reward earned*, which has no shop, the program's zone ([C6-D04](owner-decisions.md#c6-d04)) |
| **Clocks changed, travel** | The zone's own rules give the right hour for each moment; two records in the repeated hour keep their order, because the order follows UTC. To be held by tests |
| **Several dates** | Purchase, scan, decision and return each keep their own time; the page names which it shows. The business date appears only where it differs from the day shown |
| **Arabic** | Western digits, right to left, 2026/12/31 10:32 م; Latin names and references keep their direction (seen). Reasons stay in the language in which the manager wrote them |

## 5. Privacy

| | Basis |
|---|---|
| The customer comes from the session, never from the request; every part of the list is limited to them, the place in the list too | Code; tests of the server |
| Another customer's purchase is refused like one that does not exist | Seen; tests |
| The list returns no staff, no contact data, no internal notes. **The reason of a change is free text of a manager** and is shown to the customer, as approved. Whether managers know this while writing was not examined: their pages are stage D | Code |
| Both addresses only read: no code or QR is issued, nothing is claimed, confirmed, moved or sent | Code |
| A new address must keep all of this, and return class E in no case | [Acceptance criteria](readiness.md#5-proposed-assignment) |
