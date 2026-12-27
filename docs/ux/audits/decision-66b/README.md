# Decision 66B · Second corrections to the wallet (Stage C, checkpoint C1)

The independent review of [decision 66A](../decision-66a/README.md) found two cases it had missed and one flaw in Arabic. This folder records their correction.

**State: verified independently and accepted by decision [66C](../decision-66c/README.md) (D1), which corrects two cases it had missed (C1-06, C1-07). C1 is not accepted.** It waits for independent verification and the owner's formal acceptance. C2 to C8, stage D and phase 06 checkpoint 4 stay on hold.

| Read | For |
|---|---|
| This page | The decisions, causes, corrections and limits |
| [Testing](testing.md) | What failed before, what was run after, what was not checked |
| [Visual comparison](visual-comparison.md) | Before and after, both languages; [index.csv](evidence/index.csv) lists every picture |

## Owner decisions (December 27, 2026)

| # | Decision | State |
|---|---|---|
| D1 | The corrections of 66A are accepted, subject to the findings below | Recorded |
| D2 | C1-04: a reward never moves to another program | [Done](#c1-04-a-reward-stays-with-its-program) |
| D3 | C1-05: the app reads a list's place as the API does, and recovers | [Done](#c1-05-the-next-page) |
| D4 | C1-R02: the time zone in Arabic | [Done](#c1-r02-the-time-zone-in-arabic) |
| D5 | Difference 22 approved: *Try again* stands directly under the warning, in both languages | [Recorded](../decision-66/remaining-differences.md#approved-by-decision-66b-d5) |
| D6 | Targeted regression tests and new pictures of what changed | [Tests](testing.md), [pictures](visual-comparison.md) |
| D7 | Architecture, protections, business rules and approved differences stay | In force |
| D8 | C1 stays open until verified and formally accepted | In force |
| D9 | C2 to C8, stage D and checkpoint 4 on hold | In force |

## C1-04: a reward stays with its program

**Seen before.** A reward's own page could name another program than the wallet did. The app believed it: the reward appeared on the other card. If the answer also said *collected*, that other card left the wallet. It stayed away until the wallet was read again: for a moment with a connection, for as long as that read failed without one.

**Cause.** Each answer was checked against itself only. Nothing compared it with what the app already knew.

**Now.** A reward has one program for good, and a program one reward for a customer; the database guarantees both. An answer that contradicts a pair the app has read together is a failed read, whole: no card, reward or list changes, and **Try again** reads it again. This holds for the wallet, *Past programs*, their next pages, the program page and the reward page ([`card-lists.ts`](../../../../apps/mobile/src/wallet/card-lists.ts)).

**Limits.**

- A reward the app has never seen, opened by itself, cannot be compared with anything. It is used, and gives way as soon as a list or a program names the pair.
- When two lists contradict each other, the app cannot know which is right. It keeps the first and marks the second as failed. A new sign-in starts without this memory.

## C1-05: the next page

**Seen before.** The app checked only how a cursor began, so `wallet-currentX` passed. The API then refused it, and **Try again** sent the same cursor for ever.

| Case | Now |
|---|---|
| A malformed cursor | The page that brought it is refused; **Try again** reads that page again from the last valid place |
| A page that promises more and brings nothing new | Refused, so pages cannot go in a circle |
| The API refuses a place | It is not sent again. **Try again** reads the wallet or *Past programs* from the first page, and the shops with their program. The cards stay under the warning until then |
| A lost or failed answer | As before: **Try again** repeats the same page |

**One reader for both sides.** `readListCursor` in [`list-cursor.ts`](../../../../packages/domain/src/list-cursor.ts) is used by the API and the app. The API accepts and refuses exactly what it did before.

**Older API.** An API from before the two lists answers with `wallet.<id>`. The app accepted that cursor but continued it on a route that refuses it. It now continues without `view`, as that API expects.

**Limit.** If such an older API answers with a single page, nothing in the answer says that current and past programs came together. The app then shows what it was given, as before.

## C1-R02: the time zone in Arabic

**Seen before.** At large text `Asia/Beirut` broke after its slash inside an Arabic sentence. The slash then stood between `Asia` and the bracket, away from `Beirut`, and looked misplaced ([picture](../decision-66a/evidence/comparisons/visit-411x15-ar.png)).

**Now.** The name is one left-to-right unit. Up to 22 characters it stays on one line. A longer one, such as `America/Argentina/Buenos_Aires`, may break only after a slash, and the slash stays where it belongs. `timeZoneText` in the shared texts does this; the zone, the times and the published wording are the same.

**Limit.** `America/Argentina/Buenos_Aires` is wider than a 360-wide screen at text size 1.5, so it takes two lines there, as before: `America/Argentina/`, then `Buenos_Aires`. At normal text size on that screen it may also break at that slash. Keeping it whole would cut a word instead.

Only the program page uses it. The website and the other screens are unchanged.

## Not changed

No route, contract, table, migration, package, workflow, permission or business rule. No wording. Astra's files and the pictures of earlier decisions are unchanged.

## For the owner: outside this decision

History, notices, complaints, preferences and the cashier's lists do not check a cursor this way. Nothing was seen to go wrong there, and they were not changed. They belong to C2 to C7.

The [production and pilot blockers](../../../delivery/release-readiness.md#production-release-blockers) all stay open.
