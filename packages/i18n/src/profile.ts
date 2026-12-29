/**
 * The customer's Profile in the app and the pages opened from it (owner decision 73, Stage C4.1; Astra CUS-01-069,
 * 070, 071 and 075). Pages that existed before keep their own texts. Google, Apple and Facebook are names and are
 * not translated.
 */
export const profileEn = {
  'customer.tab.profile': 'Profile',
  'profile.title': 'Your profile',
  'profile.personal': 'Personal account',
  'profile.access': 'Account access',
  'profile.messages': 'Messages from shops',
  'profile.privacy': 'Privacy & permissions',
  // Account access, for reading only
  'access.lead': 'These are the ways you can sign in to this account.',
  'access.loading': 'Loading your sign-in methods…',
  'access.empty': 'We found no sign-in method for this account.',
  'access.method.whatsapp': 'WhatsApp',
  'access.linked': 'Linked on {date}',
  'access.stale': 'This may be out of date. {reason}',
  'access.phone.title': 'Verified number',
  'access.phone.verified': 'Verified on {date}',
  'access.phone.signIn': 'You can sign in with this number.',
  'access.phone.contact': 'For contact only. You cannot sign in with this number.',
  'access.phone.none': 'No number is verified on this account.',
  // Privacy & permissions
  'privacy.lead': 'Review access in your device settings. Optional permissions can stay off.',
  'privacy.notifications': 'Notification access',
  'privacy.settingsFailed':
    'We could not open your device settings. Open them on your phone and choose Tornaki.',
  'privacy.delete': 'Delete account',
  // Sign out?
  'signOut.title': 'Sign out?',
  'signOut.lead': 'End this session on this device. Your recorded history stays with your account.',
} as const;

export const profileAr: Record<keyof typeof profileEn, string> = {
  'customer.tab.profile': 'حسابي',
  'profile.title': 'حسابك',
  'profile.personal': 'حساب شخصي',
  'profile.access': 'الوصول إلى الحساب',
  'profile.messages': 'رسائل المتاجر',
  'profile.privacy': 'الخصوصية والأذونات',
  'access.lead': 'هذه هي طرق تسجيل الدخول إلى هذا الحساب.',
  'access.loading': 'جارٍ تحميل طرق تسجيل الدخول…',
  'access.empty': 'لم نجد أي طريقة تسجيل دخول لهذا الحساب.',
  'access.method.whatsapp': 'واتساب',
  'access.linked': 'رُبطت في {date}',
  'access.stale': 'قد لا تكون هذه المعلومات محدّثة. {reason}',
  'access.phone.title': 'الرقم الموثّق',
  'access.phone.verified': 'وُثّق في {date}',
  'access.phone.signIn': 'يمكنك تسجيل الدخول بهذا الرقم.',
  'access.phone.contact': 'للتواصل فقط. لا يمكنك تسجيل الدخول بهذا الرقم.',
  'access.phone.none': 'لا يوجد رقم موثّق على هذا الحساب.',
  'privacy.lead': 'راجع الأذونات في إعدادات الجهاز. يمكنك إبقاء الأذونات الاختيارية معطّلة.',
  'privacy.notifications': 'إذن الإشعارات',
  'privacy.settingsFailed': 'تعذّر فتح إعدادات الجهاز. افتحها من هاتفك واختر تورناكي.',
  'privacy.delete': 'حذف الحساب',
  'signOut.title': 'تسجيل الخروج؟',
  'signOut.lead': 'أنهِ الجلسة على هذا الجهاز. يبقى السجل مرتبطًا بحسابك.',
};
