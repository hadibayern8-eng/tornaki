# Navigation in the mobile app

How the app moves between screens since owner decision 65 (Stage B). Read this before adding a screen. What each business state means stays with the [business flow](../product/business-flow.md) and the [transaction rules](../decisions/0017-checkout-transactions.md).

There is no navigation library and no navigation store. Each flow store already knew which screen is shown; it now also answers one question: **where does Back lead from here?**

## Parts

```text
App.tsx
└─ BackProvider                 the one listener for Android's Back
   └─ SignInScreen              sign-in-flow.ts · signed out, or the session
      └─ SessionProvider        name, language switch and sign-out for the screens below
         ├─ CustomerHome        customer-flow.ts · CustomerScreen (cream, bottom bar)
         │   └─ PreferencesScreen
         └─ CashierTiles        cashier-flow.ts · StaffScreen (grey, never the customer's bar)
             ├─ CheckoutScreen    checkout-flow.ts
             └─ CollectionScreen  collection-flow.ts
```

| Part | Owns | Does not own |
|---|---|---|
| Flow stores (`*-flow.ts`, no React) | The screen shown, its parent, every operation in progress | How it looks |
| [ui/back.tsx](../../apps/mobile/src/ui/back.tsx) | The Android listener; which screen is in front; one press at a time | Where Back leads |
| [ui/Screen.tsx](../../apps/mobile/src/ui/Screen.tsx) | Header, one scroll view or one list, actions, bar, keyboard, system bars | Accounts, purchases, network |
| [AppScreen.tsx](../../apps/mobile/src/AppScreen.tsx) | The customer's and the staff's frame, session context, sign-out | Business states |

The shared parts import no feature. A feature gives them an action to run, never the reverse.

## Rules

1. **One way back.** The arrow in the header and the phone's Back run the same function of the store.
2. **Three answers.** A screen has a parent, or it is a first screen and the platform decides (on Android the app closes), or it is **held**: Back does nothing, and never leaves the app instead. A held arrow is drawn disabled and tells screen readers why.
3. **Back only moves and reads.** It never sends, repeats, cancels, voids or confirms.
4. **Held while the outcome is open.** A purchase being created, paid or changed, one whose creation got no answer, a sale the server still keeps the cashier on, and a reward being handed over all stay on screen. The buttons on the screen decide, as before.
5. **Two presses within 300 ms are one**, whether on the phone or in the header, so a double press never also leaves the parent.
6. **The keyboard goes first.** Android closes it with the first Back; the app sees the next one.
7. **No history is kept.** The parent follows from the state (a sale remembers the list it was opened from; a report the reward), so nothing old can be restored for another person or shop. Every store ends with its session or shop.

## Every screen

*Before* is the app at `f365c0a`. There, Android's Back left the app from **every** screen (MDA-004); the column shows the way back that was drawn on the screen.

### Sign-in

| Screen | Drawn before | Back now (arrow and phone) |
|---|---|---|
| First screen | None | Platform |
| Mobile number | Arrow | First screen; number cleared. Held while the number is sent |
| Code | Arrow | Mobile number; number kept, code cleared. Held while the code is checked |
| Provider's people (local fake only) | Arrow | First screen |

### Customer

| Screen | Drawn before | Back now |
|---|---|---|
| Wallet | Tab | Platform: the first screen |
| History | Tab | Wallet |
| Notices, Account | Tab | Wallet |
| Preferences | Tab | Account |
| Reward, with its code | *Back* link | The list it came from (wallet) |
| Report form | *Back* link, to the wallet | The reward. A report already sent stays held and is shown again |
| Report status | *Back* link, to the tab | The reward it was sent from, or Account |

An unanswered request (code, answer to a handover, report, escalation, deletion, preference) is remembered by the store under its own key, as before. Leaving the screen does not end it, so these screens are not held.

### Cashier and manager

| Screen | Drawn before | Back now |
|---|---|---|
| Shop choice | None | Platform |
| Programs of the shop | *Change shop* | Platform. *Change shop* stays a button |
| Purchase form | *Back to programs* | Programs. **Held** while it is sent, while its creation is unanswered, and while a shown purchase is corrected (*Edit*) |
| QR shown; scanned, offer open; awaiting payment; paused by an unknown payment result | None | **Held**: the server keeps the cashier on it |
| *Void this sale?* | *Keep the sale* | Closes the question; the sale stays |
| Parked; paid; credited; cancelled; expired | *Done* | The list it came from, or the programs |
| Parked sales | *Back to programs* | Programs |
| Shift close (managers) | *Back to programs* | Programs |
| A sale opened from shift close | *Back to shift close* | Shift close, in every state. Held only while a command is on its way |
| Reward code | *Back to programs* | Programs. **Held** while it is checked or unanswered |
| Reward reserved; collection QR shown; QR run out | None | **Held**: *Cancel collection*, *Show a fresh QR* or *Customer left* decide |
| Collected; cancelled; reported | *Back to programs* | Programs |

Tests hold every row: `apps/mobile/test/navigation.test.ts` (stores) and `apps/mobile/test/component/navigation.test.tsx` (screens and listener).

## What an operation keeps

Sale commands that got no definite answer are remembered for each sale until one arrives. Leaving through shift close and opening the sale again therefore sends the **same** key, never a new one. A late answer applies only to the sale it belongs to. After sign-out or a change of shop, a late answer shows nothing.

These identities live in memory, as before decision 65. If Android ends the app, the server's own guards remain: the version of the sale and its shift-close list.

## The bottom bar for now

**Wallet · Notices · Account.** Only destinations that work are shown; staff never see the bar. History opens from a row on the wallet, Preferences from a row on Account.

This is **temporary**. Decision 19's bar is Home, Discover, Wallet, Profile:

| When | Change |
|---|---|
| Home is authorized | First destination, and the first screen (`PARENT_TAB` in `customer-flow.ts`) |
| Profile is authorized | Takes over from Account |
| Checkpoint 4 | Discover joins |
| OD-08 answered | Notices keep their place or move |

Each is an entry in `AREAS` (`CustomerHome.tsx`) and its parent. The structure does not change. Switching between customer and workspace waits for OD-06.

## Adding a screen

1. Give its state a kind in the store, and its parent in the store's `back()`.
2. Draw it with `CustomerScreen` or `StaffScreen`. Pass `back` unless it is a first screen; pass `rows` for a list that can grow.
3. If it holds an operation, say when Back is held, and add its row above and in the tests.

## No decision record

The [criteria](../decisions/README.md#when-to-write-a-decision-record) are not met: this concerns one application, adds no package and can be reversed. Adopting a navigation library would need the owner's approval and a record.
