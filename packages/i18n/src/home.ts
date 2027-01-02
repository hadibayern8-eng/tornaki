/**
 * The customer's Home in the app (owner decision 87, Stage C8; Astra CUS-05-013). Cards, rewards and program notes keep
 * the texts they have in the wallet; here stands only what Home adds. Nothing calls a customer new, promises a shop or
 * an offer, or says *next* before every current card is known.
 */
export const homeEn = {
  'customer.tab.home': 'Home',
  'home.hello': 'Hello, {name}',
  'home.hello.any': 'Hello',
  'home.notices.new': 'Notices. You have new ones',
  'home.next': 'Your next reward',
  'home.progress': 'Your progress',
  'home.left': '{credit} left for {reward}',
  'home.earning.unknown': 'We could not check whether this card can earn right now.',
  'home.reward.ready': 'Ready for pickup until {date}',
  'home.reward.today': 'Pickup ends today: {date}',
  'home.reward.reported': 'You reported this pickup. Deadline: {date}',
  'home.loading': 'Loading your progress…',
  'home.more.loading': 'Checking your other cards…',
  'home.more.failed': 'Some of your cards could not be loaded.',
  'home.failed.title': 'Your progress could not be loaded',
  'home.updated': 'Last updated: {date}',
  'home.empty.title': 'No active cards',
  'home.empty.body': 'Scan the QR code at checkout with your phone’s camera to start earning rewards.',
  'home.wallet': 'Your wallet',
  'home.wallet.body': 'All your cards and rewards',
  'home.wallet.rewards': 'More rewards are waiting there',
  'home.wallet.partial': 'You have more cards there than Home shows',
} as const;

export const homeAr: Record<keyof typeof homeEn, string> = {
  'customer.tab.home': 'الرئيسية',
  'home.hello': 'أهلًا {name}',
  'home.hello.any': 'أهلًا بك',
  'home.notices.new': 'الإشعارات. لديك إشعارات جديدة',
  'home.next': 'مكافأتك التالية',
  'home.progress': 'تقدّمك',
  'home.left': 'المتبقي: {credit} للحصول على {reward}',
  'home.earning.unknown': 'تعذّر التحقق مما إذا كان الكسب بهذه البطاقة متاحًا الآن.',
  'home.reward.ready': 'جاهزة للاستلام حتى {date}',
  'home.reward.today': 'ينتهي الاستلام اليوم: {date}',
  'home.reward.reported': 'أبلغت عن هذا الاستلام. المهلة: {date}',
  'home.loading': 'جارٍ تحميل تقدّمك…',
  'home.more.loading': 'جارٍ التحقق من بطاقاتك الأخرى…',
  'home.more.failed': 'تعذّر تحميل بعض بطاقاتك.',
  'home.failed.title': 'تعذّر تحميل تقدّمك',
  'home.updated': 'آخر تحديث: {date}',
  'home.empty.title': 'لا بطاقات نشطة',
  'home.empty.body': 'امسح رمز QR عند الدفع باستخدام كاميرا هاتفك لتبدأ بجمع المكافآت.',
  'home.wallet': 'محفظتك',
  'home.wallet.body': 'كل بطاقاتك ومكافآتك',
  'home.wallet.rewards': 'مكافآت أخرى بانتظارك هناك',
  'home.wallet.partial': 'لديك هناك بطاقات أكثر مما تعرضه الرئيسية',
};
