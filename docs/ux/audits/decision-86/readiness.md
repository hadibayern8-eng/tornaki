# Readiness of Stage C8

The mark for new notices, loading, navigation, structure and order of work. **A proposal; nothing of it is authorized or built.** Back to the [record](README.md).

**Result:** Home needs no change of the server. The mark needs **one migration, two more fields in one answer, and one new address**. No package, no paid service.

## 1. The mark for new notices

### What makes it difficult

Read in the source, not reproduced:

- Notices are ordered by delivery time, then by a **random** number. Several can carry the same time: the worker uses one time for up to 50 of them.
- The time is taken before the record is committed, and several workers may run. A notice with an **earlier** time can therefore appear **after** one with a later time.

*Example:* Lina opens her notices at 10:00:02. At 10:00:03 a notice dated 10:00:01 becomes visible. A mark that remembers *read up to 10:00:02* never shows it. This is rare, and it may be the notice of a pickup.

### Four ways

| | Remembers the time | Remembers the last row | One record for each notice | **Counts arrivals** |
|---|---|---|---|---|
| How | When the list was last opened | Time and number of the newest row seen | *Seen* beside every notice | For each account: how many arrived, how many were seen |
| Same time, late arrival | **Can miss one** | **Can miss one** | Right | **Right** |
| Several phones | Right | Right | Right | Right |
| Arrival while reading | Can be lost | Can be lost | Right | Right |
| Storage | One row for each customer | One row | One value for each notice | One row |
| Cost of a question | Small | Small | Grows with the unseen | Smallest |
| Writing when opened | One row | One row | Many rows | One row |
| Migration | Yes | Yes | Yes | Yes |
| If old notices are deleted one day (D16) | Right | Right | Right | Right |

**Simpler:** no counter, but *how many notices exist now* against *how many were seen*. It needs no trigger, counts all rows each time, and breaks when notices are ever deleted. Simpler still is the memory of the phone alone, which [C7-D08](../decision-83/owner-decisions.md#c7-d08) ruled out.

**Recommended: count arrivals.** As cheap as remembering a time, without its gap. It keeps what the owner approved, the account remembers, and replaces only the *date* by a number ([C8-D08](owner-decisions.md#c8-d08)).

### How it would work

1. One small table: account, `arrived`, `seen`.
2. The database raises `arrived` in the same transaction that stores a notice. Two notices of one customer wait for each other, so a number never becomes visible before its notice. The worker's code stays as it is.
3. `GET /v1/me/notices` also returns `arrived` and `seen`, read together with the page. **New** means `arrived` is greater than `seen`.
4. After the list was shown, the app reports the `arrived` **of that answer** to one new address. The server never lowers `seen`, never raises it above `arrived`, and takes the account from the session only.
5. The app keeps the highest numbers it has received. An older answer changes nothing.

### The ten questions

| | Answer | Status |
|---|---|---|
| What counts as new? | Every notice that arrived since the account last had its list shown | Direction approved (C7-D08) |
| Does opening the list clear the mark? | Yes, for the whole list, also for what lies below the visible part | For the owner, [C8-D07](owner-decisions.md#c8-d07) |
| Must the list have loaded? | Yes. A failed read, or a damaged answer, clears nothing | **Approved** |
| A notice arrives while the list is read? | It stays new: only the number of the answer shown is reported | Follows from the approved rule |
| Another phone reads them? | The mark goes here at the next read, not at once | Approved in principle |
| Signing out and in? | The account remembers; the phone keeps nothing. Another customer sees only their own | **Approved** |
| Two notices at the same time? | Counted one by one | **Approved** requirement |
| Can a late or older answer clear a newer mark? | No, by steps 4 and 5 | **Approved** requirement |
| A dot or a number? | A dot. Nobody drew or asked for a number | For the owner, [C8-D06](owner-decisions.md#c8-d06) |
| Without a connection? | The last known mark stays, as old as the rest. If reporting *seen* fails, the mark stays until the next opening. Nothing is sent by itself | Technical |

**Older apps and the website** ignore the new fields and never clear the mark. Somebody who reads only on the website keeps the dot in the app until the list is opened there ([C8-D11](owner-decisions.md#c8-d11)).

**Existing notices** count as new once after the update. One dot too many is better than a missed pickup.

**To be tested with PostgreSQL:** two workers at once, equal times, a later commit with an earlier time, an arrival between reading and reporting, two phones, another account, the order of locks, and the migration while notices are being written.

## 2. Loading

| Request at the start | When | If it fails |
|---|---|---|
| `GET /v1/me/wallet?view=current`, 50 at a time, to the end | At once | What is shown stays, marked as old; without anything shown, the error page with *Try again* |
| `GET /v1/me/notices?limit=1` | At the same time | Cards stay; the mark keeps its last state; nothing claims *no news* |
| `GET /v1/me/programs/{id}` for the **one** card shown | After the cards | The card stays, without the note *earning is paused* |

- **Two at once, one after them,** for nearly every customer. Today the first page needs one. Never one request for each card.
- **More than 50 cards:** the following pages, one after another, at most four. Above 200 cards Home names no *next reward*; it shows the urgent rewards found and leads to the wallet.
- **No second copy.** Home and Wallet show the same list from `customer-flow.ts`. Changing between them asks for nothing again.
- **Read again:** on coming to the front, on *Refresh*, after a pickup, and when the nearest shown deadline passes. No timer otherwise. Two refreshes at once become one.
- **Measured:** nothing. The time of a request for 50 cards is unknown ([C8-R03](findings.md#2-risks-not-confirmed)).

| | **Existing addresses** | One new address for Home |
|---|---|---|
| Work | None on the server | Address, contract, tests, rights |
| Requests | Two, then one | One |
| One part fails | The other stays | All of it fails, or a rule for parts is needed |
| Order of cards | In the app, from all cards | On the server |
| Later: Discover, claims | More requests | **Here it becomes useful** |

**Recommended: the existing addresses.** Astra notes a *proposed home aggregation*; look at it again when Discover or open claims come.

## 3. Navigation

| Situation | Behavior |
|---|---|
| Sign-in, restart with a session | Home is the first page |
| Bar | **Home · Wallet · Profile**. *Notices* leaves it as the last step, after the mark and the way through Profile were seen working (OD-08). Discover joins at checkpoint 4 |
| Back | Wallet and Profile to Home; Home leaves the app |
| A card, reward, history or notices from Home | Back to Home, at the same place |
| Return from the background | The page in front is read again |
| Language | Texts change; nothing is asked, lost or sent |
| Session ends, sign-out, another customer | Nothing of Home or of the mark remains |
| An unanswered pickup question, report or escalation | Lives on, as today, whatever page is open. Home sends nothing for it |
| An unanswered change of messages from shops | Stays on Profile (C5-D08) |

Until the last step, *Notices* stays in the bar. Customers can reach a pickup notice at every moment of the change.

## 4. Structure

| Part | Responsibility | |
|---|---|---|
| `home/HomeScreen.tsx` | The page and its sections | New |
| `home/home-content.ts` | Which reward and which card is shown; pure rules, without a request | New |
| `notices/` | Reading and reporting the numbers of the mark | Extended |
| `customer-flow.ts` | Home as a place and as origin of Back; reading all current cards | A few lines. At 1,600 lines it takes no content of Home |
| `customer-page.tsx` | One more entry in the bar; the symbol exists | Extended |
| Domain, API, database, worker | The two fields and the address; the table; the worker's code stays | Small |
| `ProgramCard`, `Progress`, `ListRow`, `StaleWarning`, `LoadingRows`, `EmptyState`, `Banner`, `IconButton`, the pages of card, reward, code, history, notices and report | Used as they are; `IconButton` learns to carry a mark | Exists |

`home-flow.ts` exists already and decides something else, customer or staff. The new files avoid that name.

## 5. Order of work

**One assignment** is recommended. Home and the mark change the same header, bar and tests; two assignments would check the navigation twice.

| Step | | Done when |
|---|---|---|
| 1 | Migration, trigger, the two fields, the address | PostgreSQL tests of section 1 |
| 2 | Home from the cards, all states, both languages | Unit and component tests |
| 3 | Home as first page and origin of Back | Navigation tests; the Maestro journeys that start at the wallet |
| 4 | The mark | Lost, late and older answers; two accounts |
| 5 | *Notices* leaves the bar | Only after 2 to 4 were seen on the emulator |
| 6 | Pictures beside Astra, words, full CI, independent verification | The owner decides |

**Putting it into service:** migration, then API and worker, then the app. An older API makes the new app show no mark; Home works.

**Effort:** more than C7.2, mostly tests: 41 Maestro files name the wallet or its cards, and each has to be looked at. **Expenditure: none.**

## 6. After C8

Stage D, cashier and manager (needs OD-06) · stage E, final check, with the review of `customer-flow.ts` · phase 06 checkpoint 4, Discover · OPS-DB-01 · every [requirement before a pilot](../../../delivery/release-readiness.md). None is authorized, and none is started by C8.
