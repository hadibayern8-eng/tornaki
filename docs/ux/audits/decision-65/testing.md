# Testing

> These tests pressed Back. They did not press *Back to programs* or change a field while an answer was missing, which is how MDA-056 and MDA-057 were missed. [Decision 65A](../decision-65a/testing.md) tests every control.

## Automated

| Check | Result |
|---|---|
| Mobile, translation and token unit tests | 386 passed, 18 files |
| Mobile component tests, complete suite | 132 passed, 11 suites |
| Type check, lint and format of the whole repository | Clean |
| Android bundle (`pnpm --filter @tornaki/mobile build`) | Built |
| Maestro: smoke, and Back on every inner screen ([navigation-p65.yaml](../../../../apps/mobile/e2e/phase06/navigation-p65.yaml)) | 2 of 2 passed |

The other 18 Maestro flows were adapted to the new places of sign-out, history and preferences. They were **not** all run again; the two above and the runs below cover those steps.

## Financial and session scenarios (D4)

Each uses gates the test opens itself, never a waiting time, against a stand-in for the server that records effects by key. The tests count those effects. *Emulator* means the real API and a temporary database, read afterwards.

| # | Scenario | Test | Emulator |
|---|---|---|---|
| 1 | Back while a purchase is sent | `navigation.test.ts`: *while a purchase is sent* | — |
| 2 | Answer delayed | Same test: the late answer opens that purchase once | — |
| 3 | Answer lost after the server recorded it | *a lost confirmation the server recorded* | Creation and payment, both languages |
| 4 | Uncertain payment | *an unconfirmed payment is never taken for a failure* | Lost refusal: stayed pending |
| 5 | Automatic recovery | *read as settled, never sent again* | Payment |
| 6 | Failed operation with an approved retry | *a refused purchase is no longer pending*; *a verification … unanswered is held, and sent again with its key* | Creation sent again |
| 7 | Active purchase QR | *an active QR: Back changes nothing* | Back twice, all four cashier runs |
| 8 | Parked | *parked, listed, resumed* | — |
| 9 | Resumed | Same test | — |
| 10 | Reconciled | *left from shift close and reopened: the unconfirmed payment keeps its key* | Shift close opened and left |
| 11 | Reward handover | *collection: Back never abandons a reward* | Reserved and QR, both languages |
| 12 | Unresolved collection | Same group: expired QR | — |
| 13 | Background and foreground | Existing tests of all three flows | With a QR shown |
| 14 | Language switch | Component: *a language switch keeps the screen* | With a QR shown |
| 15 | Session ends | *a session that ends during a payment* | — |
| 16 | Sign-out, then another person | *after sign-out a late answer shows nothing* | — |
| 17 | Quick repeated Back | Component: *takes two quick presses as one* | Two presses on the form |

A late answer for one purchase never lands on another: *a late answer for the first purchase never lands on the second*.

## Runs on the emulator

At `f7206e9`, on the real app with the local API and a temporary database. The app was operated by touch and by the phone's Back. **The customer's phone was played by the API** where the table says so.

| Run | Sizes and languages | What the app did | Played by the API | Database afterwards |
|---|---|---|---|---|
| **Cashier journey, uninterrupted** | 360 × 640 and 411 × 914, each in EN and AR | Sign-in, shop, form, QR (Back twice: held), offer open (held), receipt number, *Confirm paid* with one tap while the keyboard is open, paid, programs, sign-out | Scan, sign-in and offer consent of the customer | Each: 1 sale, 1 credit, 1 offer use |
| **Lost answers** | 411 EN, 360 AR | Creation answer lost, sent again; background; language there and back; payment answer lost, Back three times, found again as paid | Scan and consent | Each: 1 sale, 1 credit, 1 offer use, 1 confirmation |
| **Reward collection** | 411 EN and AR | Customer signs in by phone number and shows the code; sign-out; cashier enters it with one tap, reserves, hands over (Back held twice), collected | Earning the reward; scanning the collection QR | Each: collected, 1 attempt |
| Customer screens | All four sizes, EN and AR | Back from history, notices, preferences, account, reward and report | — | — |
| Staff screens | All four sizes, EN and AR | Back from shift close, parked, form, code entry; closes *Void this sale?* and keeps the sale | — | — |
| Sign-in | 411 EN, 360 AR | Back clears number and code as accepted in decision 64B | — | — |

The collection code was read from the local test proxy, not from the screen: its countdown keeps the screen moving, which blocks the tool that reads the screen.

One lost-answer run ended differently, and usefully. The script had used a receipt number twice, so the server refused the payment, and that refusal was the answer that got lost. The app stayed on *Settlement pending* and never showed the sale as paid. The run was repeated with a new number.

## What failed on the way

| What failed | Cause | Outcome |
|---|---|---|
| Component tests written for the old panel (12) | They looked for *You are signed in*, or pressed *Sign out* on the wallet | Adapted to the new places. No check was removed |
| Two unit expectations | A report now remembers the reward it was opened from | Expectation extended |
| Content passed under the gesture bar while a page without a bar was scrolled | The first version kept that room inside the scrolling content | Corrected (`dd3d1ce`), with a test. All pictures were taken again |
| The staff line ran left to right in Arabic | It began with the Latin shop name | Corrected (`f7206e9`). All pictures were taken again |
| Several emulator runs of the evidence scripts | The scripts: wrong sign-in provider, two readers of the screen at once, a phone number or receipt number already used, a screen with a running countdown | Scripts corrected and the runs repeated from the start |

## Not checked

- iOS simulator, iPhone and physical Android phones (outside this decision).
- Screen readers by ear. Names, states and hints are tested as the system receives them.
- The phone's Back on a first screen in an installed build; in Expo Go it leaves the app.
- Scanning a QR with a camera. The customer's scan and answer were played through the API, with the code read from the screenshot.
- Backend, website and browser suites locally: nothing there changed. CI runs them.
- Known and unchanged: Jest's warning that a worker did not exit by itself. Navigation adds one listener and no timer; a test counts the listener.
