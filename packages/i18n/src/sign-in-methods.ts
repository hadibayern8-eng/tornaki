/**
 * Adding and removing sign-in methods in the app (owner decision 78, Stage C4.3.2; Astra CUS-01-070, 011 and 012).
 * Nothing here says that accounts are joined, or that something changed before the server said so. Pages reuse the words
 * of the deletion request for the same steps (`deletion.verify.*`). `{provider}` is a name and is not translated.
 */
export const signInMethodsEn = {
  // Account access
  'methods.current': 'In use now',
  'methods.currentUnknown': 'We can’t tell which of these this phone is signed in with.',
  'methods.link': 'Link a method',
  'methods.remove': 'Remove',
  'methods.remove.name': 'Remove {provider}, linked on {date}',
  'methods.only': 'This is your only way to sign in. Add another one before you remove it.',
  'methods.whatsappStays': 'WhatsApp can’t be removed yet.',
  'methods.alike': 'We can’t tell these two apart here, so neither can be removed in the app.',
  'methods.added': '{provider} is now linked. You can use it to sign in to this account.',
  'methods.already': '{provider} is already linked to this account. Nothing was changed.',
  'methods.present':
    '{provider} is linked to this account. We couldn’t confirm whether your request added it.',
  'methods.removed': 'The {provider} sign-in was removed. Devices signed in with it are signed out.',
  'methods.gone': 'This {provider} sign-in is no longer linked to this account.',
  'methods.changed': 'Your sign-in methods have changed. Check them before you go on.',
  'methods.kept':
    'We couldn’t confirm the removal. This {provider} sign-in can’t be removed now. The list shows why.',
  'methods.unconfirmed': 'We couldn’t confirm the change. Check your sign-in methods before trying again.',
  'methods.unchanged': 'Your sign-in methods were not changed.',
  // Link a sign-in method
  'methods.add.title': 'Link a sign-in method',
  'methods.add.lead': 'Add another way to sign in to this account. First we check that it’s you.',
  'methods.add.provider': 'Add {provider}',
  'methods.add.none': 'Google, Apple and Facebook are already linked. There is nothing more to add.',
  'methods.add.unavailable': 'Adding a sign-in method is not available yet.',
  // Control check
  'methods.control.title': 'Control check',
  'methods.control.lead': 'We confirm each method separately. Accounts are never joined.',
  'methods.control.leadRemove': 'Confirm that it’s you with a sign-in method of this account.',
  'methods.control.account': 'Current account verified',
  'methods.control.accountPending': 'Current account not verified yet',
  'methods.control.pending': '{provider} not confirmed yet',
  'methods.control.nothing': 'Nothing has been changed.',
  'methods.control.expired': 'Your confirmation has expired. Please confirm again. Nothing was changed.',
  // While an earlier request for the same change is in doubt (decision 78B)
  'methods.control.expiredInDoubt':
    'Your confirmation has expired. Please confirm again. We couldn’t verify the result of your previous request.',
  'methods.control.doubt': 'We couldn’t verify the result of your previous request.',
  'methods.control.none': 'Sign out and sign in again to make this change.',
  'methods.control.unconfirmed':
    'We couldn’t confirm the change. {provider} is not linked right now. Check your sign-in methods before trying again.',
  // Remove a method
  'methods.question.title': 'Remove {provider}?',
  'methods.question.lead':
    'You will no longer be able to sign in to this account with {provider}. Devices signed in with it are signed out.',
  'methods.question.leadOne':
    'Only this {provider} sign-in is removed. Devices signed in with it are signed out. Every other {provider} sign-in stays linked.',
  'methods.question.stays': 'Your cards, rewards and purchase history stay in this account.',
  'methods.question.newAccount': 'If you sign in with a removed method later, a new, empty account can open.',
  'methods.question.current': 'You are using {provider} now, so this phone is signed out too.',
  'methods.question.currentUnknown':
    'If you signed in on this phone with this method, this phone is signed out too.',
  'methods.question.submit': 'Remove {provider}',
  'methods.question.unconfirmed':
    'We couldn’t confirm the change. This {provider} sign-in is still linked right now. Check your sign-in methods before trying again.',
  // The result is not known
  'methods.unknown.add': 'We don’t know yet whether {provider} was added. Checking does not change anything.',
  'methods.unknown.remove':
    'We don’t know yet whether {provider} was removed. Checking does not change anything.',
  'methods.unknown.check': 'Check sign-in methods',
  // On the sign-in page, after the session ended with the method
  'signIn.methodRemoved':
    'The sign-in method was removed, and you are signed out on this phone. Sign in with another method of your account. The removed one can open a new, empty account.',
  'signIn.removalUnknown':
    'You are signed out on this phone. We could not confirm whether the sign-in method was removed. Sign in with another method of your account to check.',
  'error.identity_linked_to_another_account':
    'This sign-in belongs to another Tornaki account. Nothing was added or changed.',
  'error.provider_already_linked':
    'This account already has a sign-in with that provider. Nothing was changed.',
  'error.confirmation_already_used':
    'That confirmation was already used. Confirm with the provider again. Nothing was changed.',
  'error.sign_in_method_not_addable': 'Only Google, Apple and Facebook can be added. Nothing was changed.',
  'error.sign_in_method_not_removable': 'This sign-in method can’t be removed yet. Nothing was changed.',
  'error.identity_not_found': 'This sign-in method is no longer linked to this account.',
  'error.last_identity':
    'This is your only way to sign in, so it was not removed. Add another one before you remove it.',
  'error.phone_is_sign_in_identity':
    'You sign in with this number, so it can’t be changed. Nothing was changed.',
} as const;

export const signInMethodsAr: Record<keyof typeof signInMethodsEn, string> = {
  'methods.current': 'مستخدَمة الآن',
  'methods.currentUnknown': 'لا يمكننا تحديد الطريقة التي سُجّل بها الدخول على هذا الهاتف.',
  'methods.link': 'ربط طريقة',
  'methods.remove': 'إزالة',
  'methods.remove.name': 'إزالة {provider}، رُبطت في {date}',
  'methods.only': 'هذه طريقتك الوحيدة لتسجيل الدخول. أضف طريقة أخرى قبل إزالتها.',
  'methods.whatsappStays': 'لا يمكن إزالة واتساب بعد.',
  'methods.alike': 'لا يمكننا التمييز بين هاتين الطريقتين هنا، لذلك لا يمكن إزالة أي منهما من التطبيق.',
  'methods.added': 'تم ربط {provider}. يمكنك استخدامه لتسجيل الدخول إلى هذا الحساب.',
  'methods.already': 'طريقة {provider} مرتبطة بهذا الحساب من قبل. لم يتغيّر شيء.',
  'methods.present': 'طريقة {provider} مرتبطة بهذا الحساب. تعذّر تأكيد أن طلبك هو الذي أضافها.',
  'methods.removed': 'أُزيل تسجيل الدخول عبر {provider}. سُجّل خروج الأجهزة التي استخدمته.',
  'methods.gone': 'لم يعد تسجيل الدخول هذا عبر {provider} مرتبطًا بهذا الحساب.',
  'methods.changed': 'تغيّرت طرق تسجيل الدخول. راجعها قبل المتابعة.',
  'methods.kept':
    'تعذّر تأكيد الإزالة. لا يمكن الآن إزالة تسجيل الدخول هذا عبر {provider}. تجد السبب في القائمة.',
  'methods.unconfirmed': 'تعذّر تأكيد التغيير. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا.',
  'methods.unchanged': 'لم تتغيّر طرق تسجيل الدخول.',
  'methods.add.title': 'ربط طريقة دخول',
  'methods.add.lead': 'أضف طريقة أخرى لتسجيل الدخول إلى هذا الحساب. سنتأكد أولًا من هويتك.',
  'methods.add.provider': 'إضافة {provider}',
  'methods.add.none': 'طرق Google وApple وFacebook مرتبطة كلها. لا توجد طريقة أخرى لإضافتها.',
  'methods.add.unavailable': 'إضافة طريقة دخول غير متاحة بعد.',
  'methods.control.title': 'التحقق من الملكية',
  'methods.control.lead': 'نؤكّد كل طريقة على حدة. لا تُدمج الحسابات أبدًا.',
  'methods.control.leadRemove': 'أكّد هويتك بإحدى طرق الدخول المرتبطة بهذا الحساب.',
  'methods.control.account': 'تم توثيق الحساب الحالي',
  'methods.control.accountPending': 'لم يُوثَّق الحساب الحالي بعد',
  'methods.control.pending': 'لم يتم تأكيد تسجيل الدخول عبر {provider} بعد',
  'methods.control.nothing': 'لم يتغيّر شيء.',
  'methods.control.expired': 'انتهت صلاحية التأكيد. أكّد هويتك من جديد. لم يتغيّر شيء.',
  'methods.control.expiredInDoubt':
    'انتهت صلاحية التأكيد. يرجى تأكيد هويتك مجددًا. تعذّر علينا التحقق من نتيجة طلبك السابق.',
  'methods.control.doubt': 'تعذّر علينا التحقق من نتيجة طلبك السابق.',
  'methods.control.none': 'سجّل الخروج ثم سجّل الدخول من جديد لإجراء هذا التغيير.',
  'methods.control.unconfirmed':
    'تعذّر تأكيد التغيير. طريقة {provider} غير مرتبطة الآن. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا.',
  'methods.question.title': 'إزالة {provider}؟',
  'methods.question.lead':
    'لن تتمكّن من الدخول إلى هذا الحساب عبر {provider}. سيُسجَّل خروج الأجهزة التي استخدمته.',
  'methods.question.leadOne':
    'يُزال تسجيل الدخول هذا عبر {provider} فقط. سيُسجَّل خروج الأجهزة التي استخدمته. يبقى أي تسجيل دخول آخر عبر {provider} مرتبطًا.',
  'methods.question.stays': 'تبقى بطاقاتك ومكافآتك وسجل مشترياتك في هذا الحساب.',
  'methods.question.newAccount': 'إذا سجّلت الدخول لاحقًا بطريقة أُزيلت، فقد يُفتح حساب جديد فارغ.',
  'methods.question.current': 'أنت تستخدم {provider} الآن، لذلك سيُسجَّل خروج هذا الهاتف أيضًا.',
  'methods.question.currentUnknown': 'إذا سجّلت الدخول على هذا الهاتف بهذه الطريقة، فسيُسجَّل خروجه أيضًا.',
  'methods.question.submit': 'إزالة {provider}',
  'methods.question.unconfirmed':
    'تعذّر تأكيد التغيير. ما زال تسجيل الدخول هذا عبر {provider} مرتبطًا الآن. تحقّق من طرق تسجيل الدخول قبل المحاولة مجددًا.',
  'methods.unknown.add': 'لا نعرف بعد إن تمت إضافة {provider}. التحقّق لا يغيّر أي شيء.',
  'methods.unknown.remove': 'لا نعرف بعد إن تمت إزالة {provider}. التحقّق لا يغيّر أي شيء.',
  'methods.unknown.check': 'تحقّق من طرق الدخول',
  'signIn.methodRemoved':
    'أُزيلت طريقة الدخول، وتم تسجيل خروجك على هذا الهاتف. سجّل الدخول بطريقة أخرى مرتبطة بحسابك. الطريقة التي أُزيلت قد تفتح حسابًا جديدًا فارغًا.',
  'signIn.removalUnknown':
    'تم تسجيل خروجك على هذا الهاتف. لم نتمكّن من التأكد من إزالة طريقة الدخول. سجّل الدخول بطريقة أخرى مرتبطة بحسابك للتحقّق.',
  'error.identity_linked_to_another_account':
    'طريقة الدخول هذه تخصّ حسابًا آخر في Tornaki. لم يُضف أو يتغيّر شيء.',
  'error.provider_already_linked': 'لهذا الحساب تسجيل دخول عبر هذا المزوّد من قبل. لم يتغيّر شيء.',
  'error.confirmation_already_used': 'سبق استخدام هذا التأكيد. أكّد لدى المزوّد من جديد. لم يتغيّر شيء.',
  'error.sign_in_method_not_addable': 'يمكن إضافة Google وApple وFacebook فقط. لم يتغيّر شيء.',
  'error.sign_in_method_not_removable': 'لا يمكن إزالة طريقة الدخول هذه بعد. لم يتغيّر شيء.',
  'error.identity_not_found': 'لم تعد طريقة الدخول هذه مرتبطة بهذا الحساب.',
  'error.last_identity': 'هذه طريقتك الوحيدة لتسجيل الدخول، لذلك لم تُزل. أضف طريقة أخرى قبل إزالتها.',
  'error.phone_is_sign_in_identity': 'أنت تسجّل الدخول بهذا الرقم، لذلك لا يمكن تغييره. لم يتغيّر شيء.',
};
