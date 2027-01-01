/**
 * The customer's notices in the app (owner decision 84, Stage C7.1). The website keeps its own `notice.*` texts.
 * Each sentence says only what the server recorded: a correction is never called a return, a cause is never
 * supposed, and an old notice promises nothing that may be over: it tells of its moment, and the page it opens of
 * now (84A). A pickup deadline is the one that holds now, so its notice does not say when it was set (85). Only a
 * notice that opens something says to open it; `.plain` is for one that does not. Below it stand the program or the
 * report, and the time.
 */
export const noticesEn = {
  'notified.lead': 'Times are local to each shop or program.',
  'notified.empty.title': 'No notices yet',
  'notified.empty.body': 'News about your purchases, rewards and reports will appear here.',

  'notified.return.partial': 'Part of your purchase at {shop} was returned.',
  'notified.return.full': 'Your purchase at {shop} was returned.',
  'notified.return': 'A return was recorded for your purchase at {shop}.',
  'notified.correction': 'Your purchase at {shop} was corrected.',
  'notified.return_correction': 'A return at {shop} was corrected.',
  'notified.change': 'One of your purchases was changed.',

  'notified.reward_ready': 'A reward became available for pickup.',
  'notified.reward_resumed': 'A paused reward became available again.',
  'notified.reward_paused': 'Pickup of a reward was paused.',
  'notified.pickup_available': 'Your reward’s pickup deadline: {date}.',
  'notified.pickup_available.any': 'Your reward became available after your report.',
  'notified.review_resolved': 'A review of your reward was closed.',
  'notified.handover_reported':
    'A cashier reported handing you a reward. Open it to see if your answer is still needed.',
  'notified.handover_reported.plain': 'A cashier reported handing you a reward.',

  'notified.complaint_response': 'The shop responded to your report.',
  'notified.complaint_escalated': 'Your report was sent to Tornaki support.',
  'notified.complaint_rejected': 'Your report was rejected. Open it to see the reason.',
  'notified.complaint_rejected.plain': 'Your report was rejected.',
  'notified.report': 'Report {reference}',

  'notified.deletion_received': 'We received your request to delete your account.',
  'notified.other': 'This version of the app cannot show this notice.',
  'notified.phoneTime': '{date}, your phone’s time',

  'notified.gone.report.title': 'Report unavailable',
  'notified.gone.report.body': 'This report cannot be opened.',
  'notified.gone.request.title': 'Request unavailable',
  'notified.gone.request.body': 'We found no request to delete your account.',
} as const;

export const noticesAr: Record<keyof typeof noticesEn, string> = {
  'notified.lead': 'الأوقات بالتوقيت المحلي لكل متجر أو برنامج.',
  'notified.empty.title': 'لا إشعارات بعد',
  'notified.empty.body': 'ستظهر هنا أخبار مشترياتك ومكافآتك وبلاغاتك.',

  'notified.return.partial': 'أُرجع جزء من عملية شرائك في {shop}.',
  'notified.return.full': 'أُرجعت عملية شرائك في {shop}.',
  'notified.return': 'سُجّل إرجاع لعملية شرائك في {shop}.',
  'notified.correction': 'صُحّحت عملية شرائك في {shop}.',
  'notified.return_correction': 'صُحّح إرجاع في {shop}.',
  'notified.change': 'تغيّرت إحدى عمليات شرائك.',

  'notified.reward_ready': 'أصبحت مكافأة متاحة للاستلام.',
  'notified.reward_resumed': 'أصبحت مكافأة كانت معلّقة متاحة مجددًا.',
  'notified.reward_paused': 'عُلّق استلام مكافأة.',
  'notified.pickup_available': 'الموعد النهائي لاستلام مكافأتك: {date}.',
  'notified.pickup_available.any': 'أصبحت مكافأتك متاحة للاستلام بعد بلاغك.',
  'notified.review_resolved': 'أُغلقت مراجعة مكافأتك.',
  'notified.handover_reported':
    'أفاد أمين صندوق بأنه سلّمك مكافأة. افتحها لمعرفة ما إذا كان جوابك لا يزال مطلوبًا.',
  'notified.handover_reported.plain': 'أفاد أمين صندوق بأنه سلّمك مكافأة.',

  'notified.complaint_response': 'ردّ المتجر على بلاغك.',
  'notified.complaint_escalated': 'أُرسل بلاغك إلى دعم Tornaki.',
  'notified.complaint_rejected': 'رُفض بلاغك. افتحه لمعرفة السبب.',
  'notified.complaint_rejected.plain': 'رُفض بلاغك.',
  'notified.report': 'البلاغ {reference}',

  'notified.deletion_received': 'تلقّينا طلبك لحذف حسابك.',
  'notified.other': 'لا يستطيع هذا الإصدار من التطبيق عرض هذا الإشعار.',
  'notified.phoneTime': '{date}، بتوقيت هاتفك',

  'notified.gone.report.title': 'البلاغ غير متاح',
  'notified.gone.report.body': 'لا يمكن فتح هذا البلاغ.',
  'notified.gone.request.title': 'الطلب غير متاح',
  'notified.gone.request.body': 'لم نجد طلبًا لحذف حسابك.',
};
