# Navigation in the mobile app

How the app moves between screens since owner decision 65 (Stage B), corrected by decisions 65A to 65D. Decision 66 added the wallet's inner screens, decision 68 the pages under a reward and rewards opened from a notice, decisions 68A and 68B what a code does while the app is away, decision 70 the pages before sign-in, decision 71 put the number on the first page, decision 71A made the country page a list of all countries, decision 71B gave the unfinished cleanup its own words, decision 71C made the page remember who put the country there, decision 73 replaced Account with Profile and its pages, decision 87 made Home the first page and took Notices out of the bar. Read this before adding a screen. What each business state means stays with the [business flow](../product/business-flow.md) and the [transaction rules](../decisions/0017-checkout-transactions.md).

There is no navigation library and no navigation store. Each flow store already knew which screen is shown; it now also answers one question: **where does Back lead from here?**

## Parts

```text
App.tsx
└─ BackProvider                 the one listener for Android's Back
   └─ SignInScreen              sign-in-flow.ts · signed out, or the session
      └─ SessionProvider        name, choice of language and sign-out for the screens below
         ├─ CustomerHome        customer-flow.ts · CustomerScreen (cream, bottom bar)
         │   ├─ CardScreens     Home (`home/`), wallet, past programs, a program, its shops, or the notices list (`notices/`)
         │   │   └─ rewards/     a reward, its code, its shops, its handover question
         │   ├─ reports/         the list, the form and the page of a report (decision 85)
         │   ├─ PreferencesPages  preferences/ · Messages from shops: brands, one brand, this device (decision 80)
         │   └─ ProfilePages     profile/ · Profile, access, language, privacy, sign-out question
         │       └─ DeletionPages  deletion/ · the four pages of a deletion request (decision 75)
         └─ CashierTiles        cashier-flow.ts · StaffScreen (grey, never the customer's bar)
             ├─ till/             shop bar, programs, entry, review, QR (decision 89)
             ├─ CheckoutScreen    checkout-flow.ts: which page of a sale; after the scan; the lists
             └─ CollectionScreen  collection-flow.ts
```

| Part | Owns | Does not own |
|---|---|---|
| Flow stores (`*-flow.ts`, no React) | The screen shown, its parent, every operation in progress | How it looks |
| [ui/back.tsx](../../apps/mobile/src/ui/back.tsx) | The Android listener; which screen is in front; one press at a time | Where Back leads |
| [ui/Screen.tsx](../../apps/mobile/src/ui/Screen.tsx) | Header, one scroll view or one list, actions, bar, keyboard, system bars | Accounts, purchases, network |
| [AppScreen.tsx](../../apps/mobile/src/AppScreen.tsx) | The customer's and the staff's frame, session context, sign-out of staff | Business states |
| [profile/](../../apps/mobile/src/profile/) (decision 73) | How Profile and its pages look; what *Account access* reads, for one visit ([`account-access.ts`](../../apps/mobile/src/profile/account-access.ts)) | Which of them is shown and where Back leads (`customer-flow.ts`); the sign-out itself (`sign-in-flow.ts`) |
| [profile/methods-flow.ts](../../apps/mobile/src/profile/methods-flow.ts) (decision 78) | The pages behind *Account access*, their Back, and the one change of sign-in methods on its way or in doubt, for one session | The rules (the server); the end of the session (`sign-in-flow.ts`, told through `SessionEnding`) |
| [confirmation/](../../apps/mobile/src/confirmation/) (decisions 75 and 78) | Confirming who you are: methods, code, local people. Used by the deletion request and by changes of sign-in methods | What is confirmed, at which address, and what counts as confirmed: each purpose brings its own |
| [till/](../../apps/mobile/src/till/) (decision 89) | How the shop bar, the programs, entry, review and QR look and what they say | The shop, its programs and when they are read (`cashier-flow.ts`); the purchase, its preview, its QR and its end (`checkout-flow.ts`); what an answer may say (`packages/domain`) |
| [reports/](../../apps/mobile/src/reports/) (decision 85) | How the pages of reports look and what they say; the list ([`reports-flow.ts`](../../apps/mobile/src/reports/reports-flow.ts), on the shared [`paged-list.ts`](../../apps/mobile/src/paged-list.ts)) | The report on screen, its way back, and sending and escalating with their keys (`customer-flow.ts`); what an answer may say (`packages/domain/src/reports`) |

The shared parts import no feature. A feature gives them an action to run, never the reverse.

## Rules

1. **One way back.** The arrow in the header and the phone's Back run the same function of the store.
2. **Three answers.** A screen has a parent, or it is a first screen and the platform decides (on Android the app closes), or it is **held**: Back does nothing, and never leaves the app instead. A held arrow is drawn disabled and tells screen readers why.
3. **Back only moves and reads.** It never sends, repeats, cancels, voids or confirms.
4. **Held while the outcome is open.** A purchase being created, paid or changed, one whose creation got no answer, a sale the server still keeps the cashier on, and a reward being handed over all stay on screen.
   - **Every control is held, not only Back** (decision 65A). *Back to programs*, *Done* and the fields are disabled too, and the store refuses the same actions itself: a disabled button alone is not protection. [What stays possible](#while-an-answer-is-missing).
   - The store has two questions for this. `…Back` / `…CanGoBack`: may Back leave? `…CanLeave` / `…CanClose`: may anything leave?
5. **Two presses within 300 ms are one**, whether on the phone or in the header, so a double press never also leaves the parent.
6. **The keyboard goes first.** Android closes it with the first Back; the app sees the next one.
7. **Typed input is asked about.** Leaving a form that holds something typed asks *Discard changes?* first ([rules](#unsaved-input)).
8. **No history is kept.** The parent follows from the state (a sale remembers the list it was opened from; a report the reward), so nothing old can be restored for another person or shop. Every store ends with its session or shop.

## Every screen

*Before* is the app at `f365c0a`. There, Android's Back left the app from **every** screen (MDA-004); the column shows the way back that was drawn on the screen.

### Sign-in

| Screen | Drawn before | Back now (arrow and phone) |
|---|---|---|
| Logo while the app starts (decision 70) | — | Platform. Nothing can be pressed; the app goes on by itself |
| Welcome (decision 70) | — | Platform |
| Sign in: number and providers (decision 71) | None | First the typed number and country are cleared, and with them whether the country was chosen (71C); with nothing typed, platform. The page has no arrow. Held while the number is sent |
| Language, opened from welcome or sign-in (decision 70) | — | Where it was opened; nothing is changed or kept |
| Country, every country with a search (decision 71A) | — | Sign in; number and country as they were, and no choice is recorded. One tap on a country chooses it, also the one already shown (71C), and returns |
| Code, also when it has ended or its replacement is not confirmed | Arrow | Sign in; number and country kept, a chosen country as chosen and an inferred one as inferred (71C); code cleared. Held while a code is checked or asked for |
| Provider's people (local fake only) | Arrow | Sign in |
| Unfinished cleanup: tokens nobody may use are still on the phone (decision 71B) | — | Platform. The title names the sign-in, the session or the sign-out that failed, or nothing certain. Its one button deletes them and sends no request; then sign-in |

**When a session was ended elsewhere (decision 77).** At the next request the app tries one renewal; if the server refuses it, the signed-in pages close and sign-in opens with *Sign in again* ([0005, section 5](../decisions/0005-identity-sessions-and-phone-verification.md)). Nothing was sent twice.

**When the customer removed the method of this session (decision 78).** The server's `204` ends the session on this phone at once: signed-in pages close, the tokens are deleted as at every ending, and sign-in says why. The server is not asked again. If that answer was lost and the session is then refused, sign-in says that nobody knows whether the method was removed, and names no cause.

**What the app opens with (decision 70).** [`SignInScreen.tsx`](../../apps/mobile/src/SignInScreen.tsx) shows the logo until the language is read and the stored session is settled. Then: the session's screens; or sign-in with one notice, if a session ended; or the welcome page, if this phone never passed it and storage says so for certain; or sign-in. The configuration and the session are asked for together and neither waits for the other. Limits: 1.5 seconds for a stored setting, 15 seconds for each answer of the server or of the session's storage. Past them the app goes on: with the phone's language, without the welcome page, with the stored session, or with **Try again** when storage itself is silent. None of them counts as signed out.

**The language link.** On welcome, and on sign-in while no number is typed, it opens the language page. With a number typed, on the country and code pages and on the staff's screens it switches at once, so nobody leaves a step that has begun. **A customer's screens have no language link (decision 73):** the language is a page of Profile. The one exception is the page before the app knows whether a customer or staff signed in, loading or failed: Profile cannot be reached from there, so the link stays.

### Customer

| Screen | Drawn before | Back now |
|---|---|---|
| Home (decision 87) | — | Platform: the first screen |
| Wallet | Tab | Home, where it was left (until decision 87 the first screen) |
| Past programs (decision 66) | — | Wallet, where it was left |
| Program (decision 66) | — | Home or the list it was opened from, where it was left |
| Participating shops (decision 66) | — | The program |
| Your history (decision 82) | Tab | Where it was opened: Home, the wallet, *Past programs*, Profile, or a reward that is collected or expired |
| Purchase receipt, a change, the list of changes, original terms (decision 82) | — | The page before it, one at a time, and at last the history where it was scrolled to. *Your history* and *Back to receipt* go there at once |
| A reward or report opened from the history or from a change (decision 82) | — | The history or the change it was opened from |
| Notices, from the bell on Home (decision 87) | — | Home, where it was left. Arrow, no bar, like from Profile |
| Notices, from Profile (decision 73) | — | Profile. The page has the arrow and no bar; whatever is opened from it returns to it and then to Profile |
| What a notice opens (decision 84): a reward, a report, the receipt of the deletion request | — | The notices, where they were scrolled to, with the pages already loaded; [what a refresh keeps](../ux/audits/decision-84/architecture.md#what-a-refresh-keeps) |
| A change of a purchase opened from a notice (decision 84) | — | The notices. Its purchase, terms and rewards return to the change first. The history's list is not read and does not lie under it; *Your history* opens that list, and Back from there returns to the notices |
| Profile (decision 73; earlier Account) | Tab | Home |
| Account access, Language, Privacy & permissions, Your reports (decision 73) | — | Profile. Language changes nothing without *Save*; *Save* returns there too |
| Link a sign-in method (decision 78) | — | Account access |
| Control check (decision 78) | — | Adding: *Link a sign-in method*. Removing: the question. From the code or the local people: the check itself |
| Remove a sign-in method? (decision 78) | — | Account access, which says that nothing was changed; like *Cancel* |
| A change on its way or without an answer (decision 78) | — | Profile. Leaving cancels nothing; *Account access* asks the server when it is opened again |
| Messages from shops, the list of brands (decision 80) | Tab | Profile. An unresolved change stays, and Profile says so. The next visit reads for itself, never from a read of this one (80A) |
| One brand's messages | Page over the list | The list, where it was scrolled to |
| Device notifications | Page over the list or the brand | The page it was opened from |
| Delete account (decision 73: a page, earlier a part of Account) | — | Privacy & permissions, like *Cancel*. Opening it sends nothing |
| Verify it's you (decision 75) | — | *Delete account*, like *Cancel*. From the code or the provider: the choice of methods |
| Submit deletion request? (decision 75) | — | *Delete account*, like *Cancel*. While the request is on its way, or nobody knows whether it was recorded: Privacy & permissions; the page is there again on return |
| Request received (decision 75) | — | Privacy & permissions. *Back to Profile* leads to Profile |
| Sign out? (decision 73) | — | Profile, like *Cancel*. Nothing is sent |
| Reward, with its code | *Back* link | Where it was opened: Home, the wallet, *Past programs*, the program or a notice (decision 68) |
| Pickup locations; published terms opened from a reward (decision 68) | — | The reward, with the same code while it is valid |
| Report form | *Back* link, to the wallet | The reward, asking first when something was typed. A report already sent stays held and is shown again |
| Report (decisions 65 and 85) | *Back* link, to the tab | Where it was opened: its reward, the history, the notices or Your reports, each where it was left and with its loaded pages. A report that already existed opens in place of the form, so Back leads to the reward |
| *Escalate to support?* (decision 85) | No page; one tap escalated | The report, and nothing is sent; like *Cancel* |
| The reward opened from a report (decision 85) | — | The report |

**Which deletion page is shown (decision 75).** What the server knows decides before what was open: a recorded request always shows its receipt, whichever device sent it, and a request in doubt its own page. How far the customer went towards a new request is kept only while these pages are open ([`verification-flow.ts`](../../apps/mobile/src/deletion/verification-flow.ts)); leaving them forgets a typed code and ends a confirmation on its way. Only *Submit request* sends the request.

**Lists keep their place (decision 66).** Home, the wallet, *Past programs* and an open program stay mounted under the screen in front, out of reach of touch and screen readers. Back therefore shows the same loaded pages at the same position, without a request. Only a read that really changed something behind them (a collected reward, a return from the background) refreshes them.

**One truth about each card (decision 66A).** [`card-lists.ts`](../../apps/mobile/src/wallet/card-lists.ts) keeps the newest answer about each program and reward, by the order the requests were sent, whichever screen asked:

| What a read shows | What the lists do |
|---|---|
| New progress, or a reward just earned | The card and the reward appear in the wallet, once, without a request |
| Collected, or ended with nothing left | The card leaves the wallet at once. *Past programs* is read again when next opened |
| Current again (a new pickup window) | The card leaves *Past programs*. The wallet is read again when next shown, from its first page |
| An older answer arrives late | It changes nothing newer |
| A reward under another program, or another reward for a program (decision 66B) | The whole answer is a failed read. No card, reward or list changes. This holds also when answers in between left the reward out: it leaves the screen, but whose it is stays known until sign-out (decision 66C) |

A card is never put into a list the app has only partly loaded: its place there is not known. The rule for *past* is `isPastProgram`, from the server's states, tested against the server's own query.

**A next page that fails (decision 66B).** The pages shown stay and **Try again** repeats from the last valid place. When the server itself refuses that place, repeating it cannot help: the wallet and *Past programs* are then read again from the first page, and the shops with their program.

**Pages that lead back (decision 66C).** Each list remembers the places and records of the pages it was read through, also programs it does not show ([`page-trail.ts`](../../apps/mobile/src/wallet/page-trail.ts)). A page that leads to an earlier place, or promises more without a new record, is a failed page. **Try again** repeats it once; if it leads back again, the list is read from its first page, as when the server refuses the place.

**Old information says so (decision 66A).** When a read fails or its answer cannot be used, the earlier cards, past programs or program stay under a warning with **Try again**. The warning comes into view at each failure, wherever the customer had scrolled. A successful refresh and Back keep the position.

**A reward from a notice (decision 68).** *Reward ready*, *reward resumed* and *pickup available* open the reward they name. The notices stay mounted underneath, so Back shows them where they were left. Any other notice, or one without a valid identifier, opens nothing. A late answer never replaces a screen opened since.

**A code stays while it is valid (decision 68, C2-R01).** A reward that cannot be read again keeps its page, and its code until the code's own end or the deadline, under a warning with **Try again**. An answer that the reward can no longer be collected, another reward, a tab, sign-out or the end of the session removes it. [The whole table](../ux/audits/decision-68/README.md#c2-r01-the-code-on-screen).

**A code is shown only while the app knows its time (decision 68A).** On Back from the shops, the terms or a report it is checked first. If the phone's clock was changed, the code is hidden until the reward has been read again; that read happens by itself, a new code never does. An ended code leaves the memory and cannot come back. While a replacement has no answer the page is *New code not confirmed*, with **Try again** before the ticket and no *Show a new code*. [Rule and limits](../ux/audits/decision-68a/README.md#2-c2-01-how-long-a-code-is-shown).

**After the background the server is asked first (decision 68B).** Leaving the front hides the code. Coming back does not show it, whatever the phone's clocks say: the page is *Checking your code…* until a read of its reward, sent since that return, brings the server's time. Left from the shops, the terms or a report, the check comes with Back to the reward. If it fails, the page is *Your code is hidden for now* with **Try again**. An answer to anything sent before the app last left the front never shows a code; a new code that arrives so late is kept and checked first. A refresh that fails while the app stayed in front still leaves the code on screen. [Rule and limits](../ux/audits/decision-68b/README.md#3-the-rule).

An unanswered request (code, answer to a handover, report, escalation, deletion, preference) is remembered by the store under its own key, as before. Leaving the screen does not end it, so these screens are not held.

### Cashier and manager

| Screen | Drawn before | Back now |
|---|---|---|
| Shop choice | None | Platform |
| Programs of the shop | *Change shop* | Platform. *Change shop* stays a button |
| Purchase entry | *Back to programs* | Programs, asking first when something was typed. While a shown purchase is corrected (*Edit*) Back is held and only *Back to programs* leaves, unless that correction is itself sent or unanswered |
| Review of a purchase (decision 89) | — | The entry, with everything as it was typed. **Held** while the purchase is sent or unanswered |
| *End this QR?* (decision 89) | — | Closes the question; the QR stays |
| QR shown; scanned, offer open; awaiting payment; paused by an unknown payment result | None | **Held**: the server keeps the cashier on it |
| *Void this sale?* | *Keep the sale* | Closes the question; the sale stays |
| Parked; paid; credited; cancelled; expired | *Done* | The list it came from, or the programs |
| Parked sales | *Back to programs* | Programs |
| Shift close (managers) | *Back to programs* | Programs |
| A sale opened from shift close | *Back to shift close* | Shift close, in every state. Held only while a command is on its way |
| Reward code | *Back to programs* | Programs. **Held** while it is checked or unanswered |
| Reward reserved; collection QR shown | None | **Held**, *Back to programs* too: *Cancel collection*, the customer's confirmation or the end of the reservation decide |
| Collection QR run out | None | **Held**; *Back to programs* leaves, asking first when a note was typed |
| Reservation run out | None | Programs |
| Collected; cancelled; reported | *Back to programs* | Programs |

### What the till does by itself (decision 89)

| When | What happens | Never |
|---|---|---|
| The server confirms the scan of an ordinary purchase whose QR was shown here | The till returns to the programs and names the sale, until the next one. *Open sale* shows it | With an offer, an unanswered command, a sale credited through an outage claim, or a sale opened from a list or again |
| The customer will not scan: *Customer won’t scan*, *End the QR* | The existing *edit* command ends the QR on the server; once that is confirmed, the till is free. The sale stays *being corrected*: not voided, not paid, not credited, without an invented reason. A scan that came first wins, and is shown | Leaving before the server answered. Without an answer the page is held: *Try again* sends the same command |
| The server already ended the QR (expired, or being corrected) | *Next customer* leaves. The phone's own countdown is not enough | — |
| Back to the app after 15 seconds or more, back to the programs after 5 minutes, after a refusal that shows they are outdated, or *Refresh* | The shop's programs are read again, one request for all. A failed read keeps them and says so | While a purchase, a payment or a reward is open. An answer for another shop, or an older one, changes nothing |

**The preview of the review** is the existing read-only [selection](data-api.md#program-selection-inputs). It is advice: a missing, unusable or contradictory answer never stops *Generate QR*, and a late one for older details is dropped. It knows no offers, so with an offer without loyalty the app shows none of its credit.

Tests hold every row: `apps/mobile/test/navigation.test.ts` (stores) and `apps/mobile/test/component/navigation.test.tsx` (screens and listener). Open operations and unsaved input: `transaction-recovery.test.ts`, its component test of the same name, and `transaction-recovery.int.test.ts` against the real API and database.

## What an operation keeps

Sale commands that got no definite answer are remembered for each sale until one arrives. Leaving through shift close and opening the sale again therefore sends the **same** key, never a new one. Since decision 65A one memory serves the whole signed-in panel, so a change of shop and back keeps it too. A late answer applies only to the sale it belongs to; after a change of shop it shows nothing.

A purchase, a correction or a reward command is kept with its screen, exactly as it was sent: key, address and content. *Try again* sends that, whatever the language is now.

### While an answer is missing

| Screen | Still possible | Refused, by the control and by the store |
|---|---|---|
| Purchase or correction, on its review | *Try again*, language, sign-out, background | Every way out, every field, offer choice, a new purchase |
| Reward code | Same | Every way out, the code, another verification |
| Reward command (QR, cancel, report) | Same | Every way out, every other reward command |
| Payment (*Settlement pending*) | *Try again*; shift close, when opened from there | Every other command on that sale |
| Another sale command (edit, park, void, new QR) | Any command, and leaving where the sale's own state allows it: the identity stays with the sale. The server accepts only one command for each version of the sale | Nothing more than the table above |

**What counts as an answer.** A success only when it can be used: complete, about this purchase or reward, in a state this command can lead to (decision 65B), of the shop the cashier works in, and without contradiction, its QR link included (decision 65C). A refusal ends the wait too. No answer, an unusable success (empty, cut off, incomplete, contradictory, about another record or shop) and any server error (5xx) do not. *Sign in again* and *too many attempts* do not either once an earlier sending is open: they say nothing about it.

**Reads and polls.** The same check applies before a read replaces what is on screen. An unusable one changes nothing: the last valid state, the open command and the held screen stay, and the next read comes at its usual time. A state is never taken as ended because its status is missing, and a screen is never released because an answer says so against its own status. [Every answer and its check](../ux/audits/decision-65b/README.md#every-answer-audited), and [what it is compared with](../ux/audits/decision-65c/README.md#which-identity-each-answer-is-checked-against).

**What ends it otherwise.** Signing out and the end of the session always work at once, and forget it. A reward reservation is read again when its time is up, so a lapsed one never holds the screen.

### Limits

These identities live in memory. If Android ends the app, or the session ends, the app forgets them, and the server's own guards remain: the version of the sale, its shift-close list, one open reservation for each reward. A purchase whose creation was never answered is then not in any list; its QR was never shown, so it earns nothing and expires. Reward answers carry no version: the app orders its reads by when it asked, which is not an order the server guarantees.

### Recovery across a restart

**Required before a real retailer pilot (owner decision 65B, D6). Not designed, not built.** It does not hold up design stages. The future design must cover:

| Area | What |
|---|---|
| **When the app stops** | Ended by Android or iOS, a crash, the phone restarted |
| **Cashier's operations** | An interrupted purchase or correction, a payment of unknown outcome, reward verification and collection |
| **Already required elsewhere** | Durable return recovery and interrupted refund recovery ([release readiness](../delivery/release-readiness.md)) |
| **Safety** | The original operation identity where needed, reconciliation with the server's state, no duplicate financial effect |
| **Privacy** | Accounts and retailers kept apart, as little sensitive data as possible kept, sign-out and the end of a session respected |

How is undecided. Opaque operation identifiers, protected storage on the phone and reconciliation by the server are candidates for a later architecture review. Until then: no stored operations, recovery endpoint, table, background service or automatic financial retry.

## Unsaved input

*Discard changes?* appears only when leaving would really lose something. In this order, the first that applies decides:

1. The session: signing out never asks about unsaved input. A customer is asked once whether to sign out at all (below); staff are not.
2. An operation that is open: the screen is held, and nothing is asked. A question never opens a way around it.
3. The rules of the purchase or reward.
4. Unsaved input: ask.
5. Leave.

| Asks | Does not ask |
|---|---|
| Purchase form; correction, compared with the sale as it was | Untouched, or changed back to how it opened |
| Report form of the customer | A report already sent: it is kept |
| Receipt and till typed before *Confirm paid* | After it was sent: it is kept with the command |
| Note for the manager, after a collection QR ran out | The six characters of a reward code: the customer still shows them |
| | Sign-in fields (decisions 64A and 64B), language, tabs, preferences (each is saved at once) |

`ui/ConfirmDialog.tsx` draws the question and knows no feature. `leave-guard.tsx` decides when it is shown and runs the chosen exit once. What *changed* means belongs to the feature: `purchaseFormChanged`, `reportChanged`, `noteWritten`. Back and Escape mean *Continue editing*. The question closes by itself when there is nothing left to lose, and when it closes the store still checks whether leaving is allowed.

## Signing out

**Customers are asked first (decision 73).** *Sign out* on Profile opens the page *Sign out?*. Opening it, *Cancel* and Back send nothing. *Sign out* there runs the one sign-out of [0005](../decisions/0005-identity-sessions-and-phone-verification.md) once. The red button appears almost where the first one was pressed, so for 300 ms after the page opens it does not answer: a double press never signs anybody out. **What counts is when the finger comes down** (decision 73A): a press that begins in that time does nothing, also when it ends later. The button that sends the deletion request waits in the same way ([`DeliberateButton.tsx`](../../apps/mobile/src/ui/DeliberateButton.tsx)).

**A change of messages from shops that nobody confirmed (decision 80)** is named on that page, with *Review the change*. It is forgotten with the session, and it never keeps anybody from signing out.

**Never asked:** a session that ends by itself (the next page says why), and staff, until Stage D. While it is not known who signed in, the page asks, because it may be a customer.

## The bottom bar for now

**Home · Wallet · Profile** (decision 87)**.** Only destinations that work are shown; staff never see the bar. History opens from the clock in the header of Home, of the wallet and of Profile (decision 82) and from *Past programs* (decision 66); which of its pages is open, [`history-flow.ts`](../../apps/mobile/src/history/history-flow.ts) decides, *Messages from shops* from its row on Profile; which of its pages is open, `preferences-flow.ts` decides (decision 80). Notices open from the bell on Home, whose dot says that there are new ones, and from their row on Profile (decision 73).

This is **temporary**. Decision 19's bar is Home, Discover, Wallet, Profile:

| When | Change |
|---|---|
| Home is authorized | **Done by [decision 87](../ux/audits/decision-87/README.md):** first destination, and the first screen (`PARENT_TAB` in `customer-flow.ts`) |
| Profile is authorized | **Done by decision 73:** it took over from Account |
| Checkpoint 4 | Discover joins |
| Home and Profile are implemented and verified | **Done by decision 87:** Notices left the bar; they stay on Profile, with a mark on Home (OD-08, decision 65A) |

Each is an entry in `AREAS` (`customer-page.tsx`) and its parent. The structure does not change. Switching between customer and workspace waits for OD-06.

## Adding a screen

1. Give its state a kind in the store, and its parent in the store's `back()`.
2. Draw it with `CustomerScreen` or `StaffScreen`. Pass `back` unless it is a first screen; pass `rows` for a list that can grow.
3. If it holds an operation, say when Back is held and when nothing may leave, make the store refuse as well, and add its row above and in the tests.
4. If it has a form, compare it with how it opened and wrap its exits with `useLeaveGuard`.

## No decision record

The [criteria](../decisions/README.md#when-to-write-a-decision-record) are not met: this concerns one application, adds no package and can be reversed. Adopting a navigation library would need the owner's approval and a record.
