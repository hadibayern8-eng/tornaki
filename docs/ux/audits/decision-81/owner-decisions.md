# Decisions for the owner: Stage C6

Only what is still open. Back to the [record](README.md).

| Group | Decisions |
|---|---|
| [A. Before C6 is authorized](#a-before-c6-is-authorized) | C6-D01 to C6-D07 |
| [B. Before a part of C6](#b-before-a-part-of-c6) | C6-D08 to C6-D11 |
| [C. Before a pilot](#c-before-a-pilot) | C6-D12 |
| [D. Before production](#d-before-production) | None new |
| [E. Can wait](#e-can-wait) | Four subjects |

## A. Before C6 is authorized

### C6-D01

**How does the customer see that a purchase is not paid yet, or was cancelled?** *Example:* Rana scans a purchase with an offer, then cancels it at the till. Her history still says *Purchase at Harbor Pages*, like any other.

| | Advantages | Disadvantages |
|---|---|---|
| **One row for each purchase, with *Waiting for payment* or *Cancelled*** | True and short; nothing disappears | Not Astra's two rows |
| Hide unpaid and cancelled ones | Shortest list | Rana looks for something she did and finds nothing |
| Two rows, *receipt* and *settled*, as drawn | Astra | Nearly every purchase twice |

**Recommended: the first.** Technically one more field in the list. Corrects C6-F01.

### C6-D02

**Which records can be opened?** *Example:* Karim presses *Reward earned: Coffee card*. Today nothing happens.

| | Advantages | Disadvantages |
|---|---|---|
| **All: purchases and changes on new pages, rewards and reports on the pages that exist** | As drawn; no second page for the same thing | Way back from two existing pages |
| Purchases and changes only | A little less | Rows without an arrow between rows with one |

**Recommended: the first.**

### C6-D03

**May the purchase page show the amount paid?** *Example:* Astra draws *3 coffees · US$9.00*. The cashier enters an amount only when a card needs it. For a coffee card alone, Tornaki does not know it. An earlier rule says that the wallet holds no money.

| | Advantages | Disadvantages |
|---|---|---|
| **Show the amount only if the shop entered it, under *Amount entered by the shop*; otherwise leave it out** | True; explains visits and points | Some purchases have it, others not |
| Never show an amount | The same everywhere; strictest reading of the rule | A points purchase cannot be understood |
| Ask the cashier for it always | As drawn | Changes the till; more work at each purchase. Not C6 |

**Recommended: the first,** with your confirmation that the rule *no money* speaks of the wallet and not of the purchase page. Never a refund total: it is not stored.

### C6-D04

**In which time are the records shown?** *Example:* Rana buys in Beirut on December 31 at 22:32. On a trip to Tokyo her history says January 1, 05:32.

| | Advantages | Disadvantages |
|---|---|---|
| **The shop's time, with the place named on the details (*22:32, Beirut*)** | Agrees with the paper receipt and with Astra; always the same | For a shop abroad not the hour of one's own day |
| The phone's time, named | Familiar | The day can differ from the receipt, and change on a journey |

**Recommended: the first.** Rewards earned, which have no shop, follow the time of their program. Needs the zone from the server. Corrects C6-F03.

### C6-D05

**What does the customer see of a return or correction?** *Example:* One of two cups came back. Karim should read: *1 cup returned · −1 stamp · balance from 12 to 11 · Reason: One cup returned*.

| | Advantages | Disadvantages |
|---|---|---|
| **Number, step, balance before and after, reason, day, and what it did to a reward** | Everything a question needs; as drawn | The reason is a manager's free text, in the manager's language |
| The same, and the number of the refund at the till | Easier to compare on paper | An internal number of the shop, of no use to most |
| As today, the reason only | No work | The purpose of 059 and 062 is lost |

**Recommended: the first.** Never a name of staff. If a program had ended, the page says that the return no longer changed it. A whole return is named as such.

### C6-D06

**Does the page with the original terms belong to C6?** *Example:* Rana's reward is paused after a return. She wants to read which rule applied on the day she bought.

| | Advantages | Disadvantages |
|---|---|---|
| **Yes: rule, reward, shops, end and rule for returns, as published on the day of the purchase** | Finishes Astra's three pages; the data is there and cannot change | One more page |
| Later | Smaller C6 | *Original terms* has no target; the terms of today are easily taken for them |

**Recommended: yes.** If a program was extended since, the page shows the end of that time; the present one stays on the program's page.

### C6-D07

**May the server be extended for it?** Read-only: a few more fields in the list, and one new address for a purchase with its changes and terms.

| | Advantages | Disadvantages |
|---|---|---|
| **Yes, as [described](readiness.md#2-the-ways-considered)** | The only way to correct F01, F03 and F06 and to show changes and terms. No database change | API tests; the API must be deployed before the app |
| No | App only | A redrawn list with three known faults, a purchase page without changes or terms |

**Recommended: yes.** You allowed such additions in principle (OD-05); each stage still needs your word.

## B. Before a part of C6

### C6-D08

**Title and words.** *Example:* Astra writes *Your history* (سجلّك) with *Purchases, collected rewards and changes.*; the app says *History* (السجل).

**Recommended: Astra's title and sentence.** They are shorter to understand and cost nothing. All new words come to you in both languages with the pictures, as in C5. The other choice, today's title, is the website's. Needed before the pages are drawn.

### C6-D09

**Where does History open from, and what of the drawing is left out?** *Example:* Astra also has a clock on Profile, put off to C6 by decision 73, and at the end of History a button *Claim outage receipt*; the form behind it exists on the website only.

| | Advantages | Disadvantages |
|---|---|---|
| **Add the clock on Profile; leave the button out for now** | One more way as drawn; no button without a page | One difference to approve |
| Leave both out | Less | Decision 73 stays unfinished |
| Button to the website | Reaches the form | A second sign-in, out of the app |

**Recommended: the first.** Needed before the list is built.

### C6-D10

**Does the notice of a change lead to the change already in C6?** *Example:* Karim reads *A return was recorded*. Pressing does nothing.

**Recommended: build the page in C6 and connect the notice in C7,** where notices are redrawn and the wrong word for corrections is corrected too ([findings, part 5](findings.md#5-outside-c6-not-examined-further)). Connecting it now is possible, but the notices' answer would have to change twice. Without this C6 is still complete.

### C6-D11

**Which name does a shop have after it was renamed?** *Example:* *Cedar Cup* became *Cedar House* in March; the purchase was in January.

**Recommended: today's name in the list, the name at the purchase on the receipt.** One finds the shop, and the receipt stays true. The other way, the old name everywhere, would need more data in the list. Needed before the purchase page.

## C. Before a pilot

### C6-D12

**Who reads the Arabic of these pages, and who looks at real receipts on real phones?** *Example:* A sentence such as *−1 stamp, from 12 to 11* is easily misread from right to left.

**Recommended:** a native reader together with the other Arabic texts already waiting, and one shop comparing ten real purchases with their paper receipts. No cost during development; the review may have one and would be decided separately.

## D. Before production

No new question. The existing ones apply here too: how long records are kept (D16) and what deletion leaves of them (D15), in [release readiness](../../../delivery/release-readiness.md#phase-05-production-dependencies-owner-decision-51).

## E. Can wait

| | Until |
|---|---|
| Search, or a filter by shop or kind. Not drawn | Customers with long histories exist |
| Expired rewards and paused pickups as records of their own | Somebody misses them |
| Sharing or saving a receipt | Not drawn, not planned |
| The same corrections on the website | After C6 |
