# Structure and server of Stage C7.1

Back to the [record](README.md). The contract is in [data and API](../../../architecture/data-api.md), the ways back in [mobile navigation](../../../architecture/mobile-navigation.md#every-screen).

## 1. The app

| Part | Responsibility |
|---|---|
| [`notices/notices-flow.ts`](../../../../apps/mobile/src/notices/notices-flow.ts) | The only owner of the list |
| [`paged-list.ts`](../../../../apps/mobile/src/paged-list.ts) | Reads a list page by page: keeps what is shown, marks it as old, ends at a refused or repeated place, drops late answers. Made so that C7.2 can use it for the reports |
| [`notices/notice-text.ts`](../../../../apps/mobile/src/notices/notice-text.ts) | Words, symbol and lines of a row |
| [`notices/NoticesScreen.tsx`](../../../../apps/mobile/src/notices/NoticesScreen.tsx) | Shows and asks. Replaces `src/NoticesScreen.tsx` |
| [`packages/domain/src/notices/`](../../../../packages/domain/src/notices/answers.ts) | Checks the answer; [`target.ts`](../../../../packages/domain/src/notices/target.ts) alone says what a notice opens |
| [`customer-flow.ts`](../../../../apps/mobile/src/customer-flow.ts) | Opens the record and knows where Back leads. The notices' own state was taken out |
| [`history/history-flow.ts`](../../../../apps/mobile/src/history/history-flow.ts) | Can open one change without the list. All protections of decisions 82 to 82C apply |
| [`deletion/ReceiptPage.tsx`](../../../../apps/mobile/src/deletion/ReceiptPage.tsx) | The accepted page of the request received, for reading only |

- **Late answers** of another page, visit or person change nothing. Signing out and an ended session clear the notices.
- **A second tap** while a record opens does nothing.
- Nothing depends on *Messages from shops* or on the phone's permission for notifications.

### What a refresh keeps

Clarified by [decision 84A](decision-84a.md); the behavior is that of decision 84. A refresh reads 20 notices from the newest, then 50 at a time.

| Case | What is shown afterwards |
|---|---|
| A page ends with a notice already shown | The new ones on top, **all older loaded ones below**, and the place to continue as before |
| So many are new that as many were read as were shown, without such a page | **The newer ones instead of the earlier ones,** at least as many as before when the server has them. The earlier ones are not in the app's list any more, but on the server: *Show more* reads them again |
| The server has no more | Exactly what it sent |
| The place in the list had been given up (refused or circular) | The list read anew from the newest; older ones by *Show more* |
| The refresh fails, also halfway | What was shown, its order and its place, under a warning. *Try again* starts from the newest. Only an ended session clears the list |

**The bound:** at most four pages, or one more than the loaded notices fill at 50 a page. Coming back from a record does not refresh by itself, unless the list is out of date.

## 2. The server

`GET /v1/me/notices` returns two more fields, `shop` and `change`, and for a change the shop's `timeZone`. Everything else is as before. The fields come from the change that was always stored with the notice, so **older notices are right too**.

| Question | Answer |
|---|---|
| Whose data? | Only the customer's. The change is joined by its customer as well; tested with another customer |
| What is never sent? | Staff, refund numbers, money given back, internal reasons |
| Queries | One for a page, two with a place in the list, whatever its size (1, 20 and 50 tested) |
| Speed | Before the last improvement of the query, 5.5 to 7.5 ms on this computer with 3,000 notices of one customer among 6,000. Not measured again after it; the plan is tested instead: no full read of the notices, changes or change lines |
| Writes, migration, new address | None |
| Website and older apps | Ignore the new fields |
| New app, older server | Works; a change is named neutrally and opens nothing |

**Order of deployment:** the API, then the app.

## 3. Not changed

Stored notices and their kinds, the worker, sending, consent, providers, packages from outside, native settings, workflows, the testing policy, the website and the cashier's pages.
