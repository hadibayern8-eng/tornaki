# Decision 82C · Every reward opens from its own program

The last two findings of the independent review of Stage C6, made on `304e197`. Back to the [record of decision 82](README.md).

**State (January 1, 2027):** C6-06, C6-07 and the visual difference 12 are **accepted for development by [decision 83](../decision-83/README.md), which closes Stage C6** at `5f6baba`. The implementation of C7, C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

The corrections of [decision 82B](decision-82b.md), C6-05 and C6-R10, are **accepted for development** at `304e197`. This is not the acceptance of C6.

## 1. C6-06 · One change, several rewards

**Confirmed, medium. It happens with ordinary use.** A purchase can count in several programs, and a return or correction treats each program by itself (`#applyLine` in [`returns.service.ts`](../../../../apps/api/src/returns/returns.service.ts)). One change can therefore touch several rewards, each in its own way.

**Seen with the real server.** One purchase completed three cards. Two rewards were collected, then one item of each card was returned, and a manager closed one of the two reviews. On `304e197`:

| Program, in the order of the answer | What the return did |
|---|---|
| Harbor tea card | Review, closed |
| Harbor muffin card | Review, **open** |
| Harbor scone card | Reward paused |

The title was *Collected reward in review*, which is about the muffin. The only button, *Review reward*, [opened the tea](evidence/comparisons/several-rewards.png). The server orders the programs by their random number, so the same case could open any of the three. In the app's test, turning two programs around changed the reward that opened.

**Cause.** The page took the first reward it found; the title looks at all of them.

**Now,** in [`ChangeScreen.tsx`](../../../../apps/mobile/src/history/ChangeScreen.tsx):

| Rewards touched | The page |
|---|---|
| None | No way to a reward, as before |
| One | *Review reward* below, in the same words and place as before |
| **Several** | *Review reward* in the field of **each** program it concerns, under what happened there. None below. *Your history* is then the only button there |

- Each one opens exactly the reward of its program. The order of the programs has no influence, and no reward is preferred, not even one in review.
- A program whose reward was not touched has no such action.
- A screen reader hears the program too: *Review reward, Harbor tea card*.
- Nothing is asked of the server to find this out. Back returns to the same change, and from there to the purchase or the list as they were left. A late answer about the first reward does not replace the second.
- The rule is the same for returns, full returns, corrections and corrected returns.

## 2. C6-07 · One reward, two programs

**Confirmed, low.** An answer in which two programs name the same reward was accepted. Our server cannot give it.

| What guarantees it | Where |
|---|---|
| A reward has exactly one program, always | `program_rewards.program_id`, never empty (migration 0006) |
| What a purchase earned is the reward of that program and customer | `ledger_operations_entry_guard` (0007); the claim stores the same result |
| What a change touched is looked up by program and customer | `readChanges` in [`purchase-record.ts`](../../../../apps/api/src/wallet/purchase-record.ts) |

**Cause.** Decision 82B compared the rewards *within* a program, never between programs.

**Now** one rule in [`answers.ts`](../../../../packages/domain/src/history/answers.ts), `rewardsHaveOneProgram`: within one answer, every reward belongs to one program, wherever it is named, as earned by the purchase or touched by any change. Otherwise the whole answer is refused as before: what was known stays, with *Try again*.

**Still accepted, and tested:** one reward named several times by its own program, several programs each with their own, rewards earned by another purchase, programs without a reward, and terms that can no longer be read. Nothing is compared between two purchases, and nothing is remembered.

## 3. Words and look

- **No new text.** *Review reward* · مراجعة المكافأة is text 68, approved by 82A. Read aloud, the name of the program follows it.
- **One visual difference, for the owner's review:** number 12 in [Astra and the pages as built](astra.md#approved-by-decision-83). Astra drew a change with one reward only. The action inside a field is the one already used on *Account access*.

**Pictures,** all from the Android emulator with the local server and synthetic data: [before, after, Arabic](evidence/comparisons/several-rewards.png) · [360 × 640 with text size 1.5, both languages](evidence/comparisons/several-rewards-small.png).

## 4. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). The same tests ran on the unchanged source of `304e197` and after the correction.

| | `304e197` | Now |
|---|---|---|
| C6-07: one reward under two programs, five ways | Accepted, all 5 | Refused |
| C6-07: legitimate repetitions and several rewards, five ways | Accepted | Accepted |
| C6-06: three rewards, both orders, both languages | The button opens the first | Each opens its own |
| C6-06: only the touched programs have an action | One button for two rewards | Two actions |
| One reward, and none | As designed | Unchanged |
| A late answer about the first of two rewards | Dropped | Dropped |

| Check | Result |
|---|---|
| Unit: answers, flow, texts | 267 passed |
| Component: the history, English and Arabic | 36 passed |
| PostgreSQL, own disposable container: the file of the customer's history only, with one new test | 15 passed. **Reason:** whether the server can produce C6-06 had to be shown, and every real answer in that file goes through the changed check |
| Emulator, by a script that taps each action and reads the page that opens | Three of three right in each of the four views, and Back to the same change |
| Types, lint, format, documentation links | Successful |

**Repeated:** the component file, because the first runs after the correction failed in the test data and not in the app. Three rewards had been given to one program, which the app rightly refused, and the Arabic names carry direction marks. Parts of the emulator check were repeated: the script had read a page underneath, started on a page left open, and once touched the page while it still moved. From a fresh start every action was right.

**Not run on this computer:** complete suites, browser, Maestro journeys, production builds and the Docker stack.

## 5. For the owner

1. Is the visual difference 12 approved for development?
2. Is Stage C6 accepted for development, after independent verification?

**Both answered yes by [decision 83](../decision-83/README.md).** Nothing else is open.
