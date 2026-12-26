# Testing

> These tests lost the answer completely. They did not deliver a success that cannot be used, which is how MDA-059 and MDA-060 were missed. [Decision 65B](../decision-65b/testing.md) tests those.

Four kinds of evidence, never mixed below:

| Kind | Server | What was counted |
|---|---|---|
| **Store and component tests** | A stand-in inside the test | Requests and effects the stand-in recorded. Not a database |
| **Integration tests** | The real API | Rows in PostgreSQL 17, read after each case |
| **Emulator** | The real API, through a local proxy that loses one answer | The app operated by touch and the phone's Back; rows read before and after |
| **Customer's part** | The real API | Played by requests, not by a second phone |

Everything ran against a temporary container with synthetic data. The owner's development database and volumes were not used.

## Before the correction

Run on unchanged code (`30d94cc`), then repeated on the corrected code.

| Case | Server | Requests | Keys | Recorded | After the correction |
|---|---|---|---|---|---|
| Purchase, answer lost after the commit, then left or edited, then sent | PostgreSQL | 2 | 2 | **2 purchases** | 2 requests, 1 key, 1 purchase |
| Same, lost before the commit | PostgreSQL | 2 | 2 | 1 purchase | 2 requests, 1 key, 1 purchase |
| Correction, lost after the commit, then a field changed | PostgreSQL | 2 | 2 | 1 correction, then refused every time | 1 key, 1 correction |
| Reward code, lost after the commit, then left | PostgreSQL | 2 | 2 | 1 reservation; the code refused, the reward still *earned* | 1 key, 1 reservation |
| Same, lost before the commit | PostgreSQL | 2 | 2 | 1 reservation | 1 key, 1 reservation |
| The same through the buttons a person presses (7 cases) | Stand-in | — | 2 by *Back to programs* or a field, 1 by the arrow or the phone's Back | 2 purchases after a commit | 1 key and 1 effect in all 7 |

The new component file was also run against the old source: 20 of its 28 tests failed, as they should.

## Automated, after the correction

| Check | Result |
|---|---|
| Unit tests, whole repository | 2,034 passed, 71 files |
| Mobile component tests, whole suite | 160 passed, 12 suites |
| [transaction-recovery.int.test.ts](../../../../apps/mobile/test/transaction-recovery.int.test.ts), real API and PostgreSQL | 6 passed |
| Type check, lint, format, mobile build | Clean |

The whole mobile suite ran because the question and the guards are shared by every form. Backend, website and browser suites did not run locally: nothing there changed, and CI runs them.

### Rows after the six integration cases

Each case tries every exit and a field change before *Try again*, then finishes with the customer's part. Lost before and after the commit, three operations.

| | Intended | Found |
|---|---|---|
| Purchases | 6 | 6 |
| Loyalty credits | 6 | 6 |
| Offer uses | 2 | 2 |
| Collection attempts | 2 | 2 |
| Rewards collected | 2 | 2 |
| Duplicates, handover cases, anything else | 0 | 0 |

## Emulator

The app at `fa3328f`, Android 16, Expo Go. Flows: [recovery-p65a.yaml](../../../../apps/mobile/e2e/phase06/recovery-p65a.yaml) and [recovery-p65a-ar.yaml](../../../../apps/mobile/e2e/phase06/recovery-p65a-ar.yaml).

**Each run:** an untouched form is left at once; a typed one asks, with the keyboard open; the phone's Back and *Continue editing* keep the value; *Discard changes* leaves. Then a purchase and a reward code each lose their answer **after** the server committed: the phone's Back, *Back to programs*, the arrow and a field are tried (purchase; the first two for the reward), *Try again* finds the same one, and it is voided or cancelled on purpose, which frees the exits.

| Text 1.0 and 1.5 | EN | AR | Each run, in PostgreSQL |
|---|---|---|---|
| 411 × 914 | Passed, both text sizes | Passed, both text sizes | 1 purchase, *voided*; 1 attempt, *cancelled*; 0 credits, 0 offer uses, 0 collected |
| 360 × 640 | Passed, both text sizes | Passed, both text sizes | The same |

### On to the legitimate end

At 411 × 914. The same losses, but the customer then scans and confirms. The QR was read from the emulator's picture; the customer's requests were played by the API.

| | EN | AR |
|---|---|---|
| Purchase | 1 purchase, *claimed*; 1 credit; 0 offer uses | The same |
| Reward | 1 attempt, *confirmed*; 1 collected | The same |

After the scan the app says so and offers *Done*; it does not wait for the customer's claim. That rule is older than this decision. The credit was read in the database.

The older journey [navigation-p65.yaml](../../../../apps/mobile/e2e/phase06/navigation-p65.yaml) (Back on every inner screen): passed.

## What failed on the way

| What failed | Cause | Outcome |
|---|---|---|
| Existing tests that left a purchase while its answer was missing | They described the old behaviour | Staged again; what they check about late answers is unchanged |
| Several new tests | The stand-ins refused without a status, which now counts as no answer | They answer with a status, as the real API does |
| An integration case | It used a receipt number twice; the server refused, rightly | A new number for each run |
| First emulator runs | The flow: app not started, link lost while Expo Go opened, Android's keyboard key also named *Back* | Flow corrected |
| 360 × 640, Arabic, text 1.5, three times | The flow: it scrolled the wrong way, pressed *Void sale* just as the QR arrived and moved it, then missed a time wrapped in direction marks | Flow corrected; that run and an English one repeated with it, both passed |
| Completion runs, three times | The script: it waited for the customer's claim on the cashier's screen, and used a customer whose reward was already collected or under review | Corrected and repeated |
| Older journey, twice | Once the same used-up reward. Once its step *hide keyboard* acted as a second Back: the code field is now locked while a code is checked, as in the purchase form, so the keyboard is already closed | Step removed; passed on a fresh database. After a refused code the cashier taps the field again to correct it |

## Not checked

- iPhone, iOS simulator, physical Android phones, an installed build.
- A second real phone scanning with its camera.
- Android ending the app during an unanswered request: a known [limit](README.md#limits).
- Screen readers by ear. Names and states are tested as the system receives them.
- Jest still warns that a worker did not exit by itself, as before.
