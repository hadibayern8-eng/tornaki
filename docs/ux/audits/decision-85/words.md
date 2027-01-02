# Words of Stage C7.2

Every sentence of the pages of reports in both languages. **Approved for development by [decision 85A](decision-85a.md)**, which replaces text 9 and adds 10a. [Decision 86](../decision-86/README.md) approves 3a and adds 11a. Back to the [record](README.md).

- **Astra**: as drawn. **Earlier**: already in the app. **New**: written for decision 85. **85A**: added or replaced since. **86**: added by decision 86.
- **The Arabic was not read by a native reader.** That is required before the pilot (C7-D10).
- **The website is unchanged** and keeps its own sentences (`complaint.*`). The names of steps that both share, such as *Shop response*, are not listed.
- `{…}` is filled in. Names, numbers and references keep their own direction.

## The notices

Accepted with Stage C7.1: all 27 texts, with the short forms 16a and 19a and the form without a date. Text 13 is the last correction:

| No. | Key | English | Arabic |
|---|---|---|---|
| 13 | `notified.pickup_available` | Your reward’s pickup deadline: {date}. | الموعد النهائي لاستلام مكافأتك: {date}. |

## The reports

| No. | Key | English | Arabic | Where | Origin, English · Arabic |
|---|---|---|---|---|---|
| 1 | `report.form.title` | Report refused pickup | الإبلاغ عن رفض التسليم | Form | Astra · Astra |
| 2 | `report.form.lead` | Tell us which shop refused your reward. Your reward is linked automatically. | أخبرنا أي متجر رفض تسليمك المكافأة. تُربط مكافأتك تلقائيًا. | Form | **New** · **New** |
| 3 | `report.form.shop` | Shop where it was refused | المتجر الذي رفض التسليم | Form | Earlier · **New** |
| 3a | `report.form.noShop` | No participating shop is listed for this reward, so a report can’t be sent. | لا يوجد متجر مشارك مُدرج لهذه المكافأة، لذلك لا يمكن إرسال بلاغ. | Form, no shop listed | **85A** · **85A**, approved by decision 86 |
| 4 | `report.form.text` | What happened? | ماذا حدث؟ | Form | Astra · Astra |
| 5 | `report.form.rule` | Text only. Do not include card numbers or passwords. | نص فقط. لا تُدرج أرقام بطاقات أو كلمات مرور. | Form | Earlier · Earlier |
| 6 | `report.form.left` | Characters left: {left} of {limit} | الأحرف المتبقية: {left} من {limit} | Form | **New** · **New** |
| 7 | `report.form.over` | The text is too long. Characters to remove: {over} | النص أطول من اللازم. عدد الأحرف الزائدة: {over} | Form | **New** · **New** |
| 8 | `report.form.send` | Send report | إرسال البلاغ | Form | Astra · Astra |
| 9 | `report.form.held` | We couldn’t confirm whether your report was received. You can’t edit it yet. Tap Try again to resend the same request. | تعذّر علينا تأكيد استلام بلاغك. لا يمكنك تعديله حاليًا. اضغط على «حاول مجددًا» لإعادة إرسال الطلب نفسه. | Form | **85A** · **85A** |
| 10 | `report.sent`, **removed by decision 87**: 10a stands in its place | Report {reference} sent. | أُرسل البلاغ {reference}. | Report, after sending | Astra · Earlier |
| 10a | `report.onFile` | Your report is on file. Reference: {reference}. | بلاغك مسجّل. الرقم المرجعي: {reference}. | Report, after a lost answer, when it is not known which sending created it | **85A** · **85A** |
| 11 | `report.existing` | A report about this reward already exists, for {shop}. It is shown here. No new report was created, and the text you just wrote was not added. | يوجد بلاغ سابق عن هذه المكافأة، ويخص {shop}. وهو المعروض هنا. لم يُنشأ بلاغ جديد، ولم يُضَف النص الذي كتبته الآن. | Report, opened instead of a new one | **New** · **New** |
| 11a | `report.another` | Another report about this reward is shown here. We couldn’t confirm the outcome of your previous request. | يظهر هنا بلاغ آخر بشأن هذه المكافأة. تعذّر علينا تأكيد نتيجة طلبك السابق. | Report, after a lost answer, when a different one is shown | **86** · **86** |
| 12 | `report.list.title` | Your reports | بلاغاتك | Your reports | Earlier · Earlier |
| 13 | `report.list.lead` | Times are local to each program. | الأوقات بالتوقيت المحلي لكل برنامج. | Your reports | **New** · **New** |
| 14 | `report.list.empty.title` | No reports yet | لا بلاغات بعد | Your reports | **New** · **New** |
| 15 | `report.list.empty.body` | If a shop refuses a reward you earned, report it from the reward’s page. | إذا رفض متجر تسليمك مكافأة كسبتها، فأبلغ عن ذلك من صفحة المكافأة. | Your reports | **New** · **New** |
| 16 | `report.loading` | Loading your report | جارٍ تحميل بلاغك | While a report loads | **New** · **New** |
| 17 | `report.waiting.title` | Waiting for manager | بانتظار المدير | Shop has not replied | Astra · Astra |
| 18 | `report.waiting.body` | First response due within 24 elapsed hours, including weekends. Resolution may take longer. | الرد الأول خلال 24 ساعة متواصلة بما فيها العطلات. قد يستغرق الحل وقتًا أطول. | Shop has not replied | Astra · Astra |
| 19 | `report.replied.title` | Manager replied | ردّ المدير | Shop replied | Astra · Astra |
| 20 | `report.replied.body` | A reply was recorded. You can escalate this unresolved case. | سُجّل رد. يمكنك تصعيد القضية غير المحسومة. | Shop replied | Astra · Astra |
| 21 | `report.missed.title` | Automatically escalated | صُعّدت تلقائيًا | No reply in 24 hours | Astra · Astra |
| 22 | `report.missed.body` | No first response in 24 elapsed hours. Support now owns this case. | لم يصل رد أول خلال 24 ساعة. انتقلت القضية إلى الدعم. | No reply in 24 hours | Astra · **New** |
| 23 | `report.support.title` | Support review | مراجعة الدعم | With support | Astra · Astra |
| 24 | `report.support.body` | Support has the complete case history. We’ll notify you when a decision is recorded. | لدى الدعم سجل القضية الكامل. سنخبرك عند صدور القرار. | With support | Astra · Astra |
| 25 | `report.transfer.title` | Support took over | انتقلت القضية إلى الدعم | Subscription ended | Astra · Astra |
| 26 | `report.transfer.body` | The retailer’s subscription ended. Your open case transferred immediately with its full history. | انتهى اشتراك المتجر فانتقلت قضيتك المفتوحة فورًا إلى الدعم مع سجلّها كاملًا. | Subscription ended | Astra · Astra |
| 27 | `report.rejected.title` | Rejected by the shop | رفضه المتجر | Rejected by the shop | Earlier · Earlier |
| 28 | `report.rejected.body` | If you disagree, you can ask Tornaki support to decide. | إذا لم توافق، يمكنك أن تطلب من دعم Tornaki البتّ في البلاغ. | Rejected by the shop | **New** · **New** |
| 29 | `report.rejected.until` | If you disagree, you can ask Tornaki support to decide until {date}. | إذا لم توافق، يمكنك أن تطلب من دعم Tornaki البتّ في البلاغ حتى {date}. | Rejected by the shop | **New** · **New** |
| 30 | `report.rejected.ended` | The time to ask Tornaki support has ended. | انتهت مهلة اللجوء إلى دعم Tornaki. | Rejected by the shop | **New** · **New** |
| 31 | `report.final.title` | Report not upheld | لم يُقبل البلاغ | Rejected by support | Astra · Astra |
| 32 | `report.final.body` | Tornaki support reviewed the case. This decision is final. | راجع دعم Tornaki القضية. هذا القرار نهائي. | Rejected by support | **New** · **New** |
| 33 | `report.upheld.title` | Report upheld | قُبل البلاغ | Upheld, no pickup to announce | **New** · **New** |
| 34 | `report.upheld.soon` | We will notify you when your pickup is arranged. | سنخبرك عند ترتيب الاستلام. | Upheld, no pickup to announce | **New** · **New** |
| 35 | `report.upheld.paused` | Pickup of this reward is paused. Open the reward to see what is needed. | استلام هذه المكافأة معلّق. افتح المكافأة لمعرفة المطلوب. | Upheld, no pickup to announce | **New** · **New** |
| 36 | `report.upheld.expired` | The pickup deadline of this reward has passed. | انقضى الموعد النهائي لاستلام هذه المكافأة. | Upheld, no pickup to announce | **New** · **New** |
| 37 | `report.upheld.collected` | The reward was collected. | استُلمت المكافأة. | Upheld, no pickup to announce | Earlier · Earlier |
| 38 | `report.arranged.title` | Pickup arranged | تم ترتيب الاستلام | Upheld, can be collected | Astra · Astra |
| 39 | `report.arranged.body` | Your report was upheld. You can collect your reward until {date}. | قُبل بلاغك. يمكنك استلام مكافأتك حتى {date}. | Upheld, can be collected | **New** · **New** |
| 40 | `report.closed.title` | Case closed | أُغلقت القضية | Collected after all | Astra · Astra |
| 41 | `report.closed.body` | The reward was collected, so this report was closed. | استُلمت المكافأة، لذلك أُغلق هذا البلاغ. | Collected after all | **New** · **New** |
| 42 | `report.filed` | Filed {date} | أُرسل {date} | Facts | Astra · Astra |
| 43 | `report.due` | First reply due | مهلة الرد الأول | Facts | Astra · Astra |
| 44 | `report.replied` | Shop replied | ردّ المتجر | Shop replied | **New** · Earlier |
| 45 | `report.decided` | Decided {date} | تاريخ القرار: {date} | Facts | **New** · **New** |
| 46 | `report.reason.manager` | Reason given by the shop | السبب كما ذكره المتجر | Facts | **New** · **New** |
| 47 | `report.reason.support` | Reason given by Tornaki support | السبب كما ذكره دعم Tornaki | Facts | **New** · **New** |
| 48 | `report.reason.any` | Reason for the decision | سبب القرار | Facts | **New** · **New** |
| 49 | `report.zone` | All times are in {zone}. | جميع الأوقات بتوقيت {zone}. | Under the steps | **New** · **New** |
| 50 | `report.phoneZone` | All times are your phone’s time. | جميع الأوقات بتوقيت هاتفك. | Under the steps, zone unknown | **New** · **New** |
| 51 | `report.steps` | What happened so far | ما حدث حتى الآن | Steps | **New** · **New** |
| 52 | `report.step.upheld.manager` | The shop upheld your report | قبل المتجر بلاغك | Steps | **New** · **New** |
| 53 | `report.step.upheld.support` | Tornaki support upheld your report | قبل دعم Tornaki بلاغك | Steps | **New** · **New** |
| 54 | `report.step.rejected.manager` | The shop rejected your report | رفض المتجر بلاغك | Steps | **New** · **New** |
| 55 | `report.step.rejected.support` | Tornaki support did not uphold your report | لم يقبل دعم Tornaki بلاغك | Steps | **New** · **New** |
| 56 | `report.reward` | View reward | عرض المكافأة | Button | **New** · **New** |
| 57 | `report.escalate` | Escalate to support | التصعيد إلى الدعم | Button | Astra · **New** |
| 58 | `report.question.title` | Escalate to support? | هل تريد التصعيد إلى الدعم؟ | Question before escalating | **New** · **New** |
| 59 | `report.question.open` | Tornaki support will decide this report instead of the shop. | سيبتّ دعم Tornaki في هذا البلاغ بدلًا من المتجر. | Question before escalating | **New** · **New** |
| 60 | `report.question.rejected` | Tornaki support will review the shop’s decision and decide this report. | سيراجع دعم Tornaki قرار المتجر ويبتّ في هذا البلاغ. | Question before escalating | **New** · **New** |
| 61 | `report.question.once` | Once it is with support, you cannot give it back to the shop. | بعد انتقاله إلى الدعم، لا يمكنك إعادته إلى المتجر. | Question before escalating | **New** · **New** |
| 62 | `report.question.confirm` | Yes, escalate | نعم، صعّد البلاغ | Question before escalating | **New** · **New** |
| 63 | `report.escalated` | Your report is with Tornaki support. | بلاغك الآن لدى دعم Tornaki. | After escalating | **New** · **New** |

## Where Astra's words were not kept

| Astra | In the app | Why |
|---|---|---|
| *Report not upheld*: “The evidence did not confirm refusal.” | *Tornaki support reviewed the case. This decision is final.* | The app does not know why support decided. The reason support wrote stands below |
| *Case closed*: “The resolution and pickup record remain accessible.” | *The reward was collected, so this report was closed.* | That is the only way in which the server closes a report by itself |
| *Pickup arranged*: “Support arranged pickup at Gemmayzeh. Your personal window starts with the pickup notice.” | *Your report was upheld. You can collect your reward until {date}.* | The server names no shop for the pickup, and the shop itself may have upheld the report. The date is the one that holds now |
| *Tell us which shop refused the earned coffee and when* | *Tell us which shop refused your reward.* | No time is asked for (C7-D06) |
| *Manager replied*: “The shop is checking the receipt. The case remains open.” and *Investigation ongoing* | One title, *Manager replied*, with the second sentence | The reply itself stands in the steps; the app cannot sum it up |
| *Investigation open*: “Your reference remains valid.” | *Support review* | The same state of the server |
| *CASE-027* | *Report 4D69X9YJ* | The real reference |
