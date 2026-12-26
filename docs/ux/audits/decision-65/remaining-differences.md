# Remaining differences

What still differs from Astra on the signed-in screens after Stage B, and who decides. Updated by decisions [65A](../decision-65a/README.md), [65B](../decision-65b/README.md), [65C](../decision-65c/README.md) and [66](../decision-66/README.md).

## Frame and navigation

| # | Difference from Astra | Class | Until |
|---|---|---|---|
| 1 | The bar shows Wallet, Notices, Account. Astra: Home, Discover, Wallet, Profile | Approved, temporary (decision 65, 3.3: only destinations that work) | Home, Discover and Profile are authorized |
| 2 | Notices have a place in the bar. Astra has no notices screen | Temporary. **OD-08 answered (65A, D6):** Notices in Profile, a mark on Home | Both are implemented and verified |
| 3 | History opens from a row on the wallet; Astra uses the clock in the header | **Resolved** by [decision 66](../decision-66/README.md): the clock is in the wallet's header, beside the language link | — |
| 4 | A language link in every header instead of an icon | Approved, temporary, on every screen (decisions 64A, D9 and 65A, D4) | Profile and the staff account screen hold the language |
| 5 | Staff: no plum shop bar; shop and person in one muted line, and a *Sign out* link at the end of each screen | Existing content awaiting redesign (MDA-011) | Stage D |
| 6 | Back is drawn disabled while an operation is open. Astra draws it normal on those screens | Approved, with its look (decision 65A, D4) | — |
| 7 | ~~Back from a form with typed values returns at once~~ | **Resolved** by decision 65A, D5: *Discard changes?* | — |
| 8 | Titles use the phone's own font; Astra's wallet and reward titles use the editorial face | Resolved for the wallet and program titles (decision 66); reward titles await C2 | Stage C |
| 9 | An unanswered purchase stays on its form. Astra shows the QR page | Approved (decision 65B, D5): there may be no usable QR yet | — |

Nothing else was found that departs from the approved frame. No difference is claimed as approved unless the table says by which decision.

## Content

Not touched, as instructed. The cards, forms, program tiles, reward, code panel and messages keep their earlier look inside the new frame. Each keeps its finding from the [audit](../decision-63/findings.md) in stage C or D.

## Known limits that existed before

Found while checking the flows. None is new, and none was changed, because each needs a rule or server work.

| Limit | Effect | Protection today |
|---|---|---|
| Open operations live in memory | If Android ends the app, or the session ends, the app forgets the key of an unanswered command. A change of shop no longer forgets it (65A) | The server's own version of the sale; the manager's shift-close list. Recovery is [mandatory before a real retailer pilot](../../../architecture/mobile-navigation.md#recovery-across-a-restart) (65B, D6); not built |
| A success that cannot be used | Ended the operation as if answered (MDA-059, MDA-060) | **Corrected** by decision 65B |
| An answer of another shop, a contradictory sale, an incomplete QR link | Accepted (MDA-061, MDA-062, MDA-R08) | **Corrected** by decisions [65C](../decision-65c/README.md) and [65D](../decision-65d/README.md). Which website a link names stays unchecked |
| *Back to programs* after an unanswered creation | **Wrong as first described here.** The button, or a changed field, dropped the attempt, and the next one could record a **second** purchase (MDA-056) | **Corrected** by [decision 65A](../decision-65a/README.md): nothing leaves or edits it |
| A shown purchase left while it is corrected (*Edit*), with the button | The replaced purchase expires | As above |
| A server failure with an application code during payment | Was read as an answer, not as unknown | **Corrected** by decision 65A: any 5xx keeps the payment pending |
| At 360 × 640 with the keyboard open, *Send report* is partly behind the keyboard | The field being typed in is kept visible first (decision 64A) | The page scrolls to it; at normal text its visible part can be tapped. With text at 1.5 it needs the scroll |

## Not verified

iOS and physical devices, TalkBack and VoiceOver on a device, swipe back on iPhone, and the root Back in an installed build: Expo Go was used, where leaving the app shows Expo Go or the launcher.
