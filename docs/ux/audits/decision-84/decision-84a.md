# Decision 84A · Notices that stay true, and no instruction without a way

The two findings of the independent review of Stage C7.1, made on `0b7407b`, and the owner's approvals. Back to the [record of decision 84](README.md).

**Since then:** [decision 85](../decision-85/README.md) accepts this decision and Stage C7.1 for development, and takes the recommended wording of text 13. What follows is the state before.

**State (January 1, 2027):** Implemented and tested. **Neither decision 84A nor Stage C7.1 is accepted**; both wait for the independent verification and the owner. C7.2, C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

## 1. Approved for development

- All six points of the [look](look.md).
- 21 of the 27 [texts](words.md) as they were; 10, 11, 13 and 14 with new wording; 16 and 19 with a short form.
- All of it subject to the native Arabic review before the pilot (C7-D10).

## 2. C7.1-01 · An old notice promised what may be over

**Confirmed, medium.** A notice stays in the list after its reward has expired, been collected or been paused, and four texts said that it *is* ready or *can* be collected.

**Now** they tell what happened at that time: [texts 10, 11, 13 and 14](words.md). The page of the reward alone says what holds now. The app calculates nothing and asks for nothing more.

### Open: the date in text 13

**For the owner.** *Your reward's pickup deadline was set to {date}* is built as approved, but it does not exactly describe what the server sends. `pickupUntil` is the deadline that holds **now**: the later of the program's end and the reward's own deadline, read when the list is read (business rule P05-10, `notices` in [`wallet.service.ts`](../../../../apps/api/src/wallet/wallet.service.ts)). The deadline at the time of the notice is not stored with it.

| Case | What the sentence suggests | What happened |
|---|---|---|
| The program ends later than seven days after the notice | The report set this deadline | The date is the program's end, as before the report |
| The program was extended, or a second report was upheld, after the notice | This date was set at the time of the notice | It was set later |

The date itself is always right, and is the one on the page of the reward. Only *was set to*, above the time of the notice, can mislead.

**Recommended, the smallest true alternative,** without a verb and with the same data:

| English | Arabic |
|---|---|
| Your reward’s pickup deadline: {date}. | الموعد النهائي لاستلام مكافأتك: {date}. |

## 3. C7.1-02 · *Open it* on a row that opens nothing

**Confirmed, low.** Without an identifier, a reported handover and a rejected report still said *Open it …*.

**Now** such a row has only the first sentence, no arrow and no action. Whether it opens is asked of `noticeTarget()` in [`target.ts`](../../../../packages/domain/src/notices/target.ts), the same rule that decides the arrow and the tap. Rows that open something are unchanged.

## 4. What a refresh keeps

The record said that loaded notices always stay. That was too much; the behavior is unchanged, and now described in [structure](architecture.md#what-a-refresh-keeps).

## 5. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy), in both languages.

| | `0b7407b` | Now |
|---|---|---|
| Four old notices, one with a deadline that has passed | Failed | Passed |
| Reported handover, with and without its reward | Failed | Passed |
| Rejected report, with and without the report | Failed | Passed |

The last two also check that the row without a record is no button and asks the server for nothing, and that the other opens its own record with one read. The other component tests of the notices, the customer pages that show these texts, types, lint, format and documentation links passed. The full regression runs on GitHub and is reported to the owner.

**Pictures:** none taken again, because only words changed. Those of decision 84 show the earlier wording of texts 10, 11, 13 and 14.
