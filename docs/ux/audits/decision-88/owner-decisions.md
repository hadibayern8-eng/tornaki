# Questions for the owner: Stage D

Nine. None costs money. Back to the [record](README.md).

**Answered by [decision 89](../decision-89/README.md#1-decided):** D01, D03, D04, D07 and D09, each as recommended; D07 as a policy for a later assignment. **Open:** D02, D05, D06, D08.

**Already decided, not asked again:** the automatic return to the tiles; one code for one sale; who may void; parking; that only the customer confirms; recovery across a restart before a pilot (65B, D6).

| | Question | Recommendation | Needed |
|---|---|---|---|
| [D01](#d88-d01) | May the cashier see the expected credit before the code? (OD-05) | Yes, with the address that exists | **Before D1** |
| [D03](#d88-d03) | What if the customer does not scan? | Let the cashier go on, without a void | **Before D1** |
| [D04](#d88-d04) | Are the seven truthful changes to Astra right? | Yes | **Before D1** |
| [D09](#d88-d09) | Leave out *Select a program*? (OD-06C) | Yes | **Before D1** |
| [D05](#d88-d05) | What does *Active sales* show? | What the server lists today | Before D2 |
| [D02](#d88-d02) | May staff use their own cards in the app? (OD-06A) | Yes, with a visible change | Before D3 |
| [D06](#d88-d06) | What must recovery after a restart cover? | Every open sale | Before a pilot |
| [D07](#d88-d07) | May a manager decide about their own purchase? | No | Before a pilot |
| [D08](#d88-d08) | Do invitations stay on the website? (OD-06B) | Yes, for launch | Before a pilot |

**Before production:** nothing new; the list in [release readiness](../../../delivery/release-readiness.md) stays.

## Before the first assignment

### D88-D01

**May the review page show what the purchase can earn?** *Example:* Rami enters 3 coffees and sees *Can earn 3 stamps · added when the customer claims*. He notices that it should have been 2, before any code exists.

- **Yes, from the existing address (recommended).** Business: fewer corrections. Technical: a reader in the app, one short request; a failed answer never blocks the sale.
- No: the credit stays beside the code, and Astra's review page shows only what was entered.

### D88-D03

**The customer pays and leaves without scanning. What does the cashier tap?** *Example:* Nour is in a hurry and waves the code away. Ten people wait.

- **After the code was cancelled or ran out, *Next customer* leaves it (recommended).** Before that, *Customer does not want to scan* cancels the code first. Nothing is credited and no reason is invented. Technical: app only; such a sale stays on the server as corrected or run out, as it can today.
- A third void reason, *Customer did not scan*: clearer statistics. Needs a migration and a change of the contract.
- As today: cashiers will choose an untrue reason.

### D88-D04

**May the app differ from Astra where the drawing says something untrue?** *Example:* Astra writes *POS total US$8.00*. Tornaki does not know the total of the till.

- **Yes, [R01 to R07](findings.md#where-astra-and-the-rules-disagree) (recommended).** No rule changes. Words and pictures are shown for approval after the work, as in Stage C.
- No: then the rules or the data would have to change first, each as its own decision.

### D88-D09

**Leave out the page *Select a program*?** *Example:* with it, every sale is tile, program, details; without it, tile, details.

- **Yes (recommended):** one tap less for each sale, less work.
- Keep it: closer to the drawing, slower, and it shows nothing new.

## Before a later part

### D88-D05

**Before D2. What is listed under *Active*?** *Example:* Rami waits for a customer to sign in, and his phone restarts.

- **Parked sales and sales awaiting payment, as the server lists them (recommended for D2).** No server work. The example is solved with D06.
- Also scanned sales whose offer waits: a small change of the server's list, no migration. Solves the example earlier, and would have to fit D06 later.

### D88-D02

**Before D3. May a person with a shop also use their own wallet in the app?** *Example:* Lina works at Cedar Cup and buys coffee there on her day off.

- **Yes, by a visible change (recommended),** refused while a sale, payment or collection is open. Business: staff know the product. Technical: app only. Risk: shared phones ([all points](readiness.md#od-06a)).
- No: the website stays their way.

Until it is answered OD-06 is undecided, and D1 and D2 do not depend on it.

## Before a pilot

### D88-D06

**Which open sales must be found after the app was closed by Android?** *Example:* the offer is approved, the phone dies, the customer stands there with the discount.

- **Every state in [F11](findings.md#f11), by list or by reference (recommended).** Already mandatory; its design needs its own assignment.
- Only through the manager's list: no work, and no help when no manager is there.

### D88-D07

**May a manager correct, return or decide about a purchase or report of their own?** *Example:* a manager corrects the own purchase from one coffee to five and has a free coffee.

- **No; another manager or support does it (recommended).** Business: closes an easy abuse. Technical: a check on the server in each of these actions, no migration expected; its own small assignment with security tests. A shop with a single manager needs the way through support.
- Yes, but marked for review: softer, needs someone who reads the marks.
- As today: accepted risk.

### D88-D08

**Do invitations stay on the website?** *Example:* the owner sends Rami a link by WhatsApp; he accepts in the browser and then opens the app.

- **Yes, for launch (recommended):** nothing to build; one real run on a phone first.
- In the app: three screens and links into the app; useful later, when staff change often.
