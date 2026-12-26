# Testing

## Automated

| Check | Result |
|---|---|
| Unit tests, whole repository | 3,090 passed, 77 files |
| Mobile component tests, complete suite | 227 passed, 13 suites |
| PostgreSQL: program details, wallet queries, history, wallet privacy, reward collection, the app's recovery flows | 147 passed, 11 files |
| Type check of the whole repository; lint of the changed packages; format | Clean |
| Android bundle and website build | Built |

New tests: `program-detail.int.test.ts` and `program-detail.test.ts` (API and answer check), `cards-flow.test.ts` (paging, late answers, Back), `component/cards.test.tsx` (what each card and page says, both languages). No existing assertion was weakened. Changed: the heading *Your loyalty wallet* is now *My wallet* in one component test and 22 Maestro flows.

## The API, measured

Counted on PostgreSQL by the tests, not estimated.

| Read | Before | Now |
|---|---|---|
| First wallet page | 1 query | 1 |
| Later wallet page | 2 queries | 2 |
| Exactly 500 rewards, page by page (decision 55) | All, none twice | The same, also with `view=current` and `view=past` |
| Program page, 1 shop or 130 shops | — | 4 queries |
| Page of shops | — | 3 queries |

Also tested: another customer, a cashier, a manager and the owner get the same 404 as for a program that does not exist; without a session the answer is 401 (asked on the running API); a cursor of another program or view is refused; an ended card keeps the terms it was earned under; no staff or account data in any answer.

## Protections that must not weaken

| Risk | Test |
|---|---|
| A late answer lands on another program, or after sign-out | `cards-flow.test.ts`, with gates the test opens itself |
| A page asked for twice, a record shown twice or lost | Same; and 45 cards and 45 shops on the emulator |
| A failed refresh hides the cards | Same; emulator, no answer and server error |
| An older read overwrites a newer reward (P05-21) | Same, and the existing customer flow tests, unchanged |
| Purchase, reward and QR rules of decisions 65 to 65D | Existing suites, unchanged and passing |

## On the emulator

The real app with the local API, a temporary database and a proxy that delays or fails chosen requests.

| Run | Languages | Result |
|---|---|---|
| All states of the [visual comparison](visual-comparison.md) | EN, AR | Captured |
| 45 cards loaded with *Show more*, a card from the last page opened, Back | EN, AR | Every visible element at the same position; **no** wallet request |
| 45 shops | EN, AR | All 45 seen |
| First load failed, *Try again* | EN, AR | Cards appear |
| Failed first load, app left and opened again | EN, AR | Cards appear |
| [navigation-p65.yaml](../../../../apps/mobile/e2e/phase06/navigation-p65.yaml), extended: sign-in, program, shops, past programs, history, notices, account, preferences, reward, report, held purchase, sign-out | EN | Passed |
| `customer-pause-review-p52-ar.yaml`: paused reward, handover answer | AR | Passed |
| `customer-recovery-p52.yaml`: late reward code, lost notices | EN | Passed |

The other Maestro flows had their heading adapted and were **not** run again.

## Found and corrected on the way

| Found by looking at the pictures | Correction |
|---|---|
| Arabic past rows: `Cedar Cup · 14` pulled the day away from its month | Names in the other script are isolated; unit test |
| Arabic wrote *1 ختم* and *2 ختم* | *ختم*, *ختمان*, *بقي ختم واحد* |
| A card of five stamps stood too far from its text | The row of stamps keeps its own height. Seen in the pictures; no automated test checks it |

## Not verified

- iPhone, physical phones, and screen readers on a device. Names, roles and hidden pages are checked in component tests only.
- An installed build: Expo Go was used.
- The *not started yet* text on a screen ([why](remaining-differences.md#open)).
- Pressed states on a picture: they come from the shared parts accepted in decision 64.
