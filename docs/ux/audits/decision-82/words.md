# Words of Stage C6

The texts written for the history, in both languages. **All 76 are approved for development:** 1 to 74 by [decision 82A](decision-82a.md#4-texts), which replaced 34 and 55, and 75 and 76 by [decision 82B](decision-82b.md). [Decision 82C](decision-82c.md#3-words-and-look) added none, and [decision 83](../decision-83/README.md) keeps all of them. Back to the [record](README.md).

- **The Arabic was not read by a native reader.** The owner requires that before a pilot (D12).
- **The website is unchanged** and keeps its own sentences (`history.*`), *History* as its title included.
- Texts that existed before are not listed: units (*stamps*, *visits*, *points*), the sentences of the published terms, and those about a review of a collected reward.
- `{reference}`, `{date}`, `{amount}` and the like are filled in. Names, numbers and references keep their own direction.
- A reason is shown as the shop's manager wrote it, in the manager's language.

**Astra** means Astra's words, or their meaning in the Arabic of revision 01 where the drawing had none; **D01, D03** the words named in decision 82; **New** what no drawing has.

| No. | Key | English | Arabic | Where | Origin |
|---|---|---|---|---|---|
| 1 | `record.list.title` | Your history | سجلّك | List | Astra (057) |
| 2 | `record.list.body` | Purchases, collected rewards and changes. | المشتريات والمكافآت المستلمة والتعديلات. | List | Astra (057) |
| 3 | `record.list.empty` | No activity yet. Your purchases and rewards will appear here. | لا نشاط بعد. ستظهر مشترياتك ومكافآتك هنا. | List | New |
| 4 | `record.purchase` | Purchase receipt | إيصال الشراء | List; receipt, title | Astra (057, 058) |
| 5 | `record.outage_purchase` | Receipt credited | احتُسب الإيصال | List; receipt, title | Astra (057) |
| 6 | `record.return` | Return recorded | سُجّل إرجاع | List; change, title | New |
| 7 | `record.return.partial` | Partial return | إرجاع جزئي | List; change, title | Astra (057, 059) |
| 8 | `record.return.full` | Full return recorded | سُجّل إرجاع كامل | List; change, title | Astra (059) |
| 9 | `record.correction` | Adjustment recorded | سُجّل التعديل | List; change, title | Astra (057, 062) |
| 10 | `record.return_correction` | Return corrected | صُحّح الإرجاع | List; change, title | New |
| 11 | `record.reward_earned` | Reward earned | مكافأة مكتسبة | List | New |
| 12 | `record.reward_collected` | Reward collected | تم استلام المكافأة | List | New |
| 13 | `record.complaint` | Report sent | أُرسل البلاغ | List | New |
| 14 | `record.other` | Activity recorded | سُجّل نشاط | List | New |
| 15 | `record.state.waiting` | Waiting for payment | بانتظار الدفع | List and receipt | D01 |
| 16 | `record.state.complete` | Completed | مكتمل | List and receipt | D01 |
| 17 | `record.state.cancelled` | Cancelled | ملغى | List and receipt | D01 |
| 18 | `record.lead.waiting` | The shop has not confirmed the payment yet. Nothing is counted until it does. | لم يؤكّد المتجر الدفع بعد. لا يُحتسب شيء قبل التأكيد. | Receipt, under the title | New |
| 19 | `record.lead.complete` | What this purchase counted for. | ما احتُسب لك من هذا الشراء. | Receipt, under the title | New |
| 20 | `record.lead.cancelled` | The shop cancelled this purchase. Nothing was counted. | ألغى المتجر هذا الشراء. لم يُحتسب شيء. | Receipt, under the title | New |
| 21 | `record.lead.outage` | You sent this receipt after a service outage. The shop approved it. | أرسلتَ هذا الإيصال بعد انقطاع الخدمة، ووافق عليه المتجر. | Receipt, under the title | New |
| 22 | `record.receipt` | Receipt {reference} | الإيصال {reference} | Receipt | New |
| 23 | `record.reference` | Purchase {reference} | الشراء {reference} | Receipt | New |
| 24 | `record.renamed` | Now called {name} | الاسم الحالي: {name} | Receipt, shop or program | New |
| 25 | `record.times` | Dates and times | التواريخ والأوقات | Receipt and change, times | New |
| 26 | `record.times.zone` | All times are in {zone}. | جميع الأوقات بتوقيت {zone}. | Receipt and change, times | New |
| 27 | `record.time.bought` | Bought: {date} | الشراء: {date} | Receipt, times | New |
| 28 | `record.time.claimed` | Added to your account: {date} | الإضافة إلى حسابك: {date} | List, if another day; receipt, times | New |
| 29 | `record.time.sent` | Receipt sent: {date} | إرسال الإيصال: {date} | Receipt, times | New |
| 30 | `record.time.settled` | Payment confirmed: {date} | تأكيد الدفع: {date} | Receipt, times | New |
| 31 | `record.time.approved` | Approved by the shop: {date} | موافقة المتجر: {date} | List; receipt, times | New |
| 32 | `record.time.cancelled` | Cancelled: {date} | الإلغاء: {date} | Receipt, times | New |
| 33 | `record.time.recorded` | Recorded: {date} | التسجيل: {date} | Change | New |
| 34 | `record.time.businessDay` | Shop business date: {date} | تاريخ يوم العمل لدى المتجر: {date} | Receipt, times | 82A |
| 35 | `record.amount` | Amount entered by the shop | المبلغ الذي أدخله المتجر | Receipt | D03 |
| 36 | `record.offer` | Offer of {amount} | عرض بقيمة {amount} | Receipt | New |
| 37 | `record.nothing` | This purchase counted for no program. | لم يُحتسب هذا الشراء في أي برنامج. | Receipt, under the title | New |
| 38 | `record.counted.items` | Items counted: {count} | العناصر المحتسبة: {count} | Receipt, program | New |
| 39 | `record.counted.spend` | Eligible spend: {amount} | الإنفاق المؤهّل: {amount} | Receipt, program | New |
| 40 | `record.moved` | {before} → {after} {unit} | من {before} إلى {after} {unit} | Receipt, program | Astra (058), without *v2* |
| 41 | `record.version` | Terms version {version} | إصدار الشروط {version} | Receipt; original terms | New |
| 42 | `record.pending` | Once the payment is confirmed: {credit} | عند تأكيد الدفع: {credit} | Receipt, program, before the payment | New |
| 43 | `record.notCounted` | Not counted: {credit} | لم يُحتسب: {credit} | Receipt, program, cancelled | New |
| 44 | `record.completed` | This purchase completed your card. | اكتملت بطاقتك بهذا الشراء. | Receipt, program | New |
| 45 | `record.countsNow` | Counts now, after changes: {credit} | المحتسب الآن بعد التعديلات: {credit} | Receipt, program, after changes | New |
| 46 | `record.changes` | View changes | عرض التعديلات | Receipt; list of changes | Astra (058) |
| 47 | `record.changes.title` | Changes to this purchase | التعديلات على هذا الشراء | Receipt; list of changes | New |
| 48 | `record.terms` | Original terms | الشروط الأصلية | Receipt, button; title | Astra (058, 091) |
| 49 | `record.toReceipt` | Back to receipt | العودة للإيصال | Original terms; changes, button | Astra (091) |
| 50 | `record.affected.return.items` | Items returned: {delta} | العناصر المُرجعة: {delta} | Change | New |
| 51 | `record.affected.return.spend` | Eligible spend returned: {delta} | الإنفاق المؤهّل المُرجع: {delta} | Change | New |
| 52 | `record.affected.correction.items` | Items corrected by: {delta} | تصحيح عدد العناصر: {delta} | Change | New |
| 53 | `record.affected.correction.spend` | Eligible spend corrected by: {delta} | تصحيح الإنفاق المؤهّل: {delta} | Change | New |
| 54 | `record.affected.return_correction.items` | Returned items corrected by: {delta} | تصحيح عدد العناصر المُرجعة: {delta} | Change | New |
| 55 | `record.affected.return_correction.spend` | Adjustment to returned eligible spend: {delta} | التعديل على قيمة الإنفاق المؤهّل المُرجع: {delta} | Change | 82A |
| 56 | `record.balance` | Your balance moved from {before} to {after} {unit}. | انتقل رصيدك من {before} إلى {after} {unit}. | Change | After Astra (059) |
| 57 | `record.balance.same` | Your balance did not change. | لم يتغيّر رصيدك. | Change | New |
| 58 | `record.balance.ended` | This program had already ended. Nothing changed in it. | كان هذا البرنامج قد انتهى. لم يتغيّر فيه شيء. | Change | New |
| 59 | `record.countsAfter` | After this, the purchase counted for: {credit} | المحتسب من الشراء بعد ذلك: {credit} | Change | New |
| 60 | `record.effect.honored` | Your reward was kept, as the program’s terms promise. | احتُفظ بمكافأتك وفق شروط البرنامج. | Change, reward | New |
| 61 | `record.effect.paused` | Your reward was paused until you qualify again. | أُوقفت مكافأتك مؤقتًا حتى تستوفي الشروط مجددًا. | Change, reward | New |
| 62 | `record.effect.resumed` | Your reward became available again. | عادت مكافأتك متاحة. | Change, reward | New |
| 63 | `record.review.open` | Collected reward in review | مكافأة مستلمة قيد المراجعة | Change, title | Astra (059) |
| 64 | `record.review.closed` | Manager review closed | أُغلقت مراجعة المدير | Change, title | Astra (059) |
| 65 | `record.reason` | Reason given by the shop | السبب كما ذكره المتجر | Change | New |
| 66 | `record.corrects` | The return this corrects | الإرجاع الذي يصحّحه | Corrected return | New |
| 67 | `record.corrected` | This return was corrected later | صُحّح هذا الإرجاع لاحقًا | Return corrected later | New |
| 68 | `record.reward` | Review reward | مراجعة المكافأة | Change, button; in each program's field when several rewards were touched | Astra (059) |
| 69 | `record.terms.body` | The terms this purchase counted under. The program may have changed since. | الشروط التي احتُسب هذا الشراء وفقها. ربما تغيّر البرنامج بعد ذلك. | Original terms | New |
| 70 | `record.terms.shops` | Participating shops then, by their names today: {shops}. | المتاجر المشاركة حينها، بأسمائها الحالية: {shops}. | Original terms | New |
| 71 | `record.terms.missing` | These terms can no longer be shown. | لم يعد ممكنًا عرض هذه الشروط. | Original terms | New |
| 72 | `record.loading` | Loading the purchase… | جارٍ تحميل الشراء… | Receipt, while it loads | New |
| 73 | `record.gone.title` | This purchase cannot be shown | لا يمكن عرض هذا الشراء | Purchase that cannot be shown | New |
| 74 | `record.gone.body` | It is not in your history. | ليس في سجلّك. | Purchase that cannot be shown | New |
| 75 | `record.balance.plain` | Your balance moved from {before} to {after}. | انتقل رصيدك من {before} إلى {after}. | Change, when the terms are missing | 82A |
| 76 | `record.balance.unknown` | The balance after this change is not available. | الرصيد بعد هذا التعديل غير متوفّر. | Change, when the balance is missing | 82A |

## To look at with care

| Text | Question |
|---|---|
| Purchase receipt (list, also waiting or cancelled) | Astra's title for every purchase. Next to *Cancelled* it could sound as if something had been paid; the state stands below it |
| Shop business date: {date} | Shown only if the shop's business day is not the calendar day of the purchase, as after midnight |
| All times are in {zone}. | The zone is named as the rest of the app names it, *Asia/Beirut*; Astra writes *Beirut* |
| The Arabic unit after a balance of 2 (*من 1 إلى 2 زيارة*) | An existing word of the wallet, not of this list. The native reader should see it here too |
| Returned items corrected by: −1 | A corrected return is a difference: one item less was returned than first recorded |
