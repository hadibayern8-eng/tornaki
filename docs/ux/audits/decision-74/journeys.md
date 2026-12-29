# Journeys and words

How each case would run. **PROPOSED AND NOT AUTHORIZED.** Back to the [record](README.md).

Pages: **D** *Delete account*, **V** *Verify it's you*, **S** *Submit deletion request?*, **R** *Request received*.

## 1. Eighteen cases

In every case only *Submit request* on **S** sends anything, and the server decides about time, method and request.

| # | At the start | Pages | The customer | The server | Result | If it fails |
|---|---|---|---|---|---|---|
| 1 | Signed in less than ten minutes ago | D, S, R | *Continue*, *Submit request* | Sign-in is recent; records | Receipt | Too old by then: case 17 |
| 2 | Signed in longer ago | D, V, S, R | *Verify identity*, confirms, *Submit request* | Checks the proof, uses it up, records | Receipt | V again |
| 3 | Only WhatsApp | D, V, S, R | Asks for a code, enters it | Sends it to the linked number | As 2 | Another code after 60 seconds |
| 4 | Only Google | D, V, S, R | *Confirm with Google* | The Google account must be the linked one | As 2 | Try again |
| 5 | Only Apple | D, V, S, R | *Confirm with Apple* | The same rule | As 2 | Try again |
| 6 | Only Facebook | D, V, S, R | *Confirm with Facebook* | The same rule | As 2 | Try again |
| 7 | Several methods | D, V, S, R | Chooses one; that of this sign-in stands first | Any linked method counts ([C42-D03](owner-decisions.md#c42-d03)) | As 2 | Another method |
| 8 | Signs in with Google, has a contact number | D, V, S, R | Sees Google only | Never sends a code to the contact number | As 4 | As 4 |
| 9 | On V | V, D | *Cancel*, Back, or cancels at the provider | Nothing | *No request has been sent* | Starts again at any time |
| 10 | On V, wrong code | V | Corrects it | Counts the attempt, five for one code | Attempts left are shown | After five, a new code |
| 11 | On V, code older than ten minutes | V | Asks for a new one | Refuses the old one | New code | Limit reached: the waiting time |
| 12 | Connection lost while confirming | V | *Try again* | May have accepted the code already | The app reads the status: a proof that stands leads to S | Stays on V |
| 13 | Recorded, answer lost | S, R | Nothing, or *Check request* | Shows the recorded request | Receipt | Status unreadable: the doubt stays, nothing is sent |
| 14 | A request exists | R | Opens *Delete account* | Shows it | Receipt at once, no proof asked | *Try again* reads |
| 15 | Confirmed on the phone, goes on elsewhere | V there | Confirms again there | A proof counts for one session; one request for the account | Both show the same receipt | — |
| 16 | Signs out while confirming | — | Signs in again | The session, its codes and its proof are gone | Nothing sent | Starts again |
| 17 | Ten minutes end between S and the press | S, V, S, R | Confirms again, presses again | Refuses; nothing recorded | Receipt | — |
| 18 | Rewards, reports or outage claims pending | D shows them | Goes on, or cancels | Stores the numbers, blocks nothing | They stay usable | — |

Another customer who signs in on the same phone sees nothing of the first.

## 2. Words

Proposed for [C42-D04](owner-decisions.md#c42-d04). They never say that data was deleted or that processing has begun.

| Place | English | Arabic |
|---|---|---|
| D, title | Delete account | حذف الحساب |
| D, text | Today's two paragraphs, unchanged | Unchanged |
| D, pending | You still have 2 rewards to collect and 1 open report. | لديك مكافأتان للاستلام وبلاغ واحد مفتوح. |
| D, buttons | Continue · Verify identity · Cancel | متابعة · تأكيد الهوية · إلغاء |
| V, title | Verify it's you | تحقّق من هويتك |
| V, text | Confirm with a sign-in method of this account. No request has been sent. | أكّد بإحدى طرق الدخول المرتبطة بهذا الحساب. لم يُرسل أي طلب. |
| V, choices | Send a WhatsApp code to {number} · Confirm with Google | أرسل رمز واتساب إلى {number} · أكّد عبر Google |
| V, button | Verify and continue | تحقّق وتابع |
| V, other account | This sign-in does not belong to this account. Nothing has changed. | طريقة الدخول هذه لا تخصّ هذا الحساب. لم يتغيّر شيء. |
| V, cancelled | Not confirmed. No request has been sent. | لم يتم التأكيد. لم يُرسل أي طلب. |
| V, after 17 | Your confirmation has expired. Please confirm again. No request has been recorded. | انتهت صلاحية التأكيد. أكّد هويتك من جديد. لم يُسجَّل أي طلب. |
| S, title | Submit deletion request? | إرسال طلب الحذف؟ |
| S, text | We will record your request to delete your account. Nothing is deleted now. | سنسجّل طلبك لحذف حسابك. لا يُحذف شيء الآن. |
| S, buttons | Submit request · Cancel | إرسال الطلب · إلغاء |
| S, answer lost | We could not confirm whether your request was recorded. Checking does not send anything. | لم نتمكّن من التأكد من تسجيل طلبك. التحقّق لا يرسل أي شيء. |
| S, then | Check request | تحقّق من الطلب |
| R, title | Request received | استلمنا طلبك |
| R, text | We have recorded your request. Nothing has been deleted yet, and no date has been set. | سجّلنا طلبك. لم يُحذف شيء بعد، ولم يُحدَّد أي موعد. |
| R, card | {reference} · {date} | {reference} · {date} |
| R, button | Back to Profile | العودة إلى حسابي |

*No request has been recorded* is said only after the status was read and shows none. Wrong, expired and locked codes and waiting times use the words of Stage C3, with hours and minutes for long waits. A native speaker should read the Arabic before it is approved.
