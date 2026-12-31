/**
 * Phase 06 checkpoint 3 (owner decision 61): the customer's marketing preferences on the web and in the app.
 * Consent is explicit, per brand and off by default (D7, D8); offers arrive only as Tornaki notifications and
 * in the in-app updates list (D9); transactional messages continue (D10). English and Arabic; Arabic shows
 * Western digits (decision 22) and brand names stay as written (isolated by the components).
 */
export const preferencesEn = {
  'customer.tab.preferences': 'Preferences',
  'prefs.title': 'Marketing preferences',
  'prefs.intro': 'Choose which brands may send you offers. Nothing is on until you switch it on yourself.',
  'prefs.channels':
    'Offers arrive only as Tornaki notifications on your devices and in the updates list inside the app. Never by email, WhatsApp or SMS.',
  'prefs.transactional':
    'Messages about your account, sign-in, purchases, rewards and complaints continue whatever you choose here.',
  'prefs.consentVsMute':
    'Turning marketing off withdraws your consent. Muting pauses a brand or one program without changing your consent, and unmuting never turns marketing on.',
  'prefs.empty': 'No brands yet. Brands whose programs you join appear here.',
  'prefs.loading': 'Loading your preferences…',
  'prefs.more': 'Show more brands',
  'prefs.consent.on': 'Marketing is on',
  'prefs.consent.off': 'Marketing is off',
  'prefs.consent.since': 'On since {date}',
  'prefs.consent.turnOn': 'Turn on marketing from {brand}',
  'prefs.consent.turnOff': 'Turn off marketing from {brand}',
  'prefs.wording.title': 'What turning it on means',
  'prefs.wording.synthetic': 'Draft wording for development and testing. It is not legally approved.',
  'prefs.wording.unavailable':
    'No approved wording is available here yet, so marketing cannot be turned on. You can still turn it off or mute a brand.',
  'prefs.brand.muted': 'Muted',
  'prefs.brand.mute': 'Mute {brand}',
  'prefs.brand.unmute': 'Unmute {brand}',
  'prefs.brand.mutedNote': 'Muted: no marketing from this brand, even with marketing on.',
  'prefs.programs': 'Programs',
  'prefs.program.muted': 'Muted',
  'prefs.program.active': 'Not muted',
  'prefs.program.mute': 'Mute {program}',
  'prefs.program.unmute': 'Unmute {program}',
  'prefs.saving': 'Saving…',
  'prefs.saved.consentOn': 'Saved: marketing from {brand} is on.',
  'prefs.saved.consentOff': 'Saved: marketing from {brand} is off.',
  'prefs.saved.unchanged': 'Nothing to change: {brand} was already as you asked.',
  'prefs.saved.brandMuted': 'Saved: {brand} is muted.',
  'prefs.saved.brandUnmuted': 'Saved: {brand} is unmuted.',
  'prefs.saved.programMuted': 'Saved: {program} is muted.',
  'prefs.saved.programUnmuted': 'Saved: {program} is unmuted.',
  'prefs.action.consentOn': 'turn on marketing from {brand}',
  'prefs.action.consentOff': 'turn off marketing from {brand}',
  'prefs.action.brandMute': 'mute {brand}',
  'prefs.action.brandUnmute': 'unmute {brand}',
  'prefs.action.programMute': 'mute {program}',
  'prefs.action.programUnmute': 'unmute {program}',
  'prefs.uncertain':
    'We could not confirm your change ({action}). It may already be saved. Retrying sends exactly the same change again; it can never send the opposite.',
  'prefs.retry': 'Retry the same change',
  'prefs.check': 'Check what is saved',
  'prefs.dismiss': 'Dismiss',
  'prefs.superseded.consentOn':
    'Your earlier change was completed, but a newer change replaced it. Marketing from {brand} is now on.',
  'prefs.superseded.consentOff':
    'Your earlier change was completed, but a newer change replaced it. Marketing from {brand} is now off.',
  'prefs.superseded.brandMuted':
    'Your earlier change was completed, but a newer change replaced it. {brand} is now muted.',
  'prefs.superseded.brandUnmuted':
    'Your earlier change was completed, but a newer change replaced it. {brand} is now unmuted.',
  'prefs.superseded.programMuted':
    'Your earlier change was completed, but a newer change replaced it. {program} is now muted.',
  'prefs.superseded.programUnmuted':
    'Your earlier change was completed, but a newer change replaced it. {program} is now unmuted.',
  'prefs.checked.applied': 'Checked: what is saved now matches your change.',
  'prefs.checked.notApplied':
    'Checked: what is saved now is different. Your change was not saved, or a newer change replaced it. Retry it, or dismiss it to keep what is saved.',
  'prefs.checked.notFound':
    'Checked: this brand or program was not found in your list, so it is not known whether your change was saved. Retry it or dismiss it.',
  'prefs.locked': 'Finish or dismiss the unconfirmed change first.',
  'prefs.refused': 'Not saved: {reason}',
  'prefs.device.title': 'Notifications on this device',
  'prefs.device.granted': 'Notifications are allowed on this device.',
  'prefs.device.denied':
    'Notifications are blocked on this device. You can allow them in the device settings.',
  'prefs.device.unknown': 'This device has not been asked about notifications yet.',
  'prefs.device.unavailable':
    'This version of the app cannot receive notifications yet, so no marketing reaches this device.',
  'prefs.device.note': 'Allowing notifications on a device never turns on any brand’s marketing.',
  'prefs.device.settings': 'Open device settings',
  'prefs.device.web': 'Notifications are set up in the Tornaki app on each of your devices.',
  'prefs.error.brand_not_found': 'This brand is not available.',
  'prefs.error.program_not_found': 'This program is not available.',
  'prefs.error.wording_unknown': 'The wording you saw is no longer current. Reload and read it again.',
  'prefs.error.wording_not_approved': 'The wording you saw cannot be used. Reload and read the current one.',
  'error.device_registration_requires_app': 'Only the Tornaki app registers a device.',
  // The app's pages (decision 80). The website keeps its own sentences above.
  'messages.lead': 'Choose what to receive. Earning and pickup work even when marketing is off.',
  'messages.row.mutedOn': 'Marketing is on, but muted',
  'messages.row.mutedOff': 'Marketing is off and muted',
  'messages.row.programs': 'Muted programs: {count}',
  'messages.row.unconfirmed': 'Change not confirmed yet',
  'messages.more.failed': 'We could not load more brands. {reason}',
  'messages.brand.title': '{brand} messages',
  'messages.brand.lead':
    'Turn this on only if you want it. Messages about your purchases and rewards continue either way.',
  'messages.brand.on':
    'You agreed to offers and reminders from {brand}. You can mute them or turn them off without losing your progress.',
  'messages.brand.gone': '{brand} is no longer in your list.',
  'messages.consent.label': 'Offers and reminders',
  'messages.switch.on': 'On',
  'messages.switch.off': 'Off',
  'messages.wording.checking': 'Loading the current text…',
  'messages.wording.failed':
    'We could not load the text you would agree to, so marketing cannot be turned on now. You can still mute.',
  'messages.wording.refused':
    'The text you saw can no longer be used. Load the current text and read it before you turn marketing on.',
  'messages.wording.reload': 'Load the current text',
  'messages.stillEarn': 'You can still scan, earn and collect your rewards.',
  'messages.mute.title': 'Mute',
  'messages.mute.about':
    'Muting pauses offers and reminders. Your agreement stays as it is, and unmuting never turns marketing on.',
  'messages.unconfirmed':
    'Not confirmed yet: {action}. It may already be saved. Trying again sends the same change, never the opposite.',
  'messages.device.row': 'Device notifications',
  'messages.device.deniedTitle': 'Alerts denied',
  'messages.device.denied':
    'Notifications are disabled on this device. You can enable them in your device settings.',
  'messages.device.unread': 'We could not read this device’s notification setting.',
  'messages.device.settings': 'Review device settings',
  'messages.profile.unconfirmed': 'One change is not confirmed yet',
  'messages.signOut.warning':
    'Not confirmed yet: {action}. If you sign out now, the app can no longer tell you whether it was saved.',
  'messages.signOut.review': 'Review the change',
} as const;

export const preferencesAr: Record<keyof typeof preferencesEn, string> = {
  'customer.tab.preferences': 'التفضيلات',
  'prefs.title': 'تفضيلات التسويق',
  'prefs.intro': 'اختر العلامات التجارية التي يمكنها أن ترسل لك العروض. لا شيء مفعّل حتى تفعّله بنفسك.',
  'prefs.channels':
    'تصلك العروض فقط كإشعارات تورناكي على أجهزتك وفي قائمة التحديثات داخل التطبيق. لا عبر البريد الإلكتروني أو واتساب أو الرسائل النصية أبدًا.',
  'prefs.transactional':
    'تستمر الرسائل المتعلقة بحسابك وتسجيل الدخول والمشتريات والمكافآت والشكاوى مهما اخترت هنا.',
  'prefs.consentVsMute':
    'إيقاف التسويق يسحب موافقتك. الكتم يوقف علامة تجارية أو برنامجًا واحدًا مؤقتًا من دون تغيير موافقتك، وإلغاء الكتم لا يفعّل التسويق أبدًا.',
  'prefs.empty': 'لا توجد علامات تجارية بعد. تظهر هنا العلامات التي تنضم إلى برامجها.',
  'prefs.loading': 'جارٍ تحميل تفضيلاتك…',
  'prefs.more': 'عرض المزيد من العلامات التجارية',
  'prefs.consent.on': 'التسويق مفعّل',
  'prefs.consent.off': 'التسويق متوقف',
  'prefs.consent.since': 'مفعّل منذ {date}',
  'prefs.consent.turnOn': 'تفعيل التسويق من {brand}',
  'prefs.consent.turnOff': 'إيقاف التسويق من {brand}',
  'prefs.wording.title': 'ماذا يعني التفعيل',
  'prefs.wording.synthetic': 'صياغة تجريبية للتطوير والاختبار. ليست معتمدة قانونيًا.',
  'prefs.wording.unavailable':
    'لا توجد صياغة معتمدة متاحة هنا بعد، لذلك لا يمكن تفعيل التسويق. ما زال بإمكانك إيقافه أو كتم أي علامة تجارية.',
  'prefs.brand.muted': 'مكتومة',
  'prefs.brand.mute': 'كتم {brand}',
  'prefs.brand.unmute': 'إلغاء كتم {brand}',
  'prefs.brand.mutedNote': 'مكتومة: لا تسويق من هذه العلامة التجارية حتى مع تفعيل التسويق.',
  'prefs.programs': 'البرامج',
  'prefs.program.muted': 'مكتوم',
  'prefs.program.active': 'غير مكتوم',
  'prefs.program.mute': 'كتم {program}',
  'prefs.program.unmute': 'إلغاء كتم {program}',
  'prefs.saving': 'جارٍ الحفظ…',
  'prefs.saved.consentOn': 'تم الحفظ: التسويق من {brand} مفعّل.',
  'prefs.saved.consentOff': 'تم الحفظ: التسويق من {brand} متوقف.',
  'prefs.saved.unchanged': 'لا شيء لتغييره: {brand} كانت كما طلبت.',
  'prefs.saved.brandMuted': 'تم الحفظ: {brand} مكتومة.',
  'prefs.saved.brandUnmuted': 'تم الحفظ: أُلغي كتم {brand}.',
  'prefs.saved.programMuted': 'تم الحفظ: {program} مكتوم.',
  'prefs.saved.programUnmuted': 'تم الحفظ: أُلغي كتم {program}.',
  'prefs.action.consentOn': 'تفعيل التسويق من {brand}',
  'prefs.action.consentOff': 'إيقاف التسويق من {brand}',
  'prefs.action.brandMute': 'كتم {brand}',
  'prefs.action.brandUnmute': 'إلغاء كتم {brand}',
  'prefs.action.programMute': 'كتم {program}',
  'prefs.action.programUnmute': 'إلغاء كتم {program}',
  'prefs.uncertain':
    'لم نتمكن من تأكيد تغييرك ({action}). قد يكون محفوظًا بالفعل. إعادة المحاولة ترسل التغيير نفسه تمامًا ولا يمكن أن ترسل عكسه أبدًا.',
  'prefs.retry': 'إعادة محاولة التغيير نفسه',
  'prefs.check': 'التحقق مما هو محفوظ',
  'prefs.dismiss': 'تجاهل',
  'prefs.superseded.consentOn': 'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. التسويق من {brand} مفعّل الآن.',
  'prefs.superseded.consentOff':
    'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. التسويق من {brand} متوقف الآن.',
  'prefs.superseded.brandMuted': 'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. {brand} مكتومة الآن.',
  'prefs.superseded.brandUnmuted': 'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. {brand} غير مكتومة الآن.',
  'prefs.superseded.programMuted': 'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. {program} مكتوم الآن.',
  'prefs.superseded.programUnmuted':
    'اكتمل تغييرك السابق، لكن تغييرًا أحدث حلّ محله. {program} غير مكتوم الآن.',
  'prefs.checked.applied': 'تم التحقق: ما هو محفوظ الآن يطابق تغييرك.',
  'prefs.checked.notApplied':
    'تم التحقق: ما هو محفوظ الآن مختلف. لم يُحفظ تغييرك، أو حلّ محله تغيير أحدث. أعد المحاولة، أو تجاهله للإبقاء على ما هو محفوظ.',
  'prefs.checked.notFound':
    'تم التحقق: لم نجد هذه العلامة التجارية أو هذا البرنامج في قائمتك، لذلك لا يُعرف إن كان تغييرك قد حُفظ. أعد المحاولة أو تجاهله.',
  'prefs.locked': 'أكمل التغيير غير المؤكد أو تجاهله أولًا.',
  'prefs.refused': 'لم يُحفظ: {reason}',
  'prefs.device.title': 'الإشعارات على هذا الجهاز',
  'prefs.device.granted': 'الإشعارات مسموحة على هذا الجهاز.',
  'prefs.device.denied': 'الإشعارات محظورة على هذا الجهاز. يمكنك السماح بها من إعدادات الجهاز.',
  'prefs.device.unknown': 'لم يُطلب من هذا الجهاز السماح بالإشعارات بعد.',
  'prefs.device.unavailable':
    'لا يستطيع هذا الإصدار من التطبيق تلقي الإشعارات بعد، لذا لا يصل أي تسويق إلى هذا الجهاز.',
  'prefs.device.note': 'السماح بالإشعارات على جهاز لا يفعّل التسويق من أي علامة تجارية أبدًا.',
  'prefs.device.settings': 'فتح إعدادات الجهاز',
  'prefs.device.web': 'تُضبط الإشعارات في تطبيق تورناكي على كل جهاز من أجهزتك.',
  'prefs.error.brand_not_found': 'هذه العلامة التجارية غير متاحة.',
  'prefs.error.program_not_found': 'هذا البرنامج غير متاح.',
  'prefs.error.wording_unknown': 'الصياغة التي قرأتها لم تعد الحالية. أعد التحميل واقرأها من جديد.',
  'prefs.error.wording_not_approved':
    'لا يمكن استخدام الصياغة التي قرأتها. أعد التحميل واقرأ الصياغة الحالية.',
  'error.device_registration_requires_app': 'تطبيق تورناكي وحده يسجّل الجهاز.',
  'messages.lead': 'اختر الرسائل التي تريدها. جمع الأرصدة والاستلام متاحان حتى مع إيقاف التسويق.',
  'messages.row.mutedOn': 'التسويق مفعّل لكنه مكتوم',
  'messages.row.mutedOff': 'التسويق متوقف ومكتوم',
  'messages.row.programs': 'البرامج المكتومة: {count}',
  'messages.row.unconfirmed': 'تغيير غير مؤكد بعد',
  'messages.more.failed': 'تعذّر تحميل المزيد من العلامات التجارية. {reason}',
  'messages.brand.title': 'رسائل {brand}',
  'messages.brand.lead':
    'فعّلها فقط إذا رغبت في ذلك. تستمر الرسائل المتعلقة بمشترياتك ومكافآتك في كل الأحوال.',
  'messages.brand.on': 'وافقت على العروض والتذكيرات من {brand}. يمكنك كتمها أو إيقافها دون خسارة تقدّمك.',
  'messages.brand.gone': 'لم تعد {brand} في قائمتك.',
  'messages.consent.label': 'العروض والتذكيرات',
  'messages.switch.on': 'مفعّل',
  'messages.switch.off': 'متوقف',
  'messages.wording.checking': 'جارٍ تحميل النص الحالي…',
  'messages.wording.failed':
    'تعذّر تحميل النص الذي ستوافق عليه، لذلك لا يمكن تفعيل التسويق الآن. ما زال بإمكانك الكتم.',
  'messages.wording.refused':
    'لم يعد ممكنًا استخدام النص الذي قرأته. حمّل النص الحالي واقرأه قبل تفعيل التسويق.',
  'messages.wording.reload': 'تحميل النص الحالي',
  'messages.stillEarn': 'ما زال بإمكانك المسح وجمع الأرصدة واستلام مكافآتك.',
  'messages.mute.title': 'الكتم',
  'messages.mute.about':
    'الكتم يوقف العروض والتذكيرات مؤقتًا. تبقى موافقتك كما هي، وإلغاء الكتم لا يفعّل التسويق أبدًا.',
  'messages.unconfirmed':
    'لم يتأكد بعد: {action}. قد يكون محفوظًا بالفعل. إعادة المحاولة ترسل التغيير نفسه ولا ترسل عكسه أبدًا.',
  'messages.device.row': 'إشعارات الجهاز',
  'messages.device.deniedTitle': 'التنبيهات مرفوضة',
  'messages.device.denied': 'الإشعارات معطّلة على هذا الجهاز. يمكنك تفعيلها من إعدادات الجهاز.',
  'messages.device.unread': 'تعذّرت قراءة إعداد الإشعارات على هذا الجهاز.',
  'messages.device.settings': 'مراجعة إعدادات الجهاز',
  'messages.profile.unconfirmed': 'هناك تغيير غير مؤكد بعد',
  'messages.signOut.warning':
    'لم يتأكد بعد: {action}. إذا سجّلت الخروج الآن، فلن يتمكن التطبيق من إخبارك إن كان قد حُفظ.',
  'messages.signOut.review': 'مراجعة التغيير',
};
