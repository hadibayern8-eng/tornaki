# Words of Stage C5

Every text that is new or changed in the app for *Messages from shops*, in both languages. Back to the [record](README.md).

**Approved for development by [decision 80A](decision-80a.md#1-what-the-owner-approved):** all texts but 24, and the new words of 24 below. **All 29 accepted for development by [decision 81](../decision-81/README.md#1-stage-c5-accepted).**

- **The website is unchanged.** It keeps its own sentences (`prefs.*`), *Marketing preferences* included. The app uses many of the same sentences, unchanged, such as *Saved: marketing from … is on.*
- **The consent wording is not one of these texts.** It comes from the server, is a draft for development, and was not touched. Its legal approval stays open (P06-D19, C5-D09).
- **The Arabic was not read by a native reader.** That stays required before the pilot (C5-D09).
- `{brand}`, `{program}`, `{count}`, `{action}` and `{reason}` are filled in; brand names keep their own direction.

| No. | Key | English | Arabic | Where | Origin |
|---|---|---|---|---|---|
| 1 | `messages.lead` | Choose what to receive. Earning and pickup work even when marketing is off. | اختر الرسائل التي تريدها. جمع الأرصدة والاستلام متاحان حتى مع إيقاف التسويق. | List, under the title | Astra (080), unchanged |
| 2 | `messages.row.mutedOn` | Marketing is on, but muted | التسويق مفعّل لكنه مكتوم | List, state of a brand | New |
| 3 | `messages.row.mutedOff` | Marketing is off and muted | التسويق متوقف ومكتوم | List, state of a brand | New |
| 4 | `messages.row.programs` | Muted programs: {count} | البرامج المكتومة: {count} | List, after the state | New |
| 5 | `messages.row.unconfirmed` | Change not confirmed yet | تغيير غير مؤكد بعد | List, state of the brand concerned | New (C5-D08) |
| 6 | `messages.more.failed` | We could not load more brands. {reason} | تعذّر تحميل المزيد من العلامات التجارية. {reason} | List, above *Try again* | New (C5-F04) |
| 7 | `messages.brand.title` | {brand} messages | رسائل {brand} | Brand, title | Astra (081) |
| 8 | `messages.brand.lead` | Turn this on only if you want it. Messages about your purchases and rewards continue either way. | فعّلها فقط إذا رغبت في ذلك. تستمر الرسائل المتعلقة بمشترياتك ومكافآتك في كل الأحوال. | Brand, under the title | Reworded: Astra says *Follow this brand only if you want offers. Transactional receipts stay separate.* |
| 9 | `messages.brand.on` | You agreed to offers and reminders from {brand}. You can mute them or turn them off without losing your progress. | وافقت على العروض والتذكيرات من {brand}. يمكنك كتمها أو إيقافها دون خسارة تقدّمك. | Brand, marketing on | Reworded: Astra says *You previously consented to Cedar Cup offers. Mute them without losing progress.* |
| 10 | `messages.brand.gone` | {brand} is no longer in your list. | لم تعد {brand} في قائمتك. | List, when an open brand has disappeared | New |
| 11 | `messages.consent.label` | Offers and reminders | العروض والتذكيرات | Brand, the one switch | New (C5-D03) |
| 12 | `messages.switch.on` | On | مفعّل | Every switch | New; Astra draws only *Off* |
| 13 | `messages.switch.off` | Off | متوقف | Every switch | Astra |
| 14 | `messages.wording.checking` | Loading the current text… | جارٍ تحميل النص الحالي… | Brand, while the text is read | New (C5-F01) |
| 15 | `messages.wording.failed` | We could not load the text you would agree to, so marketing cannot be turned on now. You can still mute. | تعذّر تحميل النص الذي ستوافق عليه، لذلك لا يمكن تفعيل التسويق الآن. ما زال بإمكانك الكتم. | Brand, when the text could not be read | New (C5-F01) |
| 16 | `messages.wording.refused` | The text you saw can no longer be used. Load the current text and read it before you turn marketing on. | لم يعد ممكنًا استخدام النص الذي قرأته. حمّل النص الحالي واقرأه قبل تفعيل التسويق. | Brand, after the server refused the text | New (C5-F06) |
| 17 | `messages.wording.reload` | Load the current text | تحميل النص الحالي | Button below that text | New (C5-F06) |
| 18 | `messages.stillEarn` | You can still scan, earn and collect your rewards. | ما زال بإمكانك المسح وجمع الأرصدة واستلام مكافآتك. | After *Saved: marketing from … is off.* | Astra (082), shortened (C5-D06) |
| 19 | `messages.mute.title` | Mute | الكتم | Brand, heading of the mutes | New |
| 20 | `messages.mute.about` | Muting pauses offers and reminders. Your agreement stays as it is, and unmuting never turns marketing on. | الكتم يوقف العروض والتذكيرات مؤقتًا. تبقى موافقتك كما هي، وإلغاء الكتم لا يفعّل التسويق أبدًا. | Brand, under that heading | New (C5-D03) |
| 21 | `messages.unconfirmed` | Not confirmed yet: {action}. It may already be saved. Trying again sends the same change, never the opposite. | لم يتأكد بعد: {action}. قد يكون محفوظًا بالفعل. إعادة المحاولة ترسل التغيير نفسه ولا ترسل عكسه أبدًا. | Under the switch concerned | New; replaces *We could not confirm your change …* in the app |
| 22 | `messages.device.row` | Device notifications | إشعارات الجهاز | List and brand, row | Astra |
| 23 | `messages.device.deniedTitle` | Alerts denied | التنبيهات مرفوضة | Device page, title when blocked | Astra (086 denied) |
| 24 | `messages.device.denied` | Notifications are disabled on this device. You can enable them in your device settings. | الإشعارات معطّلة على هذا الجهاز. يمكنك تفعيلها من إعدادات الجهاز. | Device page, when blocked | The owner (80A); replaces [Astra's text](decision-80a.md#4-text-24) |
| 25 | `messages.device.unread` | We could not read this device’s notification setting. | تعذّرت قراءة إعداد الإشعارات على هذا الجهاز. | Device page, when the setting cannot be read | New (C5-F07) |
| 26 | `messages.device.settings` | Review device settings | مراجعة إعدادات الجهاز | Device page, button | Astra (086) |
| 27 | `messages.profile.unconfirmed` | One change is not confirmed yet | هناك تغيير غير مؤكد بعد | Profile, row *Messages from shops* | New (C5-D08) |
| 28 | `messages.signOut.warning` | Not confirmed yet: {action}. If you sign out now, the app can no longer tell you whether it was saved. | لم يتأكد بعد: {action}. إذا سجّلت الخروج الآن، فلن يتمكن التطبيق من إخبارك إن كان قد حُفظ. | *Sign out?* | New (C5-D08) |
| 29 | `messages.signOut.review` | Review the change | مراجعة التغيير | *Sign out?*, button | New (C5-D08) |

## Existing texts now used in other places

| Text | Before | Now |
|---|---|---|
| *Messages from shops* · رسائل المتاجر | Only the row in Profile | The row and the title of the page (C5-D05) |
| *Notification access* | Only a part of *Privacy & permissions* | Also the title of the page about this device |
| *Mute {brand}*, *Mute {program}* | Label of a button that changed to *Unmute …* | Label of a switch that is on or off |
| *This version of the app cannot receive notifications yet …* and the two sentences on what a permission means and on which channels are used | On the first page | On the page about this device |

## Texts that say more than Astra's, and why

| Text | Why |
|---|---|
| 8, *Turn this on only if you want it …* | *Follow* would name a second thing next to the consent, which does not exist (R29) |
| 9, *You agreed to offers and reminders …* | One consent covers both (R14) and can be turned off, not only muted |
| 20, *Muting pauses …* | A mute must not be taken for a withdrawal, nor the end of a mute for consent |
| 21 and 28 | *Not confirmed* is all the app knows. Neither *saved* nor *failed* would be true |
