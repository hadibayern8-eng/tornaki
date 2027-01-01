# Reports, notices and their data

What the server stores, what it tells the customer, and where each notice should lead. Back to the [record](README.md).

**Four different things.** *Notices in the app*, the subject of C7: facts about the customer's own purchases, rewards and reports. *Push* on the locked phone: no provider exists. *Messages from shops*: marketing, with its own consent (C5). *Campaigns*: a later stage. Only the first exists today.

## 1. The kinds of notice

Seen with the real local server, unless marked. **Of eleven kinds, three open something.**

| What happened | Kind sent | What it says | True? | Opens | Should open |
|---|---|---|---|---|---|
| A reward was earned | `reward_ready` | A reward is ready to collect. | Yes | **Its reward** | Its reward |
| A paused reward can be collected again | `reward_resumed` | A paused reward is collectable again. | Yes | **Its reward** | Its reward |
| A report was upheld and the reward is available | `pickup_available` | Your reward is available for pickup until … | Yes | **Its reward** | Its reward |
| Part of a purchase was returned | `return_recorded` | A return was recorded on one of your purchases. | Yes | Nothing | The return |
| The whole purchase was returned | `return_recorded` | The same | Yes, not complete | Nothing | The return |
| **A purchase was corrected** | `return_recorded` | The same | **No** (F01) | Nothing | The correction |
| **A return was corrected** | `return_recorded` | The same | **No** (F01) | Nothing | The corrected return |
| A return paused a reward | `reward_paused` | A reward was paused after a return. | Yes | Nothing | Its reward |
| **A correction paused a reward** | `reward_paused` | The same | **No** (F04) | Nothing | Its reward |
| The shop closed the review of a returned item | `review_resolved` | The shop recorded the outcome of a return review. | Yes | Nothing | Its reward |
| **The shop closed the question about a handover** | `review_resolved` | The same | **No** (F05) | Nothing | Its reward |
| A cashier reported a handover | `handover_reported` | A cashier reported handing you a reward. Please confirm whether you received it. | Yes | **Nothing** | Its reward, where the question stands |
| The shop answered a report | `complaint_response` | The shop responded to your report. | Yes | Nothing | The report |
| Support has the report: 24 hours passed, or the subscription ended | `complaint_escalated` | Your report is now with Tornaki support. | Yes | Nothing | The report |
| The shop rejected a report | `complaint_rejected` | Your report was rejected. You can still escalate it. | Until the period ends | Nothing | The report |
| **Support rejected a report** | `complaint_rejected` | The same | **No, it is final** (F02) | Nothing | The report |
| The customer asked for deletion (code only) | `deletion_received` | We received your account deletion request. | Yes | Nothing | The request |

- A return that pauses a reward makes **two** notices: one for the change, one for the reward. With several rewards there is one for each, and each carries its own reward.
- *Your report was upheld* has a text, but is never sent; `pickup_available` takes its place.
- The Arabic says the same in every case, also where the English is wrong: «سُجّل إرجاع على إحدى عمليات شرائك.» for a correction too.
- When the customer escalates, no notice is sent. They did it themselves.

## 2. What can be returned

| Needed | In the answer today | Stored | Migration |
|---|---|---|---|
| Kind, time, reward, report and its reference, name of the program, its zone | **Yes** | Yes | No |
| Which change; return, correction or corrected return; part or whole | No | **Yes**: `customer_notices.change_id`, `purchase_changes` | No |
| The purchase of the change, needed to open it | No | **Yes**: sale or receipt after an outage | No |
| Shop of a change, and its zone | No | **Yes** | No |
| Whether a review was about a return or a handover | No | **Yes**: `reward_cases.kind` | No |
| Who rejected a report | In the report, not in the notice | Yes | No |
| Whether a pause came from a return or a correction | No | Not with the notice; only by way of the ledger | No |
| **Read or unread** | No | **No** | **Yes**, if for the account |

All of it also holds for notices that exist already: none has to be written again.

## 3. The addresses

| Address | For | State |
|---|---|---|
| `GET /v1/me/notices` | The list, newest first, 20 to 50 a page | Enough for rewards and reports. **Not enough for changes** |
| `GET /v1/me/history/purchases/{kind}/{id}` | The page of a change, from C6 | Enough |
| `GET /v1/me/rewards/{id}` | The reward, with the question about a handover | Enough |
| `GET /v1/me/complaints`, `…/{id}` | Reports; the list carries reward, shop, date and state | Enough |
| `POST /v1/me/rewards/{id}/complaints` | A new report: shop and up to 1,000 characters | Enough |
| `POST /v1/me/complaints/{id}/escalation` | To support | Enough |
| `GET /v1/me/deletion-request` | The deletion request | Enough |

## 4. Fourteen questions

| | Question | Answer |
|---|---|---|
| 1 | Which addresses exist? | The seven above |
| 2 | Which fields does the app already receive? | For notices also the program's name and the reference of the report: **sent, not shown**. For the list of reports also reward, shop and dates: **sent, not shown** |
| 3 | What is stored but not returned? | Part 2, rows two to five |
| 4 | What is truly missing? | Read or unread. The cause of a pause is not stored with its notice |
| 5 | Pages of the list? | By place and time, without gaps or repeats (tests of the server). The app's handling of a refused place is weak (F07) |
| 6 | Read and unread? | **Nowhere**: not in the database, the answer or the app |
| 7 | Is a reliable mark for new notices possible? | For the account: yes, with one stored time for each customer and so a small migration. On one phone only: without the server, but wrong on a second phone. [C7-D08](owner-decisions.md#c7-d08) |
| 8 | Is the history of a report complete? | Yes: filing, answers, escalation, takeover, decisions, collection. Internal notes of support are not shown to the customer |
| 9 | Does a notice know its origin? | Yes, always: reward, report, change, review or deletion request |
| 10 | Can a report be sent twice? | No. The same attempt has one key; a second report for a reward gives back the first. Seen: the same number, **and the second text is not kept** (R03) |
| 11 | Result unknown? | Held and sent again unchanged, tested. Lost when the app is closed (R01); a new attempt then finds the first report |
| 12 | Another account, late answers? | Cleared and dropped; tested |
| 13 | Another customer's report? | Refused like one that does not exist. Seen: 404 |
| 14 | Do notices depend on consent for marketing or on the phone's permission? | **No.** The worker does not ask for either, as the [rules](../../../product/notifications.md) demand. Nor does a report change balance, reward or purchase; only upholding it extends the time to collect |
