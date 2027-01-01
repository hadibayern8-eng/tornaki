# Decision 82B · Movements, rewards and times that agree

The last corrections of Stage C6 before its verification, after the independent review of `28f491a`. Back to the [record of decision 82](README.md).

**State (January 1, 2027):** C6-05 and C6-R10 are **accepted for development by [decision 82C](decision-82c.md)**, and Stage C6 as a whole by [decision 83](../decision-83/README.md). The implementation of C7, C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

## 1. What the owner approved

For development only. This is not the acceptance of C6.

- The four corrections of [decision 82A](decision-82a.md), C6-01 to C6-04, its count of eleven states held by automated tests alone, and its three Maestro journeys.
- Texts 75 and 76 in both languages. With them **all [76 texts](words.md)** and the [eleven visual differences](astra.md#approved-by-decision-82a) are approved. The Arabic still needs a native reader, and the app real devices, before a pilot.

## 2. C6-05 · A change that contradicts itself

**Confirmed, medium.** All three scenarios of the review were accepted on `28f491a`. The ledger was never wrong: our server cannot produce these answers, but the app would have believed them.

| Scenario | The app would have said |
|---|---|
| A. A return of one item that raises the count from 3 to 4 and the balance from 10 to 11 | The balance rose, and the purchase now counts for more |
| B. A return that lowers the balance, with the effect *resumed* | *Your reward became available again* |
| C. *Review opened* without the review | Nothing about the review. **It contradicts the server:** the effect and its review are written in one transaction, and a review is never deleted |

**Cause.** The check compared the numbers of a line with each other, but neither with the kind of the change nor with what happened to the reward.

**Now refused as a whole,** in [`answers.ts`](../../../../packages/domain/src/history/answers.ts). What was known stays, with *Try again*, as before. Nothing is worked out or repaired in the app.

| Rule | What guarantees it |
|---|---|
| A return never adds credit. A full return leaves none, except in an ended program | `applyReturn`, `applyFullReturn` in [`returns.ts`](../../../../packages/domain/src/rewards/returns.ts): more returned is less remaining, and no rule earns more from less |
| More bought never lowers the credit, less bought never raises it; for a corrected return the other way round. **Either may leave it unchanged** | `applyCorrection`, `applyReturnCorrection`; minimum spend and whole units |
| A purchase is not corrected in an ended program. Its returns are still recorded, and move nothing | `recordCorrection` in [`returns.service.ts`](../../../../apps/api/src/returns/returns.service.ts) |
| *Resumed* needs an increase that reaches the threshold. *Honored*, *paused* and *review opened* need a decrease that ends below it | `#applyLine` in the same file |
| *Honored* and *paused* follow the program's own policy; *resumed* needs the one that pauses | `applyReturnPolicy` in [`reward-state.ts`](../../../../apps/api/src/loyalty/reward-state.ts); threshold and policy never change after publication (`programs_published_guard`, migration 0006) |
| An effect names its reward, *none* names none, and all changes of a program name the same one | `program_rewards_once_key` (0006); rewards are never deleted (0013) |
| A review stands with *review opened* and with nothing else. Open: no outcome, reason or time. Closed: all three, not before its change | `reward_cases_change_idx`, `reward_cases_resolved_check` (0013, 0014); `resolve` in [`cases.service.ts`](../../../../apps/api/src/rewards/cases.service.ts) |

**Still accepted, and tested:** changes that move nothing, ended programs, balances below zero, balances that were not recorded, terms that can no longer be read, rewards earned by another purchase, open and closed reviews, and a review outcome this app does not know yet.

**Not judged, on purpose:** whether the credit is the exact result of the program's rule, and the order of effects across several changes. The first would repeat the server's arithmetic in the app; the second depends on other purchases that this answer does not contain.

## 3. C6-R10 · The 60 seconds

**Not justified, and removed.** Decision 82A let a payment or cancellation be dated up to 60 seconds before the claim. The reason it gave was wrong.

| Question | Answer |
|---|---|
| Can a payment confirmation be dated before its claim? | **No**, within the limit below |
| Can a cancellation? | **No**, for the same reason. One that comes before the claim ends the sale, and the claim is then refused: there is no record to show |
| Does `expectedVersion` prevent both? | **Yes**, for every caller that sends a version it was given |
| What were the 60 seconds? | An arbitrary tolerance. No setting or constraint contains them: `statement_timeout` is 15 seconds for each *statement* ([`pool.ts`](../../../../packages/db/src/pool.ts)), and nothing limits a whole transaction |
| Could the old rule refuse a real purchase? | No real case was found |
| Could it accept an impossible one? | **Yes**, every time up to 60 seconds before the claim |

**Why the order is certain**

1. The claim reads its clock, then locks the sale, writes that time and raises the sale's version, all in one commit ([`claims.service.ts`](../../../../apps/api/src/checkout/claims.service.ts)).
2. Payment and cancellation also read their clock before the lock. That is what 82A relied on. But each must name the sale's current version after the lock, or it is refused with 409 (`beginSaleCommand` in [`sale-command.ts`](../../../../apps/api/src/checkout/sale-command.ts)).
3. That version does not exist before the claim's commit. A command that was already waiting names an older one and is refused. One that is accepted was sent after the commit, so its clock was read later.

The app sends only the version the server gave it ([`checkout-flow.ts`](../../../../apps/mobile/src/checkout-flow.ts)). The existing test *approval racing finish-without-offer* ([`checkout-races.int.test.ts`](../../../../apps/api/test/checkout-races.int.test.ts)) shows the refusal of a waiting command, so no new PostgreSQL test was needed.

**The rule now:** a payment or a cancellation is never dated before the claim; the same millisecond is accepted. The claim is never before the purchase, so neither is anything after it.

**Limit.** The order is that of one clock. No database constraint holds it, and a caller that guessed the next version would escape it. At launch there is one server. Before the Growth stage runs several ([stages](../../../operations/deployment-and-recovery.md)), their clocks must be known to agree; the older rules, such as a return after its payment, rest on the same condition. This needs no decision now.

## 4. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). The same cases ran on the unchanged source of `28f491a` and after the correction.

| | `28f491a` | Now |
|---|---|---|
| C6-05: 30 contradictions | Accepted, all 30 | Refused |
| C6-R10: 1, 400, 59,999 and 60,000 ms before the claim | Accepted, all 4 | Refused |
| 60,001 ms before the claim | Refused | Refused |
| The same moment, and 1 ms after it | Accepted | Accepted |
| Legitimate changes, effects and reviews | Accepted | Accepted |
| Every result of the domain's own arithmetic, for stamps, visits and spend across their thresholds | Accepted | Accepted |

| Check | Result |
|---|---|
| Unit: answers, flow, texts | 256 passed |
| Component: the history | 18 passed |
| Types, lint, format, documentation links | Successful |

**Existing tests that changed**

- One expectation of 82A was wrong and is replaced by the exact boundaries: that a payment 400 ms before the claim is kept.
- Test data the server cannot produce was completed; no assertion about it changed. A corrected return had the wrong sign, effects and reviews lacked their reward, and a reward was paused under terms that never pause.

**Not run on this computer:** complete suites, PostgreSQL, browser, emulator, Maestro, builds and Docker. No page or text changed, so there is no new picture. The PostgreSQL test of the history puts the real answers of the server through these checks; it runs on GitHub with the full regression, whose result is reported to the owner.

## 5. For the owner

Is Stage C6 accepted for development, after independent verification? Nothing else is open.
