# Words of Stage C7.1

**Accepted for development by [decision 85](../decision-85/words.md#the-notices), which replaces text 13** with *Your reward’s pickup deadline: {date}.* The list below is the one of decision 84A.

Every new or changed sentence of the notices, in both languages, **approved for development by [decision 84A](decision-84a.md):** 21 as they were, 10, 11, 13 and 14 with new wording, 16 and 19 with a short form (16a, 19a). Back to the [record](README.md).

- **The Arabic was not read by a native reader.** That is required before the pilot (C7-D10).
- **The website is unchanged** and keeps its own sentences (`notice.*`).
- The title *Notices*, *Recorded:*, *Show more*, *Try again*, *That is everything* and the warning about old data are accepted texts and not listed.
- `{shop}`, `{date}` and `{reference}` are filled in. Names and numbers keep their own direction.

| No. | Key | English | Arabic | Where | Origin |
|---|---|---|---|---|---|
| 1 | `notified.lead` | Times are local to each shop or program. | الأوقات بالتوقيت المحلي لكل متجر أو برنامج. | Above the list | New |
| 2 | `notified.empty.title` | No notices yet | لا إشعارات بعد | No notices | New |
| 3 | `notified.empty.body` | News about your purchases, rewards and reports will appear here. | ستظهر هنا أخبار مشترياتك ومكافآتك وبلاغاتك. | No notices | New |
| 4 | `notified.return.partial` | Part of your purchase at {shop} was returned. | أُرجع جزء من عملية شرائك في {shop}. | Row: part of a purchase returned | Direction of 83 |
| 5 | `notified.return.full` | Your purchase at {shop} was returned. | أُرجعت عملية شرائك في {shop}. | Row: whole purchase returned | Direction of 83 |
| 6 | `notified.return` | A return was recorded for your purchase at {shop}. | سُجّل إرجاع لعملية شرائك في {shop}. | Row: returned, extent not known | 84, neutral |
| 7 | `notified.correction` | Your purchase at {shop} was corrected. | صُحّحت عملية شرائك في {shop}. | Row: purchase corrected | Direction of 83 |
| 8 | `notified.return_correction` | A return at {shop} was corrected. | صُحّح إرجاع في {shop}. | Row: return corrected | Direction of 83 |
| 9 | `notified.change` | One of your purchases was changed. | تغيّرت إحدى عمليات شرائك. | Row: older server, change not named | New |
| 10 | `notified.reward_ready` | A reward became available for pickup. | أصبحت مكافأة متاحة للاستلام. | Row | 84A |
| 11 | `notified.reward_resumed` | A paused reward became available again. | أصبحت مكافأة كانت معلّقة متاحة مجددًا. | Row | 84A |
| 12 | `notified.reward_paused` | Pickup of a reward was paused. | عُلّق استلام مكافأة. | Row | **Differs from 83** |
| 13 | `notified.pickup_available` | Your reward’s pickup deadline was set to {date}. | حُدّد الموعد النهائي لاستلام مكافأتك في {date}. | Row: after a report | 84A; [open question](decision-84a.md#open-the-date-in-text-13) |
| 14 | `notified.pickup_available.any` | Your reward became available after your report. | أصبحت مكافأتك متاحة للاستلام بعد بلاغك. | The same, deadline not known | 84A |
| 15 | `notified.review_resolved` | A review of your reward was closed. | أُغلقت مراجعة مكافأتك. | Row | **Differs from 83** |
| 16 | `notified.handover_reported` | A cashier reported handing you a reward. Open it to see if your answer is still needed. | أفاد أمين صندوق بأنه سلّمك مكافأة. افتحها لمعرفة ما إذا كان جوابك لا يزال مطلوبًا. | Row that opens the reward | **New wording** |
| 16a | `notified.handover_reported.plain` | A cashier reported handing you a reward. | أفاد أمين صندوق بأنه سلّمك مكافأة. | Row that opens nothing | 84A |
| 17 | `notified.complaint_response` | The shop responded to your report. | ردّ المتجر على بلاغك. | Row | New wording |
| 18 | `notified.complaint_escalated` | Your report was sent to Tornaki support. | أُرسل بلاغك إلى دعم Tornaki. | Row | New wording |
| 19 | `notified.complaint_rejected` | Your report was rejected. Open it to see the reason. | رُفض بلاغك. افتحه لمعرفة السبب. | Row that opens the report | Direction of 83 |
| 19a | `notified.complaint_rejected.plain` | Your report was rejected. | رُفض بلاغك. | Row that opens nothing | 84A |
| 20 | `notified.report` | Report {reference} | البلاغ {reference} | Below a row | New |
| 21 | `notified.deletion_received` | We received your request to delete your account. | تلقّينا طلبك لحذف حسابك. | Row | New wording |
| 22 | `notified.other` | This version of the app cannot show this notice. | لا يستطيع هذا الإصدار من التطبيق عرض هذا الإشعار. | Row: unknown kind | New |
| 23 | `notified.phoneTime` | {date}, your phone’s time | {date}، بتوقيت هاتفك | Below a row without a zone | New |
| 24 | `notified.gone.report.title` | Report unavailable | البلاغ غير متاح | Report that is gone | New |
| 25 | `notified.gone.report.body` | This report cannot be opened. | لا يمكن فتح هذا البلاغ. | Report that is gone | New |
| 26 | `notified.gone.request.title` | Request unavailable | الطلب غير متاح | Deletion request that is gone | New |
| 27 | `notified.gone.request.body` | We found no request to delete your account. | لم نجد طلبًا لحذف حسابك. | Deletion request that is gone | New |

## Where the text differs from decision 83, or needs attention

| No. | Instead of | Why |
|---|---|---|
| 12 | *Pickup of a reward **is** paused* | An old notice stays in the list after the reward has come back. *Was* stays true |
| 15 | ***The shop** closed a review of your reward* | A review can also end by itself. Who ended it is not in the notice |
| 16 | *Please confirm whether you received it* | The question may be answered by the time the notice is opened |
| 10, 11, 13, 14 | *Is ready*, *can be collected*, *is available until …* | An old notice stays in the list after the reward has expired, been collected or been paused (84A) |
