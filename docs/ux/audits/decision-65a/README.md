# Decision 65A · Unanswered operations and unsaved input

What could still be lost or repeated after Stage B, what was corrected, and the evidence. The decision itself (D1 to D7) is in [status](../../../delivery/status.md#stage-b-recovery-corrections--december-26-2026).

**State: implemented and checked locally; corrected by [decision 65B](../decision-65b/README.md); its visible additions [accepted](#visual-acceptance) by the owner. Decisions 65 and 65A and Stage B are not technically accepted by this.** Stages C and D, and phase 06 checkpoint 4, stay on hold.

| Read | For |
|---|---|
| This page | The findings, the audit of every way out, the limits |
| [Testing](testing.md) | What was run, against what, and what was counted |
| [Visual comparison](visual-comparison.md) | Emulator screenshots beside Astra |
| [Mobile navigation](../../../architecture/mobile-navigation.md#while-an-answer-is-missing) | The rules as they stand now |

## In one minute

- Decision 65 held Back while an answer was missing. The button *Back to programs* and the form's fields were **not** held. That is how a purchase could be recorded twice.
- Now nothing leaves, edits or replaces an unanswered purchase, correction or reward command. The button is disabled, and the store refuses as well.
- *Try again* sends exactly what was sent before. Signing out always works.
- *Correction:* this held for a missing answer, not for a **success that cannot be used**. That one still ended the operation, until [decision 65B](../decision-65b/README.md) (MDA-059, MDA-060).
- Leaving a form with typed input asks *Discard changes?* first.
- No server, database, workflow, package or business rule changed.

## The findings

| | MDA-056 Purchase | MDA-057 Reward collection |
|---|---|---|
| **Accurate?** | Yes, and wider: changing a field did the same as leaving | Yes, and wider: a *reserved* reward could be left the same way |
| **Effect measured before** | Answer lost after the commit, then left or edited, then sent again: 2 requests, 2 keys, **2 purchases** in PostgreSQL | Same steps: 2 keys, 1 reservation. The code was refused as spent, a new code as reserved. **No second collection.** The customer waits until the 10-minute reservation ends, and the cashier can no longer cancel it |
| **When the request never arrived** | 2 keys, 1 purchase: no harm | 2 keys, 1 reservation: no harm |
| **A lost correction** | A changed field was refused for ever (`sale_version_conflict`); leaving hid the corrected sale | — |
| **Back, in the header and on the phone** | Already safe | Already safe |
| **Cause** | `leave` and `setField` dropped the key, and nothing asked whether an answer was missing | `close` dropped it |
| **Correction** | `checkoutCanLeave` in the store guards every way out; fields are refused while unanswered; the sent request is kept whole and sent again unchanged | `collectionCanClose` guards every way out; no other command replaces an unanswered one; a reservation is read again when its time is up |
| **Files** | `checkout-flow.ts`, `CheckoutScreen.tsx` | `collection-flow.ts`, `CollectionScreen.tsx` |

*Could a customer have been credited twice?* Only by scanning both QR codes. The first QR was never shown, so its sale would have expired unscanned. The harm was a false open purchase, not money or points.

### Closely related, corrected as well

| Found | Correction |
|---|---|
| **MDA-058** A lost answer to *Edit* that the server had committed left the sale at *being corrected*, with *Void sale* as the only action | *Edit* stays available and opens the form without another request |
| *Try again* read the fields anew. After a language switch `4.50` could be refused or sent under another key | The first request is sent again as it was |
| A server error (5xx) with an application code counted as an answer | It does not. *Sign in again* and *too many attempts* do not either, once an earlier sending is open |
| A shop change forgot an unanswered payment's key | One memory for the signed-in panel |
| Reward requests had no time limit; one that never ended would now hold the screen for ever | 15 seconds, as elsewhere |
| A refused reward command left the screen on the old state | The attempt is read again |

## Every way out, audited

*Kept*: the same request and key are still there afterwards. Nothing in this table sends anything.

| Way out | Nothing sent, form changed | Sending or unanswered purchase, correction or reward code | Unanswered payment | Reward reserved, or its QR shown |
|---|---|---|---|---|
| Arrow, phone's Back | Asks | Held, kept | Held; to shift close if opened there, kept | Held |
| *Back to programs* | Asks | Held, kept (**was lost**) | — | Held (**was left**) |
| *Done*, *Back to shift close* | Asks, if a receipt was typed | — | Kept with the sale | — |
| Changing a field | Free | Refused (**was lost**) | The sent receipt is kept | — |
| *Cancel collection*, *Void sale* | — | — | Refused until settled | Works: the deliberate way |
| Another purchase or reward | After leaving | Not reachable, and refused by the store | Kept with the first sale | Not reachable, refused |
| Change shop | After leaving | Not reachable | Kept (**was lost**) | Not reachable |
| Customer's tabs, wallet, rewards, reports, preferences | Report form asks | Kept under their own keys since decision 53 | — | — |
| Language | Kept | Kept, sent unchanged (**could change**) | Kept | Kept |
| Background and return | Kept | Kept | Kept; the sale is read again | Kept |
| Quick repeated presses | One question | One request | One request | One request |
| Sign-out, session ended, another person | At once, no question | At once; forgotten. A late answer shows nothing | Same | Same; the reservation ends by itself |

## Decided, not built

| Decision | Where |
|---|---|
| **D4** The language link in signed-in headers, the disabled look of Back, and the bar Wallet · Notices · Account are approved, temporarily for the first and last | [Remaining differences](../decision-65/remaining-differences.md#frame-and-navigation) |
| **D6** OD-08: notices from Profile, a mark on Home. The present place stays until both work | [Owner decisions](../decision-63/owner-decisions.md#od-08) · [stage C](../decision-63/implementation-plan.md#c--customer) |

OD-04 to OD-07 stay undecided.

## Limits

Each needs storage on the phone, a new server request or a rule. None is authorized here.

| Limit | Effect | Protection today |
|---|---|---|
| Identities live in memory | If Android ends the app or the session ends, *Try again* is gone | The version of the sale; the shift-close list; one open reservation for each reward |
| A purchase created without an answer is in no list | After a restart the cashier starts a new one | The first QR was never shown: it earns nothing and expires |
| A correction that is left cannot be opened again | The sale stays *being corrected* and expires | Leaving asks first when something was changed |
| No connection at a reserved reward | The screen stays until *Cancel collection* or the end of the reservation reaches the server | Sign-out works; the reservation ends by itself |
| A report refused after the customer left its form | The typed text is gone, as before | — |
| A left reward code is not asked about | Six characters to type again | The customer still shows them |

**Answered (decision 65B, D6):** recovery across a restart is [mandatory before a real retailer pilot](../../../architecture/mobile-navigation.md#recovery-across-a-restart). It is not built.

## Visual acceptance

By the owner, decision 65B, D5, December 26, 2026:

| Accepted | Note |
|---|---|
| The *Discard changes?* dialog, English and Arabic | Reusable |
| *Continue editing* and *Discard changes* for ordinary drafts | — |
| An unanswered purchase stays on its protected form until a usable result arrives | **An accepted difference from Astra**, who shows the QR page: there may be no usable QR yet |
| The temporary structural differences already approved | [List](../decision-65/remaining-differences.md#frame-and-navigation) |

This accepts how it looks and behaves. It is not the technical acceptance of Stage B.

## Evidence

[evidence/android/](evidence/android/) holds emulator screenshots; QR codes are covered afterwards and nothing else is altered. [evidence/comparisons/](evidence/comparisons/) puts them beside Astra. [evidence/index.csv](evidence/index.csv) lists each with screen, state, size, language, commit and reference. All people, shops, numbers and codes are synthetic.
