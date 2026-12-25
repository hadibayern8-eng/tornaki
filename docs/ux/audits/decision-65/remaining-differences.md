# Remaining differences

What still differs from Astra on the signed-in screens after Stage B, and who decides.

## Frame and navigation

| # | Difference from Astra | Class | Until |
|---|---|---|---|
| 1 | The bar shows Wallet, Notices, Account. Astra: Home, Discover, Wallet, Profile | Approved, temporary (decision 65, 3.3: only destinations that work) | Home, Discover and Profile are authorized |
| 2 | Notices have a place in the bar. Astra has no notices screen | Temporary. **Undecided: OD-08** | The owner's answer |
| 3 | History opens from a row on the wallet; Astra uses the clock in the header | Temporary. The header's corner holds the language link | Stage C |
| 4 | A language link in every header instead of an icon | Approved for sign-in (decision 64A, D9). **For the owner:** the same on the signed-in screens | Profile and the staff account screen hold the language |
| 5 | Staff: no plum shop bar; shop and person in one muted line, and a *Sign out* link at the end of each screen | Existing content awaiting redesign (MDA-011) | Stage D |
| 6 | Back is drawn disabled while an operation is open. Astra draws it normal on those screens | Required by decision 65, 4.2. **For the owner:** the look | — |
| 7 | Back from a form with typed values returns at once. Astra's component C05 says *guard unsaved inputs* | As before; decision 65 asked for no new confirmation. **For the owner** | Stage C or D |
| 8 | Titles use the phone's own font; Astra's wallet and reward titles use the editorial face | Existing content awaiting redesign | Stage C |

Nothing else was found that departs from the approved frame. No difference is claimed as approved unless the table says by which decision.

## Content

Not touched, as instructed. The cards, forms, program tiles, reward, code panel and messages keep their earlier look inside the new frame. Each keeps its finding from the [audit](../decision-63/findings.md) in stage C or D.

## Known limits that existed before

Found while checking the flows. None is new, and none was changed, because each needs a rule or server work.

| Limit | Effect | Protection today |
|---|---|---|
| Open operations live in memory | If Android ends the app, or the cashier signs out or changes shop, the app forgets the key of an unanswered command | The server's own version of the sale; the manager's shift-close list |
| *Back to programs* after an unanswered creation | The deliberate button gives up the attempt. If the server had created the sale, it stays unscanned and expires | It earns nothing and takes no money. The arrow and the phone's Back are held there |
| A shown purchase left while it is corrected (*Edit*), with the button | The replaced purchase expires | As above |
| A server failure with an application code during payment | Read as an answer, not as unknown | The version of the sale refuses a second confirmation |
| At 360 × 640 with the keyboard open, *Send report* is partly behind the keyboard | The field being typed in is kept visible first (decision 64A) | The page scrolls to it; at normal text its visible part can be tapped. With text at 1.5 it needs the scroll |

## Not verified

iOS and physical devices, TalkBack and VoiceOver on a device, swipe back on iPhone, and the root Back in an installed build: Expo Go was used, where leaving the app shows Expo Go or the launcher.
