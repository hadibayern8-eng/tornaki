# Readiness of Stage D

Back to the [record](README.md).

## OD-05

**Can the cashier see the expected credit before the code exists? Yes, and the server can already say it.** `POST /v1/shops/{shopId}/program-selection` exists since phase 03, is read-only and tested, and no app uses it. Decision 66 answered OD-05 for customers only; the use at the till needs the owner's word ([D01](owner-decisions.md#d88-d01)).

| Question | Answer |
|---|---|
| 1. What does the API return? | Programs and amounts that would be credited, choices between an exclusive card and the others, and each program left out with its reason |
| 2. What is missing before the code? | Nothing on the server. The app lacks a checked reader for the answer and the page |
| 3. Accurate without the customer? | For the entered items, yes: four different purchases gave the same programs and amounts as the real sale. Not for what depends on the person |
| 4. What can change it? | The customer's choice of an exclusive card; whether they may have the offer; an offer without loyalty ([F03](findings.md#f03)); a cashier claiming their own sale; the program's end before the claim; an edit; a later return |
| 5. Same earning logic? | Yes, the same function decides the sale |
| 6. New address needed? | No |
| 7. Can it mislead? | Yes, if it says *earned*. Say *Can earn*, and *Added when the customer claims* |
| 8. Migration? | No |
| 9. Who decides in the end? | The server, again at the sale and at the claim. The preview records nothing |
| 10. No exact preview? | Show both choices when there is an exclusive card; the reason when a program gives nothing; *could not be checked* when there is no answer, **and the code may still be made** |

| Option | | |
|---|---|---|
| **A. Use the existing address on the review page (recommended)** | One short request when *Review* opens | Truthful, no server work |
| B. Calculate in the app | Works without a connection | A second place for the earning rules; they would drift apart |
| C. Keep showing it beside the code | No work | A mistake is seen only after the customer could scan |
| D. New address with the customer | More exact | The customer is unknown before the scan |

## OD-06A

**Undecided. What follows is a proposal.** May a person who works in a shop use their own cards in the app?

**Today** the app opens the till for everyone with a shop, and nothing else. The server has no such limit: their wallet can be read in the same session, the shift stays (shown). The website already lets them use their own rewards.

| Point | Finding |
|---|---|
| Same person, same session | Yes. No second sign-in |
| Data of customers and staff | Separate: a wallet request returns only one's own records; staff requests are checked for the shop each time |
| Permissions | Read from the database at every request; the workspace on the screen gives none |
| Several shops; managers at the till | Unchanged: one shop is chosen for the shift. Managers use the same till |
| Active shift | Kept in the session. Changing does not end it. Coming back, the app should open the same shop |
| Open purchase, payment or collection | The app keeps uncertain operations in memory and holds the screen. **The change must be refused as long as a screen is held** |
| Access taken away meanwhile | The next staff request is refused and the server clears the shop of the session. The app returns to the customer's side with a sentence |
| Session ends; sign-out | For both. Staff data must leave the memory; the sign-out question of customers applies |
| Restart | Opens the till for people with a shop, as today |
| Shared phone of the shop | **The real risk:** the next colleague could see private cards. Advice: own wallet only on one's own phone; sign out after the shift |
| Earning at one's own shop | Allowed today, except limited offers of the retailer |
| Own purchase | The cashier who made the sale cannot claim it; a colleague has to. Shown. For managers see [F17](findings.md#f17) |
| Links from a QR | They open the website today, in either workspace. Nothing changes |
| Back | Never changes the workspace; only the two visible rows do |
| Notices and language for staff | Reachable again through Profile |
| Server | **No change needed** |

| Option | For | Against |
|---|---|---|
| **A. A visible change: *Cashier workspace* in Profile, *My cards* in the staff account (recommended)** | As Astra draws it; no server work; one account | Has to be built with the refusals above |
| B. Website only for own cards | Nothing to build | Staff cannot use the product they recommend |
| C. Two accounts for one person | Strict separation | A phone number belongs to one person; more accounts, harder support. An early review suggested it; it is not an active rule |
| D. Both in one bar | Fastest change | Work and private life mixed; wrong taps |

## OD-06B

**Is the website enough for invitations? Yes, for launch.** The owner or manager makes a link; the invited person opens it on any phone, signs in and accepts. Each link works once.

| | Website (recommended) | In the app |
|---|---|---|
| Work | None | Three screens, links that open the app, later a camera |
| Limits | The manager has to send the link themselves; no QR of it yet; afterwards the app must be opened anew | Needs an installed app first |

Before a pilot, one real run on a phone in both languages.

## OD-06C

**Is *Select a program* needed? No: leave it out.** It lists the same live programs as the tiles, with the same next step, and adds a tap for every sale. Its one extra, the way to *Active sales*, belongs on the tiles.

## Structure

The stores are free of the interface and stay as they are in substance. The pages are split, as was done for customers.

| | |
|---|---|
| **Stay the authority** | `cashier-flow.ts`, `checkout-flow.ts`, `collection-flow.ts`, their checks of answers, held screens, keys; the whole server |
| **Used again** | `Screen`, `ScreenHeader`, `Button`, `Banner`, `Card`, `ListRow`, `TextField`, `ConfirmDialog`, loading and error states, `QrCode`, the guard for unsaved input |
| **New data** | Only a checked reader for the preview, beside the other readers in `packages/domain` |
| **Server, contract, migration, package, native** | None for D1, D2 and D3 as recommended |
| **Would need them** | A new void reason: a migration, because the database allows two. Cashier's list of unscanned sales: a server change. Recovery across a restart: its own design |
| **Session and permission** | Unchanged |

**Proposed folder** `apps/mobile/src/till/`: workspace and tiles; purchase form and review; the code; results and payment; lists; collection. One file for each page, no new store for each.

| Planned part | Verdict |
|---|---|
| ShopBar | **Yes.** Shop and role, on every staff page |
| ProgramTile | **Yes,** compact, the whole tile opens the purchase |
| Stepper | **Yes,** counts only; amounts use `TextField` |
| QrScreen | **Yes,** one for purchase and collection: code, reference, time |
| SaleResult | **Yes,** one layout for all results: icon, sentence, facts, one next step |
| SaleRow | **No:** `ListRow` is enough |

**Main risks when splitting:** an effect that runs again could repeat a request; a page taken away could lose an operation without an answer. The recovery tests must pass **unchanged**, except for words and places.

## Usability, in both languages

| | Today | Aim |
|---|---|---|
| Tiles at 411 × 914 dp | One whole tile and most of a second | At least four. **Not met** |
| Ordinary sale, one program | Tile button, field, *Generate QR*, *Done*: 3 taps and typing | The review adds one tap, the automatic return takes one away. With the stepper, no typing for small counts |
| Shop | In small grey text | Bar with shop and role |
| Shift | Never mentioned | The bar says it: a shop is open |
| *Confirm paid* and *Void* | Next to each other | Apart, with a question ([F16](findings.md#f16)) |
| Code | 185 dp, under three lines of text | About 259 dp on a 411 dp phone |
| States | One-line banners | One layout, told apart by icon, color and words |
| Recovery | Good for a lost answer; nothing for an outage | [F12](findings.md#in-short) |
| Arabic | Right to left; codes, references and amounts keep their order; the QR is never mirrored | Keep |
| 360 dp, text 1.5 | The form shows three fields; the button is far below | One program at a time |
| Staff or customer | Grey against cream | Keep, with the bar |

**Payment states with pictures in both languages:** waiting for the customer, awaiting payment, settled, parked, settlement pending, credited through an outage claim. **English only:** resumed, voided, the void question. **Arabic only:** finished without the offer. **None found:** expired, refused offer, parking time ended, lost race, a filled list on the present frame. They belong to the acceptance of D2.
