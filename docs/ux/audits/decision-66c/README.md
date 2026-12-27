# Decision 66C · Third corrections to the wallet (Stage C, checkpoint C1)

The independent review of [decision 66B](../decision-66b/README.md) accepted its corrections and pictures and found two cases they had missed. This page records their correction.

**State: corrected and tested by the implementer. C1 is not accepted.** It waits for independent verification and the owner's formal acceptance. C2 to C8, stage D and phase 06 checkpoint 4 stay on hold.

## Owner decisions (December 27, 2026)

| # | Decision | State |
|---|---|---|
| D1 | The corrections and pictures of 66B are accepted, with C1-R02 and difference 22 | Recorded |
| D2 | C1-06: a known reward keeps its program, also after answers without it | [Done](#c1-06-whose-reward-it-is) |
| D3 | C1-07: pages that go in a circle | [Done](#c1-07-pages-in-a-circle) |
| D4 | Real changes of a reward, fresh reads, retries, separate accounts and the older API keep working | In force, tested |
| D5 | Regression tests for both findings | [Tests](#testing) |
| D6 | No emulator run where nothing on screen changes | Only the new retry step was run |
| D7 | No new infrastructure, package, database change or unrelated work | In force |
| D8 | C1 stays open until verified and formally accepted | In force |
| D9 | C2 to C8, stage D and checkpoint 4 on hold | In force |

## C1-06: whose reward it is

**Seen before.** The wallet showed reward R on the coffee card. A later answer left R out. The next one gave R to the bakery card, and the app believed it. A reward's own page did the same, and when it said *collected*, the bakery card left the wallet.

**Cause.** [`card-lists.ts`](../../../../apps/mobile/src/wallet/card-lists.ts) had one place for two facts: what is shown of a program's reward, and whose reward it is. An answer without the reward put `null` there, so the check had nothing left to compare with.

**Now.** The two are kept apart.

| Fact | Changes |
|---|---|
| **Ownership:** the reward's ID, noted on its program (`owned`) | Never, once a list or a program page has shown both together |
| **What is shown:** state, deadline, review, or no reward | With every newer answer |

- An answer without the reward is valid and is believed: the reward leaves the screen. The real API always sends an earned reward with its program, so this is not expected from it.
- The same reward may come back to its own program in any state. Under another program, or another reward in its place, the whole answer is a failed read, and **Try again** recovers.
- A reward known only from its own page is still provisional. It gives way to a list or program page that names the pair.
- An older answer that arrives late does not change what is shown, but the pair it shows is noted: a pair never goes out of date.

**Also found and corrected.** The reward page and the program page compared their answer a moment before keeping it. If a wallet answer arrived in that moment, both were kept, and one reward stood on two cards. The comparison now happens as the answer is kept.

**Limits.** As in 66B: a reward never seen before cannot be compared with anything, and when two answers contradict each other the app keeps the first. A new sign-in starts without this memory, and nothing is stored on the phone.

## C1-07: pages in a circle

**Seen before.** An API from before the two lists sends current and past programs together, and each list shows only its own. With pages that led from A to B and back to A, **Show more** went round for ever, showing one card and no error.

**Cause.** "Something new" was judged by the cards on screen. An ended program is not on screen in the wallet, so it counted as new every time. Earlier places were not remembered at all, only the last one.

**Now.** Each list remembers the pages it was read through ([`page-trail.ts`](../../../../apps/mobile/src/wallet/page-trail.ts)): every place given and every record brought, shown or not. The wallet, *Past programs* and the shops of a program each have their own.

| Page | Result |
|---|---|
| Leads to a place given before, after one step or many | Refused |
| Promises more and brings only records already read, even under a new place | Refused |
| Brings only programs that belong in the other list, not read before | Followed: that is progress |
| The last page, whatever it repeats | Accepted |
| A lost or failed answer | No step. **Try again** repeats the same page as often as needed |
| A refused, failed or late answer | Not remembered |

**The way out.** The first time a page leads back, the cards stay with a message, and **Try again** asks once more from the last valid place: it may have been one wrong answer. If the same place leads back again, it is given up. The cards stay under the warning, and **Try again** reads the list from its first page (the shops with their program). A first page that arrives starts a new memory; one that fails keeps the old cards and their memory.

There is no limit on the number of pages.

**Limits.** An API that keeps going in a circle never delivers the pages behind it. The customer sees the cards that did arrive, and an error instead of an endless list. A malformed place, or a next page that contradicts a known reward, still repeats from the last valid place each time, as decided in 66B.

## Cost

Per program one more ID, and per list a set of IDs and places, all in memory until sign-out. No reward is copied. Measured on the development computer, whole lists with a reward on every card:

| Cards | Reading all pages | Of it, ownership | Of it, pages |
|---|---|---|---|
| 20 | 0.1 ms | 0.01 ms | 0.01 ms |
| 100 | 1 ms | 0.3 ms | 0.02 ms |
| 500 | 22 ms, over 25 pages | 9 ms | 0.2 ms |

The ownership check compares each reward with every known program, as before.

## Testing

**Before the correction**, on `be03159`: the new tests of the two app test files gave 30 failures: 15 for C1-06 (one of them the two answers in the same moment) and 15 for C1-07. The other 98 tests in those files, old and new, passed.

| After | Result |
|---|---|
| The two test files | 128 passed |
| Unit tests of the app and the shared rules, and the API's cursor test | 2,514 passed, 50 files |
| Component tests: cards, navigation, customer home | 88 passed; the cards suite again with one new test in both languages, 65 passed |
| Type check; lint and format of the changed files | Clean |

| Case | Where |
|---|---|
| One and several answers without the reward, then another program: wallet, next page, *Past programs*, program page, reward page, also *collected* | `reward-identity.test.ts` |
| Another reward in its place; the same reward back in every state; provisional rewards; late and simultaneous answers; the next customer; recovery | Same |
| A to A, A to B to A, longer circles; filtered programs in both lists; repeated records under new places | `card-paging.test.ts` |
| Several pages with nothing to show; lost answers; a fresh read that works and one that fails; late answers; separate lists and customers; shops | Same |
| What counts as going round, also for an unusable answer | `program-detail.test.ts` |
| Message, warning, one **Try again**, recovery, both languages | `component/cards.test.tsx` |

No existing test or assertion was changed.

**On the emulator**, because **Try again** has a new step: the real app at 411 × 914, English and Arabic, against a synthetic API on the same computer. The circle gave the message, then the warning with **Try again** under it, then the whole list. The reward left out and then moved gave the warning, and its card stayed. The screens look as they did in 66B, so no pictures were added. Three earlier runs stopped in the test script (a sign-in that was already restored, twice a button out of view); the app was not changed for them.

**Not verified:** iPhone, physical phones and screen readers on a device (deferred by the owner); an installed build (Expo Go was used); the older API itself (its answers were imitated); the PostgreSQL tests locally (the server did not change; they run in CI); independent verification.

## Not changed

No route, contract, table, migration, package, workflow, permission, business rule or wording. The shared cursor reader and the API's paging are the same. The [production and pilot blockers](../../../delivery/release-readiness.md#production-release-blockers) all stay open.
