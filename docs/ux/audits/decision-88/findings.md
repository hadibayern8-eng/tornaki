# Findings of Stage D

Back to the [record](README.md). Nothing was corrected here: this is an assessment. F01, F02, F03, F05, F06, F08, F09, F13, F19 and a part of F20 were corrected by [decision 89](../decision-89/README.md#2-corrected). Identifiers in the table are written D88-F01 and so on.

**How sure:** *shown* = seen in a test of this assessment; *read* = read in the code; *known* = already in the records.

## In short

| | Severity | Finding | Kind | How sure | Where to solve |
|---|---|---|---|---|---|
| [F01](#f01) | **High** | A valid pickup code cannot be entered when no program is live | Confirmed defect | Shown | D1, first |
| [F02](#f02) | Medium | No automatic return to the tiles | Confirmed defect | Read | D1 |
| [F03](#f03) | Medium | Expected credit shown for an offer without loyalty | Confirmed defect | Shown | D1 |
| F04 | Low | The collection deadline uses the time zone of the first tile, not of the reward's program | Confirmed defect | Read | D2 |
| [F05](#f05) | Medium | Tiles are never read again | Confirmed defect | Read | D1 |
| [F06](#f06) | Medium | A customer who does not scan can only be *voided*, with an untrue reason | Design gap | Read | D1 |
| F07 | Medium | *Finish without offer* and *Park sale* happen at one tap, without a question | Design gap | Read | D2 |
| F08 | Medium | The receipt is called optional at entry, also for offers that need it | Design gap | Read | D1 |
| F09 | Medium | What a purchase earns is known only once the code exists | Design gap | Read | D1 |
| F10 | Medium | Sign-out asks nothing while a sale is open or uncertain | Design gap | Read | D2 |
| [F11](#f11) | **High before a pilot** | Open sales that no list shows after a restart | Missing function | Shown, known | Before a pilot |
| F12 | Medium | No guidance when Tornaki cannot be reached | Missing function | Read | D2 |
| F13 | Low | The server says that a renewal is being checked; the app ignores it | Missing function | Read | D1 |
| F14 | Low | After losing access to a shop the app leads nowhere | Design gap | Read | D2 |
| F15 | Low | Nothing says that returns are the manager's, on the website; a cashier has no hand-over | Design gap | Read | D2 |
| [F16](#f16) | Medium | *Void* stands beside *Confirm paid* and *Done*, and they stay active during its question | Design gap | Read, pictures | D2 |
| [F17](#f17) | **High before a pilot** | A manager can decide about their own purchases | Rule missing | Shown | Owner, before a pilot |
| F18 | — | Invitations are on the website only | Intentional so far | Read | [OD-06B](readiness.md#od-06b) |
| F19 | Medium | The QR is 185 dp wide, though there is room for about 259 dp | Design gap | Calculated | D1 |
| F20 | Medium | `CheckoutScreen.tsx` (694 lines) holds the form, seven results, the void question and two lists | Technical debt | Read | D1, D2 |

**The nine audit findings still hold.** MDA-031 to 037 are unchanged. MDA-011 is solved in part: the grey surface, the name and the shop are there; the bar and the role are not. MDA-047 is unchanged and waits for OD-06.

Smaller, to solve on the way: times in the sale lists follow the phone's zone, not the shop's; two programs with the same name have the same field label; tiles use emoji and *stamp(s)*.

## The important ones

### F01

**A pickup code has no place to be entered.** An upheld report can give a customer time after the program's end. At the end, the program's tile goes, and *Verify reward code* stands only on tiles.

*Example:* Cedar Cup's only program ended yesterday. Maya's report was upheld, so she has until Friday. Her app shows a valid code. The cashier sees *no programs* and no button.

- **Shown:** one day after the end the server sends 0 tiles and still accepts and reserves the code.
- **Where:** [CashierTiles.tsx](../../../../apps/mobile/src/CashierTiles.tsx), the button inside the list of tiles; `tiles()` in [cashier.service.ts](../../../../apps/api/src/loyalty/cashier.service.ts).
- **Hidden today** when another program is live, because any tile accepts any code of the shop. It is hidden too on a tile marked *inactive*.
- **Correction:** one *Verify reward* for the whole shop, as Astra draws it, also without tiles. App only.

### F02

**The cashier returns by hand.** The [business flow](../../../product/business-flow.md) (Cashier checkout) returns to the tiles after the scan of an ordinary purchase and after the settlement of an offer. The app waits for *Done*: one tap more for every customer. [ui-patterns](../../ui-patterns.md) adds that the confirmation stays visible there.

- **Where:** `SaleScreen` in [CheckoutScreen.tsx](../../../../apps/mobile/src/CheckoutScreen.tsx).
- **Correction:** return by itself once the server confirmed it, and keep *Scan registered · sale …* on the tiles. Never from an uncertain state, and not for sales opened from a list.

### F03

**A promise that is not kept.** An offer may say that it gives no loyalty. The sale still carries the normal selection, and the app shows *Earns 2 in Coffee card*.

- **Shown:** selection 2, credited 0. The server is right; the sentence is wrong.
- **Correction:** when `offer.earnsLoyalty` is false, say that this offer gives no stamps or points. App only. The same holds for the preview.

### F05

**Tiles stay as they were when the shop was opened.** A new program, a pause or an end during the day is not seen. A person with one shop has no *Change shop*, so only a restart or a new sign-in helps. The server refuses what is no longer allowed, so nothing wrong is recorded.

- **Where:** `readTiles` in [cashier-flow.ts](../../../../apps/mobile/src/cashier-flow.ts). **Correction:** read again on return to the app, after such a refusal, and on request. Never in the middle of a sale.

### F06

**The customer pays and walks away without scanning.** The screen is held. *Void* offers *Payment failed* and *Bill cancelled*; neither is true. *Edit* and then *Back to programs* works, and nobody would find it.

- **Impact:** wrong reasons in the records, which are meant to show unusual behaviour.
- **Correction:** [D03](owner-decisions.md#d88-d03).

### F11

**After a restart, a sale can be out of reach.** Shown for one shop:

| State of the sale | Cashier's list | Manager's shift close | By its reference, on the server |
|---|---|---|---|
| Code shown, not scanned | No | No | Yes |
| Being corrected | No | No | Yes |
| Scanned, ordinary | No, not needed | Yes | Yes |
| Scanned, offer waiting for the customer | **No** | Yes | Yes |
| Parked; awaiting payment | Yes | Yes | Yes |

The app does not use the search by reference. Recovery across a restart is already [mandatory before a pilot](../../../delivery/release-readiness.md); this adds what it must cover. An ordinary purchase without a receipt that is entered twice, and scanned twice, is credited twice (shown). With the same receipt the second is refused (shown).

### F16

**The dangerous button is beside the common one.** *Void sale* is large and red, directly under *Confirm paid*, and under *Done* after an ordinary scan. Its question opens lower on the same page, while *Confirm paid* stays active. The server allows only one of both, so the books stay right; the cashier can still choose wrongly.

- **Correction:** the existing confirmation dialog, with the reference and nothing else active; *Void* as a quiet second action, never beside *Done*.

### F17

**A manager is judge of their own purchase.** Shown: a manager bought one coffee (2 stamps), corrected the purchase to five through the service the website uses, and had 10 stamps and a reward.

- **Protected today:** a cashier cannot claim the sale they issued; active staff get no limited offers of their retailer; the cashier of a handover cannot confirm it; nobody reviews their own outage claim.
- **Not protected, by any rule:** returns, corrections, answers to reports and review cases about oneself (the last three read, not run).
- **Where:** `recordCorrection` in `apps/api/src/returns/returns.service.ts`.
- **Correction:** only after [D07](owner-decisions.md#d88-d07). Not part of Stage D.

## Where Astra and the rules disagree

The rule stays. The screen says something true instead.

| | Astra | Rule or fact | Proposed |
|---|---|---|---|
| R01 | Enter zero for a program that does not take part | Empty means *not for this purchase*; the server refuses zero | The cashier adds programs; what was not added does not take part |
| R02 | *Full price settled · US$9 paid* after closing the offer | Tornaki does not settle such a sale; it goes on as an ordinary purchase | *Offer closed. Take the full price at the till.* Then the next customer |
| R03 | *US$9 before discount, POS total US$8.00* | Tornaki knows the discount, and the total only if a program needed it | Show the discount and the reference, never a total it does not know |
| R04 | Code for the *wrong program* is refused | Any program of the shop is accepted; the exact reward is shown | Keep; one *Verify reward* for the shop |
| R05 | A cashier's *Shift reconciliation* | The list of unresolved sales is for managers | Cashiers see *Ask your shop manager*, with the references they can open |
| R06 | *Paid by the POS, verified* | No connection to a till system at launch | Not drawn |
| R07 | A code of four characters | Six | Six boxes |

Agree already: one code for one sale; five and ten minutes by the server's clock; *Confirm paid* only after the till shows paid; no void after it; no conversion of currencies; only the customer confirms a collection; a shift at the shop is needed for a new sale.

## Not verified

- Scanning on real phones, in bright light, with cracked or dark screens. Nothing here says that a real camera worked.
- iPhone, installed builds, TalkBack and VoiceOver, Arabic read by a native reader.
- A real till: speed with a queue, two cashiers, a shared phone.
- The invitation page on a phone. The server part is tested; no record of the page itself was found.
- Android ending the app during a payment.
- F04 with two time zones: all shops are in Beirut today.
