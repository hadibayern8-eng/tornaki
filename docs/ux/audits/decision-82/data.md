# Records, server and data

Back to the [record](README.md). What each field means is in [data and API](../../../architecture/data-api.md); this page says where the history takes it from.

## 1. The eight kinds

| Record | Title in the app | Date of the row | Zone | Opens |
|---|---|---|---|---|
| `purchase` | Purchase receipt, with its state | Bought. If it was added on another day, that day too | Shop | The purchase |
| `outage_purchase` | Receipt credited, *Completed* | Bought, and *Approved by the shop* | Shop | The purchase, as an outage receipt |
| `return` | Partial return · Full return recorded · Return recorded | Recorded | Shop | This change |
| `correction` | Adjustment recorded | Recorded | Shop | This change |
| `return_correction` | Return corrected | Recorded | Shop | This change, with a link to the return it corrects |
| `reward_earned` | Reward earned | Earned | **Program** | The reward's page of stage C2 |
| `reward_collected` | Reward collected | Collected | Shop | The same page |
| `complaint` | Report sent | Filed | Shop | The report's page |
| Anything newer | Activity recorded | Its date | If known | Nothing, and it shows no arrow |

Back leads from each of them to the history, at the place where it was left.

## 2. The server

| Address | Change |
|---|---|
| `GET /v1/me/history` | **Added** to every record: `state`, `purchase` `{kind, id}`, `rewardId`, `timeZone`, `purchasedAt`, `fullReturn`. The seven earlier fields, the order and the places are as before |
| `GET /v1/me/history/purchases/{kind}/{id}` | **New,** `kind` is `sale` or `outage_claim`. One purchase with its programs, their original terms, and its changes |
| `GET /v1/me/purchases/{id}` | Unchanged; the claim page and the website use it |

**Compatible in both directions.** An older app and the website ignore the new fields. The new app, meeting an older server, shows the row without what is missing: no state, no date without a zone, no arrow. The server must still be deployed before the app, or purchases will not open.

**Read only.** One read-only transaction sees one moment. [`purchase-record.ts`](../../../../apps/api/src/wallet/purchase-record.ts) stands apart from checkout and the ledger's writing.

## 3. Whose purchase

The customer's number is part of every query. A purchase of somebody else, one that does not exist, one asked for under the wrong kind, and an outage receipt not approved give the **same** answer: `404 purchase_not_found`.

Never in an answer: people of the shop, operation keys, QR tokens, pickup codes, photographs, the shop's refund number, or why the till cancelled a purchase. A test compares every field name with an allowed list.

## 4. What was true then, and what is not kept

| Data | From | After a later change |
|---|---|---|
| Name of the shop | The receipt made at the purchase | The old name, with *Now called …* |
| Name of the program, rule, target, reward, end, rule for returns | The published version the purchase counted under | That version |
| Amount, items, business day | What the cashier entered | Unchanged |
| Balance before and after | The ledger entry of that step | Unchanged; never added up in the app |
| Participating shops | The **numbers** of the shops in that version | The right shops, but under the names they have **today**; the page says so |

**Not stored, so not shown or said openly**

| Not kept | What the app does |
|---|---|
| The shop's name at the time of an **outage** purchase | Today's name |
| An earlier **time zone** of a shop | Dates use the zone of today. A shop that moved to another zone would show its old purchases in the new one. The business day is kept and is right |
| The amount, when no program needed it | No amount |
| Prices of items, money given back | Never shown |
| The balance around a return in a program that had ended | *This program had already ended. Nothing changed in it.* |
| When an ordinary purchase was paid | Nothing is claimed |

## 5. Returns, corrections and rewards

- **What contradicts itself is not shown.** Since [decision 82A](decision-82a.md#3-the-corrections) the app refuses an answer whose quantities, times or states cannot be, and says openly when a balance is not available. Since [decision 82B](decision-82b.md#2-c6-05--a-change-that-contradicts-itself) the direction of a change, what happened to the reward and its review must agree too. Since [decision 82C](decision-82c.md#2-c6-07--one-reward-two-programs) no reward may stand under two programs.
- Every number of a change comes from that change: how many or how much, the balance before and after, what the purchase counts since. **The receipt keeps its first numbers** and says *Counts now, after changes* beside them.
- Several changes stand in the order they were recorded. A corrected return and its return lead to each other.
- What happened to a reward is said only if it was recorded: kept, paused, available again, or in review after its collection, with the shop's result and reason once it is closed.
- Money given back is a matter between the customer and the shop. Tornaki does not store it, and no page speaks of it.

## 6. Speed

Measured once on this computer with PostgreSQL 17 in a container: one customer with 5,006 records beside the records of others. The number of queries is fixed by a test; the times are an observation, not a promise.

| Read | Queries | Time |
|---|---|---|
| First page of the list | 1 | 7.9 ms |
| Next page | 2 | 10.0 ms |
| One purchase | 3 | 12.3 ms |
| One purchase with five returns | 4 | 12.4 ms |

The number of queries does not grow with records, programs or changes. The plans use the existing indexes and read no large table whole. No index was added.
