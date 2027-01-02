/**
 * The cashier's workspace in the app (owner decision 89, Stage D1): the shop, its programs, entering and reviewing a
 * purchase, and its QR. What already had words keeps them (checkout.ts, programs.ts). "Can earn" is never "earned":
 * only the server credits, after the customer's claim. Ending a QR is never called a cancelled sale or a refund.
 */
export const tillEn = {
  'till.verify': 'Verify reward',
  // The shop
  'till.noShops.body': 'A manager can assign you to a shop. Then open the app again.',
  'till.refresh': 'Refresh',
  'till.refreshing': 'Updating programs…',
  'till.refreshFailed': 'These programs may be out of date. {reason}',
  'till.empty': 'No program is running at this shop. You can still verify a reward.',
  'till.shop.pending':
    'The plan renewal is being checked. The programs shown as available can still be used.',
  'till.shop.frozen':
    'Plan benefits are paused: purchases earn nothing here now. Earned rewards can still be verified.',
  'till.shop.inactive': 'The plan is not active for this shop: purchases earn nothing here now.',
  'till.tile.reward': '{threshold} for {reward}',
  // How the sale before ended
  'till.last.scanned': 'Sale {reference} was scanned. The customer can finish the claim on their phone.',
  'till.last.claimed': 'Sale {reference} was credited to the customer.',
  'till.last.unscanned': 'Sale {reference} was not scanned, and its QR no longer works.',
  'till.last.open': 'Open sale',
  // Entry
  'till.add': 'Add another program',
  'till.remove': 'Remove',
  'till.remove.name': 'Remove {program}',
  'till.less': 'One less: {program}',
  'till.more': 'One more: {program}',
  'till.receipt.later': 'Needed before you confirm the payment. You can also enter it then.',
  'till.receipt.maybe': 'This offer may need it before you confirm the payment.',
  // Review
  'till.review.change': 'Change details',
  'till.review.expected': 'This purchase can earn',
  'till.review.credit': '{credit} in {program}',
  'till.review.choice': 'The customer chooses one of these:',
  'till.review.advice':
    'Worked out from these details. Nothing is credited before the customer claims the purchase.',
  'till.review.loading': 'Checking what this purchase can earn…',
  'till.review.unavailable':
    'What this purchase can earn could not be checked. You can still generate the QR.',
  'till.review.nothing': 'These details earn nothing in any program.',
  'till.review.noLoyalty':
    'With this offer the purchase earns no stamps, visits or points. If it is finished without the offer, that is decided again.',
  'till.reason.below_minimum_spend': 'the total is below the minimum',
  'till.reason.nothing_earned': 'the amount is too small to earn',
  'till.reason.currency_mismatch': 'it counts another currency',
  'till.reason.quantity_out_of_range': 'the amount is too large',
  'till.reason.subscription_inactive': 'plan benefits are paused',
  'till.reason.not_running': 'it is not running now',
  'till.reason.other': 'these details do not count for it',
  // The QR
  'till.decline': 'Customer won’t scan',
  'till.next': 'Next customer',
  'till.decline.title': 'End this QR?',
  'till.decline.body':
    'The QR stops working, and this purchase earns nothing unless you open it again. The bill and the payment in the POS do not change.',
  'till.decline.confirm': 'End the QR',
  'till.decline.keep': 'Keep waiting',
  'till.decline.uncertain':
    'We do not know yet whether the QR ended. Try again before you serve the next customer.',
} as const;

export const tillAr: Record<keyof typeof tillEn, string> = {
  'till.verify': 'التحقق من المكافأة',
  'till.noShops.body': 'يمكن للمدير تكليفك بمتجر. ثم افتح التطبيق مجددًا.',
  'till.refresh': 'تحديث',
  'till.refreshing': 'جارٍ تحديث البرامج…',
  'till.refreshFailed': 'قد لا تكون هذه البرامج محدّثة. {reason}',
  'till.empty': 'لا يوجد برنامج جارٍ في هذا المتجر. ما زال بإمكانك التحقق من مكافأة.',
  'till.shop.pending': 'يجري التحقق من تجديد الخطة. ما زال بالإمكان استخدام البرامج الظاهرة كمتاحة.',
  'till.shop.frozen':
    'مزايا الخطة معلّقة: لا تكسب عمليات الشراء شيئًا هنا الآن. ما زال بالإمكان التحقق من المكافآت المكتسبة.',
  'till.shop.inactive': 'الخطة غير نشطة لهذا المتجر: لا تكسب عمليات الشراء شيئًا هنا الآن.',
  'till.tile.reward': '{threshold} مقابل {reward}',
  'till.last.scanned': 'تم مسح العملية {reference}. يمكن للزبون إكمال المطالبة على هاتفه.',
  'till.last.claimed': 'أُضيف رصيد العملية {reference} إلى حساب الزبون.',
  'till.last.unscanned': 'لم تُمسح العملية {reference}، ولم يعد رمزها يعمل.',
  'till.last.open': 'فتح العملية',
  'till.add': 'إضافة برنامج آخر',
  'till.remove': 'إزالة',
  'till.remove.name': 'إزالة {program}',
  'till.less': 'إنقاص واحد: {program}',
  'till.more': 'زيادة واحد: {program}',
  'till.receipt.later': 'مطلوب قبل تأكيد الدفع. يمكنك إدخاله حينها أيضًا.',
  'till.receipt.maybe': 'قد يتطلبه هذا العرض قبل تأكيد الدفع.',
  'till.review.change': 'تغيير التفاصيل',
  'till.review.expected': 'يمكن أن تكسب عملية الشراء هذه',
  'till.review.credit': '{credit} في {program}',
  'till.review.choice': 'يختار الزبون واحدًا مما يلي:',
  'till.review.advice': 'محسوب من هذه التفاصيل. لا يُضاف أي رصيد قبل أن يطالب الزبون بعملية الشراء.',
  'till.review.loading': 'جارٍ التحقق مما يمكن أن تكسبه عملية الشراء…',
  'till.review.unavailable': 'تعذّر التحقق مما يمكن أن تكسبه عملية الشراء. ما زال بإمكانك إنشاء رمز QR.',
  'till.review.nothing': 'لا تكسب هذه التفاصيل شيئًا في أي برنامج.',
  'till.review.noLoyalty':
    'مع هذا العرض لا تكسب عملية الشراء أختامًا ولا زيارات ولا نقاطًا. إذا أُكملت بدون العرض، يُحدَّد ذلك من جديد.',
  'till.reason.below_minimum_spend': 'الإجمالي أقل من الحد الأدنى',
  'till.reason.nothing_earned': 'المبلغ أصغر من أن يكسب رصيدًا',
  'till.reason.currency_mismatch': 'يُحتسب بعملة أخرى',
  'till.reason.quantity_out_of_range': 'المبلغ كبير جدًا',
  'till.reason.subscription_inactive': 'مزايا الخطة معلّقة',
  'till.reason.not_running': 'غير جارٍ الآن',
  'till.reason.other': 'لا تُحتسب هذه التفاصيل له',
  'till.decline': 'الزبون لا يرغب في المسح',
  'till.next': 'الزبون التالي',
  'till.decline.title': 'إنهاء رمز QR هذا؟',
  'till.decline.body':
    'يتوقف الرمز عن العمل، ولا تكسب عملية الشراء هذه شيئًا ما لم تفتحها مجددًا. لا تتغير الفاتورة ولا الدفع في نظام نقاط البيع.',
  'till.decline.confirm': 'إنهاء الرمز',
  'till.decline.keep': 'متابعة الانتظار',
  'till.decline.uncertain': 'لا نعرف بعد إن كان الرمز قد توقف. حاول مجددًا قبل خدمة الزبون التالي.',
};
