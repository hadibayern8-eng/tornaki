# Decision 65B · Successful answers that cannot be used

What happened when the server said "success" but its answer could not be read, what was corrected, and what is still open. The decision itself (D1 to D7) is in [status](../../../delivery/status.md#stage-b-response-integrity--december-26-2026).

**State: accepted by the owner with Stage B at `88b9f80` ([decision 66](../decision-66/README.md#acceptance-of-stage-b)).** What is not covered by the acceptance: [open limits](../decision-66/README.md#what-the-acceptance-does-not-cover). The text below is as delivered.

| Read | For |
|---|---|
| This page | The two findings, every answer that is checked, the limits |
| [Testing](testing.md) | What was run, against what, and what was counted |
| [Screenshots](evidence/index.csv) | Emulator pictures, with screen, state, size, language and commit |
| [Mobile navigation](../../../architecture/mobile-navigation.md#while-an-answer-is-missing) and [data and API](../../../architecture/data-api.md#command-answers-of-the-checkout) | The rules as they stand now |

## In one minute

- Decision 65A kept an operation while its answer was missing. An answer that *arrived* as a success but was empty, cut off or about something else still ended it.
- Now an answer is read completely before anything on the phone changes. If it cannot be used, it counts as no answer: the same request and key are kept, the screen stays held, and *Try again* sends them again.
- A status poll that cannot be used changes nothing on screen, and polling goes on.
- No server, database, workflow, package or business rule changed. The screens look as before.

## The findings

| | MDA-059 Purchase | MDA-060 Reward collection |
|---|---|---|
| **Accurate?** | Yes, and wider: the same happened to corrections, payments and the other sale commands | Yes, and wider: the empty state could also crash the screen |
| **Cause** | `submit` and the sale commands dropped the kept request before looking at the answer. The transport turns unreadable JSON into `{}` | The status poll handed its answer straight to the screen. Only the read after a refusal was checked |
| **Effect measured before** | 16 unusable answers after a real commit. For 10 the form was free again: the next sending recorded a **second purchase**. For 6 an invalid sale was shown. A payment recorded by the server was shown as still awaiting payment, with nothing uncertain | One empty poll after a lost QR answer: reservation replaced by nothing, the open command forgotten, the screen could be left, while the server still held the reward |
| **Credited twice?** | **Not observed.** The first purchase's QR was never shown, so only one was credited. The harm was a false open purchase | No second collection observed |
| **Correction** | Every answer is validated first ([checkout/answers.ts](../../../../packages/domain/src/checkout/answers.ts)); only a usable one ends the operation | One validated read for polls and rereads; a read that was overtaken is dropped |
| **After, same 16 answers** | 16 of 16 kept: 2 requests, 1 key, 1 purchase | Reservation, command and held screen all kept |
| **Files** | `checkout-flow.ts` | `collection-flow.ts`, `rewards/answers.ts` |

## How an answer is judged

| Class | Examples | What the app does |
|---|---|---|
| **Valid success** | Complete, about this purchase or reward, in a state this command can lead to | Applies it and ends the operation |
| **Definitive refusal** | A 4xx the API judged (not 401, 403, 429) | Ends the operation, shows the reason, reads the state again |
| **Unknown outcome** | No answer, timeout, 5xx, **and a success that is empty, cut off, incomplete, contradictory or about another record** | Keeps request, key and last valid state; *Try again* |
| **Not judged** | 401, 403, 429 while an earlier sending is open | Keeps it. The session rules are unchanged |

A replay is a valid answer: the purchase exists, and its first QR cannot be returned again (`replayed: true`, `qr: null`). A **missing** `qr` field, or a null one without that mark, is not a replay.

## Every answer, audited

> *Correction (decision 65C):* "Same sale" and "Same attempt" below meant the ID only. The shop was not compared (MDA-061), a sale could contradict itself (MDA-062), and a QR link did not have to be complete (MDA-R08). [What is compared now](../decision-65c/README.md#which-identity-each-answer-is-checked-against).

In every row: before, a malformed success was accepted, unless the second column says otherwise. Now it changes nothing on screen, frees no exit and cannot reach a component.

| Answer | Checked before | Checked now | Which record | If unusable |
|---|---|---|---|---|
| Purchase created | Nothing | Whole sale, QR or replay | Our shop. No expected sale ID: the app cannot know it | Request and key kept |
| Correction | Nothing | Same | Same sale, a later version | Same |
| *Edit* | Nothing | Sale, version, state *being corrected* | Same sale | Kept with the sale; opens no form |
| New QR | Nothing | Sale, version, QR or replay | Same sale | Kept with the sale |
| Confirm paid | Nothing | Must read *settled* | Same sale | *Settlement pending*; read again, *Try again* |
| Park, resume, finish without offer, void | Nothing | The state each one writes | Same sale | Kept with the sale |
| Status poll, reread | Nothing | Whole sale, never an older version | Same sale | Last state kept, asked again with the existing pauses |
| Opened from parked sales or shift close | Nothing | Whole sale | The sale chosen, our shop | List stays, error shown |
| Lists of parked and open sales | Nothing | Every sale in them | Our shop | List refused as a whole, error shown |
| Offers to attach | Nothing | Every offer | — | No offer can be attached |
| Sale carried by a refusal | Nothing | Whole sale | Same sale | Ignored; the refusal still counts, the state is read |
| Reward code verified | Attempt | Attempt and reward facts | Our shop | Request and key kept |
| Collection QR, first and fresh | Attempt | Attempt, QR or replay | Same attempt | Command kept |
| Cancel, customer left | Attempt | Also a state the command can lead to | Same attempt | Command kept |
| Collection poll | **Nothing** | Same as the reread | Same attempt | Reservation and command kept; next poll as planned |
| Reread after a refusal | Attempt | Same check, one code path | Same attempt | Last state kept |

### Found on the way and corrected

| Found | Correction |
|---|---|
| A payment answered with **another** settled sale was accepted | The sale must be the one that was paid |
| After a refusal, or a *not judged* answer to *Try again*, the sale was no longer polled: a payment could not be settled by reading | Polling starts again |
| A slow collection read could overwrite a newer one, or the answer to a command | Overtaken reads are dropped |

## Limits

| Limit | Effect | Protection today |
|---|---|---|
| **Kept in memory only** | If Android or iOS ends the app, the phone restarts or the session ends, *Try again* is gone. Seen on the emulator: changing the display size restarted the app's screen, and the open sale was then reachable only through *Shift close* | The server's guards. Recovery across this is [**mandatory before a real retailer pilot**](../../../architecture/mobile-navigation.md#recovery-across-a-restart) (D6) and not built |
| Reward answers carry no version | The app orders them by when it asked, not by when the server changed them | A command's own answer always wins over reads that began before it; the next poll corrects the rest |
| A reserved reward whose QR answer was lost is polled only when its reservation ends, up to 10 minutes later | It does not show the issued QR by itself | *Try again* works at once |
| One bad entry refuses a whole list | The cashier sees an error, not a shorter list | Reload |
| A complete, consistent but wrong value from the server is believed | — | The server is the authority |

## Reported, not changed

Neither concerns the integrity of an operation's answer, so they were left alone.

| Observation | Effect |
|---|---|
| The sale's long poll has no pause of its own if the server answers at once with an unchanged sale | More requests than needed when the server has too many open polls |
| Shift, shop and program-tile answers of the cashier are not validated | A malformed one could fail to show. They hold no purchase or reward operation |

## Visual acceptance of decision 65A (D5)

Recorded in [decision 65A](../decision-65a/README.md#visual-acceptance). It accepts the look and behaviour named there, not Stage B.
