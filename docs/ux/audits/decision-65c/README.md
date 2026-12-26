# Decision 65C · Whole answers that are about something else

Decision 65B refused answers that could not be read. This one refuses answers that read well but name another shop, contradict themselves, or carry a QR link no camera can open. The decision itself (D1 to D6) is in [status](../../../delivery/status.md#stage-b-response-consistency--december-26-2026).

**State: accepted by the owner with Stage B at `88b9f80` ([decision 66](../decision-66/README.md#acceptance-of-stage-b)).** What is not covered by the acceptance: [open limits](../decision-66/README.md#what-the-acceptance-does-not-cover). The text below is as delivered.

[Testing](testing.md) says what was run and counted. The rules as they stand now: [data and API](../../../architecture/data-api.md#command-answers-of-the-checkout) and [mobile navigation](../../../architecture/mobile-navigation.md#while-an-answer-is-missing).

## The findings

All three were reproduced on `fa09528` by changing a correct answer on its way to the app. The server never sent such an answer: **no fault of its authorization was found or is claimed**, and the server is unchanged.

| | MDA-061 Shop | MDA-062 Contradictory sale | MDA-R08 QR link |
|---|---|---|---|
| **Accurate?** | Yes | Yes | Yes |
| **Answer** | A sale or attempt with the right ID and another `shopId` | `status: issued` with `releasesCashier: true` | `/c/#t=…` or `#t=…` without a web address |
| **Seen before** | Another shop's sale opened; a payment it "settled" became final and its open command was forgotten; a reward poll ended a lost QR command and the screen could be left | The purchase opened and Back closed it before the customer scanned | The incomplete link reached the QR drawing |
| **Cause** | Only a new purchase, the lists and a reward's verification were compared with the shop | Each field was checked alone. The release flag was believed | Purchase: only the end of the link was compared. Reward: only the token's form |
| **Now** | Every answer is compared with the shop the cashier works in | Status, offer and release must agree | The whole link is checked |
| **Files** | [checkout/answers.ts](../../../../packages/domain/src/checkout/answers.ts), [rewards/answers.ts](../../../../packages/domain/src/rewards/answers.ts), `checkout-flow.ts`, `collection-flow.ts` | [checkout/state.ts](../../../../packages/domain/src/checkout/state.ts), both `answers.ts` | [answer-checks.ts](../../../../packages/domain/src/answer-checks.ts), both `answers.ts` |

A refused success is an unknown outcome, exactly as in [decision 65B](../decision-65b/README.md#how-an-answer-is-judged): request, key, last valid state and held screen stay. Nothing is sent again by itself. A refusal by the server that carries an unusable sale still ends the command; only the sale in it is ignored.

## Which identity each answer is checked against

| Answer | Shop | Sale or attempt | Order |
|---|---|---|---|
| Purchase created | Yes | **Cannot be known** | — |
| Correction, new QR, *Edit*, park, resume, finish without offer, confirm paid, void | Yes | ID and sale number | One version later; more only in a replay, never after a payment or void |
| Status poll, reread | Yes | ID and sale number | Never older; at the same version only the clock may have moved it |
| Sale opened from a list | Yes | ID and sale number of the row | As above |
| Lists: parked, shift close | Yes, every row | — | — |
| Sale inside a refusal | Yes | ID and sale number | Never older |
| Reward code verified | Yes | **Cannot be known** | — |
| Collection QR, cancel, customer left, poll, reread | Yes | Attempt ID | No version exists. Once its QR was issued, it cannot read as merely reserved |
| Offers to attach | The answer names no shop | — | — |

## Which states are refused

The release is not decided a second time: the app calls the same `releasesCashier` as the server and compares.

| Rule | Established by |
|---|---|
| The release flag equals what the status, the offer and an outage claim give, in both directions | `releasesCashier`, used by the server for every sale it sends |
| Only the offer outcomes a status can have: parked goes with an open offer, approved with an approved one, settled with a settled one, and so on | The commands, the claim and the worker's sweeps. A test walks every reachable state and finds exactly this table |
| A purchase credited through an outage claim is not approved, claimed, settled or voided | `sales_outage_reconciled_check` |
| An offer is named exactly when there is one | `sales_offer_consistency_check` |
| A command leaves the offer as it was, except finish without offer, pay and void | The same commands |
| A purchase QR ends when its sale says; a collection QR when its attempt says | Both are written together |
| A confirmed attempt was confirmed by the customer; an open one has no end reason; only an expired one offers a fresh QR | `collection.service.ts` |

An absent `reconciledByOutage` reads as *no*, as before.

## Which QR links are accepted

> *Correction ([decision 65D](../decision-65d/README.md)):* two unusable links still passed: `#T=` for `#t=`, and a malformed IPv6 address such as `[:::]`.

`http://` or `https://`, a host, an optional port, then exactly `/c/#t=tq_…` for a purchase or `/r/#t=tc_…` for a reward, with a 43-character token and nothing else. The purchase's token must be the one sent beside it. Domain names, `localhost`, private addresses, IPv6 and ports all pass, and so does every link the API builds (tested with its own functions). A replay with `qr: null` stays a replay; a malformed QR never becomes one.

## Limits

| Not established | Why | What remains |
|---|---|---|
| **That the link leads to Tornaki's website** | The app knows the API's address, not the website's. No address was built in | Any host passes, and so does `http`. The server builds the link from its own setting. A trusted web address in the app's configuration is a later decision |
| The ID of a new purchase or reservation | The server gives it | Shop, state and key |
| That an attempt is still for the same reward | Its answers carry no reward ID | Attempt ID and shop |
| The order of two reads of an attempt | No version ([65B](../decision-65b/README.md#limits)) | The app's own order |
| Credits, void reason and parking time against the status | No rule in the contract ties them firmly enough | Each is checked alone |
| A complete, consistent and wrong value | — | The server is the authority |
| Operations after the app is ended | Kept in memory only | [**Mandatory before a real retailer pilot**](../../../architecture/mobile-navigation.md#recovery-across-a-restart), not built |

These checks reduce what a wrong answer can do. They do not make the app safe against a server that lies consistently.

## Tracked, not changed (D6)

| Item | Where |
|---|---|
| Long polling without a pause when the server answers at once with an unchanged sale | [65B](../decision-65b/README.md#reported-not-changed) |
| Shift, shop and program-tile answers are not validated | [65B](../decision-65b/README.md#reported-not-changed) |
| `parse5` advisory, Jest worker warning | [Testing](testing.md#not-checked-and-known-warnings) |
