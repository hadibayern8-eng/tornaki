# Words of Stage C4.3.2

**All approved for development by [decision 79](../decision-79/README.md) (D2), December 31, 2026.** A final reading of the Arabic by a person stays required before the real pilot.

Every new text, in both languages, as submitted to the owner. Origin *78A* and *78B* mark what those decisions changed or added. They are taken from the catalog (`packages/i18n/src/sign-in-methods.ts`), which is what the app shows. Back to the [record](README.md).

**The Arabic still needs a reader,** as every text does. `{provider}` is Google, Apple or Facebook and is not translated; `{date}` is a date. *Origin* says where a text comes from: the [proposal of decision 76](../decision-76/readiness.md#proposed-words), a drawing of Astra, or new.

Texts of earlier stages are used again without a change: *Verify it's you*, *Verify identity*, *Confirm with …*, *Send a WhatsApp code to …*, *Verify and continue*, *Cancel*, *Try again*, and everything about a code and about waiting after too many attempts.

## Account access

| Key | English | Arabic | Origin |
|---|---|---|---|
| `methods.current` | In use now | مستخدَمة الآن | Baseline of 76 |
| `methods.currentUnknown` | We can’t tell which of these this phone is signed in with. | لا يمكننا تحديد الطريقة التي سُجّل بها الدخول على هذا الهاتف. | New |
| `methods.link` | Link a method | ربط طريقة | Astra 070 |
| `methods.remove` | Remove | إزالة | New |
| `methods.remove.name` | Remove {provider}, linked on {date} | إزالة {provider}، رُبطت في {date} | New |
| `methods.only` | This is your only way to sign in. Add another one before you remove it. | هذه طريقتك الوحيدة لتسجيل الدخول. أضف طريقة أخرى قبل إزالتها. | Baseline of 76 |
| `methods.whatsappStays` | WhatsApp can’t be removed yet. | لا يمكن إزالة واتساب بعد. | New |
| `methods.alike` | We can’t tell these two apart here, so neither can be removed in the app. | لا يمكننا التمييز بين هاتين الطريقتين هنا، لذلك لا يمكن إزالة أي منهما من التطبيق. | New |
| `methods.added` | {provider} is now linked. You can use it to sign in to this account. | تم ربط {provider}. يمكنك استخدامه لتسجيل الدخول إلى هذا الحساب. | New |
| `methods.already` | {provider} is already linked to this account. Nothing was changed. | طريقة {provider} مرتبطة بهذا الحساب من قبل. لم يتغيّر شيء. | New |
| `methods.present` | {provider} is linked to this account. We couldn’t confirm whether your request added it. | طريقة {provider} مرتبطة بهذا الحساب. تعذّر تأكيد أن طلبك هو الذي أضافها. | 78A, new; **approved by 78B** |
| `methods.removed` | The {provider} sign-in was removed. Devices signed in with it are signed out. | أُزيل تسجيل الدخول عبر {provider}. سُجّل خروج الأجهزة التي استخدمته. | New |
| `methods.gone` | This {provider} sign-in is no longer linked to this account. | لم يعد تسجيل الدخول هذا عبر {provider} مرتبطًا بهذا الحساب. | New |
| `methods.changed` | Your sign-in methods have changed. Check them before you go on. | تغيّرت طرق تسجيل الدخول. راجعها قبل المتابعة. | New |
| `methods.kept` | We couldn’t confirm the removal. This {provider} sign-in can’t be removed now. The list shows why. | تعذّر تأكيد الإزالة. لا يمكن الآن إزالة تسجيل الدخول هذا عبر {provider}. تجد السبب في القائمة. | 78A, new; **approved by 78B** |
| `methods.unconfirmed` | We couldn’t confirm the change. Check your sign-in methods before trying again. | تعذّر تأكيد التغيير. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا. | 78A, the owner's words; **approved by 78B** |
| `methods.unchanged` | Your sign-in methods were not changed. | لم تتغيّر طرق تسجيل الدخول. | New |

## Link a sign-in method

| Key | English | Arabic | Origin |
|---|---|---|---|
| `methods.add.title` | Link a sign-in method | ربط طريقة دخول | Astra 011 |
| `methods.add.lead` | Add another way to sign in to this account. First we check that it’s you. | أضف طريقة أخرى لتسجيل الدخول إلى هذا الحساب. سنتأكد أولًا من هويتك. | Baseline of 76 |
| `methods.add.provider` | Add {provider} | إضافة {provider} | New |
| `methods.add.none` | Google, Apple and Facebook are already linked. There is nothing more to add. | طرق Google وApple وFacebook مرتبطة كلها. لا توجد طريقة أخرى لإضافتها. | New |
| `methods.add.unavailable` | Adding a sign-in method is not available yet. | إضافة طريقة دخول غير متاحة بعد. | New |

## Control check

| Key | English | Arabic | Origin |
|---|---|---|---|
| `methods.control.title` | Control check | التحقق من الملكية | Astra 012 |
| `methods.control.lead` | We confirm each method separately. Accounts are never joined. | نؤكّد كل طريقة على حدة. لا تُدمج الحسابات أبدًا. | Baseline of 76 |
| `methods.control.leadRemove` | Confirm that it’s you with a sign-in method of this account. | أكّد هويتك بإحدى طرق الدخول المرتبطة بهذا الحساب. | New |
| `methods.control.account` | Current account verified | تم توثيق الحساب الحالي | Astra 012 |
| `methods.control.accountPending` | Current account not verified yet | لم يُوثَّق الحساب الحالي بعد | New |
| `methods.control.pending` | {provider} not confirmed yet | لم يتم تأكيد تسجيل الدخول عبر {provider} بعد | New; the Arabic **approved by 78A and 78B** |
| `methods.control.nothing` | Nothing has been changed. | لم يتغيّر شيء. | New |
| `methods.control.expired` | Your confirmation has expired. Please confirm again. Nothing was changed. | انتهت صلاحية التأكيد. أكّد هويتك من جديد. لم يتغيّر شيء. | New |
| `methods.control.expiredInDoubt` | Your confirmation has expired. Please confirm again. We couldn’t verify the result of your previous request. | انتهت صلاحية التأكيد. يرجى تأكيد هويتك مجددًا. تعذّر علينا التحقق من نتيجة طلبك السابق. | 78B, the owner's words, **approved**; instead of `methods.control.expired` while in doubt |
| `methods.control.doubt` | We couldn’t verify the result of your previous request. | تعذّر علينا التحقق من نتيجة طلبك السابق. | 78B, the last sentence of the one above; instead of `methods.control.nothing` while in doubt, and after the new confirmation |
| `methods.control.none` | Sign out and sign in again to make this change. | سجّل الخروج ثم سجّل الدخول من جديد لإجراء هذا التغيير. | New |
| `methods.control.unconfirmed` | We couldn’t confirm the change. {provider} is not linked right now. Check your sign-in methods before trying again. | تعذّر تأكيد التغيير. طريقة {provider} غير مرتبطة الآن. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا. | 78A, the owner's words with what is seen; replaces `methods.control.notAdded`; **approved by 78B** |

## The question before a removal

| Key | English | Arabic | Origin |
|---|---|---|---|
| `methods.question.title` | Remove {provider}? | إزالة {provider}؟ | Baseline of 76 |
| `methods.question.lead` | You will no longer be able to sign in to this account with {provider}. Devices signed in with it are signed out. | لن تتمكّن من الدخول إلى هذا الحساب عبر {provider}. سيُسجَّل خروج الأجهزة التي استخدمته. | 76, in two sentences and a third of its own |
| `methods.question.leadOne` | Only this {provider} sign-in is removed. Devices signed in with it are signed out. Every other {provider} sign-in stays linked. | يُزال تسجيل الدخول هذا عبر {provider} فقط. سيُسجَّل خروج الأجهزة التي استخدمته. يبقى أي تسجيل دخول آخر عبر {provider} مرتبطًا. | New |
| `methods.question.stays` | Your cards, rewards and purchase history stay in this account. | تبقى بطاقاتك ومكافآتك وسجل مشترياتك في هذا الحساب. | 76, split off; *purchase history* added |
| `methods.question.newAccount` | If you sign in with a removed method later, a new, empty account can open. | إذا سجّلت الدخول لاحقًا بطريقة أُزيلت، فقد يُفتح حساب جديد فارغ. | 76, *can open* instead of *opens* |
| `methods.question.current` | You are using {provider} now, so this phone is signed out too. | أنت تستخدم {provider} الآن، لذلك سيُسجَّل خروج هذا الهاتف أيضًا. | Baseline of 76 |
| `methods.question.currentUnknown` | If you signed in on this phone with this method, this phone is signed out too. | إذا سجّلت الدخول على هذا الهاتف بهذه الطريقة، فسيُسجَّل خروجه أيضًا. | New |
| `methods.question.submit` | Remove {provider} | إزالة {provider} | New |
| `methods.question.unconfirmed` | We couldn’t confirm the change. This {provider} sign-in is still linked right now. Check your sign-in methods before trying again. | تعذّر تأكيد التغيير. ما زال تسجيل الدخول هذا عبر {provider} مرتبطًا الآن. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا. | 78A, the owner's words with what is seen; replaces `methods.question.notRemoved`; **approved by 78B** |

## The result is not known

| Key | English | Arabic | Origin |
|---|---|---|---|
| `methods.unknown.add` | We don’t know yet whether {provider} was added. Checking does not change anything. | لا نعرف بعد إن تمت إضافة {provider}. التحقّق لا يغيّر أي شيء. | 76, naming the change |
| `methods.unknown.remove` | We don’t know yet whether {provider} was removed. Checking does not change anything. | لا نعرف بعد إن تمت إزالة {provider}. التحقّق لا يغيّر أي شيء. | 76, naming the change |
| `methods.unknown.check` | Check sign-in methods | تحقّق من طرق الدخول | New; **approved by 78B** |

## Sign-in page, afterwards

| Key | English | Arabic | Origin |
|---|---|---|---|
| `signIn.methodRemoved` | The sign-in method was removed, and you are signed out on this phone. Sign in with another method of your account. The removed one can open a new, empty account. | أُزيلت طريقة الدخول، وتم تسجيل خروجك على هذا الهاتف. سجّل الدخول بطريقة أخرى مرتبطة بحسابك. الطريقة التي أُزيلت قد تفتح حسابًا جديدًا فارغًا. | New |
| `signIn.removalUnknown` | You are signed out on this phone. We could not confirm whether the sign-in method was removed. Sign in with another method of your account to check. | تم تسجيل خروجك على هذا الهاتف. لم نتمكّن من التأكد من إزالة طريقة الدخول. سجّل الدخول بطريقة أخرى مرتبطة بحسابك للتحقّق. | New |

## Refusals of the server

| Key | English | Arabic | Origin |
|---|---|---|---|
| `error.identity_linked_to_another_account` | This sign-in belongs to another Tornaki account. Nothing was added or changed. | طريقة الدخول هذه تخصّ حسابًا آخر في Tornaki. لم يُضف أو يتغيّر شيء. | Baseline of 76 |
| `error.provider_already_linked` | This account already has a sign-in with that provider. Nothing was changed. | لهذا الحساب تسجيل دخول عبر هذا المزوّد من قبل. لم يتغيّر شيء. | New |
| `error.confirmation_already_used` | That confirmation was already used. Confirm with the provider again. Nothing was changed. | سبق استخدام هذا التأكيد. أكّد لدى المزوّد من جديد. لم يتغيّر شيء. | New |
| `error.sign_in_method_not_addable` | Only Google, Apple and Facebook can be added. Nothing was changed. | يمكن إضافة Google وApple وFacebook فقط. لم يتغيّر شيء. | New |
| `error.sign_in_method_not_removable` | This sign-in method can’t be removed yet. Nothing was changed. | لا يمكن إزالة طريقة الدخول هذه بعد. لم يتغيّر شيء. | New |
| `error.identity_not_found` | This sign-in method is no longer linked to this account. | لم تعد طريقة الدخول هذه مرتبطة بهذا الحساب. | New |
| `error.last_identity` | This is your only way to sign in, so it was not removed. Add another one before you remove it. | هذه طريقتك الوحيدة لتسجيل الدخول، لذلك لم تُزل. أضف طريقة أخرى قبل إزالتها. | New |
| `error.phone_is_sign_in_identity` | You sign in with this number, so it can’t be changed. Nothing was changed. | أنت تسجّل الدخول بهذا الرقم، لذلك لا يمكن تغييره. لم يتغيّر شيء. | New |

56 texts. **Two of the proposal were changed on purpose:** *a new, empty account opens* became *can open*, because it does so only for somebody who signs in with a removed method that no other account has; and the unknown result names the change, because the two are settled differently.
