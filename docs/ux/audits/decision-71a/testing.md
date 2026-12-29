# Testing

Run on December 28 and 29, 2026 on a Windows computer with temporary PostgreSQL 16 databases (the project uses 17, which CI runs). The CI result of the pushed commit is reported to the owner.

## Automated

| Check | Result |
|---|---|
| All unit tests | 4,826 passed, 90 files, with this record's own index |
| All mobile component tests | 386 passed, 16 suites |
| All integration tests, real API and PostgreSQL | 761 in 62 files, in three parts with a database each: 760 passed, 1 failed by chance, then passed twice alone ([below](#one-test-that-fails-by-chance)) |
| Type check, lint, format | Clean |
| Production bundle of the app, Android | Built: 2.82 MB, 33 KB (1.2 %) more than before, mostly the names. The web builds as before |

### New tests

| What | Where |
|---|---|
| **Storage that refuses silently**, 22 situations over a restart, with the app's real `session.ts`. **11 fail on `bceefba`** | `credential-durability.test.ts`, with the model of the native module in `support/android-phone.ts` |
| Every country has a code, an example that is read as its own, and owners for shared codes | `packages/domain/test/phone-countries.test.ts` |
| Names in both languages for every country, their order, every way to search | `country-search.test.ts` |
| Number shown is the number sent; a change of country sends nothing | `resend.test.ts`, `sign-in-resend.int.test.ts` |
| List, one tap, Back, nothing found, outline that moves nothing | `component/first-screens.test.tsx` |

### Tests that changed

Tests of the three choices of decision 70 now test the list that replaces them. Two tests carry the new words of the sign-out that is not complete. `sign-in-resend.int.test.ts` empties the counters of the hourly limit between its cases, in the test database only: with the added cases its one address reached the server's limit. No check was removed without a successor, no time limit raised.

### One test that fails by chance

`phase05-queues.int.test.ts` (*every open and resolved case of a shop is reached once*) spreads 1,100 rows over four groups by random identifiers and expects at least 250 in each. The average is 275 with a spread of about 8, so about one run in several hundred has too few. It got 248 once. It has nothing to do with this work and was **not changed**; a fixed order in `support/volume.ts` would end it. *Done by [decision 71B](../decision-71b/README.md#6-the-unreliable-test-q71a-01).*

## Android's disk, really refused

On the emulator, as root, the folder of the app's settings files was made read-only while the app ran, and writable again before the restart. The server's row was read beside the page. No stored value was read or copied.

| Situation | Decision 71 (`bceefba`) | Now |
|---|---|---|
| Sign-in refused | Wallet shown. Restart: signed out, session **still open** on the server | Recovery page. Restart: signed out, session **ended** |
| Refresh refused | Went on. Restart: signed out, the server recorded a **reused token** | Ended at once on the recovery page. The server recorded the deliberate replay |
| Sign-out refused, server answers | — | *Not complete*. Restart: *Sign in again* |
| Sign-out refused, server answers 503 | — | *Not complete*. **Restart: signed in again, the known limit** |
| The same, disk works again, *Try again* | — | Signed out. Restart: signed out |
| App stopped 0.3 seconds after *Sign out*, answer delayed | — | Restart: signed out |
| Nothing refused | — | Session kept over a restart; signed out stays signed out |

**Simulated, in tests only:** one single refused write, a refused marker with a later success, a refusal inside another operation, two accounts, a closure between two exact steps, an error of the Keystore. **Not produced:** loss of power, a lost Keystore key.

## Maestro

On the emulator, in Expo Go, with the real local API, a temporary database, the fake providers and synthetic people.

| Journey | Language | Result |
|---|---|---|
| **`phase06/entry-p71a`**, new: search by name and code, nothing found, Back, Saudi Arabia, Canada, a shared code, a number with its own code, code page; a session kept over a restart, and gone after sign-out and a restart | English | Passed |
| **`phase06/entry-p71a-ar`**, new: the same up to the code page; Arabic kept over a restart | Arabic | Passed |
| `phase06/entry-p71`: country, incomplete number, wrong code, Back. Its step for the country now uses the search | English | Passed |
| `smoke` | Both | Passed |
| `phase05/customer-recovery-p52`: lost and late answers in the signed-in area | English | Passed |
| `phase06/navigation-p65`: customer, every Back, sign-out, a checkout by staff | English | Passed |

The other journeys only pass through the unchanged provider buttons and were not run again.

**Failed on the way, by mistakes in the new flows, not in the app:** Maestro ignores capital letters, so `Canada.*` met the typed word *canada* in the search field; now the flow searches by `CA`. *Hide keyboard* with no keyboard open is a real Back, which left the app; removed. After a failed Arabic run the app stayed in Arabic and the next English flow waited in vain; it was run again in English. No check was weakened.

## By script on the emulator

Every state of the [pictures](visual-comparison.md) in English and Arabic at 360 and 411 dp with text 1.0 and 1.5. The pasted number went through Android's own clipboard. The minute before *Resend code* was really waited, four times. The end of the expired code was moved in the temporary database; the answer is the server's.

**Not observed:** iPhone, a physical phone, an installed build, real providers, real WhatsApp, a phone without flag characters, a screen reader.
