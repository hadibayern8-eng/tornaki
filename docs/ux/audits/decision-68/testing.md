# Testing

Run on December 27, 2026 on a Windows computer with temporary PostgreSQL 17 databases. The full suites also run in CI on the pushed commit; that result is reported to the owner.

## Automated

| Check | Result |
|---|---|
| All unit tests | 3,491 passed |
| All mobile component tests | 289 passed, 14 files; [one test is slow under load](#one-test-is-slow-under-load) |
| Real API and PostgreSQL: program and reward pages, collection, integrity, wallet privacy | 43 passed, 4 files |
| The app's own flows against the real API and PostgreSQL | 90 passed, 6 files |
| Races, queues and history of returns and rewards | 23, and 38 with wallet privacy, passed |
| Website: rewards, collection, returns, QR links, sessions, in a browser | 45 passed, 15 skipped by design: each journey belongs to one screen size |
| Type check, lint of every tracked file, format, builds | Clean |

| Case | Where |
|---|---|
| A code through every failed read, every state the server can name, every refusal, its end, an earlier deadline, Back, other pages, another reward, another account | `apps/mobile/test/reward-page.test.ts` |
| Each of the nine states and the states around them, in both languages; honored and paused only when true; *Completed* without a count | `apps/mobile/test/component/rewards.test.tsx` |
| A notice: which ones open, a missing or foreign identifier, someone else's reward, a late answer, Back without a request | Both |
| The five new facts: whole, each one missing (an older API), malformed, contradictory | `packages/domain/test/program-detail.test.ts` |
| The API's real answers pass that check; the number of queries did not grow | `apps/api/test/program-detail.int.test.ts` |

### Existing tests that changed

No test was removed and no assertion weakened.

| Test | Change | Why |
|---|---|---|
| `response-consistency.int.test.ts` | Holds one status answer until the uncertain state was looked at | [Q67-02](README.md#6-the-corrected-test-q67-02) |
| Mobile component tests about rewards | Look for the new texts, such as *Show pickup code* for *Show my collection code* | Texts after Astra |
| `customer*.yaml`, `navigation-p65.yaml` (emulator journeys) | The same | The same |
| `customer.yaml`, `customer-handover-ar.yaml`, `customer-pause-review-p52-ar.yaml`, `signin.yaml` | Pick the control of the page in front; recognise the wallet by its tab, not its title | Since decision 66 pages underneath stay mounted and the wallet returns to where it was left. The journeys had not followed |
| `customer-operations-p53.yaml` | After a report is filed, expects *Your report* and no *Report refusal* | The reward page now knows about the report at once |
| `customer-handover-p53-ar.yaml` | The lost answer is a cut-off one instead of a reset connection | After a reset, Android's HTTP client sent the same request again by itself, so the answer was not lost |

### Failures on the way

| Found | Correction |
|---|---|
| Ending a session changed the screen once more when no code was shown | The code is dropped only when there is one |
| A test gave two rewards one program; the app refused it rightly | The test's data |
| A type error in a new test, seen only by the full type check | The test's type |
| On Android the code stood about 8 dp to the side, because Android already centres spaced letters | The extra space is now for iOS only |
| The expired page was named after *Past programs* and loading spoke of programs | Own texts |
| While an unanswered request for a new code was sent again, the warning on the old code left too early | It stays until a definite answer (`dbe9b5b`), with a test |

### One test is slow under load

`CustomerHome.test.tsx`, *notices: Try again reads them again…*, went past its limit of 5 seconds in 2 of 13 full runs, both with two full suites at the same time. One more run, beside the emulator, had a single failure whose name was not kept; it is probably the same. Alone it takes 1.1 seconds. The other 10 runs passed. The limit was not raised and the test was not changed. Whether it was as slow before C2 was not measured.

## On the emulator

The real app in Expo Go, the real local API, a temporary database with synthetic people. The emulator was started read-only. Pictures: [visual comparison](visual-comparison.md).

| Seen | Result |
|---|---|
| Every state, in English and Arabic, at 411 and 360 dp and at 1.5 times the text size | Whole, readable, right to left in Arabic |
| The code without a connection, then with a server fault, then *Try again* | The same code throughout; the warning appears and leaves |
| Terms and shops opened over the code, then Back | The same code; no new one asked for |
| The reward paused by the server while its code is shown | The code goes, the paused page takes its place |
| The code reaches its end while shown | The code goes on its own |
| A new code asked for, its answer lost, then *Try again* | The same request again; the page says a code was issued that cannot be shown |
| Language changed while the code is shown, 8 times | The same page in the other language every time |

### Journeys (Maestro)

| Journey | Result |
|---|---|
| `customer` · wallet, reward, code, Arabic, history, deletion request | Passed |
| `customer-handover-ar` · *not received*, then a report of a refusal | Passed |
| `customer-recovery-p52` · slow code, failed notices | Passed |
| `customer-pause-review-p52-ar` · paused reward, the current handover question | Passed |
| `customer-operations-p53` · cut-off code answer, held report, long history | Passed |
| `customer-handover-p53-ar` · handover answer held through the background | Passed |
| `customer-complaints-p54`, `customer-complaints-p54-ar` | Passed |
| `navigation-p65` · Back from every inner page, customer and till | Passed |

The first round passed 3 of the 9. The other 6 stopped on expectations of the journeys that no longer fitted, listed [above](#existing-tests-that-changed); no fault of the app was among them. In one of them Expo Go also restarted while a report was being typed; the cause was not found and it did not happen again. After the corrections all 9 passed.

## Not verified

- iPhone and iOS simulator, physical phones, screen readers on a device (deferred by the owner).
- A real camera, and the way from the phone's camera to the website. Nothing here simulates it.
- An installed build: Expo Go was used.
- A clock on the phone that is wrong by minutes: covered by tests of the measured difference, not on the emulator.
- Independent verification: outstanding.
