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
- **Refreshing** reads from the newest notice until it meets those already shown; the older ones stay. If it fails, nothing changes but a warning.
- Nothing depends on *Messages from shops* or on the phone's permission for notifications.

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
