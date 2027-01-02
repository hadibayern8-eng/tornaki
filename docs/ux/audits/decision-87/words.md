# Words of Stage C8

The 22 texts that Home adds, in both languages. **All 22 are approved for development:** number 18 by C8-D04, the other 21 by [decision 87A](README.md#7-decision-87a-three-corrections-and-the-approvals). Back to the [record](README.md).

- **The Arabic was not read by a native reader.** That is required before a pilot (C8-D11).
- Cards, rewards, the question about a handover, *Refresh failed*, *Try again*, *Refresh* and the notes *One stamp left* and *New earning unavailable* keep the texts accepted in C1, C2 and C7.
- Number 4 is never seen, only read out. `{…}` is filled in; names and numbers keep their own direction.

| No. | Key | English | Arabic | Where | Origin |
|---|---|---|---|---|---|
| 1 | `customer.tab.home` | Home | الرئيسية | The bar | Astra |
| 2 | `home.hello` | Hello, {name} | أهلًا {name} | Greeting | Astra |
| 3 | `home.hello.any` | Hello | أهلًا بك | Greeting without a name | New |
| 4 | `home.notices.new` | Notices. You have new ones | الإشعارات. لديك إشعارات جديدة | Read out for the bell while there are new notices | New |
| 5 | `home.next` | Your next reward | مكافأتك التالية | Over the nearest card, when every card is known | Astra |
| 6 | `home.progress` | Your progress | تقدّمك | Over the nearest card, when more cards are not known, when the last refresh failed, or when it cannot earn now | New |
| 7 | `home.left` | {credit} left for {reward} | المتبقي: {credit} للحصول على {reward} | On the card; the wallet has *Reward: …* there | New |
| 8 | `home.earning.unknown` | We could not check whether this card can earn right now. | تعذّر التحقق مما إذا كان الكسب بهذه البطاقة متاحًا الآن. | Under the card, when its program could not be read | New |
| 9 | `home.reward.ready` | Ready for pickup until {date} | جاهزة للاستلام حتى {date} | On a ready reward | Astra, with the date |
| 10 | `home.reward.today` | Pickup ends today: {date} | ينتهي الاستلام اليوم: {date} | On a ready reward whose pickup ends today where the program is | Astra, with the time |
| 11 | `home.reward.reported` | You reported this pickup. Deadline: {date} | أبلغت عن هذا الاستلام. المهلة: {date} | On a reward whose refusal was reported | New |
| 12 | `home.loading` | Loading your progress… | جارٍ تحميل تقدّمك… | While nothing is there yet | Astra |
| 13 | `home.more.loading` | Checking your other cards… | جارٍ التحقق من بطاقاتك الأخرى… | While more cards are read | New |
| 14 | `home.more.failed` | Some of your cards could not be loaded. | تعذّر تحميل بعض بطاقاتك. | When later cards failed | New |
| 15 | `home.failed.title` | Your progress could not be loaded | تعذّر تحميل تقدّمك | When nothing could be loaded | New |
| 16 | `home.updated` | Last updated: {date} | آخر تحديث: {date} | After a failed refresh | Astra, with the date |
| 17 | `home.empty.title` | No active cards | لا بطاقات نشطة | Empty Home | New |
| 18 | `home.empty.body` | Scan the QR code at checkout with your phone’s camera to start earning rewards. | امسح رمز QR عند الدفع باستخدام كاميرا هاتفك لتبدأ بجمع المكافآت. | Empty Home | **Approved by C8-D04** |
| 19 | `home.wallet` | Your wallet | محفظتك | The row to the wallet | New |
| 20 | `home.wallet.body` | All your cards and rewards | كل بطاقاتك ومكافآتك | The same | New |
| 21 | `home.wallet.rewards` | More rewards are waiting there | مكافآت أخرى بانتظارك هناك | The same, when Home does not show every reward | New |
| 22 | `home.wallet.partial` | You have more cards there than Home shows | لديك هناك بطاقات أكثر مما تعرضه الرئيسية | The same, when the wallet goes on after the cards read | New |

## Changed elsewhere (C7-R11, decided by the owner)

*Report {reference} sent.* (`report.sent`) is removed. In its place stands the accepted sentence *Your report is on file. Reference: {reference}.*, *بلاغك مسجّل. الرقم المرجعي: {reference}.*
