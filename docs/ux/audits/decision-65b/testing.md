# Testing

> These tests changed one field at a time or named another record. They did not try another shop with the right ID, fields that disagree, or incomplete links. [Decision 65C](../decision-65c/testing.md) tests those.

Four kinds of evidence, never mixed below:

| Kind | Server | What was counted |
|---|---|---|
| **Store and component tests** | A stand-in inside the test, through the app's real transport | Requests and effects the stand-in recorded. Not a database |
| **Integration tests** | The real API | Rows in PostgreSQL 17, read after each case |
| **Emulator** | The real API, through a local proxy that cuts an answer off after the server committed | The app operated by touch and the phone's Back; rows read before and after |
| **Customer's part** | The real API | Played by requests. On the emulator with the QR read from the screen, not by a second phone |

Temporary containers and synthetic data. The owner's development database and volumes were not used.

## Before the correction

The same new tests against the unchanged source of `3535c4e`:

| Tests | Failed before | After the correction |
|---|---|---|
| Unit, the app's folder | 317 of 818 | 0 of 818 |
| [response-integrity.int.test.ts](../../../../apps/mobile/test/response-integrity.int.test.ts), real API and PostgreSQL | 22 of 22 | 0 of 23 (one more control added) |
| Component, recovery and navigation | 7 of 70, three of them crashes while drawing | 0 of 70 |
| [transaction-recovery.int.test.ts](../../../../apps/mobile/test/transaction-recovery.int.test.ts) of decision 65A | 0 of 6 | 0 of 6 |

What the server recorded, real API and PostgreSQL:

| Case | Before | After |
|---|---|---|
| Purchase created, 10 answers without any sale (empty, white space, `{}`, null, array, text, cut off, malformed, a web page, null sale), then sent again | 2 requests, 2 keys, **2 purchases** | 2 requests, 1 key, 1 purchase |
| Same, 6 answers with an invalid sale (no ID, ID only, unknown status, no version, no QR, bad QR) | 1 request, 1 purchase; the invalid sale on screen, the key forgotten | 2 requests, 1 key, 1 purchase |
| Finished afterwards by the customer | 2 purchases, one never claimed; **1** credit, 0 offer uses | 1 purchase, 1 credit |
| Correction answered with nothing | 2 keys, then refused every time (`sale_version_conflict`) | The same key replayed, then one fresh QR; version 4 |
| Payment answered with nothing, and an unusable reread | Settled once; the app showed *awaiting payment* and nothing uncertain | Settled once; *Settlement pending*, then settled |
| Collection poll `{}` after a lost QR answer | Reservation lost on screen and closed, while the server still held it | Reservation and command kept |

No second credit, settlement, offer use or collection was observed, before or after.

## Automated, after the correction

| Check | Result |
|---|---|
| Unit tests, whole repository | 2,506 passed, 73 files |
| Mobile component tests, whole suite | 167 passed, 12 suites |
| Integration, decision 65B | 23 passed |
| Integration, decision 65A | 6 passed |
| Type check, lint, format, mobile build | Clean |

The whole unit suite ran because the reward checks in the domain package are shared with the website. Backend, website and browser suites did not run locally: nothing there changed, and CI runs them.

### Corruptions tried

Empty, white space, `{}`, null, array, text, cut-off and malformed JSON, a web page; missing or wrong ID, shop, status, version, instants, amounts, reward facts, QR and QR deadline; an older version; another sale or attempt; repeated bad answers before a good one. **Controls that must pass:** every command and list unspoiled, replays with a null QR, absent optional fields, null optional values, and every final state.

### Integration cases

| Case | Spoiled | Then | Rows |
|---|---|---|---|
| A Purchase | Creation, 16 ways, and twice in a row | Exits and a field tried; *Try again*; customer claims | 1 purchase; with an offer: 1 credit entry, 1 offer use |
| B Correction, QR | Correction; new QR | *Try again*; fresh QR | 1 sale, its version raised once for each command |
| C Payment | Answer and reread | A valid read, or the same payment again | Settled once; 1 credit entry, 1 offer use |
| D Reward | Polls after a lost QR answer | *Try again*, fresh QR, customer confirms | 1 attempt, *confirmed*; 1 collected |

## Emulator

The app at `1a02a3c`, Android 16, Expo Go. Flows: [recovery-p65b.yaml](../../../../apps/mobile/e2e/phase06/recovery-p65b.yaml) and [recovery-p65b-ar.yaml](../../../../apps/mobile/e2e/phase06/recovery-p65b-ar.yaml).

**Each run:** a purchase is recorded and its answer cut off, twice in a row. The phone's Back, *Back to programs*, the arrow and a field are tried; *Try again* finds the same purchase, which is then voided. A reward is reserved and its QR shown while every poll is cut off for about a minute or more: the QR stays. *Cancel collection* is recorded and its answer cut off; the exits stay held until *Try again*.

| | EN | AR | Each run, in PostgreSQL |
|---|---|---|---|
| 411 × 914 | Passed | Passed | 3 requests, 1 purchase, *voided*; 1 attempt, *cancelled*; 0 credits, offer uses, collected |
| 360 × 640 | Passed | Passed | The same |

### On to the legitimate end

At 411 × 914, driven by a local script that is not kept.

| | EN | AR |
|---|---|---|
| Purchase with an offer: creation cut off; payment, its reread and polls cut off; then one valid poll | 1 purchase, *settled*, version 5; 1 credit entry; 1 offer use | The same |
| Reward: QR answer and polls cut off; *Try again*; *Show a fresh QR*; customer confirms; then one valid poll | 1 attempt, *confirmed*; 1 collected | The same |

Before the first valid poll the app showed *Settlement pending*, never *paid*, although the payment was recorded.

Larger text was not repeated: the recovery message, buttons and layout are those of decision 65A, which was checked at 1.5.

[Screenshots](evidence/android/): QR codes and sale numbers are covered afterwards; nothing else is altered. Shift-close recovery and parked sales were not walked on the emulator; the store and integration tests cover their answers.

## What failed on the way

| What failed | Cause | Outcome |
|---|---|---|
| Existing fixtures | They used shapes the API never sends (short IDs, no shop, no `replayed`) | Changed to the real shapes; what they check is unchanged |
| First payment run on the emulator | The script typed no receipt number. The server refused, and the proxy turned that refusal into a cut-off success. The app kept *Settlement pending*, as it should | Receipt typed; repeated |
| Its continuation | The script reset the display size, which restarted the app's screen: the known memory limit | Sale voided; repeated from the start |
| Two reward runs | The script picked a reward under review, then a customer whose only reward was collected | Other synthetic rewards; repeated |

## Not checked

- iPhone, iOS simulator, physical Android phones, an installed build, a second real phone scanning.
- Recovery after the app is ended: [not built](README.md#limits).
- Jest still warns that a worker did not exit by itself, as before.
